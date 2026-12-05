import crypto from 'node:crypto';
import express from 'express';
import { logSecurityAudit } from '../db.js';
import { createRateLimiter, getClientIp } from '../rateLimit.js';
import { isSupportedLanguage } from '../taxonomy.js';
import { applyWordMasking } from '../wordMasker.js';
import { notificationEnabled } from '../notificationPrefs.js';

const FORMATS = new Set(['discussion', 'qa', 'hangout', 'activity']);
const COMMUNITY_REPORT_CATEGORIES = new Set([
  'suspected_underage',
  'nudity_or_sexual_content',
  'harassment_or_bullying',
  'threats_or_intimidation',
  'fake_profile_or_impersonation',
  'fraud_or_payment_scam',
  'unwanted_sexual_messages',
  'hate_speech',
  'spam',
  'other'
]);

function clean(value, maxLength) {
  return String(value ?? '').trim().slice(0, maxLength);
}

function slugify(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function getMembership(db, communityId, userId) {
  if (!userId) return null;
  return db.prepare('SELECT * FROM community_members WHERE community_id = ? AND user_id = ?')
    .get(communityId, userId) || null;
}

function isActiveMember(member) {
  return Boolean(member && member.status === 'active');
}

function isManager(member) {
  return Boolean(member && member.status === 'active' && (member.role === 'host' || member.role === 'moderator'));
}

function notify(db, userId, kind, title, body) {
  if (!userId) return;
  db.prepare('INSERT INTO notifications (user_id, kind, title, body) VALUES (?, ?, ?, ?)')
    .run(userId, kind, title, body);
}

function memberCount(db, communityId) {
  return db.prepare("SELECT COUNT(*) AS cnt FROM community_members WHERE community_id = ? AND status = 'active'")
    .get(communityId).cnt;
}

function liveSessionCount(db, communityId) {
  return db.prepare("SELECT COUNT(*) AS cnt FROM community_sessions WHERE community_id = ? AND status = 'live'")
    .get(communityId).cnt;
}

function communitySummary(db, row, viewerId) {
  const host = db.prepare('SELECT id, username, display_name, avatar_url FROM users WHERE id = ?').get(row.host_user_id);
  const membership = getMembership(db, row.id, viewerId);
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    category_slug: row.category_slug,
    language_code: row.language_code || '',
    audience: row.audience,
    age_group: row.age_group || 'adults',
    min_age: Number(row.min_age || 18),
    visibility: row.visibility,
    max_participants: row.max_participants,
    status: row.status,
    host: host || null,
    member_count: memberCount(db, row.id),
    live_session_count: liveSessionCount(db, row.id),
    membership_status: membership?.status || null,
    membership_role: membership?.role || null,
    host_followed: viewerId && host
      ? Boolean(db.prepare('SELECT 1 FROM community_host_follows WHERE follower_user_id = ? AND host_user_id = ?').get(viewerId, host.id))
      : false,
    is_member: membership?.status === 'active',
    is_moderator: isManager(membership),
    created_at: row.created_at
  };
}

function sessionSummary(db, row) {
  const host = db.prepare('SELECT id, username, display_name, avatar_url FROM users WHERE id = ?').get(row.host_user_id);
  const messageCount = db.prepare('SELECT COUNT(*) AS cnt FROM community_session_messages WHERE session_id = ?').get(row.id).cnt;
  return {
    id: row.id,
    community_id: row.community_id,
    format: row.format,
    title: row.title,
    description: row.description,
    scheduled_for: row.scheduled_for || null,
    duration_minutes: row.duration_minutes,
    status: row.status,
    started_at: row.started_at || null,
    ended_at: row.ended_at || null,
    host: host || null,
    message_count: messageCount,
    created_at: row.created_at
  };
}

