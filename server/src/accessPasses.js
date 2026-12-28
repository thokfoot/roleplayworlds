/**
 * Special Access Passes (MASTER_PASS / ADMIN_PASS).
 *
 * Design rules enforced here:
 * - A pass code is 6 digits. The admin copies it from the pass manager and
 *   shares it with the user.
 * - The lookup uses a SHA-256 hash of the code. The 6-digit code is also kept
 *   in `code_prefix` on the pass row (owned by the admin who made it), so the
 *   admin can copy it again and revoke it at any time.
 * - Older long RW-MST/RW-ADM codes stay valid for existing rows.
 * - Redemption is a single `BEGIN IMMEDIATE` transaction that re-checks the
 *   pass state, consumes one redemption with a conditional UPDATE and assigns
 *   the role. Concurrent or replayed redemptions therefore cannot both win.
 * - Master and Admin stay separate roles. An Admin Pass recipient is a
 *   `delegated` admin with an explicit permission list, never a Root Admin.
 */
import crypto from 'node:crypto';

export const PASS_TYPE_MASTER = 'master';
export const PASS_TYPE_ADMIN = 'admin';

// Permission keys gated in the admin router. Root Admins hold `*` implicitly.
export const ADMIN_PERMISSIONS = [
  'admin.view',
  'moderation.reports',
  'moderation.media',
  'moderation.words',
  'moderation.appeals',
  'users.view',
  'users.status',
  'users.kyc',
  'users.roles',
  'users.bypass',
  'rooms.manage',
  'rooms.passes',
  'platform.manage',
  'finance.view',
  'audit.view',
  'passes.view',
  'passes.master',
  'passes.admin'
];

// A new Admin Pass starts with the least privilege that still lets a
// moderator do their job. Nothing is granted automatically beyond this list,
// and Root can narrow or widen it per pass.
export const DEFAULT_ADMIN_PASS_PERMISSIONS = ['admin.view', 'moderation.reports', 'users.view'];

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_DIGITS = 6;
const CODE_TTL_DEFAULT_HOURS = 24 * 30;

function base32Code(length = 6) {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return out;
}

export function normalizePassCode(raw) {
  return String(raw || '').trim().toUpperCase().replace(/\s+/g, '').replace(/[^A-Z0-9-]/g, '');
}

export function hashPassCode(raw) {
  return crypto.createHash('sha256').update(normalizePassCode(raw)).digest('hex');
}

export function generatePassCode() {
  return String(crypto.randomInt(0, 10 ** CODE_DIGITS)).padStart(CODE_DIGITS, '0');
}

/** New codes are 6 digits; old long RW-MST/RW-ADM codes stay valid. */
export function isValidPassCodeFormat(normalized) {
  return /^\d{6}$/.test(normalized) || /^RW-(MST|ADM)-[A-Z0-9-]{12,}$/.test(normalized);
}

/** A user with a pass gets full power: make stories and join any room. */
export function hasFullAccessPass(user) {
  if (!user) return false;
  return user.role === 'master' || user.role === 'admin' || Boolean(user.master_pass_granted_at);
}

export function sanitizeAdminPermissions(list) {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.map((item) => String(item || '').trim()).filter((item) => ADMIN_PERMISSIONS.includes(item)))];
}

export function resolveAdminPermissions(user) {
  if (!user || user.role !== 'admin') return [];
  if (user.admin_tier === 'root') return ['*'];
  try {
    const parsed = JSON.parse(user.admin_permissions_json || '[]');
    return sanitizeAdminPermissions(parsed);
  } catch {
    return [];
  }
}

export function hasAdminPermission(user, permission) {
  const permissions = resolveAdminPermissions(user);
  return permissions.includes('*') || permissions.includes(permission);
}

export function isRootAdmin(user) {
  return Boolean(user && user.role === 'admin' && user.admin_tier === 'root');
}

