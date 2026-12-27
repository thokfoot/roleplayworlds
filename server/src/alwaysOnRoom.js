/**
 * Always-on open lounge.
 *
 * One story room stays live forever, owned by the operator admin. A random
 * story world gives it six story characters on the seats: the admin plays one,
 * and the other five are AI that stay silent until a human writes. It never
 * expires and cannot be ended from the normal room UI.
 */
import { config } from './config.js';
import { assignedRoleGender } from './genderNames.js';

const FAR_FUTURE = '2099-12-31T23:59:59.000Z';
const ALWAYS_ON_TITLE = 'Open Lounge';
const GENERIC_SEAT_RX = /^(host|co-host(\s*\d+)?|wildcard guest(\s*\d+)?|guest(\s*\d+)?|participant(\s*\d+)?)$/i;

function roleAvatarFor(role, index, fallback) {
  const raw = String(role.avatar || '').trim();
  if (raw && !raw.includes('api.dicebear.com')) return raw;
  return fallback[index % fallback.length];
}

// A random story world with a full six-character cast.
function pickRandomStory(db) {
  const themes = db.prepare("SELECT * FROM themes WHERE COALESCE(primary_genre, 'roleplay') = 'roleplay'").all();
  const fallbackAvatars = [
    '/avatars/role-lead-stranger.jpg?v=1',
    '/avatars/role-confidant.jpg?v=1',
    '/avatars/role-troublemaker.jpg?v=1',
    '/avatars/role-secret-admirer.jpg?v=1',
    '/avatars/role-wildcard-guest.jpg?v=1',
    '/avatars/discussion-guest.jpg'
  ];
  const candidates = [];
  for (const theme of themes) {
    let roles = [];
    try { roles = JSON.parse(theme.roles_json || '[]'); } catch { roles = []; }
    if (!Array.isArray(roles) || roles.length < 5) continue;
    const cast = roles.slice(0, 6).map((role, index) => {
      const name = String(role?.name || role?.role || `Character ${index + 1}`).trim().slice(0, 40);
      const title = String(role?.role || name || 'Cast').trim().slice(0, 40);
      const avatar = roleAvatarFor(role || {}, index, fallbackAvatars);
      return {
        name: name || `Character ${index + 1}`,
        title: title || 'Cast',
        avatar,
        gender: assignedRoleGender({ name, title }, index)
      };
    });
    if (cast.length === 5) {
      cast.push({
        name: 'Mystery Guest',
        title: 'Wildcard Guest',
        avatar: '/generated/characters/mystery-guest.jpg?v=1',
        gender: 'any'
      });
    }
    candidates.push({ theme, cast: cast.slice(0, 6) });
  }
  if (!candidates.length) return null;
  return candidates[Math.floor(Math.random() * candidates.length)];
}

function needsStorySeed(seats = []) {
  if (!Array.isArray(seats) || seats.length < 6) return true;
  if (seats.some((seat) => seat.occupant_type === 'participant')) return false;
  return seats.some((seat) => GENERIC_SEAT_RX.test(String(seat.role_name || '').trim()));
}

