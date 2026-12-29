import express from 'express';
import { logSecurityAudit } from '../db.js';
import { createRateLimiter, getClientIp } from '../rateLimit.js';
import { INTERESTS, SUPPORTED_LANGUAGES } from '../taxonomy.js';
import { getNotificationPrefs, sanitizeNotificationPatch } from '../notificationPrefs.js';
import { alertTimeLabel, notifyAdmin } from '../adminAlerts.js';
import { trialBalance, trialTransactions } from '../trialWallet.js';

const TEXT_SCALES = new Set(['normal', 'large', 'xlarge']);
const PROFILE_VISIBILITIES = new Set(['public', 'members', 'private']);
const AGE_VISIBILITIES = new Set(['hidden', 'band']);
const PRIMARY_MODES = new Set(['audience', 'owner', 'both']);
const INTEREST_KEYS = new Set(INTERESTS);
const DELETION_GRACE_DAYS = 14;

function clean(value, maxLength) {
  return String(value ?? '').trim().slice(0, maxLength);
}

function getPreferences(db, userId) {
  const row = db.prepare('SELECT * FROM user_preferences WHERE user_id = ?').get(userId);
  return {
    interface_language: row?.interface_language || '',
    primary_mode: row?.primary_mode || 'audience',
    community_language: row?.community_language || '',
    profile_visibility: row?.profile_visibility || 'public',
    age_visibility: row?.age_visibility || 'hidden',
    text_scale: row?.text_scale || 'normal',
    notifications: getNotificationPrefs(db, userId),
    dm_policy: 'disabled',
    updated_at: row?.updated_at || null
  };
}

function getDeletionRequest(db, userId) {
  return db.prepare(`
    SELECT id, status, requested_at, scheduled_for, completed_at
    FROM account_deletion_requests
    WHERE user_id = ? AND status = 'scheduled'
    ORDER BY id DESC LIMIT 1
  `).get(userId) || null;
}