function validateCommunityBody(db, body, { partial = false } = {}) {
  const values = {};
  if (!partial || body.name !== undefined) {
    const name = clean(body.name, 60);
    if (name.length < 3 || name.length > 60) return { error: 'Community name must be 3-60 characters.' };
    values.name = name;
  }
  if (!partial || body.description !== undefined) {
    const description = clean(body.description, 280);
    if (description.length < 10) return { error: 'Add a short description (at least 10 characters).' };
    values.description = description;
  }
  if (!partial || body.category_slug !== undefined) {
    const categorySlug = clean(body.category_slug, 40).toLowerCase();
    const category = db.prepare('SELECT slug FROM community_categories WHERE slug = ? AND is_active = 1').get(categorySlug);
    if (!category) return { error: 'Choose a valid category.' };
    values.category_slug = category.slug;
  }
  if (!partial || body.language_code !== undefined) {
    // An empty language means "any language" and is a valid, explicit choice.
    const language = clean(body.language_code, 12);
    if (language && !isSupportedLanguage(language)) return { error: 'Choose a supported language.' };
    values.language_code = language;
  }
  if (!partial || body.visibility !== undefined) {
    const visibility = clean(body.visibility, 12).toLowerCase() || 'public';
    if (!['public', 'private'].includes(visibility)) return { error: 'Visibility must be public or private.' };
    values.visibility = visibility;
  }
  if (!partial || body.rules !== undefined) {
    values.rules = clean(body.rules, 1000);
  }
  if (!partial || body.max_participants !== undefined) {
    const raw = body.max_participants;
    const max = raw === undefined || raw === null || raw === '' ? 50 : Number(raw);
    if (!Number.isInteger(max) || max < 5 || max > 200) {
      return { error: 'Maximum participants must be between 5 and 200.' };
    }
    values.max_participants = max;
  }
  if (body.age_group !== undefined) {
    // Adult spaces only until age assurance and moderation for minors exist.
    if (clean(body.age_group, 20).toLowerCase() !== 'adults') {
      return { error: 'Teen and child communities are not available yet.' };
    }
  }
  if (!partial) values.age_group = 'adults';

  return { values };
}

