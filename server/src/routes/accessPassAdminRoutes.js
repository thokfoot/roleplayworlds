/**
 * Special Access Pass Manager (Admin panel).
 *
 * - Root Admins can mint both Master and Admin passes.
 * - A delegated Admin whose pass includes `passes.master` can mint Master
 *   passes only. Master users have no route here at all, and nobody can grant
 *   Admin through a Master Pass.
 * - The plaintext code is returned once, on creation. Every later read shows
 *   only the prefix.
 */
import express from 'express';
import {
  PASS_TYPE_ADMIN,
  PASS_TYPE_MASTER,
  createAccessPass,
  isRootAdmin,
  mapPassRow,
  revokeUserRole,
  sanitizeAdminPermissions,
  ADMIN_PERMISSIONS
} from '../accessPasses.js';
import { logAdminAudit, logSecurityAudit } from '../db.js';

export function createAccessPassAdminRoutes(db, {
  requireAuth,
  requireRole,
  requireAdminPermission,
  requireRootAdmin
}) {
  const router = express.Router();
  router.use(requireAuth, requireRole('admin'));

  const viewGuard = requireAdminPermission('passes.view');

  function listPasses(actor) {
    // A pass stays under the admin who made it. Root Admin sees every pass.
    const all = isRootAdmin(actor);
    return db.prepare(`
      SELECT p.*, u.username AS created_by_username
      FROM access_passes p
      LEFT JOIN users u ON u.id = p.created_by_user_id
      ${all ? '' : 'WHERE p.created_by_user_id = ?'}
      ORDER BY p.id DESC
      LIMIT 200
    `).all(...(all ? [] : [actor.id])).map((row) => {
      const mapped = mapPassRow(row);
      mapped.redemptions = db.prepare(`
        SELECT r.id, r.user_id, r.previous_role, r.granted_role, r.redeemed_at, u.username
        FROM access_pass_redemptions r
        LEFT JOIN users u ON u.id = r.user_id
        WHERE r.pass_id = ?
        ORDER BY r.id DESC
      `).all(row.id);
      return mapped;
    });
  }

  router.get('/', viewGuard, (req, res) => {
    return res.json({
      passes: listPasses(req.user),
      available_permissions: ADMIN_PERMISSIONS,
      can_issue_admin_pass: isRootAdmin(req.user),
      actor: {
        id: req.user.id,
        username: req.user.username,
        admin_tier: req.user.admin_tier,
        is_root_admin: isRootAdmin(req.user)
      }
    });
  });

  router.post('/', viewGuard, (req, res) => {
    const passType = String(req.body?.pass_type || '').trim().toLowerCase();
    if (![PASS_TYPE_MASTER, PASS_TYPE_ADMIN].includes(passType)) {
      return res.status(400).json({ error: 'Choose a Master or Admin pass type.' });
    }
    if (passType === PASS_TYPE_ADMIN) {
      // Root-only: a pass must never be able to manufacture another issuer.
      if (!isRootAdmin(req.user)) {
        return res.status(403).json({
          error: 'Only a Root Admin can issue an Admin Pass.',
          code: 'ROOT_ADMIN_REQUIRED'
        });
      }
    } else if (!isRootAdmin(req.user) && !requireAdminPermission) {
      return res.status(403).json({ error: 'Forbidden: insufficient permissions' });
    }

    const expiresInHours = req.body?.expires_in_hours;
    const maxRedemptions = req.body?.max_redemptions;
    const note = String(req.body?.note || '').trim().slice(0, 200);
    const permissions = passType === PASS_TYPE_ADMIN
      ? sanitizeAdminPermissions(req.body?.admin_permissions)
      : [];

    let created;
    try {
      created = createAccessPass(db, {
        passType,
        createdByUserId: req.user.id,
        expiresInHours: expiresInHours === undefined || expiresInHours === null || expiresInHours === ''
          ? undefined
          : Number(expiresInHours),
        maxRedemptions: maxRedemptions === undefined || maxRedemptions === null || maxRedemptions === ''
          ? 1
          : Number(maxRedemptions),
        note,
        adminPermissions: passType === PASS_TYPE_ADMIN ? permissions : []
      });
    } catch (err) {
      return res.status(err.statusCode || 400).json({ error: err.message });
    }

    logAdminAudit(db, {
      moderatorId: req.user.id,
      eventType: 'access_pass_created',
      oldValue: '',
      newValue: `${created.pass_number}:${created.pass_type}:${created.code_prefix} (${created.max_redemptions}x)`,
      reason: note || `Issued ${created.pass_type === PASS_TYPE_ADMIN ? 'Admin' : 'Master'} pass`
    });
    logSecurityAudit(db, {
      actorUserId: req.user.id,
      scope: 'access_pass',
      action: 'pass_created',
      target: `pass#${created.id}`,
      reason: `${created.pass_type} pass created (${created.max_redemptions} max, expires ${created.expires_at})`
    });

    // `code` is the only time the plaintext exists outside the requester's
    // screen; only its hash is stored.
    return res.status(201).json({ ok: true, pass: created, plaintext_code: created.code });
  });

  router.post('/:id/revoke', viewGuard, (req, res) => {
    const id = Number(req.params.id);
    const pass = db.prepare('SELECT * FROM access_passes WHERE id = ?').get(id);
    if (!pass) return res.status(404).json({ error: 'Pass not found.' });
    if (pass.revoked) return res.status(409).json({ error: 'This pass is already revoked.' });
    if (pass.pass_type === PASS_TYPE_ADMIN && !isRootAdmin(req.user)) {
      return res.status(403).json({
        error: 'Only a Root Admin can revoke an Admin Pass.',
        code: 'ROOT_ADMIN_REQUIRED'
      });
    }
    if (!isRootAdmin(req.user) && Number(pass.created_by_user_id) !== Number(req.user.id)) {
      return res.status(403).json({ error: 'Only the admin who made this pass can revoke it.' });
    }

    const reason = String(req.body?.reason || 'Revoked from the Special Access Pass Manager').trim().slice(0, 200);
    db.prepare("UPDATE access_passes SET revoked = 1, revoked_at = datetime('now') WHERE id = ? AND revoked = 0")
      .run(id);

    // Revoking a pass also takes back the access it already gave.
    const redemptions = db.prepare('SELECT * FROM access_pass_redemptions WHERE pass_id = ?').all(id);
    for (const redemption of redemptions) {
      const holder = db.prepare('SELECT * FROM users WHERE id = ?').get(redemption.user_id);
      if (!holder) continue;
      const stillHasRole = (redemption.granted_role === 'master' && holder.role === 'master')
        || (redemption.granted_role === 'admin' && holder.role === 'admin' && holder.admin_tier === 'delegated');
      if (!stillHasRole) continue;
      const result = revokeUserRole(db, { userId: holder.id, reason, actorUserId: req.user.id });
      if (result.status !== 200) continue;
      logAdminAudit(db, {
        moderatorId: req.user.id,
        eventType: 'user_role_revoked',
        oldValue: `${holder.username}:${result.previous_role}`,
        newValue: `${holder.username}:participant`,
        reason
      });
      logSecurityAudit(db, {
        actorUserId: req.user.id,
        scope: 'access_pass',
        action: 'role_revoked',
        target: `user#${holder.id}`,
        reason: `Pass ${pass.pass_number} revoked: ${reason}`.slice(0, 500)
      });
    }

    logAdminAudit(db, {
      moderatorId: req.user.id,
      eventType: 'access_pass_revoked',
      oldValue: `${pass.pass_number}:${pass.pass_type}:${pass.code_prefix}`,
      newValue: 'revoked',
      reason
    });
    return res.json({
      ok: true,
      pass: mapPassRow(db.prepare('SELECT * FROM access_passes WHERE id = ?').get(id)),
      revoked_users: redemptions.length
    });
  });

  router.get('/audit', viewGuard, (req, res) => {
    const creations = db.prepare(`
      SELECT p.id, p.pass_number, p.pass_type, p.code_prefix, p.max_redemptions,
             p.redeemed_count, p.expires_at, p.revoked, p.revoked_at, p.created_at,
             p.note, u.username AS created_by_username
      FROM access_passes p
      LEFT JOIN users u ON u.id = p.created_by_user_id
      ORDER BY p.id DESC LIMIT 200
    `).all();
    const redemptions = db.prepare(`
      SELECT r.id, r.pass_id, r.user_id, r.pass_type, r.previous_role, r.granted_role,
             r.redeemed_at, p.pass_number, p.code_prefix,
             u.username, u.display_name, u.role AS current_role, u.admin_tier
      FROM access_pass_redemptions r
      JOIN access_passes p ON p.id = r.pass_id
      LEFT JOIN users u ON u.id = r.user_id
      ORDER BY r.id DESC LIMIT 200
    `).all();
    const revokedRoles = db.prepare(`
      SELECT l.id, l.actor_user_id, l.action, l.target, l.reason, l.created_at,
             a.username AS actor_username
      FROM security_audit_logs l
      LEFT JOIN users a ON a.id = l.actor_user_id
      WHERE l.scope = 'access_pass' AND l.action IN ('role_revoked', 'pass_created', 'pass_redeemed')
      ORDER BY l.id DESC LIMIT 200
    `).all();
    return res.json({ creations, redemptions, security_log: revokedRoles });
  });

  // Elevated-role revocation invalidates every existing session token for the
  // account (session_version bump) and is written to both audit trails.
  router.post('/users/:userId/revoke-role', requireRootAdmin, (req, res) => {
    const userId = Number(req.params.userId);
    const reason = String(req.body?.reason || 'Elevated role revoked by Root Admin').trim().slice(0, 200);
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!target) return res.status(404).json({ error: 'User not found.' });

    const result = revokeUserRole(db, { userId, reason, actorUserId: req.user.id });
    if (result.status !== 200) {
      return res.status(result.status).json({ error: result.error });
    }

    logAdminAudit(db, {
      moderatorId: req.user.id,
      eventType: 'user_role_revoked',
      oldValue: `${target.username}:${result.previous_role}${result.previous_tier ? `/${result.previous_tier}` : ''}`,
      newValue: `${target.username}:participant`,
      reason
    });
    logSecurityAudit(db, {
      actorUserId: req.user.id,
      scope: 'access_pass',
      action: 'role_revoked',
      target: `user#${userId}`,
      reason
    });

    return res.json({
      ok: true,
      user: { id: userId, username: target.username, role: 'participant', admin_tier: '' },
      revoked_role: result.previous_role,
      sessions_revoked: true
    });
  });

  return router;
}