export function createMeRoutes(db, { requireAuth }) {
  const router = express.Router();
  router.use(requireAuth);

  const deletionLimiter = createRateLimiter({
    db,
    windowMs: 60 * 60 * 1000,
    max: 5,
    keyGenerator: (req) => `account:delete:${req.user?.id || getClientIp(req)}`,
    message: 'Too many account deletion attempts. Please wait before trying again.'
  });

  router.get('/preferences', (req, res) => {
    const interests = db.prepare('SELECT interest_key FROM user_interests WHERE user_id = ? ORDER BY interest_key ASC')
      .all(req.user.id).map((row) => row.interest_key);
    return res.json({
      preferences: getPreferences(db, req.user.id),
      interests,
      available_interests: INTERESTS,
      available_languages: SUPPORTED_LANGUAGES,
      deletion_request: getDeletionRequest(db, req.user.id)
    });
  });

  router.patch('/preferences', (req, res) => {
    const current = getPreferences(db, req.user.id);
    const next = { ...current };

    let notificationPatch = undefined;
    if (req.body.notifications !== undefined) {
      const parsed = sanitizeNotificationPatch(req.body.notifications);
      if (parsed.error) return res.status(400).json({ error: parsed.error });
      notificationPatch = parsed.values;
    }
    const notifications = { ...current.notifications, ...(notificationPatch || {}) };

    if (req.body.interface_language !== undefined) {
      const value = clean(req.body.interface_language, 12);
      if (value && !SUPPORTED_LANGUAGES.includes(value)) {
        return res.status(400).json({ error: 'Choose a supported interface language.' });
      }
      next.interface_language = value;
    }
    if (req.body.community_language !== undefined) {
      const value = clean(req.body.community_language, 12);
      if (value && !SUPPORTED_LANGUAGES.includes(value)) {
        return res.status(400).json({ error: 'Choose a supported community language.' });
      }
      next.community_language = value;
    }
    if (req.body.primary_mode !== undefined) {
      const value = clean(req.body.primary_mode, 12).toLowerCase();
      if (!PRIMARY_MODES.has(value)) {
        return res.status(400).json({ error: 'Primary mode must be audience, owner or both.' });
      }
      next.primary_mode = value;
    }
    if (req.body.profile_visibility !== undefined) {
      const value = clean(req.body.profile_visibility, 12).toLowerCase();
      if (!PROFILE_VISIBILITIES.has(value)) {
        return res.status(400).json({ error: 'Profile visibility must be public, members or private.' });
      }
      next.profile_visibility = value;
    }
    if (req.body.age_visibility !== undefined) {
      const value = clean(req.body.age_visibility, 12).toLowerCase();
      if (!AGE_VISIBILITIES.has(value)) {
        return res.status(400).json({ error: 'Age visibility must be hidden or band.' });
      }
      next.age_visibility = value;
    }
    if (req.body.text_scale !== undefined) {
      const value = clean(req.body.text_scale, 12).toLowerCase();
      if (!TEXT_SCALES.has(value)) {
        return res.status(400).json({ error: 'Text size must be normal, large or xlarge.' });
      }
      next.text_scale = value;
    }

    // First-time setup is finished for this account, not only for this browser.
    if (req.body.onboarded === true) {
      db.prepare("UPDATE users SET onboarded_at = COALESCE(onboarded_at, datetime('now')) WHERE id = ?")
        .run(req.user.id);
    }

    db.prepare(`
      INSERT INTO user_preferences
        (user_id, interface_language, primary_mode, community_language, profile_visibility, age_visibility, text_scale, notification_prefs_json, dm_policy, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'disabled', datetime('now'))
      ON CONFLICT(user_id) DO UPDATE SET
        interface_language = excluded.interface_language,
        primary_mode = excluded.primary_mode,
        community_language = excluded.community_language,
        profile_visibility = excluded.profile_visibility,
        age_visibility = excluded.age_visibility,
        text_scale = excluded.text_scale,
        notification_prefs_json = excluded.notification_prefs_json,
        updated_at = datetime('now')
    `).run(
      req.user.id,
      next.interface_language,
      next.primary_mode,
      next.community_language,
      next.profile_visibility,
      next.age_visibility,
      next.text_scale,
      JSON.stringify(notifications)
    );

    return res.json({ preferences: getPreferences(db, req.user.id) });
  });

  router.get('/following', (req, res) => {
    const rows = db.prepare(`
      SELECT h.id, h.username, h.display_name, h.avatar_url, f.created_at,
        (SELECT COUNT(*) FROM communities c WHERE c.host_user_id = h.id AND c.status = 'active') AS community_count
      FROM community_host_follows f
      JOIN users h ON h.id = f.host_user_id
      WHERE f.follower_user_id = ?
      ORDER BY f.created_at DESC, h.id DESC
      LIMIT 100
    `).all(req.user.id);
    return res.json({
      hosts: rows.map((row) => ({ ...row, community_count: Number(row.community_count) }))
    });
  });

  router.delete('/following/:hostId', (req, res) => {
    const hostId = Number(req.params.hostId);
    if (!Number.isSafeInteger(hostId) || hostId < 1) {
      return res.status(400).json({ error: 'Invalid host.' });
    }
    db.prepare('DELETE FROM community_host_follows WHERE follower_user_id = ? AND host_user_id = ?')
      .run(req.user.id, hostId);
    return res.json({ ok: true });
  });

  router.get('/interests', (req, res) => {
    const interests = db.prepare('SELECT interest_key FROM user_interests WHERE user_id = ? ORDER BY interest_key ASC')
      .all(req.user.id).map((row) => row.interest_key);
    return res.json({ interests, available_interests: INTERESTS });
  });

  router.put('/interests', (req, res) => {
    const raw = Array.isArray(req.body.interests) ? req.body.interests : [];
    const unique = [...new Set(raw.map((value) => clean(value, 30).toLowerCase()).filter(Boolean))];
    if (unique.length > 12) return res.status(400).json({ error: 'Choose at most 12 interests.' });
    const unknown = unique.filter((key) => !INTEREST_KEYS.has(key));
    if (unknown.length) return res.status(400).json({ error: `Unknown interest: ${unknown[0]}` });

    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('DELETE FROM user_interests WHERE user_id = ?').run(req.user.id);
      const insert = db.prepare('INSERT INTO user_interests (user_id, interest_key) VALUES (?, ?)');
      for (const key of unique) insert.run(req.user.id, key);
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback failure
      }
      throw err;
    }

    return res.json({ interests: unique });
  });

  router.get('/invitations', (req, res) => {
    const rows = db.prepare(`
      SELECT c.id, c.slug, c.name, c.description, c.visibility, m.joined_at,
             u.display_name AS host_name, u.username AS host_username, u.avatar_url AS host_avatar
      FROM community_members m
      JOIN communities c ON c.id = m.community_id
      LEFT JOIN users u ON u.id = c.host_user_id
      WHERE m.user_id = ? AND m.status = 'invited' AND c.status = 'active'
      ORDER BY m.id DESC
    `).all(req.user.id);
    return res.json({ invitations: rows });
  });

  router.post('/invitations/:communityId/accept', (req, res) => {
    const community = db.prepare('SELECT * FROM communities WHERE id = ?').get(Number(req.params.communityId));
    if (!community) return res.status(404).json({ error: 'Community not found.' });
    const membership = db.prepare("SELECT * FROM community_members WHERE community_id = ? AND user_id = ? AND status = 'invited'")
      .get(community.id, req.user.id);
    if (!membership) return res.status(404).json({ error: 'Invitation not found.' });
    const count = db.prepare("SELECT COUNT(*) AS cnt FROM community_members WHERE community_id = ? AND status = 'active'")
      .get(community.id).cnt;
    if (count >= community.max_participants) return res.status(409).json({ error: 'This community is full.' });
    db.prepare("UPDATE community_members SET status = 'active', joined_at = datetime('now') WHERE id = ?")
      .run(membership.id);
    db.prepare('INSERT INTO notifications (user_id, kind, title, body) VALUES (?, ?, ?, ?)')
      .run(community.host_user_id, 'community_invite_accepted', 'Invitation accepted',
        `${req.user.display_name} joined "${community.name}".`);
    logSecurityAudit(db, {
      actorUserId: req.user.id,
      scope: 'community',
      action: 'invite_accepted',
      target: `community#${community.id}`,
      reason: community.name
    });
    return res.json({ ok: true });
  });

  router.post('/invitations/:communityId/decline', (req, res) => {
    const membership = db.prepare("SELECT * FROM community_members WHERE community_id = ? AND user_id = ? AND status = 'invited'")
      .get(Number(req.params.communityId), req.user.id);
    if (!membership) return res.status(404).json({ error: 'Invitation not found.' });
    db.prepare("UPDATE community_members SET status = 'removed' WHERE id = ?").run(membership.id);
    return res.json({ ok: true });
  });

  // Profile overview: wallet summary and the stories this user has hosted,
  // split into completed and incomplete with their details.
  router.get('/profile-overview', (req, res) => {
    const wallet = db.prepare('SELECT balance_inr FROM wallets WHERE user_id = ?').get(req.user.id);
    const transactions = db.prepare(`
      SELECT id, kind, amount_inr, balance_after_inr, status, note, ref, created_at
      FROM wallet_transactions WHERE user_id = ? ORDER BY id DESC LIMIT 25
    `).all(req.user.id);
    const payouts = db.prepare(`
      SELECT id, amount_inr, status, note, created_at, paid_at
      FROM payout_requests WHERE master_user_id = ? ORDER BY id DESC LIMIT 25
    `).all(req.user.id);
    // Hosted stories follow the same From / To date filter as ended chats.
    // The client sends local dates, so the filter runs here on the full list.
    const datePattern = /^\d{4}-\d{2}-\d{2}$/;
    const from = datePattern.test(String(req.query.from || '')) ? String(req.query.from) : '';
    const to = datePattern.test(String(req.query.to || '')) ? String(req.query.to) : '';
    const clauses = ['r.master_user_id = ?'];
    const params = [req.user.id];
    if (from) {
      clauses.push('date(COALESCE(r.ended_at, r.started_at)) >= date(?)');
      params.push(from);
    }
    if (to) {
      clauses.push('date(COALESCE(r.ended_at, r.started_at)) <= date(?)');
      params.push(to);
    }
    const rooms = db.prepare(`
      SELECT r.id, r.code, r.title, r.status, r.started_at, r.ends_at, r.ended_at,
             r.cast_price_inr, r.spectator_price_inr,
             (SELECT COUNT(*) FROM room_messages m WHERE m.room_id = r.id) AS message_count,
             (SELECT COUNT(*) FROM room_seats s WHERE s.room_id = r.id AND s.user_id IS NOT NULL) AS player_count
      FROM rooms r
      WHERE ${clauses.join(' AND ')}
      ORDER BY r.started_at DESC
      LIMIT 100
    `).all(...params);
    const completed = rooms.filter((room) => room.status === 'ended');
    const incomplete = rooms.filter((room) => room.status !== 'ended');
    return res.json({
      wallet: {
        balance_inr: Number(wallet?.balance_inr || 0),
        transactions,
        payouts,
        auto_withdraw_min_inr: 100,
        commission_percent: 5
      },
      trial: {
        virtual: true,
        balance_inr: trialBalance(db, req.user.id),
        transactions: trialTransactions(db, req.user.id, 25)
      },
      hosted: {
        total: rooms.length,
        completed_count: completed.length,
        incomplete_count: incomplete.length,
        completed,
        incomplete
      }
    });
  });

  router.get('/communities', (req, res) => {
    const rows = db.prepare(`
      SELECT c.*, m.role AS membership_role, m.status AS membership_status
      FROM community_members m
      JOIN communities c ON c.id = m.community_id
      WHERE m.user_id = ? AND m.status IN ('active','pending','invited')
        AND c.status = 'active'
      ORDER BY m.id DESC
      LIMIT 50
    `).all(req.user.id);
    return res.json({
      communities: rows.map((row) => ({
        id: row.id,
        slug: row.slug,
        name: row.name,
        description: row.description,
        category_slug: row.category_slug,
        language_code: row.language_code || '',
        visibility: row.visibility,
        membership_role: row.membership_role,
        membership_status: row.membership_status
      }))
    });
  });

  router.get('/account/export', (req, res) => {
    const user = db.prepare(`
      SELECT id, username, display_name, avatar_url, bio, role, created_at
      FROM users WHERE id = ?
    `).get(req.user.id);
    const characters = db.prepare('SELECT id, name, bio, personality, badges_json, episodes_played, created_at FROM characters WHERE user_id = ?')
      .all(req.user.id);
    const interests = db.prepare('SELECT interest_key FROM user_interests WHERE user_id = ?').all(req.user.id)
      .map((row) => row.interest_key);
    const memberships = db.prepare(`
      SELECT c.id, c.name, m.role, m.status, m.joined_at
      FROM community_members m JOIN communities c ON c.id = m.community_id
      WHERE m.user_id = ?
    `).all(req.user.id);
    const reports = db.prepare(`
      SELECT report_number, report_category, status, created_at
      FROM reports WHERE reporter_user_id = ?
      ORDER BY id DESC LIMIT 100
    `).all(req.user.id);
    const followedHosts = db.prepare(`
      SELECT h.id, h.username, h.display_name, f.created_at
      FROM community_host_follows f
      JOIN users h ON h.id = f.host_user_id
      WHERE f.follower_user_id = ?
      ORDER BY f.created_at DESC
    `).all(req.user.id);

    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', `attachment; filename="roleplay-worlds-export-${req.user.id}.json"`);
    return res.json({
      exported_at: new Date().toISOString(),
      account: user || null,
      preferences: getPreferences(db, req.user.id),
      notifications: getNotificationPrefs(db, req.user.id),
      interests,
      followed_hosts: followedHosts,
      characters,
      community_memberships: memberships,
      reports_submitted: reports
    });
  });

  router.post('/account/delete', deletionLimiter, (req, res) => {
    if (req.user.role === 'admin') {
      return res.status(403).json({ error: 'Admin accounts cannot be self-deleted. Transfer the role first.' });
    }
    const existing = getDeletionRequest(db, req.user.id);
    if (existing) {
      return res.status(409).json({ error: 'Account deletion is already scheduled.', deletion_request: existing });
    }
    if (String(req.body.confirm || '') !== 'DELETE') {
      return res.status(400).json({ error: 'Type DELETE to confirm account deletion.' });
    }

    const scheduledFor = new Date(Date.now() + DELETION_GRACE_DAYS * 24 * 60 * 60 * 1000).toISOString();
    const info = db.prepare(`
      INSERT INTO account_deletion_requests (user_id, status, scheduled_for)
      VALUES (?, 'scheduled', ?)
    `).run(req.user.id, scheduledFor);

    logSecurityAudit(db, {
      actorUserId: req.user.id,
      scope: 'account',
      action: 'deletion_scheduled',
      target: `user#${req.user.id}`,
      reason: `Grace period until ${scheduledFor}`
    });

    notifyAdmin('Account deletion requested', [
      `Username: ${req.user.username}`,
      `User id: ${req.user.id}`,
      `Deletes on: ${scheduledFor}`,
      `Time: ${alertTimeLabel()}`
    ], { panelPath: '/admin', tag: 'Account' });

    return res.status(201).json({
      ok: true,
      deletion_request: db.prepare('SELECT id, status, requested_at, scheduled_for, completed_at FROM account_deletion_requests WHERE id = ?')
        .get(info.lastInsertRowid),
      grace_days: DELETION_GRACE_DAYS
    });
  });

  router.post('/account/delete/cancel', (req, res) => {
    const existing = getDeletionRequest(db, req.user.id);
    if (!existing) return res.status(404).json({ error: 'No scheduled deletion to cancel.' });
    db.prepare("UPDATE account_deletion_requests SET status = 'cancelled' WHERE id = ?").run(existing.id);
    logSecurityAudit(db, {
      actorUserId: req.user.id,
      scope: 'account',
      action: 'deletion_cancelled',
      target: `user#${req.user.id}`,
      reason: 'User cancelled the deletion request'
    });
    return res.json({ ok: true });
  });

  // Release cast seats held by this user on live rooms. Called when the user
  // signs out, so the next sign-in does not find an old seat still reserved.
  router.post('/leave-seats', (req, res) => {
    try {
      db.prepare(`
        UPDATE room_seats
        SET occupant_type = 'empty', user_id = NULL, character_id = NULL, auto_pilot = 0, reply_enabled = 1,
            character_name_snapshot = '', character_avatar_snapshot = '', joined_at = NULL
        WHERE user_id = ? AND seat_number > 1 AND occupant_type = 'participant'
          AND room_id IN (SELECT id FROM rooms WHERE status = 'live')
      `).run(req.user.id);
    } catch {
      // A missing table or a closed database must not block sign-out.
    }
    return res.json({ ok: true });
  });

  return router;
}
