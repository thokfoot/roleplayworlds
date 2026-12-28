import { getActiveRoomPass } from './db.js';
import { hasFullAccessPass } from './accessPasses.js';
import { isRoomExpired } from './roomExpiry.js';

export function getRoomContentAccess(db, room, userId, nowMs = Date.now()) {
  if (!room || room.status !== 'live' || isRoomExpired(room, nowMs)) {
    return { allowed: false, reason: 'room_unavailable' };
  }
  if (!userId) return { allowed: false, reason: 'not_a_member' };

  const user = db.prepare('SELECT id, account_status, role, master_pass_granted_at FROM users WHERE id = ?').get(userId);
  if (!user || user.account_status === 'banned' || user.account_status === 'suspended') {
    return { allowed: false, reason: 'account_unavailable' };
  }

  if (Number(room.master_user_id) === Number(userId)) {
    return { allowed: true, reason: 'master' };
  }

  const seat = db.prepare('SELECT id FROM room_seats WHERE room_id = ? AND user_id = ?').get(room.id, userId);
  if (seat) return { allowed: true, reason: 'cast' };

  // The Master turned spectators off: only the host and the cast may watch.
  if (Number(room.spectators_enabled ?? 1) === 0) {
    return { allowed: false, reason: 'spectators_off' };
  }

  const spectator = db.prepare('SELECT status, preview_started_at FROM room_spectators WHERE room_id = ? AND user_id = ?')
    .get(room.id, userId);
  if (spectator?.status === 'kicked') return { allowed: false, reason: 'kicked' };

  // A Special Access Pass gives full power: join any room.
  if (hasFullAccessPass(user)) return { allowed: true, reason: 'full_access' };

  const pass = getActiveRoomPass(db, userId, room.id);
  if (pass || spectator?.status === 'paid') return { allowed: true, reason: 'paid' };

  if (spectator?.status === 'preview') {
    const startedAt = new Date(spectator.preview_started_at).getTime();
    if (Number.isFinite(startedAt) && startedAt + 5 * 60 * 1000 > nowMs) {
      return { allowed: true, reason: 'preview' };
    }
    return { allowed: false, reason: 'preview_expired' };
  }

  return { allowed: false, reason: spectator?.status === 'pending_approval' ? 'pending_approval' : 'not_a_member' };
}

export function canViewRoomContent(db, room, userId, nowMs = Date.now()) {
  if (!room) return false;
  if (room.status === 'ended') return true;
  return getRoomContentAccess(db, room, userId, nowMs).allowed;
}