export function mapPassRow(row) {
  if (!row) return null;
  const now = Date.now();
  const expired = row.expires_at ? Date.parse(row.expires_at) <= now : false;
  const exhausted = Number(row.redeemed_count) >= Number(row.max_redemptions);
  let status = 'active';
  if (row.revoked) status = 'revoked';
  else if (expired) status = 'expired';
  else if (exhausted) status = 'fully_redeemed';
  return {
    id: row.id,
    pass_number: row.pass_number,
    pass_type: row.pass_type,
    // Never send the code back on a list read. Only the last two digits show,
    // so the admin can tell two passes apart without seeing the full code.
    code_hint: row.code_prefix ? `••••${String(row.code_prefix).slice(-2)}` : '',
    status,
    max_redemptions: Number(row.max_redemptions),
    redeemed_count: Number(row.redeemed_count),
    expires_at: row.expires_at || null,
    revoked: Boolean(row.revoked),
    note: row.note || '',
    admin_permissions: sanitizeAdminPermissions(JSON.parse(row.admin_permissions_json || '[]')),
    created_by_user_id: row.created_by_user_id ?? null,
    created_by_username: row.created_by_username || null,
    created_at: row.created_at
  };
}

/**
 * Creates a pass. Returns the plaintext code once; it is never recoverable
 * afterwards because only the hash is persisted.
 */
export function createAccessPass(db, {
  passType,
  createdByUserId,
  expiresInHours = CODE_TTL_DEFAULT_HOURS,
  maxRedemptions = 1,
  note = '',
  adminPermissions = null
}) {
  if (![PASS_TYPE_MASTER, PASS_TYPE_ADMIN].includes(passType)) {
    throw Object.assign(new Error('Pass type must be master or admin.'), { statusCode: 400 });
  }
  // 0 explicitly means "never expires"; an omitted/invalid value keeps the
  // 30-day default so a pass can never be created with no lifetime by accident.
  const neverExpires = expiresInHours === 0 || expiresInHours === '0';
  const hours = Number(expiresInHours);
  const ttlHours = Number.isFinite(hours) && hours > 0 ? Math.min(hours, 24 * 365 * 5) : CODE_TTL_DEFAULT_HOURS;
  const limit = Math.round(Number(maxRedemptions));
  const maxUses = Number.isFinite(limit) ? Math.max(1, Math.min(limit, 1000)) : 1;

  const permissions = passType === PASS_TYPE_ADMIN
    ? sanitizeAdminPermissions(adminPermissions === null ? DEFAULT_ADMIN_PASS_PERMISSIONS : adminPermissions)
    : [];

  const expiresAt = neverExpires ? null : new Date(Date.now() + ttlHours * 60 * 60 * 1000).toISOString();

  // 6 digits is a small space, so retry until the code is unique.
  let code = '';
  let passNumber = '';
  let info = null;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    code = generatePassCode(passType);
    if (db.prepare('SELECT 1 FROM access_passes WHERE code_hash = ?').get(hashPassCode(code))) {
      continue;
    }
    passNumber = `PASS-${base32Code(6)}`;
    try {
      info = db.prepare(`
        INSERT INTO access_passes
          (pass_number, code_hash, code_prefix, pass_type, admin_permissions_json,
           max_redemptions, redeemed_count, expires_at, note, created_by_user_id)
        VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
      `).run(
        passNumber,
        hashPassCode(code),
        code,
        passType,
        JSON.stringify(permissions),
        maxUses,
        expiresAt,
        String(note || '').slice(0, 200),
        createdByUserId
      );
      break;
    } catch (err) {
      if (!String(err.message || '').includes('UNIQUE')) throw err;
    }
  }
  if (!info) {
    throw Object.assign(new Error('Could not generate a unique pass code. Try again.'), { statusCode: 503 });
  }

  return {
    id: Number(info.lastInsertRowid),
    pass_number: passNumber,
    pass_type: passType,
    code,
    code_prefix: code,
    max_redemptions: maxUses,
    redeemed_count: 0,
    expires_at: expiresAt,
    admin_permissions: permissions,
    status: 'active'
  };
}

