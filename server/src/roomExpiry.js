import { clearAiTimersForRoom } from './aiNpcResponder.js';

/**
 * Idempotent room expiry helpers shared by the background scheduler and API routes.
 */
export function isRoomExpired(room, nowMs = Date.now()) {
  if (!room) return true;
  if (room.status !== 'live') return true;
  if (Number(room.is_always_on || 0) === 1) return false;
  if (!room.ends_at) return false;
  const endsMs = new Date(room.ends_at).getTime();
  return !Number.isNaN(endsMs) && endsMs <= nowMs;
}

export function expireElapsedRooms(db, broadcastToRoom = () => {}) {
  const candidates = db.prepare(`
    SELECT id, code, title, recap_summary, cliffhanger_text
    FROM rooms
    WHERE status = 'live' AND COALESCE(is_always_on, 0) = 0 AND datetime(ends_at) <= datetime('now')
  `).all();

  if (candidates.length === 0) return [];

  const endedAt = new Date().toISOString();
  const updateStmt = db.prepare(`
    UPDATE rooms
    SET status = 'ended',
        ended_at = COALESCE(ended_at, ?),
        recap_summary = CASE WHEN recap_summary = '' THEN ? ELSE recap_summary END,
        cliffhanger_text = CASE WHEN cliffhanger_text = '' THEN ? ELSE cliffhanger_text END
    WHERE id = ? AND status = 'live'
  `);

  const expiredIds = [];
  for (const room of candidates) {
    const recap = 'Episode time concluded automatically. Thanks for watching and playing!';
    const cliffhanger = 'Story concluded as scheduled. Stay tuned for the next episode!';
    const res = updateStmt.run(endedAt, recap, cliffhanger, room.id);
    if (res.changes > 0) {
      expiredIds.push(room.id);
      clearAiTimersForRoom(room.id);
      broadcastToRoom(room.id, 'ai_typing', { roomId: room.id, is_typing: false });
      broadcastToRoom(room.id, 'room_updated', { roomId: room.id, status: 'ended', auto_expired: true });
      broadcastToRoom(room.id, 'room_ended', { roomId: room.id, status: 'ended', auto_expired: true });
    }
  }

  return expiredIds;
}
