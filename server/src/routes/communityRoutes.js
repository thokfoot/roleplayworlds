import crypto from 'node:crypto';
import express from 'express';
import { logSecurityAudit } from '../db.js';
import { createRateLimiter, getClientIp } from '../rateLimit.js';
import { isSupportedLanguage } from '../taxonomy.js';
import {
  AGE_BANDS, DEFAULT_AGE_BAND, ageFromDob, bandLabel, bandMeta, bandMinAge, isAgeEligible, isDisabledAgeBand, normalizeAgeBand
} from '../ageBands.js';

const AGE_BAND_OPTIONS = AGE_BANDS.map(({ key, label, min_age }) => ({ key, label, min_age }));
import { applyWordMasking } from '../wordMasker.js';
import { notificationEnabled } from '../notificationPrefs.js';
import { alertTimeLabel, notifyAdmin } from '../adminAlerts.js';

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

// The band a space targets also defines the age a member must be to enter it.
// Every stored value is normalised here so older rows (age_group = 'adults')
// keep working without a data rewrite on read.
function communityAgeBand(row) {
  return normalizeAgeBand(row.age_group);
}

function communityMinAge(row) {
  const stored = Number(row.min_age);
  if (Number.isSafeInteger(stored) && stored >= 18) return stored;
  return bandMinAge(communityAgeBand(row));
}

function ageEligibleForCommunity(row, age) {
  if (typeof age !== 'number') return null;
  return isAgeEligible(age, communityMinAge(row));
}

// Owners choose which default rooms a community starts with. "General" is the
// only mandatory channel because every member needs one obvious place to talk;
// the rest are optional and can be renamed, disabled or removed later.
const DEFAULT_CHANNELS = [
  { key: 'general', kind: 'general', name: 'General', description: 'Everyday conversation for the whole community.', position: 0, readOnly: 0 },
  { key: 'introductions', kind: 'topic', name: 'Introductions', description: 'Say hello and tell the community a little about yourself.', position: 1, readOnly: 0 },
  { key: 'announcements', kind: 'announcement', name: 'Announcements', description: 'Owner and moderator updates.', position: 2, readOnly: 1 },
  { key: 'questions', kind: 'topic', name: 'Questions & Help', description: 'Ask anything and help each other out.', position: 3, readOnly: 0 },
  { key: 'activities', kind: 'topic', name: 'Activities', description: 'Plans, games and meetups inside this community.', position: 4, readOnly: 0 }
];

function ensureDefaultChannels(db, communityId, requestedKeys = ['general']) {
  const wanted = new Set(Array.isArray(requestedKeys) ? requestedKeys : ['general']);
  wanted.add('general');
  const insert = db.prepare(`
    INSERT OR IGNORE INTO community_channels
      (community_id, kind, name, description, position, is_default, is_read_only, is_active)
    VALUES (?, ?, ?, ?, ?, 1, ?, 1)
  `);
  for (const channel of DEFAULT_CHANNELS) {
    if (!wanted.has(channel.key) && channel.key !== 'general') continue;
    insert.run(communityId, channel.kind, channel.name, channel.description, channel.position, channel.readOnly);
  }
}

function ensureGeneralChannel(db, communityId) {
  const existing = db.prepare("SELECT * FROM community_channels WHERE community_id = ? AND kind = 'general'").get(communityId);
  if (existing) return existing;
  db.prepare("INSERT OR IGNORE INTO community_channels (community_id, kind, name, position) VALUES (?, 'general', 'General', 0)")
    .run(communityId);
  return db.prepare("SELECT * FROM community_channels WHERE community_id = ? AND kind = 'general'").get(communityId) || null;
}

// Blocking must hide the blocked member's messages in both directions, so a
// blocked person never appears in the blocker's chat and vice versa.
const BLOCKED_SENDER_CLAUSE = `COALESCE(sender_user_id, 0) NOT IN (SELECT blocked_user_id FROM user_blocks WHERE blocker_user_id = ?)
        AND COALESCE(sender_user_id, 0) NOT IN (SELECT blocker_user_id FROM user_blocks WHERE blocked_user_id = ?)`;

function memberCount(db, communityId) {
  return db.prepare("SELECT COUNT(*) AS cnt FROM community_members WHERE community_id = ? AND status = 'active'")
    .get(communityId).cnt;
}

function liveSessionCount(db, communityId) {
  return db.prepare("SELECT COUNT(*) AS cnt FROM community_sessions WHERE community_id = ? AND status = 'live'")
    .get(communityId).cnt;
}

