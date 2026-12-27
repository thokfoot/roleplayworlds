/**
 * Always-on open lounge.
 *
 * One discussion room stays live forever, owned by the operator admin. Its AI
 * co-hosts stay silent until a human writes a message; then the normal reply
 * path answers. It never expires and cannot be ended from the normal room UI.
 */
import { config } from './config.js';

const FAR_FUTURE = '2099-12-31T23:59:59.000Z';
const ALWAYS_ON_TITLE = 'Open Lounge';
const ALWAYS_ON_TOPIC = 'Always-on open group. Say hi — the host replies when you write.';

export function ensureAlwaysOnRoom(db) {
  try {
    const columns = new Set(db.prepare('PRAGMA table_info(rooms)').all().map((col) => col.name));
    if (!columns.has('is_always_on')) return null;

    const adminEmail = String(config.adminLoginEmail || '').trim().toLowerCase();
    const admin = (adminEmail
      ? db.prepare("SELECT * FROM users WHERE lower(email) = ? AND role = 'admin'").get(adminEmail)
      : null)
      || db.prepare("SELECT * FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1").get();
    if (!admin) return null;

    const existing = db.prepare('SELECT * FROM rooms WHERE is_always_on = 1 ORDER BY id ASC LIMIT 1').get();
    if (existing) {
      const needsRevive = existing.status !== 'live'
        || !existing.ends_at
        || new Date(existing.ends_at).getTime() <= Date.now()
        || Number(existing.master_user_id) !== Number(admin.id);
      if (needsRevive) {
        db.prepare(`
          UPDATE rooms
          SET status = 'live', ended_at = NULL, ends_at = ?, master_user_id = ?, ai_cast_enabled = 1
          WHERE id = ?
        `).run(FAR_FUTURE, admin.id, existing.id);
      }
      // Keep at least one AI co-host seat so a human line always gets a reply.
      const aiSeat = db.prepare(`
        SELECT id FROM room_seats
        WHERE room_id = ? AND seat_number > 1 AND occupant_type = 'ai_npc'
        LIMIT 1
      `).get(existing.id);
      if (!aiSeat) {
        const freeSeat = db.prepare(`
          SELECT * FROM room_seats
          WHERE room_id = ? AND seat_number > 1 AND occupant_type = 'empty' AND user_id IS NULL
          ORDER BY seat_number ASC LIMIT 1
        `).get(existing.id);
        if (freeSeat) {
          db.prepare(`
            UPDATE room_seats
            SET occupant_type = 'ai_npc', character_name_snapshot = 'Co-Host',
                character_avatar_snapshot = role_avatar, joined_at = ?, reply_enabled = 1
            WHERE id = ? AND occupant_type = 'empty'
          `).run(new Date().toISOString(), freeSeat.id);
        }
      }
      return existing.id;
    }

    const theme = db.prepare("SELECT * FROM themes WHERE slug = 'discussion' AND is_system = 1").get();
    if (!theme) return null;

    const adminNameRaw = String(admin.display_name || admin.username || 'Host').replace(/\s*\(Persona\s*\d+\)\s*$/i, '').trim();
    const hostName = adminNameRaw || 'Host';
    const hostAvatar = (admin.avatar_url && !String(admin.avatar_url).startsWith('/api/auth/profile-image/'))
      ? admin.avatar_url
      : '/avatars/master-meera.jpg?v=1';
    const code = `RM-ON${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const now = new Date().toISOString();

    let roomId;
    let started = false;
    try {
      db.exec('BEGIN IMMEDIATE');
      started = true;
      const info = db.prepare(`
        INSERT INTO rooms (
          code, master_user_id, theme_id, language_code, title, description,
          duration_minutes, cast_price_inr, spectator_price_inr, spectator_access,
          active_scene_mood, status, ends_at, room_type, capacity, scheduled_start_at,
          topic, primary_genre, story_key, story_title, story_premise, chat_mode,
          story_locked, ai_cast_enabled, is_always_on
        )
        VALUES (?, ?, ?, NULL, ?, ?, 40, 0, 0, 'open_preview', ?, 'live', ?, 'live', 6, NULL,
          ?, 'discussion', 'main', ?, ?, 'story', 0, 1, 1)
      `).run(
        code,
        admin.id,
        theme.id,
        ALWAYS_ON_TITLE,
        ALWAYS_ON_TOPIC,
        theme.ambient_label || 'Open discussion',
        FAR_FUTURE,
        ALWAYS_ON_TOPIC,
        ALWAYS_ON_TITLE,
        ALWAYS_ON_TOPIC
      );
      roomId = Number(info.lastInsertRowid);

      const insertSeat = db.prepare(`
        INSERT INTO room_seats (
          room_id, seat_number, role_name, role_title, role_avatar, role_gender,
          occupant_type, user_id, character_id, character_name_snapshot,
          character_avatar_snapshot, joined_at, reply_enabled
        )
        VALUES (?, ?, ?, ?, ?, 'any', ?, ?, NULL, ?, ?, ?, 1)
      `);
      insertSeat.run(roomId, 1, 'Host', 'Host', hostAvatar, 'master', admin.id, hostName, hostAvatar, now);
      // Two AI co-hosts on separate seat names, so a human can still chat with
      // an AI host even after taking one of these seats.
      insertSeat.run(
        roomId, 2, 'Co-Host', 'Co-Host', '/avatars/role-wildcard-guest.jpg?v=1',
        'ai_npc', null, 'Co-Host', '/avatars/role-wildcard-guest.jpg?v=1', now
      );
      insertSeat.run(
        roomId, 3, 'Co-Host 2', 'Co-Host', '/avatars/role-wildcard-guest.jpg?v=1',
        'ai_npc', null, 'Co-Host 2', '/avatars/role-wildcard-guest.jpg?v=1', now
      );
      for (let seat = 4; seat <= 6; seat += 1) {
        insertSeat.run(
          roomId, seat, `Wildcard Guest ${seat}`, `Wildcard Guest ${seat}`, '/avatars/discussion-guest.jpg',
          'empty', null, '', '', null
        );
      }

      const note = 'Room hamesha open hai. Koi bhi message likho, host reply karega.';
      db.prepare(`
        INSERT INTO room_messages (
          room_id, sender_user_id, sender_character_id, sender_type,
          character_name_snapshot, character_avatar_snapshot, role_name_snapshot,
          masked_content, original_content
        )
        VALUES (?, NULL, NULL, 'system', 'Host', ?, 'Host', ?, ?)
      `).run(roomId, hostAvatar, note, note);
      db.exec('COMMIT');
      started = false;
    } catch (err) {
      if (started) {
        try { db.exec('ROLLBACK'); } catch {}
      }
      throw err;
    }
    return roomId;
  } catch (err) {
    console.error('[always-on-room]', err.message);
    return null;
  }
}
