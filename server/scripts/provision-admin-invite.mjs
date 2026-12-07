// Secure initial Admin provisioning CLI for INVITE_ONLY deployments.
// Usage:
//   npm run admin:invite
//   node scripts/provision-admin-invite.mjs --username owner_admin --phone 9876543210 --hours 1
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { config } from '../src/config.js';
import { createUserWithStarterCharacter, getDb, logAdminAudit } from '../src/db.js';

export function provisionInitialAdminInvite(db, {
  username = 'admin_arya',
  phone = '',
  email = '',
  displayName = 'Platform Owner',
  expiresInHours = 1
} = {}) {
  const cleanUsername = String(username || '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20);
  if (!cleanUsername) {
    throw new Error('Valid admin username is required.');
  }

  let adminUser = db.prepare('SELECT * FROM users WHERE username = ?').get(cleanUsername);
  if (!adminUser) {
    const cleanPhone = String(phone || '').replace(/\D/g, '').slice(-10);
    const cleanEmail = String(email || '').trim().toLowerCase();
    // A Root Admin can be provisioned with an email alone; no phone number is
    // required or invented for a phone-free deployment.
    if (cleanPhone.length !== 10 && !cleanEmail) {
      throw new Error(`Admin "${cleanUsername}" not found. Pass --email <address> (or --phone) to create the initial Root Admin.`);
    }
    const existingAccount = cleanPhone.length === 10
      ? db.prepare('SELECT * FROM users WHERE phone = ?').get(cleanPhone)
      : db.prepare('SELECT * FROM users WHERE lower(email) = ?').get(cleanEmail);
    adminUser = existingAccount || createUserWithStarterCharacter(db, {
      phone: cleanPhone,
      email: cleanEmail,
      username: cleanUsername,
      displayName: displayName || cleanUsername,
      role: 'admin'
    });
  }

  if (adminUser.role !== 'admin') {
    // Operator provisioning always creates a Root Admin; ADMIN_PASS recipients
    // stay 'delegated' with an explicit permission list.
    db.prepare("UPDATE users SET role = 'admin', admin_tier = 'root', admin_permissions_json = '[]', account_status = 'active' WHERE id = ?").run(adminUser.id);
    adminUser = db.prepare('SELECT * FROM users WHERE id = ?').get(adminUser.id);
  }

  const hours = Math.max(1, Math.min(24, Number(expiresInHours || 1)));
  const expiresAt = new Date(Date.now() + hours * 3600 * 1000).toISOString();
  const rawToken = `rwbp_${crypto.randomBytes(16).toString('hex')}`;
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const tokenPrefix = `${rawToken.slice(0, 12)}...`;

  db.prepare(`
    INSERT INTO admin_bypass_tokens (token_hash, token_prefix, label, target_user_id, issued_by_admin_id, max_uses, expires_at)
    VALUES (?, ?, ?, ?, ?, 1, ?)
  `).run(tokenHash, tokenPrefix, 'CLI Admin Bootstrap (1x)', adminUser.id, adminUser.id, expiresAt);

  logAdminAudit(db, {
    moderatorId: adminUser.id,
    eventType: 'admin_bootstrap_invite',
    oldValue: adminUser.username,
    newValue: `${tokenPrefix} (1x, ${hours}h)`,
    reason: 'Initial admin CLI provisioning'
  });

  return {
    adminUsername: adminUser.username,
    tokenPrefix,
    rawToken,
    // Access codes are never embedded in a URL; the operator pastes the code manually.
    loginPath: '/',
    expiresAt
  };
}

function parseCliArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (key.startsWith('--') && i + 1 < argv.length) {
      out[key.slice(2)] = argv[i + 1];
      i += 1;
    }
  }
  return out;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const args = parseCliArgs(process.argv.slice(2));
  const db = getDb(config.dbPath);
  try {
    const res = provisionInitialAdminInvite(db, {
      username: args.username || 'admin_arya',
      phone: args.phone || '',
      email: args.email || '',
      displayName: args['display-name'] || 'Platform Admin',
      expiresInHours: Number(args.hours || 1)
    });
    const baseUrl = config.clientOrigin && config.clientOrigin !== '*'
      ? config.clientOrigin.replace(/\/+$/, '')
      : `http://localhost:${config.port}`;
    console.log(`Initial 1-time Admin invite created for @${res.adminUsername} (${res.tokenPrefix}, expires ${res.expiresAt}).`);
    console.log('');
    console.log('Admin login URL (contains no access code, safe to bookmark):');
    console.log(`  ${baseUrl}${res.loginPath}`);
    console.log('');
    console.log('One-time access code (paste it into the Admin login modal; shown only once):');
    console.log(`  ${res.rawToken}`);
  } finally {
    db.close();
  }
}