// Put a random story cast on the six seats: seat 1 is the admin, seats 2-6
// are AI characters. A human in a seat is never replaced.
function seedStoryCast(db, room, admin) {
  const picked = pickRandomStory(db);
  if (!picked) return false;
  const { theme, cast } = picked;
  const now = new Date().toISOString();
  const premise = String(theme.description || theme.opening_prompt || '').trim().slice(0, 500)
    || `An open story from ${theme.title}.`;
  const opening = String(theme.opening_prompt || premise).trim().slice(0, 500);
  let started = false;
  try {
    db.exec('BEGIN IMMEDIATE');
    started = true;
    db.prepare(`
      UPDATE rooms
      SET theme_id = ?, title = ?, description = ?, topic = ?, story_key = 'main',
          story_title = ?, story_premise = ?, active_scene_mood = COALESCE(NULLIF(active_scene_mood, ''), ?),
          chat_mode = 'story', ai_cast_enabled = 1, status = 'live', ended_at = NULL, ends_at = ?,
          master_user_id = ?
      WHERE id = ?
    `).run(
      theme.id,
      ALWAYS_ON_TITLE,
      premise,
      premise,
      theme.title || ALWAYS_ON_TITLE,
      premise,
      theme.ambient_label || 'Open story',
      FAR_FUTURE,
      admin.id,
      room.id
    );

    const existingSeats = db.prepare('SELECT * FROM room_seats WHERE room_id = ?').all(room.id);
    const byNumber = new Map(existingSeats.map((seat) => [Number(seat.seat_number), seat]));
    const updateSeat = db.prepare(`
      UPDATE room_seats
      SET role_name = ?, role_title = ?, role_avatar = ?, role_gender = ?,
          occupant_type = ?, user_id = ?, character_id = NULL,
          character_name_snapshot = ?, character_avatar_snapshot = ?,
          is_muted = 0, auto_pilot = 0, reply_enabled = 1, joined_at = ?
      WHERE id = ?
    `);
    const insertSeat = db.prepare(`
      INSERT INTO room_seats (
        room_id, seat_number, role_name, role_title, role_avatar, role_gender,
        occupant_type, user_id, character_id, character_name_snapshot,
        character_avatar_snapshot, joined_at, reply_enabled, auto_pilot, is_muted
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 1, 0, 0)
    `);
    cast.forEach((role, index) => {
      const seatNumber = index + 1;
      const isHost = seatNumber === 1;
      const occupant = isHost ? 'master' : 'ai_npc';
      const userId = isHost ? admin.id : null;
      const joinedAt = now;
      const existing = byNumber.get(seatNumber);
      if (existing) {
        updateSeat.run(
          role.name, role.title, role.avatar, role.gender,
          occupant, userId,
          role.name, role.avatar,
          joinedAt, existing.id
        );
      } else {
        insertSeat.run(
          room.id, seatNumber, role.name, role.title, role.avatar, role.gender,
          occupant, userId, role.name, role.avatar, joinedAt
        );
      }
    });
    const note = `Nayi kahani: ${theme.title}. ${opening}`;
    db.prepare(`
      INSERT INTO room_messages (
        room_id, sender_user_id, sender_character_id, sender_type,
        character_name_snapshot, character_avatar_snapshot, role_name_snapshot,
        masked_content, original_content
      )
      VALUES (?, NULL, NULL, 'system', 'Story', ?, 'Story', ?, ?)
    `).run(room.id, cast[0]?.avatar || '', note, note);
    db.exec('COMMIT');
    started = false;
    return true;
  } catch (err) {
    if (started) {
      try { db.exec('ROLLBACK'); } catch {}
    }
    throw err;
  }
}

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
      const seats = db.prepare('SELECT * FROM room_seats WHERE room_id = ? ORDER BY seat_number ASC').all(existing.id);
      if (needsStorySeed(seats)) {
        seedStoryCast(db, existing, admin);
        return existing.id;
      }
      // Keep at least one AI story character so a human line always gets a reply.
      if (!seats.some((seat) => seat.seat_number > 1 && seat.occupant_type === 'ai_npc')) {
        const freeSeat = seats.find((seat) => seat.seat_number > 1 && seat.occupant_type === 'empty' && seat.user_id == null);
        if (freeSeat) {
          db.prepare(`
            UPDATE room_seats
            SET occupant_type = 'ai_npc', character_name_snapshot = ?, character_avatar_snapshot = ?,
                joined_at = ?, reply_enabled = 1
            WHERE id = ? AND occupant_type = 'empty'
          `).run(freeSeat.role_name || 'Guest', freeSeat.role_avatar || '', new Date().toISOString(), freeSeat.id);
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
    const initialTopic = 'Always-on story lounge. Pick a role and join the scene.';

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
        initialTopic,
        theme.ambient_label || 'Open story',
        FAR_FUTURE,
        initialTopic,
        ALWAYS_ON_TITLE,
        initialTopic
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
      for (let seat = 2; seat <= 6; seat += 1) {
        insertSeat.run(roomId, seat, `Guest ${seat}`, `Guest ${seat}`, '/avatars/discussion-guest.jpg', 'ai_npc', null, `Guest ${seat}`, '/avatars/discussion-guest.jpg', now);
      }
      db.exec('COMMIT');
      started = false;
    } catch (err) {
      if (started) {
        try { db.exec('ROLLBACK'); } catch {}
      }
      throw err;
    }

    const created = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
    if (created) seedStoryCast(db, created, admin);
    return roomId;
  } catch (err) {
    console.error('[always-on-room]', err.message);
    return null;
  }
}