function roleForPass(passType) {
  return passType === PASS_TYPE_ADMIN ? 'admin' : 'master';
}

/**
 * Atomically redeems a pass code for a user.
 * Returns { status, code, message, ... }. `status` is an HTTP-ish code so the
 * route can answer precisely without leaking whether a hash merely mistyped.
 */
export function redeemAccessPass(db, { rawCode, user, ipHash = '', source = 'settings' }) {
  const normalized = normalizePassCode(rawCode);
  if (!isValidPassCodeFormat(normalized)) {
    return { status: 400, code: 'PASS_INVALID', message: 'Enter the 6-digit Special Access Pass code.' };
  }
  const codeHash = hashPassCode(normalized);

  db.exec('BEGIN IMMEDIATE');
  try {
    const pass = db.prepare('SELECT * FROM access_passes WHERE code_hash = ?').get(codeHash);
    if (!pass) {
      db.exec('ROLLBACK');
      return { status: 400, code: 'PASS_INVALID', message: 'This pass code is not valid.' };
    }
    if (pass.revoked) {
      db.exec('ROLLBACK');
      return { status: 410, code: 'PASS_REVOKED', message: 'This pass has been revoked.' };
    }
    if (pass.expires_at && Date.parse(pass.expires_at) <= Date.now()) {
      db.exec('ROLLBACK');
      return { status: 410, code: 'PASS_EXPIRED', message: 'This pass has expired.' };
    }
    if (Number(pass.redeemed_count) >= Number(pass.max_redemptions)) {
      db.exec('ROLLBACK');
      return { status: 409, code: 'PASS_EXHAUSTED', message: 'This pass has already been used the maximum number of times.' };
    }

    const already = db.prepare('SELECT id FROM access_pass_redemptions WHERE pass_id = ? AND user_id = ?')
      .get(pass.id, user.id);
    if (already) {
      db.exec('ROLLBACK');
      return { status: 409, code: 'PASS_ALREADY_REDEEMED', message: 'You have already redeemed this pass.' };
    }

    const grantedRole = roleForPass(pass.pass_type);
    if (pass.pass_type === PASS_TYPE_ADMIN && user.role === 'admin') {
      db.exec('ROLLBACK');
      return { status: 409, code: 'PASS_NOT_APPLICABLE', message: 'This account already has administrative access.' };
    }
    if (pass.pass_type === PASS_TYPE_MASTER && user.role === 'admin') {
      db.exec('ROLLBACK');
      return { status: 409, code: 'PASS_NOT_APPLICABLE', message: 'Administrator accounts already include Story Master access.' };
    }
    if (pass.pass_type === PASS_TYPE_MASTER && user.role === 'master' && user.master_pass_granted_at) {
      db.exec('ROLLBACK');
      return { status: 409, code: 'PASS_NOT_APPLICABLE', message: 'This account already has a Story Master pass.' };
    }

    // Conditional consume: the guard is what makes a concurrent double
    // redemption fail even if two requests read the same row.
    const consumed = db.prepare(`
      UPDATE access_passes
      SET redeemed_count = redeemed_count + 1
      WHERE id = ?
        AND revoked = 0
        AND redeemed_count < max_redemptions
        AND (expires_at IS NULL OR datetime(expires_at) > datetime('now'))
    `).run(pass.id);

    if (consumed.changes !== 1) {
      db.exec('ROLLBACK');
      return { status: 409, code: 'PASS_EXHAUSTED', message: 'This pass is no longer available.' };
    }

    const previousRole = user.role;
    const permissions = pass.pass_type === PASS_TYPE_ADMIN
      ? sanitizeAdminPermissions(JSON.parse(pass.admin_permissions_json || '[]'))
      : [];

    if (pass.pass_type === PASS_TYPE_ADMIN) {
      db.prepare(`
        UPDATE users
        SET role = 'admin', admin_tier = 'delegated', admin_permissions_json = ?
        WHERE id = ?
      `).run(JSON.stringify(permissions), user.id);
    } else {
      db.prepare(`
        UPDATE users
        SET role = 'master', master_pass_granted_at = datetime('now')
        WHERE id = ?
      `).run(user.id);
    }

    db.prepare(`
      INSERT INTO access_pass_redemptions
        (pass_id, user_id, pass_type, previous_role, granted_role, ip_hash)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(pass.id, user.id, pass.pass_type, previousRole, grantedRole, String(ipHash || '').slice(0, 64));

    db.exec('COMMIT');

    return {
      status: 200,
      code: 'PASS_REDEEMED',
      message: pass.pass_type === PASS_TYPE_ADMIN
        ? 'Admin Pass redeemed. Administrative access is limited to the permissions assigned to this pass.'
        : 'Master Pass redeemed. Full access is unlocked: make stories and join any room.',
      pass: mapPassRow({ ...pass, redeemed_count: Number(pass.redeemed_count) + 1 }),
      pass_type: pass.pass_type,
      granted_role: grantedRole,
      previous_role: previousRole,
      admin_permissions: permissions,
      source
    };
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // The transaction is already gone; the original error is what matters.
    }
    throw err;
  }
}

/** Validation for the signup screen: proves a code is live without consuming it. */
export function inspectAccessPass(db, rawCode) {
  const normalized = normalizePassCode(rawCode);
  if (!isValidPassCodeFormat(normalized)) {
    return { valid: false, code: 'PASS_INVALID', message: 'Enter the 6-digit Special Access Pass code.' };
  }
  const pass = db.prepare('SELECT * FROM access_passes WHERE code_hash = ?').get(hashPassCode(normalized));
  if (!pass) return { valid: false, code: 'PASS_INVALID', message: 'This pass code is not valid.' };
  if (pass.revoked) return { valid: false, code: 'PASS_REVOKED', message: 'This pass has been revoked.' };
  if (pass.expires_at && Date.parse(pass.expires_at) <= Date.now()) {
    return { valid: false, code: 'PASS_EXPIRED', message: 'This pass has expired.' };
  }
  if (Number(pass.redeemed_count) >= Number(pass.max_redemptions)) {
    return { valid: false, code: 'PASS_EXHAUSTED', message: 'This pass has already been used.' };
  }
  return {
    valid: true,
    pass_type: pass.pass_type,
    label: pass.pass_type === PASS_TYPE_ADMIN ? 'Admin Pass' : 'Master Pass',
    expires_at: pass.expires_at
  };
}

/** Revokes role + permissions and invalidates every existing session token. */
export function revokeUserRole(db, { userId, reason = 'Role revoked by Root Admin', actorUserId = null }) {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!user) return { status: 404, error: 'User not found.' };
  if (user.role === 'participant') {
    return { status: 409, error: 'Account has no elevated role to revoke.' };
  }
  if (actorUserId && actorUserId === userId) {
    return { status: 400, error: 'You cannot revoke your own elevated role.' };
  }
  if (user.role === 'admin' && user.admin_tier === 'root') {
    const roots = db.prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin' AND admin_tier = 'root' AND account_status = 'active'")
      .get().cnt;
    if (roots <= 1) {
      return { status: 409, error: 'At least one active Root Admin must remain.' };
    }
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`
      UPDATE users
      SET role = 'participant', admin_tier = '', admin_permissions_json = '[]',
          master_pass_granted_at = NULL, session_version = session_version + 1
      WHERE id = ?
    `).run(userId);
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  }

  return {
    status: 200,
    previous_role: user.role,
    previous_tier: user.admin_tier,
    reason
  };
}