export function createCommunityRoutes(db, { requireAuth, optionalAuth, broadcastToSession = () => {} }) {
  const router = express.Router();

  const createLimiter = createRateLimiter({
    db,
    windowMs: 60 * 60 * 1000,
    max: 5,
    keyGenerator: (req) => `community:create:${req.user?.id || getClientIp(req)}`,
    message: 'Too many communities created. Please wait before creating another.'
  });
  const sessionMessageLimiter = createRateLimiter({
    db,
    windowMs: 60 * 1000,
    max: 30,
    keyGenerator: (req) => `sessmsg:user:${req.user?.id || getClientIp(req)}`,
    message: 'You are sending messages too quickly. Please wait a moment.'
  });
  const sessionMessageIpLimiter = createRateLimiter({
    db,
    windowMs: 60 * 1000,
    max: 60,
    keyGenerator: (req) => `sessmsg:ip:${getClientIp(req)}`,
    message: 'Too many session messages from this IP. Please slow down.'
  });
  const joinLimiter = createRateLimiter({
    db,
    windowMs: 60 * 60 * 1000,
    max: 30,
    keyGenerator: (req) => `community:join:${req.user?.id || getClientIp(req)}`,
    message: 'Too many join requests. Please wait before trying again.'
  });

  function requireActiveUser(req, res) {
    if (req.user.account_status !== 'active') {
      res.status(403).json({ error: 'Your account is restricted. Contact support to appeal.' });
      return false;
    }
    return true;
  }

  function loadCommunity(communityId) {
    const id = Number(communityId);
    if (!Number.isSafeInteger(id) || id < 1) return null;
    return db.prepare('SELECT * FROM communities WHERE id = ?').get(id) || null;
  }

  function loadSession(sessionId) {
    const id = Number(sessionId);
    if (!Number.isSafeInteger(id) || id < 1) return null;
    return db.prepare('SELECT * FROM community_sessions WHERE id = ?').get(id) || null;
  }

  router.get('/', optionalAuth, (req, res) => {
    const filters = [];
    const params = [];
    const q = clean(req.query.q, 80);
    if (q) {
      filters.push('(name LIKE ? OR description LIKE ?)');
      params.push(`%${q}%`, `%${q}%`);
    }
    const category = clean(req.query.category, 40).toLowerCase();
    if (category && category !== 'all') {
      filters.push('category_slug = ?');
      params.push(category);
    }
    const language = clean(req.query.language, 12);
    if (language && language !== 'all') {
      filters.push('language_code = ?');
      params.push(language);
    }
    const visibility = clean(req.query.visibility, 12).toLowerCase();
    if (['public', 'private'].includes(visibility)) {
      filters.push('visibility = ?');
      params.push(visibility);
    }
    // Interest discovery is a transparent category match: the interest key must be
    // an active community category, and `mine=1` only uses the caller's own saved
    // interests. Anonymous callers never get a personalized filter.
    const interest = clean(req.query.interest, 30).toLowerCase();
    if (interest && interest !== 'all') {
      filters.push("category_slug = ? AND category_slug IN (SELECT slug FROM community_categories WHERE is_active = 1)");
      params.push(interest);
    }
    if (String(req.query.mine || '') === '1' && req.user?.id) {
      filters.push("category_slug IN (SELECT interest_key FROM user_interests WHERE user_id = ?)");
      filters.push("category_slug IN (SELECT slug FROM community_categories WHERE is_active = 1)");
      params.push(req.user.id);
    }
    if (String(req.query.live || '') === '1') {
      filters.push("EXISTS (SELECT 1 FROM community_sessions s WHERE s.community_id = communities.id AND s.status = 'live')");
    }
    filters.push("status = 'active'");
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 24));
    const offset = Math.max(0, Number(req.query.offset) || 0);
    const rows = db.prepare(`
      SELECT * FROM communities
      WHERE ${filters.join(' AND ')}
      ORDER BY id DESC
      LIMIT ? OFFSET ?
    `).all(...params, limit, offset);
    return res.json({
      communities: rows.map((row) => communitySummary(db, row, req.user?.id)),
      limit,
      offset
    });
  });

  router.post('/', requireAuth, createLimiter, (req, res) => {
    if (!requireActiveUser(req, res)) return;
    const { values, error } = validateCommunityBody(db, req.body);
    if (error) return res.status(400).json({ error });

    let slug = slugify(values.name) || `community-${Date.now().toString(36)}`;
    if (db.prepare('SELECT 1 FROM communities WHERE slug = ?').get(slug)) {
      slug = `${slug}-${Math.random().toString(36).slice(2, 6)}`;
    }

    const info = db.prepare(`
      INSERT INTO communities (slug, name, description, category_slug, language_code, visibility, rules, max_participants, host_user_id, age_group, min_age)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'adults', 18)
    `).run(
      slug,
      values.name,
      values.description,
      values.category_slug,
      values.language_code || '',
      values.visibility,
      values.rules || '',
      values.max_participants || 50,
      req.user.id
    );
    db.prepare(`
      INSERT INTO community_members (community_id, user_id, role, status)
      VALUES (?, ?, 'host', 'active')
    `).run(info.lastInsertRowid, req.user.id);

    logSecurityAudit(db, {
      actorUserId: req.user.id,
      scope: 'community',
      action: 'community_created',
      target: `community#${info.lastInsertRowid}`,
      reason: `Created "${values.name}" (${values.visibility})`
    });

    const hostFollowers = db.prepare('SELECT follower_user_id FROM community_host_follows WHERE host_user_id = ?')
      .all(req.user.id);
    for (const follower of hostFollowers) {
      if (!notificationEnabled(db, follower.follower_user_id, 'followed_hosts')) continue;
      notify(
        db,
        follower.follower_user_id,
        'followed_host_community',
        'New community from a host you follow',
        `${req.user.display_name} created "${values.name}".`
      );
    }

    const row = loadCommunity(info.lastInsertRowid);
    return res.status(201).json({ community: communitySummary(db, row, req.user.id) });
  });

  router.get('/:id', optionalAuth, (req, res) => {
    const community = loadCommunity(req.params.id);
    if (!community) return res.status(404).json({ error: 'Community not found.' });
    if (community.status === 'archived') return res.status(410).json({ error: 'This community is archived.' });

    const membership = getMembership(db, community.id, req.user?.id);
    const canViewMembers = community.visibility === 'public' || isActiveMember(membership);
    if (!canViewMembers) {
      return res.json({
        community: communitySummary(db, community, req.user?.id),
        locked: true,
        sessions: [],
        members: []
      });
    }

    const members = db.prepare(`
      SELECT m.role, m.status, m.joined_at, u.id, u.username, u.display_name, u.avatar_url
      FROM community_members m
      JOIN users u ON u.id = m.user_id
      WHERE m.community_id = ? AND m.status = 'active'
      ORDER BY CASE m.role WHEN 'host' THEN 0 WHEN 'moderator' THEN 1 ELSE 2 END, m.id ASC
      LIMIT 60
    `).all(community.id);

    const sessions = db.prepare(`
      SELECT * FROM community_sessions
      WHERE community_id = ? AND status IN ('scheduled','live')
      ORDER BY CASE status WHEN 'live' THEN 0 ELSE 1 END, COALESCE(scheduled_for, started_at) ASC
      LIMIT 20
    `).all(community.id).map((row) => sessionSummary(db, row));

    return res.json({
      community: {
        ...communitySummary(db, community, req.user?.id),
        rules: community.rules
      },
      locked: false,
      members,
      sessions,
      can_manage: isManager(membership),
      is_host: membership?.status === 'active' && membership.role === 'host'
    });
  });

  router.post('/:id/follow', requireAuth, (req, res) => {
    const community = loadCommunity(req.params.id);
    if (!community) return res.status(404).json({ error: 'Community not found.' });
    if (community.host_user_id === req.user.id) {
      return res.status(400).json({ error: 'You cannot follow yourself as a host.' });
    }
    const info = db.prepare(`
      INSERT OR IGNORE INTO community_host_follows (follower_user_id, host_user_id)
      VALUES (?, ?)
    `).run(req.user.id, community.host_user_id);
    logSecurityAudit(db, {
      actorUserId: req.user.id,
      scope: 'community',
      action: 'host_followed',
      target: `community#${community.id}:host#${community.host_user_id}`,
      reason: community.name
    });
    return res.json({ ok: true, following: true, changed: info.changes > 0 });
  });

  router.delete('/:id/follow', requireAuth, (req, res) => {
    const community = loadCommunity(req.params.id);
    if (!community) return res.status(404).json({ error: 'Community not found.' });
    db.prepare('DELETE FROM community_host_follows WHERE follower_user_id = ? AND host_user_id = ?')
      .run(req.user.id, community.host_user_id);
    return res.json({ ok: true, following: false });
  });

  router.post('/:id/report', requireAuth, (req, res) => {
    const community = loadCommunity(req.params.id);
    if (!community) return res.status(404).json({ error: 'Community not found.' });
    const category = clean(req.body.report_category, 40);
    if (!COMMUNITY_REPORT_CATEGORIES.has(category)) {
      return res.status(400).json({ error: 'Unknown report category.' });
    }
    const duplicate = db.prepare(`
      SELECT report_number FROM community_reports
      WHERE reporter_user_id = ? AND community_id = ?
        AND created_at >= datetime('now', '-60 seconds')
    `).get(req.user.id, community.id);
    if (duplicate) {
      return res.status(409).json({
        error: `Report already submitted (${duplicate.report_number}). Duplicate submissions are prevented.`
      });
    }
    const priority = category === 'suspected_underage'
      ? 'critical'
      : ['nudity_or_sexual_content', 'threats_or_intimidation'].includes(category) ? 'high' : 'medium';
    const reportNumber = `CRPT-${new Date().getFullYear()}-${String(Math.floor(100000 + Math.random() * 900000))}`;
    const info = db.prepare(`
      INSERT INTO community_reports
        (report_number, community_id, reporter_user_id, report_category, description, priority, status)
      VALUES (?, ?, ?, ?, ?, ?, 'received')
    `).run(
      reportNumber,
      community.id,
      req.user.id,
      category,
      clean(req.body.description, 500),
      priority
    );
    logSecurityAudit(db, {
      actorUserId: req.user.id,
      scope: 'community',
      action: 'community_reported',
      target: `community#${community.id}`,
      reason: `${category}: ${reportNumber}`
    });
    notify(
      db,
      req.user.id,
      'report',
      'Report Received',
      `We have received your report (${reportNumber}). Our moderation team will review it.`
    );
    return res.status(201).json({
      ok: true,
      report: {
        id: Number(info.lastInsertRowid),
        report_number: reportNumber,
        status: 'received',
        priority,
        created_at: new Date().toISOString()
      }
    });
  });

  router.patch('/:id', requireAuth, (req, res) => {
    const community = loadCommunity(req.params.id);
    if (!community) return res.status(404).json({ error: 'Community not found.' });
    const membership = getMembership(db, community.id, req.user.id);
    if (!isManager(membership)) return res.status(403).json({ error: 'Only the host or a moderator can edit this community.' });

    const { values, error } = validateCommunityBody(db, req.body, { partial: true });
    if (error) return res.status(400).json({ error });
    const fields = Object.keys(values);
    if (!fields.length) return res.status(400).json({ error: 'Nothing to update.' });

    const setClause = fields.map((field) => `${field} = ?`).join(', ');
    db.prepare(`UPDATE communities SET ${setClause}, updated_at = datetime('now') WHERE id = ?`)
      .run(...fields.map((field) => values[field]), community.id);

    logSecurityAudit(db, {
      actorUserId: req.user.id,
      scope: 'community',
      action: 'community_updated',
      target: `community#${community.id}`,
      reason: `Updated ${fields.join(', ')}`
    });

    const row = loadCommunity(community.id);
    return res.json({ community: communitySummary(db, row, req.user.id) });
  });

  router.post('/:id/join', requireAuth, joinLimiter, (req, res) => {
    if (!requireActiveUser(req, res)) return;
    const community = loadCommunity(req.params.id);
    if (!community) return res.status(404).json({ error: 'Community not found.' });
    if (community.status !== 'active') return res.status(410).json({ error: 'This community is not accepting members.' });

    const existing = getMembership(db, community.id, req.user.id);
    if (existing && existing.status === 'active') {
      return res.status(409).json({ error: 'You are already a member.' });
    }
    if (memberCount(db, community.id) >= community.max_participants) {
      return res.status(409).json({ error: 'This community is full.' });
    }

    const status = community.visibility === 'private' ? 'pending' : 'active';
    if (existing) {
      db.prepare("UPDATE community_members SET status = ?, joined_at = datetime('now') WHERE id = ?")
        .run(status, existing.id);
    } else {
      db.prepare(`
        INSERT INTO community_members (community_id, user_id, role, status)
        VALUES (?, ?, 'member', ?)
      `).run(community.id, req.user.id, status);
    }

    if (status === 'pending') {
      notify(
        db,
        community.host_user_id,
        'community_join_request',
        'New join request',
        `${req.user.display_name} asked to join "${community.name}".`
      );
    }

    logSecurityAudit(db, {
      actorUserId: req.user.id,
      scope: 'community',
      action: status === 'pending' ? 'join_requested' : 'joined',
      target: `community#${community.id}`,
      reason: community.name
    });

    const row = loadCommunity(community.id);
    return res.json({ community: communitySummary(db, row, req.user.id), membership_status: status });
  });

  router.post('/:id/leave', requireAuth, (req, res) => {
    const community = loadCommunity(req.params.id);
    if (!community) return res.status(404).json({ error: 'Community not found.' });
    const membership = getMembership(db, community.id, req.user.id);
    if (!membership || membership.status === 'left') {
      return res.status(409).json({ error: 'You are not a member of this community.' });
    }
    if (membership.role === 'host' && membership.status === 'active') {
      return res.status(400).json({ error: 'The host cannot leave their own community. Archive it instead.' });
    }
    db.prepare("UPDATE community_members SET status = 'left', role = 'member' WHERE id = ?").run(membership.id);
    logSecurityAudit(db, {
      actorUserId: req.user.id,
      scope: 'community',
      action: 'left',
      target: `community#${community.id}`,
      reason: community.name
    });
    return res.json({ ok: true });
  });

  router.post('/:id/archive', requireAuth, (req, res) => {
    const community = loadCommunity(req.params.id);
    if (!community) return res.status(404).json({ error: 'Community not found.' });
    const membership = getMembership(db, community.id, req.user.id);
    if (!membership || membership.role !== 'host' || membership.status !== 'active') {
      return res.status(403).json({ error: 'Only the host can archive this community.' });
    }
    db.prepare("UPDATE communities SET status = 'archived', updated_at = datetime('now') WHERE id = ?").run(community.id);
    db.prepare("UPDATE community_sessions SET status = 'cancelled' WHERE community_id = ? AND status = 'scheduled'")
      .run(community.id);
    logSecurityAudit(db, {
      actorUserId: req.user.id,
      scope: 'community',
      action: 'archived',
      target: `community#${community.id}`,
      reason: community.name
    });
    return res.json({ ok: true });
  });

  router.get('/:id/members', optionalAuth, (req, res) => {
    const community = loadCommunity(req.params.id);
    if (!community) return res.status(404).json({ error: 'Community not found.' });
    const membership = getMembership(db, community.id, req.user?.id);
    if (community.visibility !== 'public' && !isActiveMember(membership)) {
      return res.status(403).json({ error: 'Members are visible to members only.' });
    }
    const members = db.prepare(`
      SELECT m.role, m.joined_at, u.id, u.username, u.display_name, u.avatar_url
      FROM community_members m
      JOIN users u ON u.id = m.user_id
      WHERE m.community_id = ? AND m.status = 'active'
      ORDER BY CASE m.role WHEN 'host' THEN 0 WHEN 'moderator' THEN 1 ELSE 2 END, m.id ASC
      LIMIT 100
    `).all(community.id);
    return res.json({ members });
  });

  router.get('/:id/requests', requireAuth, (req, res) => {
    const community = loadCommunity(req.params.id);
    if (!community) return res.status(404).json({ error: 'Community not found.' });
    if (!isManager(getMembership(db, community.id, req.user.id))) {
      return res.status(403).json({ error: 'Only the host or a moderator can review requests.' });
    }
    const requests = db.prepare(`
      SELECT m.id AS membership_id, m.status, m.joined_at, u.id, u.username, u.display_name, u.avatar_url
      FROM community_members m
      JOIN users u ON u.id = m.user_id
      WHERE m.community_id = ? AND m.status = 'pending'
      ORDER BY m.id ASC
    `).all(community.id);
    return res.json({ requests });
  });

  router.post('/:id/requests/:userId/approve', requireAuth, (req, res) => {
    const community = loadCommunity(req.params.id);
    if (!community) return res.status(404).json({ error: 'Community not found.' });
    if (!isManager(getMembership(db, community.id, req.user.id))) {
      return res.status(403).json({ error: 'Only the host or a moderator can approve requests.' });
    }
    const membership = getMembership(db, community.id, Number(req.params.userId));
    if (!membership || membership.status !== 'pending') {
      return res.status(404).json({ error: 'Pending request not found.' });
    }
    if (memberCount(db, community.id) >= community.max_participants) {
      return res.status(409).json({ error: 'This community is full.' });
    }
    db.prepare("UPDATE community_members SET status = 'active', joined_at = datetime('now') WHERE id = ?")
      .run(membership.id);
    notify(db, membership.user_id, 'community_join_approved', 'Request approved', `You joined "${community.name}".`);
    logSecurityAudit(db, {
      actorUserId: req.user.id,
      scope: 'community',
      action: 'join_approved',
      target: `community#${community.id}:user#${membership.user_id}`,
      reason: community.name
    });
    return res.json({ ok: true });
  });

  router.post('/:id/requests/:userId/reject', requireAuth, (req, res) => {
    const community = loadCommunity(req.params.id);
    if (!community) return res.status(404).json({ error: 'Community not found.' });
    if (!isManager(getMembership(db, community.id, req.user.id))) {
      return res.status(403).json({ error: 'Only the host or a moderator can review requests.' });
    }
    const membership = getMembership(db, community.id, Number(req.params.userId));
    if (!membership || membership.status !== 'pending') {
      return res.status(404).json({ error: 'Pending request not found.' });
    }
    db.prepare("UPDATE community_members SET status = 'removed' WHERE id = ?").run(membership.id);
    logSecurityAudit(db, {
      actorUserId: req.user.id,
      scope: 'community',
      action: 'join_rejected',
      target: `community#${community.id}:user#${membership.user_id}`,
      reason: community.name
    });
    return res.json({ ok: true });
  });

  router.post('/:id/members/:userId/role', requireAuth, (req, res) => {
    const community = loadCommunity(req.params.id);
    if (!community) return res.status(404).json({ error: 'Community not found.' });
    const manager = getMembership(db, community.id, req.user.id);
    if (!manager || manager.status !== 'active' || manager.role !== 'host') {
      return res.status(403).json({ error: 'Only the host can change member roles.' });
    }
    const role = clean(req.body.role, 12).toLowerCase();
    if (!['member', 'moderator'].includes(role)) {
      return res.status(400).json({ error: 'Role must be member or moderator.' });
    }
    const target = getMembership(db, community.id, Number(req.params.userId));
    if (!target || target.status !== 'active' || target.role === 'host') {
      return res.status(404).json({ error: 'Active member not found.' });
    }
    db.prepare('UPDATE community_members SET role = ? WHERE id = ?').run(role, target.id);
    notify(db, target.user_id, 'community_role', 'Community role updated',
      role === 'moderator' ? `You are now a moderator in "${community.name}".` : `Your moderator role in "${community.name}" was removed.`);
    logSecurityAudit(db, {
      actorUserId: req.user.id,
      scope: 'community',
      action: 'role_changed',
      target: `community#${community.id}:user#${target.user_id}`,
      reason: `role=${role}`
    });
    return res.json({ ok: true, role });
  });

  router.post('/:id/members/:userId/remove', requireAuth, (req, res) => {
    const community = loadCommunity(req.params.id);
    if (!community) return res.status(404).json({ error: 'Community not found.' });
    const manager = getMembership(db, community.id, req.user.id);
    if (!isManager(manager)) return res.status(403).json({ error: 'Only the host or a moderator can remove members.' });
    const target = getMembership(db, community.id, Number(req.params.userId));
    if (!target || target.status !== 'active') return res.status(404).json({ error: 'Active member not found.' });
    if (target.role === 'host') return res.status(400).json({ error: 'The host cannot be removed.' });
    if (manager.role === 'moderator' && target.role === 'moderator') {
      return res.status(403).json({ error: 'Only the host can remove another moderator.' });
    }
    db.prepare("UPDATE community_members SET status = 'removed', role = 'member' WHERE id = ?").run(target.id);
    notify(db, target.user_id, 'community_removed', 'Removed from community',
      `You were removed from "${community.name}".`);
    logSecurityAudit(db, {
      actorUserId: req.user.id,
      scope: 'community',
      action: 'member_removed',
      target: `community#${community.id}:user#${target.user_id}`,
      reason: clean(req.body.reason, 200) || 'Removed by moderation'
    });
    return res.json({ ok: true });
  });

  router.post('/:id/invitations', requireAuth, (req, res) => {
    const community = loadCommunity(req.params.id);
    if (!community) return res.status(404).json({ error: 'Community not found.' });
    if (!isManager(getMembership(db, community.id, req.user.id))) {
      return res.status(403).json({ error: 'Only the host or a moderator can invite people.' });
    }
    const username = clean(req.body.username, 20).toLowerCase().replace(/[^a-z0-9_]/g, '');
    const invitee = db.prepare('SELECT id, username, display_name FROM users WHERE username = ?').get(username);
    if (!invitee || invitee.id === req.user.id) return res.status(404).json({ error: 'User not found.' });
    const existing = getMembership(db, community.id, invitee.id);
    if (existing && existing.status === 'active') return res.status(409).json({ error: 'User is already a member.' });
    if (memberCount(db, community.id) >= community.max_participants) {
      return res.status(409).json({ error: 'This community is full.' });
    }
    if (existing) {
      db.prepare("UPDATE community_members SET status = 'invited' WHERE id = ?").run(existing.id);
    } else {
      db.prepare(`
        INSERT INTO community_members (community_id, user_id, role, status)
        VALUES (?, ?, 'member', 'invited')
      `).run(community.id, invitee.id);
    }
    notify(db, invitee.id, 'community_invite', 'Community invitation',
      `You were invited to join "${community.name}".`);
    return res.json({ ok: true });
  });

  router.get('/:id/sessions', optionalAuth, (req, res) => {
    const community = loadCommunity(req.params.id);
    if (!community) return res.status(404).json({ error: 'Community not found.' });
    const membership = getMembership(db, community.id, req.user?.id);
    if (community.visibility !== 'public' && !isActiveMember(membership)) {
      return res.status(403).json({ error: 'Sessions are visible to members only.' });
    }
    const status = clean(req.query.status, 12);
    const allowed = ['scheduled', 'live', 'ended', 'cancelled'];
    const rows = allowed.includes(status)
      ? db.prepare('SELECT * FROM community_sessions WHERE community_id = ? AND status = ? ORDER BY id DESC LIMIT 50').all(community.id, status)
      : db.prepare('SELECT * FROM community_sessions WHERE community_id = ? ORDER BY id DESC LIMIT 50').all(community.id);
    return res.json({ sessions: rows.map((row) => sessionSummary(db, row)) });
  });

  router.post('/:id/sessions', requireAuth, (req, res) => {
    const community = loadCommunity(req.params.id);
    if (!community) return res.status(404).json({ error: 'Community not found.' });
    if (!isManager(getMembership(db, community.id, req.user.id))) {
      return res.status(403).json({ error: 'Only the host or a moderator can schedule sessions.' });
    }
    if (community.status !== 'active') return res.status(410).json({ error: 'This community is not active.' });

    const title = clean(req.body.title, 80);
    if (title.length < 3) return res.status(400).json({ error: 'Session title must be at least 3 characters.' });
    const format = clean(req.body.format, 12).toLowerCase() || 'discussion';
    if (!FORMATS.has(format)) return res.status(400).json({ error: 'Choose a valid session format.' });
    const duration = Number(req.body.duration_minutes) || 60;
    if (!Number.isInteger(duration) || duration < 5 || duration > 240) {
      return res.status(400).json({ error: 'Duration must be between 5 and 240 minutes.' });
    }
    let scheduledFor = null;
    if (req.body.scheduled_for) {
      const when = new Date(req.body.scheduled_for);
      if (Number.isNaN(when.getTime())) return res.status(400).json({ error: 'Invalid schedule time.' });
      if (when.getTime() < Date.now() + 60 * 1000) {
        return res.status(400).json({ error: 'Schedule a session at least a minute in the future, or start it now.' });
      }
      scheduledFor = when.toISOString();
    }

    const status = scheduledFor ? 'scheduled' : 'live';
    const info = db.prepare(`
      INSERT INTO community_sessions (community_id, host_user_id, format, title, description, scheduled_for, duration_minutes, status, started_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      community.id,
      req.user.id,
      format,
      title,
      clean(req.body.description, 280),
      scheduledFor,
      duration,
      status,
      status === 'live' ? new Date().toISOString() : null
    );

    logSecurityAudit(db, {
      actorUserId: req.user.id,
      scope: 'community_session',
      action: status === 'live' ? 'session_started' : 'session_scheduled',
      target: `community#${community.id}:session#${info.lastInsertRowid}`,
      reason: title
    });

    if (status === 'scheduled') {
      const members = db.prepare(`
        SELECT user_id FROM community_members
        WHERE community_id = ? AND status = 'active' AND user_id != ?
      `).all(community.id, req.user.id);
      for (const member of members) {
        if (!notificationEnabled(db, member.user_id, 'community_updates')) continue;
        notify(
          db,
          member.user_id,
          'community_session_scheduled',
          'New session scheduled',
          `"${title}" in ${community.name} is scheduled for ${scheduledFor}.`
        );
      }
    }

    const row = loadSession(info.lastInsertRowid);
    return res.status(201).json({ session: sessionSummary(db, row) });
  });

  router.post('/sessions/:sessionId/start', requireAuth, (req, res) => {
    const session = loadSession(req.params.sessionId);
    if (!session) return res.status(404).json({ error: 'Session not found.' });
    if (!isManager(getMembership(db, session.community_id, req.user.id))) {
      return res.status(403).json({ error: 'Only the host or a moderator can start this session.' });
    }
    if (session.status !== 'scheduled') return res.status(409).json({ error: 'Only a scheduled session can be started.' });
    db.prepare("UPDATE community_sessions SET status = 'live', started_at = ? WHERE id = ?")
      .run(new Date().toISOString(), session.id);
    return res.json({ session: sessionSummary(db, loadSession(session.id)) });
  });

  router.post('/sessions/:sessionId/end', requireAuth, (req, res) => {
    const session = loadSession(req.params.sessionId);
    if (!session) return res.status(404).json({ error: 'Session not found.' });
    if (!isManager(getMembership(db, session.community_id, req.user.id))) {
      return res.status(403).json({ error: 'Only the host or a moderator can end this session.' });
    }
    if (!['scheduled', 'live'].includes(session.status)) {
      return res.status(409).json({ error: 'This session has already finished.' });
    }
    const nextStatus = session.status === 'scheduled' ? 'cancelled' : 'ended';
    db.prepare('UPDATE community_sessions SET status = ?, ended_at = ? WHERE id = ?')
      .run(nextStatus, new Date().toISOString(), session.id);
    broadcastToSession(session.id, 'session_ended', { sessionId: session.id });
    return res.json({ ok: true, status: nextStatus });
  });

  router.post('/sessions/:sessionId/ws-ticket', requireAuth, (req, res) => {
    const session = loadSession(req.params.sessionId);
    if (!session) return res.status(404).json({ error: 'Session not found.' });
    if (session.status !== 'live') return res.status(409).json({ error: 'This session is not live.' });
    if (!isActiveMember(getMembership(db, session.community_id, req.user.id))) {
      return res.status(403).json({ error: 'Join this community to take part in the session.' });
    }
    const ticket = crypto.randomBytes(24).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(ticket).digest('hex');
    const expiresAt = new Date(Date.now() + 2 * 60 * 1000).toISOString();
    db.prepare(`
      INSERT INTO community_session_tickets (token_hash, session_id, user_id, expires_at)
      VALUES (?, ?, ?, ?)
    `).run(tokenHash, session.id, req.user.id, expiresAt);
    return res.json({ ticket, expires_at: expiresAt });
  });

  router.get('/sessions/:sessionId/messages', requireAuth, (req, res) => {
    const session = loadSession(req.params.sessionId);
    if (!session) return res.status(404).json({ error: 'Session not found.' });
    if (!isActiveMember(getMembership(db, session.community_id, req.user.id))) {
      return res.status(403).json({ error: 'Join this community to read the session chat.' });
    }
    const after = Math.max(0, Number(req.query.after) || 0);
    const rows = db.prepare(`
      SELECT id, sender_user_id, sender_name_snapshot, sender_avatar_snapshot, masked_content, created_at
      FROM community_session_messages
      WHERE session_id = ? AND id > ?
      ORDER BY id ASC
      LIMIT 100
    `).all(session.id, after);
    return res.json({ messages: rows });
  });

  router.post('/sessions/:sessionId/messages', requireAuth, sessionMessageLimiter, sessionMessageIpLimiter, (req, res) => {
    if (!requireActiveUser(req, res)) return;
    const session = loadSession(req.params.sessionId);
    if (!session) return res.status(404).json({ error: 'Session not found.' });
    if (session.status !== 'live') return res.status(409).json({ error: 'This session is not live.' });
    const membership = getMembership(db, session.community_id, req.user.id);
    if (!isActiveMember(membership)) {
      return res.status(403).json({ error: 'Join this community to send messages.' });
    }
    const content = clean(req.body.content, 500);
    if (content.length < 1) return res.status(400).json({ error: 'Message cannot be empty.' });

    const dictEntries = db.prepare('SELECT word, enabled FROM word_dictionary WHERE enabled = 1').all();
    const { maskedText, matchCount, matchedTerms } = applyWordMasking(content, dictEntries);
    if (matchCount > 0) {
      // Session messages are masked in place. The security audit keeps a count
      // for moderators without storing the unmasked original text.
      logSecurityAudit(db, {
        actorUserId: req.user.id,
        scope: 'community_session',
        action: 'masked_words',
        target: `session#${session.id}`,
        reason: `${matchCount} masked term(s): ${matchedTerms.join(', ').slice(0, 200)}`
      });
    }

    const info = db.prepare(`
      INSERT INTO community_session_messages
        (session_id, sender_user_id, sender_name_snapshot, sender_avatar_snapshot, content, masked_content)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      session.id,
      req.user.id,
      clean(req.user.display_name || req.user.username, 40),
      clean(req.user.avatar_url, 200),
      maskedText,
      maskedText
    );

    const message = db.prepare(`
      SELECT id, sender_user_id, sender_name_snapshot, sender_avatar_snapshot, masked_content, created_at
      FROM community_session_messages WHERE id = ?
    `).get(info.lastInsertRowid);

    broadcastToSession(session.id, 'new_session_message', message);
    return res.status(201).json({ message });
  });

  return router;
}
