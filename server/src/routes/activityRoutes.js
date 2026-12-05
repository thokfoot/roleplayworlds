import express from 'express';
import { createRateLimiter, getClientIp } from '../rateLimit.js';

function getMembership(db, communityId, userId) {
  return db.prepare('SELECT * FROM community_members WHERE community_id = ? AND user_id = ?')
    .get(communityId, userId) || null;
}

function isManager(member) {
  return Boolean(member && member.status === 'active' && (member.role === 'host' || member.role === 'moderator'));
}

function loadSession(db, sessionId) {
  return db.prepare('SELECT * FROM community_sessions WHERE id = ?').get(Number(sessionId)) || null;
}

function publicState(activity, sessionId, extra = {}) {
  const state = JSON.parse(activity.state_json || '{}');
  const rounds = Array.isArray(state.rounds) ? state.rounds : [];
  const current = rounds[state.round_index] || null;
  const answers = state.answers || {};
  const leaderboard = Object.entries(answers)
    .map(([userId, entry]) => ({ user_id: Number(userId), name: entry.name, correct: entry.correct, answered: entry.answered }))
    .sort((a, b) => b.correct - a.correct || a.name.localeCompare(b.name));

  return {
    activity: {
      id: activity.id,
      session_id: sessionId,
      template_id: activity.template_id,
      status: activity.status,
      round_index: state.round_index || 0,
      total_rounds: rounds.length,
      prompt: current?.prompt || null,
      options: Array.isArray(current?.options) ? current.options : [],
      has_answer: typeof current?.answer === 'number',
      leaderboard
    },
    ...extra
  };
}