function communitySummary(db, row, viewerId, viewerAgeValue = null) {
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
    age_group: communityAgeBand(row),
    age_label: bandLabel(communityAgeBand(row)),
    min_age: communityMinAge(row),
    age_eligible: ageEligibleForCommunity(row, viewerAgeValue),
    visibility: row.visibility,
    join_policy: row.join_policy || 'open',
    cover_key: row.cover_key || '',
    archived_at: row.archived_at || null,
    last_activity_at: row.last_activity_at || row.created_at,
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
  if (!partial || body.join_policy !== undefined) {
    // A private community still means "ask first" unless the owner explicitly
    // chooses another policy, so the old visibility-only behaviour is preserved.
    const fallback = values.visibility === 'private' ? 'approval' : 'open';
    const policy = clean(body.join_policy, 12).toLowerCase() || fallback;
    if (!['open', 'approval', 'invite'].includes(policy)) {
      return { error: 'Join policy must be open, approval or invite.' };
    }
    values.join_policy = policy;
  }
  if (!partial || body.cover_key !== undefined) {
    values.cover_key = clean(body.cover_key, 30).toLowerCase().replace(/[^a-z0-9-]/g, '');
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
  if (!partial || body.age_group !== undefined) {
    const requested = clean(body.age_group, 24).toLowerCase() || DEFAULT_AGE_BAND;
    // Teen and child spaces stay closed until age assurance and moderation for
    // minors exist; they are refused explicitly rather than silently ignored.
    if (isDisabledAgeBand(requested)) {
      return { error: 'Teen and child communities are not available yet.' };
    }
    const band = bandMeta(requested);
    if (!band) return { error: 'Choose a valid age group.' };
    values.age_group = band.key;
    values.min_age = band.min_age;
  }
  if (!partial) {
    values.age_group = values.age_group || DEFAULT_AGE_BAND;
    values.min_age = values.min_age || bandMinAge(DEFAULT_AGE_BAND);
  }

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
  const channelMessageLimiter = createRateLimiter({
    db,
    windowMs: 60 * 1000,
    max: 30,
    keyGenerator: (req) => `community:msg:${req.user?.id || getClientIp(req)}`,
    message: 'You are sending messages too quickly. Please wait a moment.'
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
    const viewerAge = req.user ? ageFromDob(req.user.dob_declared) : null;
    const requestedBand = clean(req.query.age_group, 24).toLowerCase();
    if (requestedBand && requestedBand !== 'all') {
      if (isDisabledAgeBand(requestedBand)) {
        return res.status(400).json({ error: 'Teen and child communities are not available yet.' });
      }
      filters.push('age_group = ?');
      params.push(normalizeAgeBand(requestedBand));
    }
    // A member only discovers spaces their own age can enter. Signed-out
    // visitors see the adult catalogue; joining still requires an account.
    if (typeof viewerAge === 'number') {
      filters.push('min_age <= ?');
      params.push(viewerAge);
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
      communities: rows.map((row) => communitySummary(db, row, req.user?.id, viewerAge)),
      age_bands: AGE_BAND_OPTIONS,
      limit,
      offset
    });
  });

  router.post('/', requireAuth, createLimiter, (req, res) => {
    if (!requireActiveUser(req, res)) return;
    const { values, error } = validateCommunityBody(db, req.body);
    if (error) return res.status(400).json({ error });

    // A host can only open a space their own age may enter.
    const hostAge = ageFromDob(req.user.dob_declared);
    if (typeof hostAge === 'number' && !isAgeEligible(hostAge, values.min_age)) {
      return res.status(400).json({ error: `You can only create a community for your own age group (${bandLabel(values.age_group)}) or a younger one.` });
    }

    let slug = slugify(values.name) || `community-${Date.now().toString(36)}`;
    if (db.prepare('SELECT 1 FROM communities WHERE slug = ?').get(slug)) {
      slug = `${slug}-${Math.random().toString(36).slice(2, 6)}`;
    }

    const info = db.prepare(`
      INSERT INTO communities (slug, name, description, category_slug, language_code, visibility, rules, max_participants, host_user_id, age_group, min_age, join_policy, cover_key)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      slug,
      values.name,
      values.description,
      values.category_slug,
      values.language_code || '',
      values.visibility,
      values.rules || '',
      values.max_participants || 50,
      req.user.id,
      values.age_group,
      values.min_age,
      values.join_policy || 'open',
      values.cover_key || ''
    );
    db.prepare(`
      INSERT INTO community_members (community_id, user_id, role, status)
      VALUES (?, ?, 'host', 'active')
    `).run(info.lastInsertRowid, req.user.id);
    ensureDefaultChannels(db, Number(info.lastInsertRowid), req.body.default_channels);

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
    return res.status(201).json({ community: communitySummary(db, row, req.user.id, hostAge) });
  });

  // ---- Personal hub -------------------------------------------------------
  // Every community the person belongs to or manages, ordered by real activity
  // so a conversation can be resumed days later without searching again.
  router.get('/mine', requireAuth, (req, res) => {
    const rows = db.prepare(`
      SELECT c.*, m.role AS membership_role, m.status AS membership_status, m.joined_at
      FROM community_members m
      JOIN communities c ON c.id = m.community_id
      WHERE m.user_id = ? AND m.status IN ('active','pending','invited') AND c.status = 'active'
      ORDER BY COALESCE(NULLIF(c.last_activity_at, ''), c.created_at) DESC, c.id DESC
      LIMIT 100
    `).all(req.user.id);

    const viewerAge = ageFromDob(req.user.dob_declared);
    const communities = rows.map((row) => {
      const summary = communitySummary(db, row, req.user.id, viewerAge);
      const unread = row.membership_status === 'active'
        ? db.prepare(`
            SELECT COUNT(*) AS cnt FROM community_messages msg
            JOIN community_channels ch ON ch.id = msg.channel_id
            WHERE msg.community_id = ? AND msg.deleted_at IS NULL AND ch.is_active = 1
              AND msg.sender_user_id IS NOT ?
              AND msg.id > COALESCE((SELECT last_read_message_id FROM community_channel_reads r
                WHERE r.channel_id = msg.channel_id AND r.user_id = ?), 0)
          `).get(row.id, req.user.id, req.user.id).cnt
        : 0;
      const lastMessage = db.prepare(`
        SELECT msg.id, msg.masked_content, msg.sender_name_snapshot, msg.created_at, msg.channel_id
        FROM community_messages msg
        WHERE msg.community_id = ? AND msg.deleted_at IS NULL
        ORDER BY msg.id DESC LIMIT 1
      `).get(row.id) || null;
      const nextEvent = db.prepare(`
        SELECT id, title, kind, starts_at, status FROM community_events
        WHERE community_id = ? AND status IN ('scheduled','live') AND datetime(starts_at) >= datetime('now', '-1 hour')
        ORDER BY starts_at ASC LIMIT 1
      `).get(row.id) || null;
      return {
        ...summary,
        membership_role: row.membership_role,
        unread_count: unread,
        last_message: lastMessage,
        next_event: nextEvent
      };
    });
    return res.json({ communities });
  });

  // Upcoming events across the caller's communities. Kept separate from the
  // temporary live-session list so the two lifecycles never blur together.
  router.get('/events/upcoming', requireAuth, (req, res) => {
    const events = db.prepare(`
      SELECT e.*, c.name AS community_name, c.slug AS community_slug,
             u.display_name AS host_name
      FROM community_events e
      JOIN communities c ON c.id = e.community_id
      LEFT JOIN users u ON u.id = e.created_by_user_id
      JOIN community_members m ON m.community_id = e.community_id
      WHERE m.user_id = ? AND m.status = 'active' AND c.status = 'active'
        AND e.status IN ('scheduled','live')
        AND datetime(COALESCE(e.ends_at, e.starts_at)) >= datetime('now', '-2 hours')
      ORDER BY e.starts_at ASC
      LIMIT 50
    `).all(req.user.id);
    return res.json({ events });
  });

  router.get('/:id', optionalAuth, (req, res) => {
    const community = loadCommunity(req.params.id);
    if (!community) return res.status(404).json({ error: 'Community not found.' });
    if (community.status === 'archived') return res.status(410).json({ error: 'This community is archived.' });

    const viewerAge = req.user ? ageFromDob(req.user.dob_declared) : null;
    if (typeof viewerAge === 'number' && !isAgeEligible(viewerAge, communityMinAge(community))) {
      return res.status(403).json({
        error: `This community is for the ${bandLabel(communityAgeBand(community))} age group.`
      });
    }

    const membership = getMembership(db, community.id, req.user?.id);
    const canViewMembers = community.visibility === 'public' || isActiveMember(membership);
    if (!canViewMembers) {
      return res.json({
        community: communitySummary(db, community, req.user?.id),
        locked: true,
        sessions: [],
        members: [],
        events: [],
        channel_count: 0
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

    const events = db.prepare(`
      SELECT id, title, description, kind, starts_at, ends_at, location, session_id, status
      FROM community_events
      WHERE community_id = ? AND status IN ('scheduled','live')
      ORDER BY CASE status WHEN 'live' THEN 0 ELSE 1 END, starts_at ASC
      LIMIT 20
    `).all(community.id);

    return res.json({
      community: {
        ...communitySummary(db, community, req.user?.id, viewerAge),
        rules: community.rules
      },
      locked: false,
      members,
      sessions,
      events,
      channel_count: db.prepare('SELECT COUNT(*) AS cnt FROM community_channels WHERE community_id = ? AND is_active = 1').get(community.id).cnt,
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

    notifyAdmin(`${priority === 'critical' ? 'RED FLAG' : 'Community report'} ${reportNumber} (${priority})`, [
      `Community: ${community.name} (#${community.id})`,
      `Category: ${category}`,
      `Description: ${clean(req.body.description, 500) || '-'}`,
      `Reporter user id: ${req.user.id}`,
      `Time: ${alertTimeLabel()}`
    ], { panelPath: '/admin', tag: 'Community' });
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
    // Settings belong to the owner. Moderators keep the member-level tools
    // (removal, requests) but cannot change access, age or visibility.
    if (!membership || membership.status !== 'active' || membership.role !== 'host') {
      return res.status(403).json({ error: 'Only the owner can change this community.' });
    }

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

    const memberAge = ageFromDob(req.user.dob_declared);
    if (typeof memberAge === 'number' && !isAgeEligible(memberAge, communityMinAge(community))) {
      return res.status(403).json({
        error: `This community is for the ${bandLabel(communityAgeBand(community))} age group.`
      });
    }

    const existing = getMembership(db, community.id, req.user.id);
    if (existing && existing.status === 'active') {
      return res.status(409).json({ error: 'You are already a member.' });
    }
    if (memberCount(db, community.id) >= community.max_participants) {
      return res.status(409).json({ error: 'This community is full.' });
    }

    // Access is a separate decision from visibility: an open community accepts
    // members immediately, an approval community queues them, and an invite-only
    // community only admits people who already hold an invitation.
    const joinPolicy = community.join_policy || (community.visibility === 'private' ? 'approval' : 'open');
    if (joinPolicy === 'invite' && !(existing && existing.status === 'invited')) {
      return res.status(403).json({ error: 'This community is invite-only. Ask the owner for an invitation.' });
    }
    // Only an approval queue delays membership. An open community admits
    // immediately, and an invitation already proves the host's consent.
    const status = joinPolicy === 'approval' ? 'pending' : 'active';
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
    // The linked event closes with its session; the community, its members and
    // its persistent channels are untouched by this update.
    db.prepare("UPDATE community_events SET status = ? WHERE session_id = ?")
      .run(nextStatus === 'cancelled' ? 'cancelled' : 'completed', session.id);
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
      WHERE session_id = ? AND id > ? AND ${BLOCKED_SENDER_CLAUSE}
      ORDER BY id ASC
      LIMIT 100
    `).all(session.id, after, req.user.id, req.user.id);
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

  // ---- Persistent community chat ------------------------------------------
  // A community keeps its conversation between sessions: one "General" channel
  // per community, created with the community and lazily for older rows.

  function loadChannel(channelId) {
    const id = Number(channelId);
    if (!Number.isSafeInteger(id) || id < 1) return null;
    return db.prepare('SELECT * FROM community_channels WHERE id = ?').get(id) || null;
  }

  function requireChannelMembership(req, res) {
    const channel = loadChannel(req.params.channelId);
    if (!channel) {
      res.status(404).json({ error: 'Channel not found.' });
      return null;
    }
    const membership = getMembership(db, channel.community_id, req.user.id);
    if (!isActiveMember(membership)) {
      res.status(403).json({ error: 'Join this community to open its chat.' });
      return null;
    }
    return channel;
  }

  function messageSelect(whereClause) {
    return db.prepare(`
      SELECT id, channel_id, community_id, sender_user_id, sender_name_snapshot,
             sender_avatar_snapshot, masked_content, reply_to_id, pinned_at, edited_at, created_at
      FROM community_messages
      WHERE ${whereClause}
    `);
  }

  function unreadForChannel(channelId, userId) {
    return db.prepare(`
      SELECT COUNT(*) AS cnt FROM community_messages m
      WHERE m.channel_id = ? AND m.deleted_at IS NULL
        AND COALESCE(m.sender_user_id, 0) <> ?
        AND m.id > COALESCE((SELECT last_read_message_id FROM community_channel_reads r
          WHERE r.channel_id = ? AND r.user_id = ?), 0)
    `).get(channelId, userId, channelId, userId).cnt;
  }

  function channelList(communityId, userId) {
    return db.prepare(`
      SELECT c.id, c.kind, c.name, c.description, c.position, c.is_active,
             c.is_read_only, c.is_default,
        (SELECT MAX(m.id) FROM community_messages m WHERE m.channel_id = c.id) AS last_message_id,
        (SELECT COUNT(*) FROM community_messages m WHERE m.channel_id = c.id AND m.deleted_at IS NULL) AS message_count
      FROM community_channels c
      WHERE c.community_id = ? AND c.is_active = 1
      ORDER BY c.position ASC, c.id ASC
    `).all(communityId).map((row) => ({
      ...row,
      unread_count: unreadForChannel(row.id, userId),
      muted: Boolean(db.prepare(`
        SELECT 1 FROM community_mutes
        WHERE user_id = ? AND community_id = ? AND (channel_id = 0 OR channel_id = ?)
      `).get(userId, communityId, row.id)),
      last_message: db.prepare(`
        SELECT id, sender_name_snapshot, masked_content, created_at FROM community_messages
        WHERE channel_id = ? AND deleted_at IS NULL ORDER BY id DESC LIMIT 1
      `).get(row.id) || null
    }));
  }

  // Reactions are aggregated per emoji. `reacted` tells the viewer which of
  // their own reactions can be toggled off.
  function attachMessageMeta(rows, viewerId) {
    if (!rows.length) return [];
    const ids = rows.map((row) => row.id);
    const placeholders = ids.map(() => '?').join(',');
    const reactionRows = db.prepare(`
      SELECT message_id, emoji, COUNT(*) AS count,
             MAX(CASE WHEN user_id = ? THEN 1 ELSE 0 END) AS reacted
      FROM community_message_reactions
      WHERE message_id IN (${placeholders})
      GROUP BY message_id, emoji
      ORDER BY emoji ASC
    `).all(viewerId, ...ids);
    const byMessage = new Map();
    for (const reaction of reactionRows) {
      if (!byMessage.has(reaction.message_id)) byMessage.set(reaction.message_id, []);
      byMessage.get(reaction.message_id).push({
        emoji: reaction.emoji,
        count: reaction.count,
        reacted: Boolean(reaction.reacted)
      });
    }
    const replyIds = [...new Set(rows.map((row) => row.reply_to_id).filter(Boolean))];
    const replies = new Map();
    if (replyIds.length) {
      const replyPlaceholders = replyIds.map(() => '?').join(',');
      for (const reply of db.prepare(`
        SELECT id, sender_name_snapshot, masked_content FROM community_messages WHERE id IN (${replyPlaceholders})
      `).all(...replyIds)) {
        replies.set(reply.id, reply);
      }
    }
    return rows.map((row) => ({
      ...row,
      reactions: byMessage.get(row.id) || [],
      reply_preview: row.reply_to_id ? (replies.get(row.reply_to_id) || null) : null
    }));
  }

  router.get('/:id/channels', requireAuth, (req, res) => {
    const community = loadCommunity(req.params.id);
    if (!community) return res.status(404).json({ error: 'Community not found.' });
    if (!isActiveMember(getMembership(db, community.id, req.user.id))) {
      return res.status(403).json({ error: 'Join this community to open its chat.' });
    }
    ensureGeneralChannel(db, community.id);
    return res.json({ channels: channelList(community.id, req.user.id) });
  });

  // Channel structure is owner-level. A moderator keeps member tools (reports,
  // removals) but cannot reshape the community the owner built.
  function isOwner(communityId, userId) {
    const membership = getMembership(db, communityId, userId);
    return Boolean(membership && membership.status === 'active' && membership.role === 'host');
  }

  router.post('/:id/channels', requireAuth, (req, res) => {
    const community = loadCommunity(req.params.id);
    if (!community) return res.status(404).json({ error: 'Community not found.' });
    if (!isOwner(community.id, req.user.id)) {
      return res.status(403).json({ error: 'Only the owner can add channels.' });
    }
    const name = clean(req.body.name, 40);
    if (name.length < 2) return res.status(400).json({ error: 'Channel name must be at least 2 characters.' });
    const activeCount = db.prepare('SELECT COUNT(*) AS cnt FROM community_channels WHERE community_id = ? AND is_active = 1')
      .get(community.id).cnt;
    if (activeCount >= 12) return res.status(409).json({ error: 'A community can have at most 12 active channels.' });
    const kind = ['topic', 'announcement', 'events'].includes(clean(req.body.kind, 12)) ? clean(req.body.kind, 12) : 'topic';
    const readOnly = kind === 'announcement' || req.body.is_read_only === true ? 1 : 0;
    try {
      const info = db.prepare(`
        INSERT INTO community_channels (community_id, kind, name, description, position, is_read_only, is_active)
        VALUES (?, ?, ?, ?, ?, ?, 1)
      `).run(
        community.id,
        kind,
        name,
        clean(req.body.description, 160),
        activeCount,
        readOnly
      );
      logSecurityAudit(db, {
        actorUserId: req.user.id,
        scope: 'community_channel',
        action: 'channel_created',
        target: `community#${community.id}:channel#${info.lastInsertRowid}`,
        reason: name
      });
      const channel = db.prepare('SELECT * FROM community_channels WHERE id = ?').get(Number(info.lastInsertRowid));
      return res.status(201).json({ channel });
    } catch (err) {
      return res.status(409).json({ error: 'A channel with that name already exists.' });
    }
  });

  router.patch('/:id/channels/:channelId', requireAuth, (req, res) => {
    const community = loadCommunity(req.params.id);
    if (!community) return res.status(404).json({ error: 'Community not found.' });
    if (!isOwner(community.id, req.user.id)) {
      return res.status(403).json({ error: 'Only the owner can change channels.' });
    }
    const channel = db.prepare('SELECT * FROM community_channels WHERE id = ? AND community_id = ?')
      .get(Number(req.params.channelId), community.id);
    if (!channel) return res.status(404).json({ error: 'Channel not found.' });
    const fields = [];
    const values = [];
    if (req.body.name !== undefined) {
      const name = clean(req.body.name, 40);
      if (name.length < 2) return res.status(400).json({ error: 'Channel name must be at least 2 characters.' });
      fields.push('name = ?'); values.push(name);
    }
    if (req.body.description !== undefined) {
      fields.push('description = ?'); values.push(clean(req.body.description, 160));
    }
    if (req.body.is_read_only !== undefined) {
      fields.push('is_read_only = ?'); values.push(req.body.is_read_only ? 1 : 0);
    }
    if (!fields.length) return res.status(400).json({ error: 'Nothing to update.' });
    db.prepare(`UPDATE community_channels SET ${fields.join(', ')} WHERE id = ?`).run(...values, channel.id);
    logSecurityAudit(db, {
      actorUserId: req.user.id,
      scope: 'community_channel',
      action: 'channel_updated',
      target: `community#${community.id}:channel#${channel.id}`,
      reason: fields.join(', ')
    });
    return res.json({ channel: db.prepare('SELECT * FROM community_channels WHERE id = ?').get(channel.id) });
  });

  // Disabling keeps the history: the channel is hidden from the member list but
  // its messages remain in the database and can be restored.
  router.delete('/:id/channels/:channelId', requireAuth, (req, res) => {
    const community = loadCommunity(req.params.id);
    if (!community) return res.status(404).json({ error: 'Community not found.' });
    if (!isOwner(community.id, req.user.id)) {
      return res.status(403).json({ error: 'Only the owner can disable channels.' });
    }
    const channel = db.prepare('SELECT * FROM community_channels WHERE id = ? AND community_id = ?')
      .get(Number(req.params.channelId), community.id);
    if (!channel) return res.status(404).json({ error: 'Channel not found.' });
    if (channel.kind === 'general') return res.status(400).json({ error: 'The General channel cannot be disabled.' });
    db.prepare('UPDATE community_channels SET is_active = 0 WHERE id = ?').run(channel.id);
    logSecurityAudit(db, {
      actorUserId: req.user.id,
      scope: 'community_channel',
      action: 'channel_disabled',
      target: `community#${community.id}:channel#${channel.id}`,
      reason: channel.name
    });
    return res.json({ ok: true });
  });

  router.post('/channels/:channelId/read', requireAuth, (req, res) => {
    const channel = requireChannelMembership(req, res);
    if (!channel) return undefined;
    const requested = Number(req.body.last_message_id);
    const lastMessage = Number.isSafeInteger(requested) && requested > 0
      ? db.prepare('SELECT MAX(id) AS id FROM community_messages WHERE channel_id = ?').get(channel.id).id || 0
      : 0;
    const lastRead = Math.min(Math.max(0, Number.isSafeInteger(requested) ? requested : 0), lastMessage);
    db.prepare(`
      INSERT INTO community_channel_reads (channel_id, user_id, last_read_message_id, updated_at)
      VALUES (?, ?, ?, datetime('now'))
      ON CONFLICT(channel_id, user_id) DO UPDATE SET
        last_read_message_id = MAX(last_read_message_id, excluded.last_read_message_id),
        updated_at = datetime('now')
    `).run(channel.id, req.user.id, lastRead);
    return res.json({ ok: true, last_read_message_id: lastRead, unread_count: unreadForChannel(channel.id, req.user.id) });
  });

  router.get('/channels/:channelId/messages', requireAuth, (req, res) => {
    const channel = requireChannelMembership(req, res);
    if (!channel) return undefined;
    const after = Math.max(0, Number(req.query.after) || 0);
    const before = Math.max(0, Number(req.query.before) || 0);
    const search = clean(req.query.q, 60);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 30));
    const filters = [`channel_id = ?`, 'deleted_at IS NULL', BLOCKED_SENDER_CLAUSE];
    const params = [channel.id, req.user.id, req.user.id];
    if (search) {
      filters.push('masked_content LIKE ?');
      params.push(`%${search}%`);
    }
    if (after) {
      const rows = db.prepare(`
        SELECT * FROM community_messages WHERE ${filters.join(' AND ')} AND id > ?
        ORDER BY id ASC LIMIT ?
      `).all(...params, after, limit + 1);
      const messages = rows.slice(0, limit);
      return res.json({
        messages: attachMessageMeta(messages, req.user.id),
        has_more: rows.length > limit
      });
    }
    const rows = db.prepare(`
      SELECT * FROM community_messages WHERE ${filters.join(' AND ')}
      ${before ? 'AND id < ?' : ''}
      ORDER BY id DESC LIMIT ?
    `).all(...params, ...(before ? [before] : []), limit + 1);
    const page = rows.slice(0, limit).reverse();
    return res.json({
      messages: attachMessageMeta(page, req.user.id),
      has_more: rows.length > limit,
      oldest_id: page[0]?.id || null
    });
  });

  router.post('/channels/:channelId/messages', requireAuth, channelMessageLimiter, (req, res) => {
    if (!requireActiveUser(req, res)) return undefined;
    const channel = requireChannelMembership(req, res);
    if (!channel) return undefined;
    if (!channel.is_active) return res.status(409).json({ error: 'This channel is disabled.' });
    if (channel.is_read_only) {
      const membership = getMembership(db, channel.community_id, req.user.id);
      if (!isManager(membership)) {
        return res.status(403).json({ error: 'Only the owner and moderators can post in this channel.' });
      }
    }

    const content = clean(req.body.content, 500);
    if (!content) return res.status(400).json({ error: 'Message cannot be empty.' });

    let replyToId = null;
    if (req.body.reply_to_id !== undefined && req.body.reply_to_id !== null && req.body.reply_to_id !== '') {
      const replyId = Number(req.body.reply_to_id);
      const parent = Number.isSafeInteger(replyId) && replyId > 0
        ? db.prepare('SELECT id FROM community_messages WHERE id = ? AND channel_id = ?').get(replyId, channel.id)
        : null;
      if (!parent) return res.status(400).json({ error: 'The message you replied to is not in this channel.' });
      replyToId = parent.id;
    }

    const dictEntries = db.prepare('SELECT word, enabled FROM word_dictionary WHERE enabled = 1').all();
    const { maskedText, matchCount, matchedTerms } = applyWordMasking(content, dictEntries);
    if (matchCount > 0) {
      logSecurityAudit(db, {
        actorUserId: req.user.id,
        scope: 'community_channel',
        action: 'masked_words',
        target: `channel#${channel.id}`,
        reason: `${matchCount} masked term(s): ${matchedTerms.join(', ').slice(0, 200)}`
      });
    }

    const info = db.prepare(`
      INSERT INTO community_messages
        (channel_id, community_id, sender_user_id, sender_name_snapshot, sender_avatar_snapshot, content, masked_content, reply_to_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      channel.id,
      channel.community_id,
      req.user.id,
      clean(req.user.display_name || req.user.username, 40),
      clean(req.user.avatar_url, 200),
      maskedText,
      maskedText,
      replyToId
    );

    const message = messageSelect('id = ?').get(Number(info.lastInsertRowid));
    return res.status(201).json({ message });
  });

  // ---- Message actions -----------------------------------------------------
  // Persistent chat needs the actions people expect in a long-lived group:
  // edit and delete your own message, pin what matters, and react without
  // writing a reply. Every action re-checks membership, never trusts a role
  // sent by the client, and keeps deleted text out of the feed.
  const REACTION_EMOJIS = new Set(['👍', '❤️', '😂', '😮', '🙏', '🔥']);

  function loadMessage(messageId) {
    const id = Number(messageId);
    if (!Number.isSafeInteger(id) || id < 1) return null;
    return db.prepare('SELECT * FROM community_messages WHERE id = ?').get(id) || null;
  }

  function maskForStore(content) {
    const dictEntries = db.prepare('SELECT word, enabled FROM word_dictionary WHERE enabled = 1').all();
    return applyWordMasking(content, dictEntries);
  }

  router.patch('/messages/:messageId', requireAuth, (req, res) => {
    const message = loadMessage(req.params.messageId);
    if (!message || message.deleted_at) return res.status(404).json({ error: 'Message not found.' });
    if (message.sender_user_id !== req.user.id) {
      return res.status(403).json({ error: 'You can only edit your own messages.' });
    }
    const content = clean(req.body.content, 500);
    if (!content) return res.status(400).json({ error: 'Message cannot be empty.' });
    const { maskedText } = maskForStore(content);
    db.prepare(`
      UPDATE community_messages
      SET content = ?, masked_content = ?, edited_at = datetime('now')
      WHERE id = ?
    `).run(maskedText, maskedText, message.id);
    return res.json({ message: messageSelect('id = ?').get(message.id) });
  });

  router.delete('/messages/:messageId', requireAuth, (req, res) => {
    const message = loadMessage(req.params.messageId);
    if (!message || message.deleted_at) return res.status(404).json({ error: 'Message not found.' });
    const manager = isManager(getMembership(db, message.community_id, req.user.id));
    if (message.sender_user_id !== req.user.id && !manager) {
      return res.status(403).json({ error: 'You can only delete your own messages.' });
    }
    // Soft delete: the row stays for moderation and retention, members no
    // longer receive its content.
    db.prepare("UPDATE community_messages SET deleted_at = datetime('now') WHERE id = ?").run(message.id);
    logSecurityAudit(db, {
      actorUserId: req.user.id,
      scope: 'community_channel',
      action: 'message_deleted',
      target: `message#${message.id}`,
      reason: manager && message.sender_user_id !== req.user.id ? 'removed by moderator' : 'author deleted'
    });
    return res.json({ ok: true });
  });

  router.post('/messages/:messageId/pin', requireAuth, (req, res) => {
    const message = loadMessage(req.params.messageId);
    if (!message || message.deleted_at) return res.status(404).json({ error: 'Message not found.' });
    if (!isManager(getMembership(db, message.community_id, req.user.id))) {
      return res.status(403).json({ error: 'Only the owner or a moderator can pin messages.' });
    }
    const pinned = req.body.pinned === false ? null : new Date().toISOString();
    db.prepare('UPDATE community_messages SET pinned_at = ? WHERE id = ?').run(pinned, message.id);
    return res.json({ ok: true, pinned: Boolean(pinned) });
  });

  router.post('/messages/:messageId/reactions', requireAuth, (req, res) => {
    const message = loadMessage(req.params.messageId);
    if (!message || message.deleted_at) return res.status(404).json({ error: 'Message not found.' });
    if (!isActiveMember(getMembership(db, message.community_id, req.user.id))) {
      return res.status(403).json({ error: 'Join this community to react to its messages.' });
    }
    const emoji = String(req.body.emoji ?? '');
    if (!REACTION_EMOJIS.has(emoji)) return res.status(400).json({ error: 'Choose a supported reaction.' });
    const existing = db.prepare(`
      SELECT 1 FROM community_message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?
    `).get(message.id, req.user.id, emoji);
    if (existing) {
      db.prepare('DELETE FROM community_message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?')
        .run(message.id, req.user.id, emoji);
    } else {
      db.prepare(`
        INSERT OR IGNORE INTO community_message_reactions (message_id, user_id, emoji) VALUES (?, ?, ?)
      `).run(message.id, req.user.id, emoji);
    }
    const [row] = attachMessageMeta([message], req.user.id);
    return res.json({ ok: true, reactions: row.reactions });
  });

  // Muting is a personal notification choice, never a permission change.
  router.post('/:id/mute', requireAuth, (req, res) => {
    const community = loadCommunity(req.params.id);
    if (!community) return res.status(404).json({ error: 'Community not found.' });
    if (!isActiveMember(getMembership(db, community.id, req.user.id))) {
      return res.status(403).json({ error: 'Join this community to change its notifications.' });
    }
    const channelId = Number(req.body.channel_id) || 0;
    if (channelId) {
      const channel = db.prepare('SELECT id FROM community_channels WHERE id = ? AND community_id = ?')
        .get(channelId, community.id);
      if (!channel) return res.status(404).json({ error: 'Channel not found.' });
    }
    db.prepare(`
      INSERT OR IGNORE INTO community_mutes (user_id, community_id, channel_id) VALUES (?, ?, ?)
    `).run(req.user.id, community.id, channelId);
    return res.json({ ok: true, muted: true, channel_id: channelId });
  });

  router.delete('/:id/mute', requireAuth, (req, res) => {
    const community = loadCommunity(req.params.id);
    if (!community) return res.status(404).json({ error: 'Community not found.' });
    const channelId = Number(req.query.channel_id) || 0;
    db.prepare('DELETE FROM community_mutes WHERE user_id = ? AND community_id = ? AND channel_id = ?')
      .run(req.user.id, community.id, channelId);
    return res.json({ ok: true, muted: false, channel_id: channelId });
  });

  // ---- Events -------------------------------------------------------------
  // An event is scheduled around a community; starting or ending its live
  // session never removes the community, its channels or its membership.
  const EVENT_KINDS = new Set(['social', 'discussion', 'game', 'story', 'other']);

  function validateEventBody(body, { partial = false } = {}) {
    const values = {};
    if (!partial || body.title !== undefined) {
      const title = clean(body.title, 80);
      if (title.length < 3) return { error: 'Event title must be at least 3 characters.' };
      values.title = title;
    }
    if (!partial || body.description !== undefined) values.description = clean(body.description, 280);
    if (!partial || body.kind !== undefined) {
      const kind = clean(body.kind, 12).toLowerCase() || 'social';
      if (!EVENT_KINDS.has(kind)) return { error: 'Choose a valid event type.' };
      values.kind = kind;
    }
    if (!partial || body.location !== undefined) values.location = clean(body.location, 80);
    if (!partial || body.starts_at !== undefined) {
      const starts = new Date(body.starts_at);
      if (Number.isNaN(starts.getTime())) return { error: 'Choose a valid start time.' };
      values.starts_at = starts.toISOString();
    }
    if (!partial || body.ends_at !== undefined) {
      if (!body.ends_at) {
        values.ends_at = null;
      } else {
        const ends = new Date(body.ends_at);
        if (Number.isNaN(ends.getTime())) return { error: 'Choose a valid end time.' };
        values.ends_at = ends.toISOString();
      }
    }
    return { values };
  }

  router.post('/:id/events', requireAuth, (req, res) => {
    const community = loadCommunity(req.params.id);
    if (!community) return res.status(404).json({ error: 'Community not found.' });
    if (!isManager(getMembership(db, community.id, req.user.id))) {
      return res.status(403).json({ error: 'Only the owner or a moderator can schedule events.' });
    }
    if (community.status !== 'active') return res.status(410).json({ error: 'This community is not active.' });
    const { values, error } = validateEventBody(req.body);
    if (error) return res.status(400).json({ error });
    if (values.ends_at && new Date(values.ends_at) <= new Date(values.starts_at)) {
      return res.status(400).json({ error: 'The end time must be after the start time.' });
    }
    const info = db.prepare(`
      INSERT INTO community_events
        (community_id, created_by_user_id, title, description, kind, starts_at, ends_at, location, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'scheduled')
    `).run(
      community.id,
      req.user.id,
      values.title,
      values.description || '',
      values.kind,
      values.starts_at,
      values.ends_at || null,
      values.location || ''
    );
    logSecurityAudit(db, {
      actorUserId: req.user.id,
      scope: 'community_event',
      action: 'event_created',
      target: `community#${community.id}:event#${info.lastInsertRowid}`,
      reason: values.title
    });
    return res.status(201).json({
      event: db.prepare('SELECT * FROM community_events WHERE id = ?').get(Number(info.lastInsertRowid))
    });
  });

  router.patch('/:id/events/:eventId', requireAuth, (req, res) => {
    const community = loadCommunity(req.params.id);
    if (!community) return res.status(404).json({ error: 'Community not found.' });
    if (!isManager(getMembership(db, community.id, req.user.id))) {
      return res.status(403).json({ error: 'Only the owner or a moderator can change events.' });
    }
    const event = db.prepare('SELECT * FROM community_events WHERE id = ? AND community_id = ?')
      .get(Number(req.params.eventId), community.id);
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    const { values, error } = validateEventBody(req.body, { partial: true });
    if (error) return res.status(400).json({ error });
    const fields = Object.keys(values);
    if (!fields.length) return res.status(400).json({ error: 'Nothing to update.' });
    db.prepare(`UPDATE community_events SET ${fields.map((field) => `${field} = ?`).join(', ')} WHERE id = ?`)
      .run(...fields.map((field) => values[field]), event.id);
    return res.json({ event: db.prepare('SELECT * FROM community_events WHERE id = ?').get(event.id) });
  });

  // Cancelling keeps the event row for history; it never cascades to the
  // community or to its channels.
  router.delete('/:id/events/:eventId', requireAuth, (req, res) => {
    const community = loadCommunity(req.params.id);
    if (!community) return res.status(404).json({ error: 'Community not found.' });
    if (!isManager(getMembership(db, community.id, req.user.id))) {
      return res.status(403).json({ error: 'Only the owner or a moderator can cancel events.' });
    }
    const event = db.prepare('SELECT * FROM community_events WHERE id = ? AND community_id = ?')
      .get(Number(req.params.eventId), community.id);
    if (!event) return res.status(404).json({ error: 'Event not found.' });
    db.prepare("UPDATE community_events SET status = 'cancelled' WHERE id = ?").run(event.id);
    return res.json({ ok: true, status: 'cancelled' });
  });

  router.post('/messages/:messageId/report', requireAuth, (req, res) => {
    const messageId = Number(req.params.messageId);
    const message = Number.isSafeInteger(messageId) && messageId > 0
      ? db.prepare('SELECT * FROM community_messages WHERE id = ? AND deleted_at IS NULL').get(messageId)
      : null;
    if (!message) return res.status(404).json({ error: 'Message not found.' });
    if (!isActiveMember(getMembership(db, message.community_id, req.user.id))) {
      return res.status(403).json({ error: 'Join this community to report its messages.' });
    }

    const category = clean(req.body.report_category, 40);
    if (!COMMUNITY_REPORT_CATEGORIES.has(category)) {
      return res.status(400).json({ error: 'Unknown report category.' });
    }
    const duplicate = db.prepare(`
      SELECT report_number FROM community_message_reports
      WHERE reporter_user_id = ? AND message_id = ? AND created_at >= datetime('now', '-60 seconds')
    `).get(req.user.id, message.id);
    if (duplicate) {
      return res.status(409).json({ error: `Report already submitted (${duplicate.report_number}).` });
    }

    const reportNumber = `CMSG-${new Date().getFullYear()}-${String(Math.floor(100000 + Math.random() * 900000))}`;
    const info = db.prepare(`
      INSERT INTO community_message_reports
        (report_number, community_id, message_id, reporter_user_id, report_category, description)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      reportNumber,
      message.community_id,
      message.id,
      req.user.id,
      category,
      clean(req.body.description, 500)
    );

    // The community's own moderators see it first; admins keep their global queue.
    const managers = db.prepare(`
      SELECT user_id FROM community_members
      WHERE community_id = ? AND status = 'active' AND role IN ('host','moderator')
    `).all(message.community_id);
    for (const manager of managers) {
      notify(db, manager.user_id, 'community_message_reported', 'Message reported',
        `A message in your community was reported (${reportNumber}).`);
    }

    notifyAdmin(`Community message report ${reportNumber}`, [
      `Community id: ${message.community_id}`,
      `Message id: ${message.id}`,
      `Category: ${category}`,
      `Description: ${clean(req.body.description, 500) || '-'}`,
      `Reporter user id: ${req.user.id}`,
      `Time: ${alertTimeLabel()}`
    ], { panelPath: '/admin', tag: 'Community' });
    logSecurityAudit(db, {
      actorUserId: req.user.id,
      scope: 'community_message',
      action: 'message_reported',
      target: `message#${message.id}`,
      reason: `${category}: ${reportNumber}`
    });
    notify(db, req.user.id, 'report', 'Report Received',
      `We have received your report (${reportNumber}). The community moderators will review it.`);

    return res.status(201).json({
      ok: true,
      report: {
        id: Number(info.lastInsertRowid),
        report_number: reportNumber,
        status: 'received'
      }
    });
  });

  router.get('/:id/moderation', requireAuth, (req, res) => {
    const community = loadCommunity(req.params.id);
    if (!community) return res.status(404).json({ error: 'Community not found.' });
    if (!isManager(getMembership(db, community.id, req.user.id))) {
      return res.status(403).json({ error: 'Only the owner or a moderator can review reports.' });
    }
    const reports = db.prepare(`
      SELECT r.id, r.report_number, r.report_category, r.description, r.status, r.created_at,
             r.message_id, m.masked_content AS message_excerpt, m.sender_name_snapshot AS message_author,
             m.channel_id, u.username AS reporter_username
      FROM community_message_reports r
      JOIN community_messages m ON m.id = r.message_id
      LEFT JOIN users u ON u.id = r.reporter_user_id
      WHERE r.community_id = ?
      ORDER BY CASE r.status WHEN 'received' THEN 0 WHEN 'under_review' THEN 1 ELSE 2 END, r.id DESC
      LIMIT 50
    `).all(community.id);
    return res.json({ reports });
  });

  router.patch('/:id/moderation/:reportId', requireAuth, (req, res) => {
    const community = loadCommunity(req.params.id);
    if (!community) return res.status(404).json({ error: 'Community not found.' });
    if (!isManager(getMembership(db, community.id, req.user.id))) {
      return res.status(403).json({ error: 'Only the owner or a moderator can review reports.' });
    }
    const status = clean(req.body.status, 20).toLowerCase();
    if (!['under_review', 'action_taken', 'no_violation', 'closed'].includes(status)) {
      return res.status(400).json({ error: 'Choose a valid report status.' });
    }
    const reportId = Number(req.params.reportId);
    const report = Number.isSafeInteger(reportId) && reportId > 0
      ? db.prepare('SELECT * FROM community_message_reports WHERE id = ? AND community_id = ?').get(reportId, community.id)
      : null;
    if (!report) return res.status(404).json({ error: 'Report not found.' });

    db.prepare(`
      UPDATE community_message_reports
      SET status = ?, reviewed_by_user_id = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(status, req.user.id, report.id);
    logSecurityAudit(db, {
      actorUserId: req.user.id,
      scope: 'community_message',
      action: 'message_report_reviewed',
      target: `report#${report.id}`,
      reason: status
    });
    return res.json({
      ok: true,
      report: db.prepare('SELECT id, status, updated_at FROM community_message_reports WHERE id = ?').get(report.id)
    });
  });

  return router;
}
