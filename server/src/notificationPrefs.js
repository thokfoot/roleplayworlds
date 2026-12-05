// Server-side notification preferences (notification bell + reminders).
// Defaults are ON; a missing row or bad JSON never disables a notification.

export const NOTIFICATION_PREF_KEYS = [
  'room_starts',
  'master_episodes',
  'safety_reports',
  'payout_updates',
  'session_reminders',
  'community_updates',
  'followed_hosts'
];

export const DEFAULT_NOTIFICATION_PREFS = Object.freeze({
  room_starts: true,
  master_episodes: true,
  safety_reports: true,
  payout_updates: true,
  session_reminders: true,
  community_updates: true,
  followed_hosts: true
});

export function parseNotificationPrefs(raw) {
  let parsed = {};
  try {
    parsed = raw ? JSON.parse(raw) : {};
  } catch {
    parsed = {};
  }
  const next = { ...DEFAULT_NOTIFICATION_PREFS };
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    for (const key of NOTIFICATION_PREF_KEYS) {
      if (typeof parsed[key] === 'boolean') next[key] = parsed[key];
    }
  }
  return next;
}

export function getNotificationPrefs(db, userId) {
  const row = db.prepare('SELECT notification_prefs_json FROM user_preferences WHERE user_id = ?').get(userId);
  return parseNotificationPrefs(row?.notification_prefs_json);
}

export function notificationEnabled(db, userId, key) {
  if (!userId || !NOTIFICATION_PREF_KEYS.includes(key)) return true;
  return getNotificationPrefs(db, userId)[key] !== false;
}

export function sanitizeNotificationPatch(patch) {
  if (patch === undefined) return { value: undefined };
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return { error: 'Notification preferences must be an object of on/off values.' };
  }
  const unknown = Object.keys(patch).filter((key) => !NOTIFICATION_PREF_KEYS.includes(key));
  if (unknown.length) return { error: `Unknown notification preference: ${unknown[0]}` };
  const values = {};
  for (const [key, value] of Object.entries(patch)) {
    if (typeof value !== 'boolean') {
      return { error: `Notification preference ${key} must be true or false.` };
    }
    values[key] = value;
  }
  return { values };
}