export function createActivityRoutes(db, { requireAuth, optionalAuth }) {
  const router = express.Router();

  const answerLimiter = createRateLimiter({
    db,
    windowMs: 60 * 1000,
    max: 40,
    keyGenerator: (req) => `activity:answer:${req.user?.id || getClientIp(req)}`,
    message: 'Too many activity answers. Please wait a moment.'
  });

  router.get('/', optionalAuth, (req, res) => {
    const templates = db.prepare(`
      SELECT id, slug, kind, title, description, config_json
      FROM activity_templates WHERE is_active = 1 ORDER BY id ASC
    `).all().map((row) => {
      const config = JSON.parse(row.config_json || '{}');
      return {
        id: row.id,
        slug: row.slug,
        kind: row.kind,
        title: row.title,
        description: row.description,
        round_count: Array.isArray(config.rounds) ? config.rounds.length : 0
      };
    });
    return res.json({ templates });
  });

  router.get('/sessions/:sessionId', requireAuth, (req, res) => {
    const session = loadSession(db, req.params.sessionId);
    if (!session) return res.status(404).json({ error: 'Session not found.' });
    const membership = getMembership(db, session.community_id, req.user.id);
    if (!membership || membership.status !== 'active') {
      return res.status(403).json({ error: 'Join this community to take part in activities.' });
    }
    const activity = db.prepare(`
      SELECT * FROM activity_sessions
      WHERE community_session_id = ? AND status = 'open'
      ORDER BY id DESC LIMIT 1
    `).get(session.id);
    if (!activity) return res.json({ activity: null });
    return res.json(publicState(activity, session.id, { can_manage: isManager(membership) }));
  });

  router.post('/sessions/:sessionId/start', requireAuth, (req, res) => {
    const session = loadSession(db, req.params.sessionId);
    if (!session) return res.status(404).json({ error: 'Session not found.' });
    if (session.status !== 'live') return res.status(409).json({ error: 'Start the session before starting an activity.' });
    const membership = getMembership(db, session.community_id, req.user.id);
    if (!isManager(membership)) {
      return res.status(403).json({ error: 'Only the host or a moderator can start an activity.' });
    }
    const template = db.prepare('SELECT * FROM activity_templates WHERE id = ? AND is_active = 1')
      .get(Number(req.body.template_id));
    if (!template) return res.status(404).json({ error: 'Activity template not found.' });
    const open = db.prepare("SELECT id FROM activity_sessions WHERE community_session_id = ? AND status = 'open'").get(session.id);
    if (open) return res.status(409).json({ error: 'An activity is already running in this session.' });

    const config = JSON.parse(template.config_json || '{}');
    const rounds = Array.isArray(config.rounds) ? config.rounds : [];
    if (!rounds.length) return res.status(400).json({ error: 'This activity has no rounds configured.' });

    const state = { round_index: 0, rounds, answers: {} };
    const info = db.prepare(`
      INSERT INTO activity_sessions (community_session_id, template_id, state_json, status)
      VALUES (?, ?, ?, 'open')
    `).run(session.id, template.id, JSON.stringify(state));

    const activity = db.prepare('SELECT * FROM activity_sessions WHERE id = ?').get(info.lastInsertRowid);
    return res.status(201).json(publicState(activity, session.id, { can_manage: true }));
  });

  router.post('/sessions/:sessionId/answer', requireAuth, answerLimiter, (req, res) => {
    const session = loadSession(db, req.params.sessionId);
    if (!session) return res.status(404).json({ error: 'Session not found.' });
    if (session.status !== 'live') return res.status(409).json({ error: 'This session is not live.' });
    const membership = getMembership(db, session.community_id, req.user.id);
    if (!membership || membership.status !== 'active') {
      return res.status(403).json({ error: 'Join this community to take part in activities.' });
    }
    const activity = db.prepare(`
      SELECT * FROM activity_sessions
      WHERE community_session_id = ? AND status = 'open'
      ORDER BY id DESC LIMIT 1
    `).get(session.id);
    if (!activity) return res.status(404).json({ error: 'No activity is running in this session.' });

    const optionIndex = Number(req.body.option_index);
    if (!Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex > 7) {
      return res.status(400).json({ error: 'Choose a valid answer option.' });
    }

    const state = JSON.parse(activity.state_json || '{}');
    const rounds = Array.isArray(state.rounds) ? state.rounds : [];
    const current = rounds[state.round_index] || null;
    if (!current) return res.status(409).json({ error: 'This activity has finished.' });
    if (typeof current.answer !== 'number') {
      return res.status(400).json({ error: 'This round is answered in the session chat, not with options.' });
    }
    if (!Array.isArray(current.options) || optionIndex >= current.options.length) {
      return res.status(400).json({ error: 'Choose one of the listed options.' });
    }

    state.answers = state.answers || {};
    const existing = state.answers[req.user.id] || { name: req.user.display_name || req.user.username, correct: 0, answered: 0 };
    const alreadyAnsweredRound = existing.round === state.round_index;
    if (alreadyAnsweredRound) return res.status(409).json({ error: 'You already answered this round.' });

    existing.answered += 1;
    existing.round = state.round_index;
    if (optionIndex === current.answer) existing.correct += 1;
    existing.name = req.user.display_name || req.user.username;
    state.answers[req.user.id] = existing;

    db.prepare('UPDATE activity_sessions SET state_json = ? WHERE id = ?').run(JSON.stringify(state), activity.id);
    return res.json({ ok: true, correct: optionIndex === current.answer });
  });

  router.post('/sessions/:sessionId/next', requireAuth, (req, res) => {
    const session = loadSession(db, req.params.sessionId);
    if (!session) return res.status(404).json({ error: 'Session not found.' });
    const membership = getMembership(db, session.community_id, req.user.id);
    if (!isManager(membership)) {
      return res.status(403).json({ error: 'Only the host or a moderator can move the activity forward.' });
    }
    const activity = db.prepare(`
      SELECT * FROM activity_sessions
      WHERE community_session_id = ? AND status = 'open'
      ORDER BY id DESC LIMIT 1
    `).get(session.id);
    if (!activity) return res.status(404).json({ error: 'No activity is running in this session.' });

    const state = JSON.parse(activity.state_json || '{}');
    const rounds = Array.isArray(state.rounds) ? state.rounds : [];
    const nextIndex = (state.round_index || 0) + 1;
    if (nextIndex >= rounds.length) {
      db.prepare("UPDATE activity_sessions SET status = 'completed' WHERE id = ?").run(activity.id);
      return res.json({ activity: null, finished: true });
    }
    state.round_index = nextIndex;
    db.prepare('UPDATE activity_sessions SET state_json = ? WHERE id = ?').run(JSON.stringify(state), activity.id);
    const updated = db.prepare('SELECT * FROM activity_sessions WHERE id = ?').get(activity.id);
    return res.json(publicState(updated, session.id, { can_manage: true }));
  });

  return router;
}
