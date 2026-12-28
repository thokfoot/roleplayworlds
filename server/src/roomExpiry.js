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

// Build a room-specific recap and cliffhanger from the last chat lines, so an
// ended episode does not show the same template text in every room.
export function buildEpisodeRecap(db, roomId, title = '') {
  let rows = [];
  try {
    rows = db.prepare(`
      SELECT character_name_snapshot, masked_content
      FROM room_messages
      WHERE room_id = ? AND is_hidden = 0
      ORDER BY id DESC LIMIT 24
    `).all(roomId).reverse();
  } catch {
    rows = [];
  }
  const names = [];
  for (const row of rows) {
    const name = String(row.character_name_snapshot || '').trim();
    if (name && !names.includes(name)) names.push(name);
  }
  const cleanTitle = String(title || '').trim();
  const who = names.length >= 2 ? `${names[0]} and ${names[1]}` : (names[0] || 'The cast');
  const lastRow = rows[rows.length - 1];
  const lastLine = lastRow
    ? (String(lastRow.masked_content || '').split('\n').map((line) => line.trim()).filter(Boolean)[0] || '')
    : '';
  const recap = (cleanTitle
    ? `In "${cleanTitle}", ${who} played out the story until the final scene.`
    : `${who} played out the story until the final scene.`).slice(0, 1000);
  const cliffhanger = (lastLine
    ? `The episode stopped at: "${lastLine.slice(0, 400)}" Find out what happens next in Part 2.`
    : 'The story paused before the final answer. Find out what happens next in Part 2.').slice(0, 700);
  return { recap, cliffhanger };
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
    const { recap, cliffhanger } = buildEpisodeRecap(db, room.id, room.title);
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
