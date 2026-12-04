import express from 'express';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { clearAiTimersForRoom, getDefaultAiPersonaName, scheduleAiNpcReply } from '../aiNpcResponder.js';
import { getActiveRoomPass } from '../db.js';
import { createRateLimiter, getClientIp } from '../rateLimit.js';
import { expireElapsedRooms, isRoomExpired } from '../roomExpiry.js';
import { applyWordMasking } from '../wordMasker.js';
import { getRoomContentAccess } from '../roomAccess.js';
import { requestGoogleTranslations } from '../googleTranslation.js';

export function createRoomRoutes(db, { requireAuth, optionalAuth, requireRole, broadcastToRoom }) {
  const router = express.Router();

  const messageAccountLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 30,
    keyGenerator: (req) => `msg:user:${req.user?.id || getClientIp(req)}`,
    message: 'You are sending messages too quickly. Please wait a moment.'
  });
  const messageIpLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 60,
    keyGenerator: (req) => `msg:ip:${getClientIp(req)}`,
    message: 'Too many room messages from this IP. Please slow down.'
  });
  const translationAccountLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 20,
    keyGenerator: (req) => `translation:user:${req.user?.id || getClientIp(req)}`,
    message: 'Too many translation requests. Please wait a moment.'
  });
  const translationIpLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 60,
    keyGenerator: (req) => `translation:ip:${getClientIp(req)}`,
    message: 'Too many translation requests from this IP. Please wait a moment.'
  });
  const leaveAccountLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 10,
    keyGenerator: (req) => `leave:user:${req.user?.id || getClientIp(req)}`,
    message: 'Too many leave requests. Please wait a moment.'
  });
  const joinAccountLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 10,
    keyGenerator: (req) => `join:user:${req.user?.id || getClientIp(req)}`,
    message: 'Too many seat join attempts. Please wait a moment.'
  });

  function getLiveRoomOrRespond(roomId, res) {
    const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
    if (!room || isRoomExpired(room)) {
      if (room) expireElapsedRooms(db, broadcastToRoom);
      res.status(410).json({ error: 'Live room not found or episode has ended.' });
      return null;
    }
    return room;
  }

  function getRoomSummary(room) {
    const theme = db.prepare('SELECT * FROM themes WHERE id = ?').get(room.theme_id);
    const master = db.prepare('SELECT id, username, display_name, avatar_url, payout_kyc_status FROM users WHERE id = ?').get(room.master_user_id);
    const seats = db.prepare('SELECT * FROM room_seats WHERE room_id = ? ORDER BY seat_number ASC').all(room.id);
    const spectatorCount = db.prepare("SELECT COUNT(*) AS count FROM room_spectators WHERE room_id = ? AND status IN ('preview','paid')").get(room.id).count;
    const occupiedParticipantSeats = seats.filter((s) => s.seat_number > 1 && s.occupant_type === 'participant').length;

    return {
      ...room,
      theme: theme
        ? {
            id: theme.id,
            slug: theme.slug,
            title: theme.title,
            category: theme.category,
            backdrop_gradient: theme.backdrop_gradient,
            ambient_label: theme.ambient_label,
            polls: JSON.parse(theme.polls_json || '[]')
          }
        : null,
      master: master
        ? {
            id: master.id,
            username: master.username,
            display_name: master.display_name,
            avatar_url: master.avatar_url,
            verified_creator: master.payout_kyc_status === 'approved'
          }
        : null,
      seats,
      occupied_participant_seats: occupiedParticipantSeats,
      spectator_count: spectatorCount
    };
  }

  router.get('/', optionalAuth, (req, res) => {
    expireElapsedRooms(db, broadcastToRoom);
    const statusFilter = req.query.status === 'ended' ? 'ended' : 'live';
    const rooms = db.prepare('SELECT * FROM rooms WHERE status = ? ORDER BY id DESC LIMIT 40').all(statusFilter);
    return res.json({ rooms: rooms.map(getRoomSummary) });
  });

  router.post('/', requireAuth, requireRole('master', 'admin'), (req, res) => {
    expireElapsedRooms(db, broadcastToRoom);
    // Enforce: 1 Master = 1 Live Room at a time
    const existingLive = db.prepare("SELECT id, code, title FROM rooms WHERE master_user_id = ? AND status = 'live'").get(req.user.id);
    if (existingLive) {
      return res.status(409).json({
        error: `You already have a live room (${existingLive.code}: ${existingLive.title}). End it before starting a new one.`
      });
    }

    const themeId = Number(req.body.theme_id);
    const theme = db.prepare('SELECT * FROM themes WHERE id = ?').get(themeId);
    if (!theme) {
      return res.status(400).json({ error: 'Valid theme_id is required.' });
    }

    const duration = Number(req.body.duration_minutes);
    if (![20, 30, 40].includes(duration)) {
      return res.status(400).json({ error: 'Duration must be 20, 30, or 40 minutes.' });
    }

    const title = String(req.body.title || theme.title).trim().slice(0, 80);
    const description = String(req.body.description || theme.description).trim().slice(0, 250);
    const castPrice = Math.max(0, Math.min(999, Number(req.body.cast_price_inr ?? 49)));
    const spectatorPrice = Math.max(0, Math.min(499, Number(req.body.spectator_price_inr ?? 19)));
    const spectatorAccess = req.body.spectator_access === 'approval_only' ? 'approval_only' : 'open_preview';

    const themeRoles = JSON.parse(theme.roles_json || '[]');
    const customRoles = Array.isArray(req.body.roles) && req.body.roles.length === 5 ? req.body.roles : themeRoles;
    if (customRoles.length !== 5) {
      return res.status(400).json({ error: 'Exactly 5 unique participant roles are required.' });
    }
    const resolvedRoles = customRoles.map((role, idx) => ({
      name: typeof role === 'string'
        ? role.trim()
        : String(role?.role || `Role ${idx + 1}`).trim(),
      avatar: typeof role === 'object' && role ? role.avatar : ''
    }));
    const normalizedRoleNames = resolvedRoles.map((role) => role.name.toLowerCase());
    if (resolvedRoles.some((role) => !role.name) || new Set(normalizedRoleNames).size !== 5) {
      return res.status(400).json({ error: 'Exactly 5 unique participant roles are required.' });
    }

    const masterChar = db.prepare('SELECT * FROM characters WHERE user_id = ? ORDER BY id ASC LIMIT 1').get(req.user.id);
    const customMasterName = String(req.body.master_character_name || '').trim().slice(0, 40);
    const resolvedMasterName = customMasterName || (masterChar ? masterChar.name : req.user.display_name);
    const code = `RM-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
    const endsAt = new Date(Date.now() + duration * 60 * 1000).toISOString();

    let roomId;
    let transactionStarted = false;
    try {
      db.exec('BEGIN IMMEDIATE');
      transactionStarted = true;
      const info = db.prepare(`
        INSERT INTO rooms (code, master_user_id, theme_id, title, description, duration_minutes, cast_price_inr, spectator_price_inr, spectator_access, active_scene_mood, status, ends_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'live', ?)
      `).run(code, req.user.id, theme.id, title, description, duration, castPrice, spectatorPrice, spectatorAccess, theme.ambient_label, endsAt);
      roomId = Number(info.lastInsertRowid);

      const insertSeat = db.prepare(`
        INSERT INTO room_seats (room_id, seat_number, role_name, role_avatar, occupant_type, user_id, character_id, character_name_snapshot, character_avatar_snapshot, joined_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      // Group chat / seat avatars always use a fictional character portrait (NEVER personal user profile avatar)
      const fallbackMasterChatAvatar = req.user.username === 'master_kabir'
        ? '/avatars/master-kabir.jpg?v=1'
        : '/avatars/master-meera.jpg?v=1';
      const masterChatAvatar = (masterChar && masterChar.avatar_url && !masterChar.avatar_url.startsWith('/api/auth/profile-image/') && masterChar.avatar_url !== req.user.avatar_url)
        ? masterChar.avatar_url
        : fallbackMasterChatAvatar;

      insertSeat.run(
        roomId,
        1,
        'Story Master',
        masterChatAvatar,
        'master',
        req.user.id,
        masterChar ? masterChar.id : null,
        resolvedMasterName,
        masterChatAvatar,
        new Date().toISOString()
      );

      const roleFallbackPool = [
        '/avatars/role-lead-stranger.jpg?v=1',
        '/avatars/role-confidant.jpg?v=1',
        '/avatars/role-troublemaker.jpg?v=1',
        '/avatars/role-secret-admirer.jpg?v=1',
        '/avatars/role-wildcard-guest.jpg?v=1',
      ];
      resolvedRoles.forEach(({ name: roleName, avatar: rawAvatar }, idx) => {
        const roleAvatar = (rawAvatar && !rawAvatar.includes('api.dicebear.com'))
          ? rawAvatar
          : roleFallbackPool[idx % roleFallbackPool.length];
        insertSeat.run(roomId, idx + 2, roleName, roleAvatar, 'empty', null, null, '', '', null);
      });

      // Opening prompt message from Master
      db.prepare(`
        INSERT INTO room_messages (room_id, sender_user_id, sender_character_id, sender_type, character_name_snapshot, character_avatar_snapshot, role_name_snapshot, masked_content, original_content)
        VALUES (?, ?, ?, 'master', ?, ?, 'Story Master', ?, ?)
      `).run(
        roomId,
        req.user.id,
        masterChar ? masterChar.id : null,
        resolvedMasterName,
        masterChatAvatar,
        theme.opening_prompt,
        theme.opening_prompt
      );

      // Notify followers
      const followers = db.prepare('SELECT follower_user_id FROM master_follows WHERE master_user_id = ?').all(req.user.id);
      const insertNotif = db.prepare("INSERT INTO notifications (user_id, kind, title, body) VALUES (?, 'room_start', ?, ?)");
      for (const f of followers) {
        insertNotif.run(f.follower_user_id, `${req.user.display_name} started a live episode!`, `Join "${title}" (${duration} min) before the 5 cast seats fill up.`);
      }

      db.exec('COMMIT');
      transactionStarted = false;
    } catch (err) {
      if (transactionStarted) db.exec('ROLLBACK');
      if (!String(err.message).includes('rooms.master_user_id')) throw err;
      const current = db.prepare("SELECT code, title FROM rooms WHERE master_user_id = ? AND status = 'live'").get(req.user.id);
      return res.status(409).json({
        error: current
          ? `You already have a live room (${current.code}: ${current.title}). End it before starting a new one.`
          : 'A live room is already active for this Master.'
      });
    }

    const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
    return res.status(201).json({ room: getRoomSummary(room) });
  });

  router.get('/:id', optionalAuth, (req, res) => {
    const roomId = Number(req.params.id);
    let room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
    if (!room) return res.status(404).json({ error: 'Room not found.' });
    if (room.status === 'live' && isRoomExpired(room)) {
      expireElapsedRooms(db, broadcastToRoom);
      room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
    }

    const summary = getRoomSummary(room);

    let blockedIds = new Set();
    let userSeat = null;
    let userSpectator = null;
    let isFollowingMaster = false;
    let activePass = null;

    if (req.user) {
      const blocks = db.prepare('SELECT blocked_user_id FROM user_blocks WHERE blocker_user_id = ?').all(req.user.id);
      blockedIds = new Set(blocks.map((b) => b.blocked_user_id));
      userSeat = summary.seats.find((s) => s.user_id === req.user.id) || null;
      userSpectator = db.prepare('SELECT * FROM room_spectators WHERE room_id = ? AND user_id = ?').get(roomId, req.user.id) || null;
      activePass = getActiveRoomPass(db, req.user.id, roomId);
      if (activePass && userSpectator?.status !== 'kicked') {
        userSpectator = {
          ...(userSpectator || { room_id: roomId, user_id: req.user.id }),
          status: 'paid',
          comp_pass: true,
          pass_type: activePass.pass_type
        };
      }
      isFollowingMaster = Boolean(db.prepare('SELECT 1 FROM master_follows WHERE follower_user_id = ? AND master_user_id = ?').get(req.user.id, room.master_user_id));
    }

    const mayViewContent = room.status === 'ended'
      || Boolean(req.user && getRoomContentAccess(db, room, req.user.id).allowed);

    // Fetch messages — STRICTLY omit original_content from normal room API
    const rawMsgs = db.prepare(`
      SELECT id, room_id, sender_user_id, sender_character_id, sender_type,
             character_name_snapshot, character_avatar_snapshot, role_name_snapshot,
             masked_content, media_id, is_hidden, created_at
      FROM (
        SELECT id, room_id, sender_user_id, sender_character_id, sender_type,
               character_name_snapshot, character_avatar_snapshot, role_name_snapshot,
               masked_content, media_id, is_hidden, created_at
        FROM room_messages
        WHERE room_id = ? AND is_hidden = 0
        ORDER BY id DESC
        LIMIT 200
      ) latest
      ORDER BY id ASC
    `).all(roomId);

    const messages = mayViewContent ? rawMsgs
      .filter((m) => !m.sender_user_id || !blockedIds.has(m.sender_user_id))
      .map((m) => {
        let media = null;
        if (m.media_id) {
          const mediaRow = db.prepare("SELECT id, media_type, moderation_status FROM media_items WHERE id = ? AND moderation_status = 'approved'").get(m.media_id);
          if (mediaRow) {
            media = { id: mediaRow.id, media_type: mediaRow.media_type, url: `/api/media/${mediaRow.id}/view` };
          }
        }
        return {
          ...m,
          content: m.masked_content,
          media
        };
      }) : [];

    // Fetch polls + tallies
    const polls = mayViewContent ? db.prepare('SELECT * FROM room_polls WHERE room_id = ? ORDER BY id DESC').all(roomId).map((p) => {
      const options = JSON.parse(p.options_json || '[]');
      const votes = db.prepare('SELECT option_index, COUNT(*) AS cnt FROM room_poll_votes WHERE poll_id = ? GROUP BY option_index').all(p.id);
      const counts = options.map((_, idx) => votes.find((v) => v.option_index === idx)?.cnt || 0);
      const myVote = req.user
        ? db.prepare('SELECT option_index FROM room_poll_votes WHERE poll_id = ? AND user_id = ?').get(p.id, req.user.id)?.option_index ?? null
        : null;
      return {
        id: p.id,
        question: p.question,
        options,
        counts,
        my_vote: myVote,
        is_active: Boolean(p.is_active),
        created_at: p.created_at
      };
    }) : [];

    // Pending spectators list (visible to Master)
    const pendingSpectators = req.user && req.user.id === room.master_user_id
      ? db.prepare(`
          SELECT rs.user_id, u.username, u.display_name, u.avatar_url, rs.preview_started_at
          FROM room_spectators rs
          JOIN users u ON u.id = rs.user_id
          WHERE rs.room_id = ? AND rs.status = 'pending_approval'
        `).all(roomId)
      : [];

    // Approved media gallery for this room
    const approvedMedia = mayViewContent
      ? db.prepare("SELECT id, media_type, original_filename, created_at FROM media_items WHERE room_id = ? AND moderation_status = 'approved' ORDER BY id DESC").all(roomId)
        .map((m) => ({ ...m, url: `/api/media/${m.id}/view` }))
      : [];

    // Compute preview expiry for spectators
    let previewSecondsRemaining = null;
    if (userSpectator && userSpectator.status === 'preview') {
      const elapsedSec = Math.floor((Date.now() - new Date(userSpectator.preview_started_at).getTime()) / 1000);
      previewSecondsRemaining = Math.max(0, 300 - elapsedSec);
    }

    return res.json({
      room: summary,
      messages,
      polls,
      approved_media: approvedMedia,
      viewer_state: {
        seat: userSeat,
        spectator: userSpectator,
        complimentary_pass: activePass
          ? {
              id: activePass.id,
              pass_type: activePass.pass_type,
              room_id: activePass.room_id,
              note: activePass.note,
              expires_at: activePass.expires_at
            }
          : null,
        preview_seconds_remaining: previewSecondsRemaining,
        is_master: req.user ? req.user.id === room.master_user_id : false,
        is_following_master: isFollowingMaster
      },
      pending_spectators: pendingSpectators
    });
  });

  // Join an empty cast seat (only requires no payment if room.cast_price_inr === 0; paid seats use /api/payments/checkout)
  router.post('/:id/join-cast', requireAuth, joinAccountLimiter, (req, res) => {
    const roomId = Number(req.params.id);
    const seatNumber = Number(req.body.seat_number);
    const characterId = Number(req.body.character_id);

    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    if (room.master_user_id === req.user.id) {
      return res.status(400).json({ error: 'You are already the Story Master of this room.' });
    }

    const existingSeat = db.prepare('SELECT * FROM room_seats WHERE room_id = ? AND user_id = ?').get(roomId, req.user.id);
    if (existingSeat) {
      return res.status(409).json({ error: 'One account cannot occupy duplicate cast seats in the same room.' });
    }

    const kickedSpec = db.prepare("SELECT id FROM room_spectators WHERE room_id = ? AND user_id = ? AND status = 'kicked'").get(roomId, req.user.id);
    if (kickedSpec) {
      return res.status(403).json({ error: 'You were removed from this room by the Master.' });
    }

    const targetSeat = db.prepare('SELECT * FROM room_seats WHERE room_id = ? AND seat_number = ?').get(roomId, seatNumber);
    if (!targetSeat || seatNumber < 2 || seatNumber > 6) {
      return res.status(400).json({ error: 'Invalid cast seat.' });
    }
    if (targetSeat.occupant_type !== 'empty' && targetSeat.occupant_type !== 'ai_npc') {
      return res.status(409).json({ error: 'This character role is already occupied.' });
    }

    const character = db.prepare('SELECT * FROM characters WHERE id = ? AND user_id = ?').get(characterId, req.user.id);
    if (!character) {
      return res.status(400).json({ error: 'Select one of your valid Character Passports.' });
    }

    // If paid seat, allow either paid payment OR admin-granted complimentary cast/all-access pass
    const activePass = getActiveRoomPass(db, req.user.id, roomId);
    const hasCastCompPass = Boolean(activePass && (activePass.pass_type === 'cast_seat' || activePass.pass_type === 'all_access'));
    if (room.cast_price_inr > 0 && !hasCastCompPass) {
      const paid = db.prepare(`
        SELECT id FROM payments
        WHERE user_id = ? AND room_id = ? AND purchase_type = 'cast_seat' AND status = 'paid'
        ORDER BY id DESC LIMIT 1
      `).get(req.user.id, roomId);
      if (!paid) {
        return res.status(402).json({
          error: `Cast seat requires ₹${room.cast_price_inr} ticket payment first.`,
          payment_required: true,
          price_inr: room.cast_price_inr
        });
      }
    }

    const customCharName = String(req.body.character_name || '').trim().slice(0, 40);
    const resolvedCharName = customCharName.length >= 2 ? customCharName : character.name;

    let joined;
    try {
      db.exec('BEGIN IMMEDIATE');
      const roomNow = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
      if (!roomNow || isRoomExpired(roomNow)) {
        db.exec('ROLLBACK');
        expireElapsedRooms(db, broadcastToRoom);
        return res.status(410).json({ error: 'Live room not found or episode has ended.' });
      }
      if (db.prepare('SELECT id FROM room_seats WHERE room_id = ? AND user_id = ?').get(roomId, req.user.id)) {
        db.exec('ROLLBACK');
        return res.status(409).json({ error: 'One account cannot occupy duplicate cast seats in the same room.' });
      }
      if (roomNow.cast_price_inr > 0) {
        const activePassNow = getActiveRoomPass(db, req.user.id, roomId);
        const hasCastPassNow = Boolean(activePassNow && ['cast_seat', 'all_access'].includes(activePassNow.pass_type));
        const paidNow = db.prepare(`
          SELECT id FROM payments
          WHERE user_id = ? AND room_id = ? AND purchase_type = 'cast_seat' AND status = 'paid'
          ORDER BY id DESC LIMIT 1
        `).get(req.user.id, roomId);
        if (!hasCastPassNow && !paidNow) {
          db.exec('ROLLBACK');
          return res.status(402).json({
            error: `Cast seat requires ₹${roomNow.cast_price_inr} ticket payment first.`,
            payment_required: true,
            price_inr: roomNow.cast_price_inr
          });
        }
      }
      const spectatorMute = db.prepare(
        'SELECT is_muted FROM room_spectators WHERE room_id = ? AND user_id = ?'
      ).get(roomId, req.user.id);
      joined = db.prepare(`
        UPDATE room_seats
        SET occupant_type = 'participant', user_id = ?, character_id = ?,
            character_name_snapshot = ?, character_avatar_snapshot = ?, is_muted = ?, joined_at = ?
        WHERE id = ? AND occupant_type IN ('empty','ai_npc') AND user_id IS NULL
      `).run(
        req.user.id,
        character.id,
        resolvedCharName,
        character.avatar_url,
        spectatorMute?.is_muted ? 1 : 0,
        new Date().toISOString(),
        targetSeat.id
      );
      if (joined.changes !== 1) {
        db.exec('ROLLBACK');
        return res.status(409).json({ error: 'This character role is already occupied.' });
      }

      const participation = db.prepare(`
        INSERT OR IGNORE INTO room_cast_participation (room_id, user_id, character_id)
        VALUES (?, ?, ?)
      `).run(roomId, req.user.id, character.id);
      if (participation.changes === 1) {
        db.prepare('UPDATE characters SET episodes_played = episodes_played + 1 WHERE id = ?').run(character.id);
      }

      const joinText = `${resolvedCharName} stepped into the story as ${targetSeat.role_name}.`;
      db.prepare(`
        INSERT INTO room_messages (room_id, sender_user_id, sender_character_id, sender_type, character_name_snapshot, character_avatar_snapshot, role_name_snapshot, masked_content, original_content)
        VALUES (?, ?, ?, 'system', ?, ?, ?, ?, ?)
      `).run(roomId, req.user.id, character.id, resolvedCharName, character.avatar_url, targetSeat.role_name, joinText, joinText);
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch {}
      if (String(err.message).includes('idx_room_seats_one_seat_per_user')
        || String(err.message).includes('room_seats.room_id, room_seats.user_id')) {
        return res.status(409).json({ error: 'One account cannot occupy duplicate cast seats in the same room.' });
      }
      throw err;
    }

    broadcastToRoom(roomId, 'room_updated', { roomId });
    const seats = db.prepare('SELECT * FROM room_seats WHERE room_id = ? ORDER BY seat_number ASC').all(roomId);
    return res.json({ ok: true, seats });
  });

  // Participant self-vacate: only the account occupying a cast seat can vacate it.
  router.post('/:id/leave', requireAuth, leaveAccountLimiter, (req, res) => {
    const roomId = Number(req.params.id);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;

    const seat = db.prepare(`
      SELECT * FROM room_seats
      WHERE room_id = ? AND user_id = ? AND seat_number > 1 AND occupant_type = 'participant'
    `).get(roomId, req.user.id);
    if (!seat) {
      return res.json({ ok: true, already_left: true, seat_number: null });
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      const roomNow = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
      if (!roomNow || isRoomExpired(roomNow)) {
        db.exec('ROLLBACK');
        expireElapsedRooms(db, broadcastToRoom);
        return res.status(410).json({ error: 'Live room not found or episode has ended.' });
      }

      const vacated = db.prepare(`
        UPDATE room_seats
        SET occupant_type = 'empty', user_id = NULL, character_id = NULL,
            character_name_snapshot = '', character_avatar_snapshot = '', joined_at = NULL
        WHERE id = ? AND user_id = ? AND occupant_type = 'participant' AND seat_number > 1
      `).run(seat.id, req.user.id);
      if (vacated.changes !== 1) {
        db.exec('ROLLBACK');
        return res.status(409).json({ error: 'This cast seat is no longer occupied by you.' });
      }

      db.prepare(`
        INSERT INTO room_spectators (room_id, user_id, status, is_muted)
        VALUES (?, ?, 'preview', ?)
        ON CONFLICT(room_id, user_id) DO UPDATE SET is_muted = excluded.is_muted
      `).run(roomId, req.user.id, seat.is_muted ? 1 : 0);

      const characterName = String(seat.character_name_snapshot || 'A participant').trim();
      db.prepare(`
        INSERT INTO room_messages (
          room_id, sender_user_id, sender_character_id, sender_type,
          character_name_snapshot, character_avatar_snapshot, role_name_snapshot,
          masked_content, original_content
        )
        VALUES (?, ?, NULL, 'system', ?, ?, ?, ?, ?)
      `).run(
        roomId,
        req.user.id,
        characterName,
        String(seat.character_avatar_snapshot || ''),
        String(seat.role_name || ''),
        `${characterName} left the cast seat.`,
        `${characterName} left the cast seat.`
      );
      db.exec('COMMIT');
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch {}
      throw err;
    }

    const publicDeparture = {
      id: `departure-${roomId}-${Date.now()}`,
      room_id: roomId,
      sender_type: 'system',
      character_name_snapshot: 'System',
      role_name_snapshot: '',
      content: `${String(seat.character_name_snapshot || 'A participant').trim()} left the cast seat.`,
      media: null,
      created_at: new Date().toISOString()
    };
    try {
      broadcastToRoom(roomId, 'new_message', publicDeparture);
    } catch {}
    try {
      broadcastToRoom(roomId, 'room_updated', { roomId });
    } catch {}
    return res.json({ ok: true, seat_number: seat.seat_number });
  });

  router.post('/:id/ws-ticket', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    const access = getRoomContentAccess(db, room, req.user.id);
    if (!access.allowed) {
      return res.status(403).json({ error: 'Room access is not available.' });
    }

    const ticket = crypto.randomBytes(32).toString('base64url');
    const tokenHash = crypto.createHash('sha256').update(ticket).digest('hex');
    const expiresAt = new Date(Date.now() + 30_000).toISOString();
    db.prepare("DELETE FROM websocket_tickets WHERE datetime(expires_at) <= datetime('now')").run();
    db.prepare('INSERT INTO websocket_tickets (token_hash, room_id, user_id, expires_at) VALUES (?, ?, ?, ?)')
      .run(tokenHash, roomId, req.user.id, expiresAt);
    return res.status(201).json({ ticket, expires_in_seconds: 30 });
  });

  // Enter as spectator (5-min free preview if open_preview, or pending approval if private)
  router.post('/:id/spectate', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;

    const activePass = getActiveRoomPass(db, req.user.id, roomId);
    const existing = db.prepare('SELECT * FROM room_spectators WHERE room_id = ? AND user_id = ?').get(roomId, req.user.id);
    if (existing) {
      if (existing.status === 'kicked') {
        return res.status(403).json({ error: 'You were removed from this room.' });
      }
      if (activePass && existing.status !== 'paid') {
        db.prepare('UPDATE room_spectators SET status = ?, paid_at = ? WHERE id = ?')
          .run('paid', new Date().toISOString(), existing.id);
        const updated = db.prepare('SELECT * FROM room_spectators WHERE id = ?').get(existing.id);
        broadcastToRoom(roomId, 'room_updated', { roomId });
        return res.json({ spectator: { ...updated, comp_pass: true, pass_type: activePass.pass_type } });
      }
      return res.json({ spectator: activePass ? { ...existing, comp_pass: true, pass_type: activePass.pass_type } : existing });
    }

    const status = activePass ? 'paid' : (room.spectator_access === 'approval_only' ? 'pending_approval' : 'preview');
    db.prepare('INSERT INTO room_spectators (room_id, user_id, status, preview_started_at, paid_at) VALUES (?, ?, ?, ?, ?)')
      .run(roomId, req.user.id, status, new Date().toISOString(), activePass ? new Date().toISOString() : null);

    const created = db.prepare('SELECT * FROM room_spectators WHERE room_id = ? AND user_id = ?').get(roomId, req.user.id);
    broadcastToRoom(roomId, 'room_updated', { roomId });
    return res.json({ spectator: created });
  });

  router.post('/:id/spectators/:userId/approve', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const targetUserId = Number(req.params.userId);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    if (room.master_user_id !== req.user.id) {
      return res.status(403).json({ error: 'Only the room Master can approve spectators.' });
    }
    const approve = req.body.approve !== false;
    db.prepare('UPDATE room_spectators SET status = ?, preview_started_at = ? WHERE room_id = ? AND user_id = ?')
      .run(approve ? 'preview' : 'kicked', new Date().toISOString(), roomId, targetUserId);
    broadcastToRoom(roomId, 'room_updated', { roomId });
    return res.json({ ok: true });
  });

  // Master toggles AI NPC in an empty seat (explicitly labeled AI Character)
  router.post('/:id/seats/:seatNumber/ai-npc', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const seatNumber = Number(req.params.seatNumber);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    if (room.master_user_id !== req.user.id) {
      return res.status(403).json({ error: 'Only the room Master can toggle AI NPCs.' });
    }
    const seat = db.prepare('SELECT * FROM room_seats WHERE room_id = ? AND seat_number = ?').get(roomId, seatNumber);
    if (!seat || seatNumber < 2 || seatNumber > 6) {
      return res.status(400).json({ error: 'Invalid seat.' });
    }
    if (seat.occupant_type === 'participant') {
      return res.status(409).json({ error: 'A real participant is occupying this seat.' });
    }

    const enable = req.body?.enable !== undefined ? Boolean(req.body.enable) : seat.occupant_type === 'empty';
    const customAiName = String(req.body?.character_name || '').trim().slice(0, 40);
    const aiPersonaName = customAiName || getDefaultAiPersonaName(seat.role_name, seatNumber);

    db.prepare(`
      UPDATE room_seats
      SET occupant_type = ?, character_name_snapshot = ?, character_avatar_snapshot = ?, joined_at = ?
      WHERE id = ?
    `).run(
      enable ? 'ai_npc' : 'empty',
      enable ? aiPersonaName : '',
      enable ? seat.role_avatar : '',
      enable ? new Date().toISOString() : null,
      seat.id
    );

    broadcastToRoom(roomId, 'room_updated', { roomId });

    if (enable) {
      scheduleAiNpcReply({
        db,
        broadcastToRoom,
        roomId,
        preferredSeatNumber: seatNumber,
        mode: 'intro',
        cfg: config
      });
    } else {
      clearAiTimersForRoom(roomId);
      broadcastToRoom(roomId, 'ai_typing', { roomId, seat_number: seatNumber, is_typing: false });
    }

    return res.json({ ok: true });
  });

  router.post('/:id/messages/translate', requireAuth, translationAccountLimiter, translationIpLimiter, async (req, res) => {
    const roomId = Number(req.params.id);
    if (!Number.isSafeInteger(roomId) || roomId < 1) {
      return res.status(400).json({ error: 'A valid room ID is required.' });
    }
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;

    if (!getRoomContentAccess(db, room, req.user.id).allowed) {
      return res.status(403).json({ error: "You do not have access to this room's chat." });
    }

    const messageIds = req.body?.message_ids;
    if (
      !Array.isArray(messageIds)
      || messageIds.length < 1
      || messageIds.length > 20
      || messageIds.some((id) => !Number.isSafeInteger(id) || id < 1)
    ) {
      return res.status(400).json({ error: 'Provide between 1 and 20 valid message IDs.' });
    }

    const targetLanguage = String(req.body?.target_language || '').toLowerCase();
    if (!['en', 'hi'].includes(targetLanguage)) {
      return res.status(400).json({ error: 'Target language must be English or Hindi.' });
    }
    if (!config.googleTranslateApiKey) {
      return res.status(503).json({ error: 'Chat translation is not configured on this server.' });
    }

    const uniqueIds = [...new Set(messageIds)];
    const placeholders = uniqueIds.map(() => '?').join(', ');
    const blockedIds = new Set(
      db.prepare('SELECT blocked_user_id FROM user_blocks WHERE blocker_user_id = ?')
        .all(req.user.id)
        .map((row) => row.blocked_user_id)
    );
    const rows = db.prepare(`
      SELECT id, sender_user_id, masked_content
      FROM room_messages
      WHERE room_id = ? AND is_hidden = 0 AND id IN (${placeholders})
    `).all(roomId, ...uniqueIds);
    const visibleById = new Map(
      rows
        .filter((row) => !row.sender_user_id || !blockedIds.has(row.sender_user_id))
        .map((row) => [row.id, row])
    );
    const visibleMessages = uniqueIds.map((id) => visibleById.get(id)).filter(Boolean);
    if (!visibleMessages.length) return res.json({ translations: [] });

    const texts = visibleMessages.map((message) => message.masked_content);
    const totalCharacters = texts.reduce((total, text) => total + Array.from(text).length, 0);
    if (totalCharacters > 20_000) {
      return res.status(413).json({ error: 'The selected messages are too long to translate together.' });
    }

    try {
      const translatedTexts = await requestGoogleTranslations(
        texts,
        targetLanguage,
        config.googleTranslateApiKey
      );
      return res.json({
        translations: visibleMessages.map((message, index) => ({
          message_id: message.id,
          content: translatedTexts[index]
        }))
      });
    } catch {
      return res.status(502).json({ error: 'Translation service is unavailable. Original messages are unchanged.' });
    }
  });

  // Send message in live room (with Section 11 Word Masking + Silent 5-in-5min Admin Alert)
  router.post('/:id/messages', requireAuth, messageAccountLimiter, messageIpLimiter, (req, res) => {
    const roomId = Number(req.params.id);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    if (req.user.account_status === 'muted') {
      return res.status(403).json({ error: 'Your account is temporarily muted from sending messages.' });
    }

    const seat = db.prepare('SELECT * FROM room_seats WHERE room_id = ? AND user_id = ?').get(roomId, req.user.id);
    if (!seat) {
      return res.status(403).json({ error: 'Only active Cast members and the Master can chat in the story.' });
    }
    if (seat.is_muted) {
      return res.status(403).json({ error: 'You have been muted in this room by the Master.' });
    }

    const rawContent = String(req.body.content || '').trim().slice(0, 800);
    const mediaId = req.body.media_id ? Number(req.body.media_id) : null;
    if (!rawContent && !mediaId) {
      return res.status(400).json({ error: 'Message text or approved media is required.' });
    }

    if (mediaId) {
      if (seat.occupant_type !== 'master') {
        return res.status(403).json({ error: 'Only the Story Master can share media in this room.' });
      }
      const mediaRow = db.prepare("SELECT * FROM media_items WHERE id = ? AND room_id = ? AND moderation_status = 'approved'").get(mediaId, roomId);
      if (!mediaRow) {
        return res.status(400).json({ error: 'Media is either pending moderation or rejected.' });
      }
    }

    const dictEntries = db.prepare('SELECT word, enabled FROM word_dictionary WHERE enabled = 1').all();
    const { maskedText, matchCount, matchedTerms } = applyWordMasking(rawContent, dictEntries);

    const senderType = seat.occupant_type === 'master' ? 'master' : 'participant';
    const info = db.prepare(`
      INSERT INTO room_messages (room_id, sender_user_id, sender_character_id, sender_type, character_name_snapshot, character_avatar_snapshot, role_name_snapshot, masked_content, original_content, mask_hit_count, media_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      roomId,
      req.user.id,
      seat.character_id,
      senderType,
      seat.character_name_snapshot,
      seat.character_avatar_snapshot,
      seat.role_name,
      maskedText,
      rawContent,
      matchCount,
      mediaId
    );

    const messageId = Number(info.lastInsertRowid);

    // Silent Admin Alert tracking (Section 11): 5+ masked-word detections within 5 minutes -> Admin queue alert
    // Zero warnings, popups, or blocks shown to the user!
    if (matchCount > 0) {
      db.prepare(`
        INSERT INTO word_mask_events (user_id, room_id, message_id, hit_count, matched_terms_json)
        VALUES (?, ?, ?, ?, ?)
      `).run(req.user.id, roomId, messageId, matchCount, JSON.stringify(matchedTerms));

      const windowModifier = `-${config.maskAlertWindowSeconds} seconds`;
      const totalHits = db.prepare(`
        SELECT COALESCE(SUM(hit_count), 0) AS hits
        FROM word_mask_events
        WHERE user_id = ? AND created_at >= datetime('now', ?)
      `).get(req.user.id, windowModifier).hits;

      if (totalHits >= config.maskAlertThreshold) {
        const recentAlert = db.prepare(`
          SELECT id FROM reports
          WHERE reported_user_id = ? AND reported_entity_type = 'system_mask_alert' AND created_at >= datetime('now', ?)
        `).get(req.user.id, windowModifier);

        if (!recentAlert) {
          const rptNumber = `ALT-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}`;
          const rptInfo = db.prepare(`
            INSERT INTO reports (report_number, reporter_user_id, reported_user_id, reported_character_id, character_name_snapshot, reported_entity_type, reported_entity_id, room_id, report_category, description, priority, status)
            VALUES (?, NULL, ?, ?, ?, 'system_mask_alert', ?, ?, 'silent_word_mask_threshold', ?, 'high', 'received')
          `).run(
            rptNumber,
            req.user.id,
            seat.character_id,
            seat.character_name_snapshot,
            messageId,
            roomId,
            `Silent system alert: ${totalHits} masked-word detections within ${Math.round(config.maskAlertWindowSeconds / 60)} minutes in room ${room.code}. Review context before acting.`
          );
          db.prepare(`
            INSERT INTO report_evidence (report_id, evidence_type, evidence_reference_id, snapshot_json)
            VALUES (?, 'masked_message_burst', ?, ?)
          `).run(rptInfo.lastInsertRowid, String(messageId), JSON.stringify({ total_hits: totalHits, latest_original: rawContent, latest_masked: maskedText, matched_terms: matchedTerms }));
        }
      }
    }

    const publicMsg = {
      id: messageId,
      room_id: roomId,
      sender_user_id: req.user.id,
      sender_character_id: seat.character_id,
      sender_type: senderType,
      character_name_snapshot: seat.character_name_snapshot,
      character_avatar_snapshot: seat.character_avatar_snapshot,
      role_name_snapshot: seat.role_name,
      content: maskedText,
      media: mediaId ? { id: mediaId, url: `/api/media/${mediaId}/view` } : null,
      created_at: new Date().toISOString()
    };

    broadcastToRoom(roomId, 'new_message', publicMsg);

    // Human-paced delayed AI reply if any AI NPC seat is active in this room
    scheduleAiNpcReply({
      db,
      broadcastToRoom,
      roomId,
      mode: 'reply',
      triggerText: maskedText,
      cfg: config
    });

    return res.status(201).json({ message: publicMsg });
  });

  router.post('/:id/polls', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    if (room.master_user_id !== req.user.id) {
      return res.status(403).json({ error: 'Only the Master can launch story polls.' });
    }
    const question = String(req.body.question || '').trim().slice(0, 140);
    const options = Array.isArray(req.body.options) ? req.body.options.map((o) => String(o).trim()).filter(Boolean).slice(0, 4) : [];
    if (!question || options.length < 2) {
      return res.status(400).json({ error: 'Poll question and at least 2 options are required.' });
    }
    db.prepare('UPDATE room_polls SET is_active = 0 WHERE room_id = ?').run(roomId);
    const info = db.prepare('INSERT INTO room_polls (room_id, created_by_user_id, question, options_json, is_active) VALUES (?, ?, ?, ?, 1)')
      .run(roomId, req.user.id, question, JSON.stringify(options));

    broadcastToRoom(roomId, 'room_updated', { roomId });
    return res.status(201).json({ poll_id: info.lastInsertRowid });
  });

  router.post('/:id/polls/:pollId/vote', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const pollId = Number(req.params.pollId);
    const optionIndex = Number(req.body.option_index);
    if (!getLiveRoomOrRespond(roomId, res)) return;

    const poll = db.prepare('SELECT * FROM room_polls WHERE id = ? AND room_id = ?').get(pollId, roomId);
    if (!poll) return res.status(404).json({ error: 'Poll not found.' });

    const seat = db.prepare('SELECT id FROM room_seats WHERE room_id = ? AND user_id = ?').get(roomId, req.user.id);
    const paidSpec = db.prepare("SELECT id FROM room_spectators WHERE room_id = ? AND user_id = ? AND status = 'paid'").get(roomId, req.user.id);
    const activePass = getActiveRoomPass(db, req.user.id, roomId);
    if (!seat && !paidSpec && !activePass) {
      return res.status(403).json({ error: 'Join a Cast seat or unlock Spectator Pass to vote in story polls.' });
    }

    const options = JSON.parse(poll.options_json || '[]');
    if (optionIndex < 0 || optionIndex >= options.length) {
      return res.status(400).json({ error: 'Invalid poll option.' });
    }

    db.prepare(`
      INSERT INTO room_poll_votes (poll_id, user_id, option_index)
      VALUES (?, ?, ?)
      ON CONFLICT(poll_id, user_id) DO UPDATE SET option_index = excluded.option_index
    `).run(pollId, req.user.id, optionIndex);

    broadcastToRoom(roomId, 'room_updated', { roomId });
    return res.json({ ok: true });
  });

  router.post('/:id/scene', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    if (room.master_user_id !== req.user.id) {
      return res.status(403).json({ error: 'Only the Master can change the scene mood.' });
    }
    const mood = String(req.body.mood || '').trim().slice(0, 60);
    if (!mood) return res.status(400).json({ error: 'Scene mood is required.' });
    db.prepare('UPDATE rooms SET active_scene_mood = ? WHERE id = ?').run(mood, roomId);
    broadcastToRoom(roomId, 'room_updated', { roomId });
    return res.json({ ok: true, active_scene_mood: mood });
  });

  router.post('/:id/extend', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    if (room.master_user_id !== req.user.id) {
      return res.status(403).json({ error: 'Only the Master can extend the climax.' });
    }
    if (room.extension_used) {
      return res.status(400).json({ error: 'Maximum 10-minute extension already used for this episode.' });
    }
    const mins = Math.min(10, Math.max(5, Number(req.body.minutes || 10)));
    const newEndsAt = new Date(new Date(room.ends_at).getTime() + mins * 60 * 1000).toISOString();
    db.prepare('UPDATE rooms SET extension_minutes = ?, extension_used = 1, ends_at = ? WHERE id = ?').run(mins, newEndsAt, roomId);
    broadcastToRoom(roomId, 'room_updated', { roomId });
    return res.json({ ok: true, ends_at: newEndsAt, extension_minutes: mins });
  });

  router.post('/:id/end', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    if (room.master_user_id !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Only the Master or Admin can end this room.' });
    }
    const recap = String(req.body.recap_summary || 'An intense episode full of twists, secret looks, and unforgettable dialogue!').trim().slice(0, 400);
    const cliffhanger = String(req.body.cliffhanger_text || 'Just as the truth was about to come out, a stranger knocked on the door... Part 2 coming soon!').trim().slice(0, 260);
    db.prepare("UPDATE rooms SET status = 'ended', ended_at = ?, recap_summary = ?, cliffhanger_text = ? WHERE id = ?")
      .run(new Date().toISOString(), recap, cliffhanger, roomId);

    clearAiTimersForRoom(roomId);
    broadcastToRoom(roomId, 'ai_typing', { roomId, is_typing: false });
    broadcastToRoom(roomId, 'room_updated', { roomId });
    return res.json({ ok: true, recap_summary: recap, cliffhanger_text: cliffhanger });
  });

  router.post('/:id/moderation/mute', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const targetUserId = Number(req.body.user_id);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    if (room.master_user_id !== req.user.id) {
      return res.status(403).json({ error: 'Only the room Master can mute participants.' });
    }
    const seat = db.prepare('SELECT * FROM room_seats WHERE room_id = ? AND user_id = ? AND seat_number > 1').get(roomId, targetUserId);
    if (!seat) return res.status(404).json({ error: 'Participant seat not found.' });
    const muteVal = seat.is_muted ? 0 : 1;
    db.prepare('UPDATE room_seats SET is_muted = ? WHERE id = ?').run(muteVal, seat.id);
    db.prepare(`
      INSERT INTO room_spectators (room_id, user_id, status, is_muted)
      VALUES (?, ?, 'preview', ?)
      ON CONFLICT(room_id, user_id) DO UPDATE SET is_muted = excluded.is_muted
    `).run(roomId, targetUserId, muteVal);
    broadcastToRoom(roomId, 'room_updated', { roomId });
    return res.json({ ok: true, is_muted: Boolean(muteVal) });
  });

  router.post('/:id/moderation/kick', requireAuth, (req, res) => {
    const roomId = Number(req.params.id);
    const targetUserId = Number(req.body.user_id);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    if (room.master_user_id !== req.user.id) {
      return res.status(403).json({ error: 'Only the room Master can remove participants.' });
    }
    if (targetUserId === req.user.id) return res.status(400).json({ error: 'Cannot kick yourself.' });

    db.prepare(`
      UPDATE room_seats
      SET occupant_type = 'empty', user_id = NULL, character_id = NULL, character_name_snapshot = '', character_avatar_snapshot = '', is_muted = 0, joined_at = NULL
      WHERE room_id = ? AND user_id = ? AND seat_number > 1
    `).run(roomId, targetUserId);

    db.prepare(`
      INSERT INTO room_spectators (room_id, user_id, status) VALUES (?, ?, 'kicked')
      ON CONFLICT(room_id, user_id) DO UPDATE SET status = 'kicked'
    `).run(roomId, targetUserId);

    broadcastToRoom(roomId, 'room_updated', { roomId });
    return res.json({ ok: true });
  });

  return router;
}
