/**
 * Lightweight usage bookkeeping for the admin console.
 *
 * Two facts are stored, both small enough to keep forever:
 *  - visitor_sessions: one row per visitor per ~10 minute window, with the
 *    seconds they were actually on the site (heartbeat from the client).
 *  - ai_usage: one row per AI generation with its real duration, so AI chat
 *    time is measured instead of guessed.
 *
 * Telemetry must never break a request, so every write fails silently.
 */

import crypto from 'node:crypto';

const SESSION_GAP_MS = 10 * 60 * 1000;
const MAX_HEARTBEAT_SECONDS = 300;
const MAX_AI_DURATION_MS = 120_000;

export function hashVisitorIp(ip, salt = 'rw-visits') {
  try {
    return crypto.createHash('sha256').update(`${salt}:${ip || ''}`).digest('hex').slice(0, 32);
  } catch {
    return '';
  }
}

export function recordVisit(db, {
  userId = null,
  visitorKey = '',
  ipHash = '',
  path = '',
  seconds = 0,
  userAgent = ''
} = {}) {
  const key = String(visitorKey || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  const viewer = userId ? `u${Number(userId)}` : key;
  if (!viewer) return null;

  const addSeconds = Math.max(0, Math.min(MAX_HEARTBEAT_SECONDS, Math.round(Number(seconds) || 0)));
  const cleanPath = String(path || '').slice(0, 200);
  const now = new Date();
  const nowIso = now.toISOString();

  try {
    const open = db.prepare(`
      SELECT * FROM visitor_sessions
      WHERE visitor_key = ? AND last_seen_at >= ?
      ORDER BY id DESC LIMIT 1
    `).get(viewer, new Date(now.getTime() - SESSION_GAP_MS).toISOString());

    if (open) {
      const newPage = Boolean(cleanPath && cleanPath !== open.last_path);
      db.prepare(`
        UPDATE visitor_sessions
        SET seconds = seconds + ?,
            page_views = page_views + ?,
            last_seen_at = ?,
            last_path = COALESCE(?, last_path),
            user_id = COALESCE(?, user_id),
            ip_hash = COALESCE(?, ip_hash)
        WHERE id = ?
      `).run(addSeconds, newPage ? 1 : 0, nowIso, cleanPath || null, userId ? Number(userId) : null, ipHash || null, open.id);
      return open.id;
    }

    db.prepare(`
      INSERT INTO visitor_sessions
        (visitor_key, user_id, ip_hash, started_at, last_seen_at, seconds, page_views, last_path, user_agent)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(viewer, userId ? Number(userId) : null, ipHash || null, nowIso, nowIso, addSeconds, cleanPath || null, String(userAgent || '').slice(0, 240));
    return db.prepare('SELECT last_insert_rowid() AS id').get().id;
  } catch {
    return null;
  }
}

export function recordAiUsage(db, { userId = null, roomId = null, kind = 'npc', durationMs = 0 } = {}) {
  const ms = Math.max(0, Math.min(MAX_AI_DURATION_MS, Math.round(Number(durationMs) || 0)));
  if (ms <= 0) return;
  try {
    db.prepare(`
      INSERT INTO ai_usage (user_id, room_id, kind, duration_ms, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      userId ? Number(userId) : null,
      roomId ? Number(roomId) : null,
      String(kind || 'npc').slice(0, 24),
      ms,
      new Date().toISOString()
    );
  } catch {
    // Telemetry is best-effort.
  }
}
