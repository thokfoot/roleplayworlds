import { notificationEnabled } from './notificationPrefs.js';

// Scheduled-session reminders: shortly before a session starts, notify the
// community's active members (except the host) whose reminders are enabled.
// A session_reminders row keeps the sweep idempotent across restarts.
export function sendDueSessionReminders(db, { now = new Date(), windowMinutes = 30 } = {}) {
  const nowIso = now.toISOString();
  const horizon = new Date(now.getTime() + windowMinutes * 60 * 1000).toISOString();
  const sessions = db.prepare(`
    SELECT * FROM community_sessions
    WHERE status = 'scheduled'
      AND scheduled_for IS NOT NULL
      AND datetime(scheduled_for) > datetime(?)
      AND datetime(scheduled_for) <= datetime(?)
    ORDER BY scheduled_for ASC
  `).all(nowIso, horizon);

  let remindersSent = 0;
  for (const session of sessions) {
    const community = db.prepare('SELECT id, name, status FROM communities WHERE id = ?')
      .get(session.community_id);
    if (!community || community.status !== 'active') continue;

    const members = db.prepare(`
      SELECT user_id FROM community_members
      WHERE community_id = ? AND status = 'active' AND user_id != ?
    `).all(session.community_id, session.host_user_id);

    for (const member of members) {
      if (!notificationEnabled(db, member.user_id, 'session_reminders')) continue;
      const alreadySent = db.prepare('SELECT 1 FROM session_reminders WHERE session_id = ? AND user_id = ?')
        .get(session.id, member.user_id);
      if (alreadySent) continue;
      const info = db.prepare('INSERT OR IGNORE INTO session_reminders (session_id, user_id) VALUES (?, ?)')
        .run(session.id, member.user_id);
      if (info.changes === 0) continue;
      db.prepare(`
        INSERT INTO notifications (user_id, kind, title, body)
        VALUES (?, 'session_reminder', ?, ?)
      `).run(
        member.user_id,
        'Session starting soon',
        `"${session.title}" in ${community.name} starts at ${session.scheduled_for}.`
      );
      remindersSent += 1;
    }
  }
  return { remindersSent, sessionsChecked: sessions.length };
}

export function startSessionReminderScheduler(db, { intervalMs = 60_000 } = {}) {
  const tick = () => {
    try {
      sendDueSessionReminders(db);
    } catch (err) {
      console.error('Session reminder sweep error:', err.message);
    }
  };
  tick();
  const timer = setInterval(tick, Math.max(15_000, Number(intervalMs) || 60_000));
  if (typeof timer.unref === 'function') timer.unref();
  return timer;
}
