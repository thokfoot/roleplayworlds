import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { config } from '../config.js';
import { clearAiTimersForRoom } from '../aiNpcResponder.js';
import { createUserWithStarterCharacter, logAdminAudit } from '../db.js';
import { isRootAdmin } from '../accessPasses.js';
import { deleteMediaFiles, promoteToApprovedStorage } from '../mediaModeration.js';
import { expireElapsedRooms, isRoomExpired } from '../roomExpiry.js';
import { trialAdminTotals } from '../trialWallet.js';

export function createAdminRoutes(db, {
  requireAuth,
  requireRole,
  requireAdminPermission = null,
  broadcastToRoom,
  disconnectUser = () => {}
}) {
  const router = express.Router();
  router.use(requireAuth, requireRole('admin'));

  // A delegated Admin Pass grants an explicit permission list. Root Admins
  // bypass this map; every other admin is confined to the areas the pass
  // names, and unmapped areas are denied rather than defaulted open.
  const ADMIN_AREA_PERMISSIONS = [
    { test: /^\/(summary|analytics)/, permission: 'admin.view' },
    { test: /^\/live/, permission: 'admin.view' },
    { test: /^\/reports/, permission: 'moderation.reports' },
    { test: /^\/word-dictionary/, permission: 'moderation.words' },
    { test: /^\/(media-queue|media\/|profile-images)/, permission: 'moderation.media' },
    { test: /^\/users\/\d+\/status/, permission: 'users.status' },
    { test: /^\/users\/\d+\/kyc/, permission: 'users.kyc' },
    { test: /^\/users\/\d+\/role/, permission: 'users.roles' },
    { test: /^\/(users|login-events)/, permission: 'users.view' },
    { test: /^\/finances/, permission: 'finance.view' },
    { test: /^\/bypass-tokens/, permission: 'users.bypass' },
    { test: /^\/room-passes/, permission: 'rooms.passes' },
    { test: /^\/rooms/, permission: 'rooms.manage' },
    { test: /^\/appeals/, permission: 'moderation.appeals' },
    { test: /^\/audit-logs/, permission: 'audit.view' },
    { test: /^\/(communities|categories|feature-flags|sessions|community-reports)/, permission: 'platform.manage' }
  ];

  if (requireAdminPermission) {
    router.use((req, res, next) => {
      if (isRootAdmin(req.user)) return next();
      const path = req.path || '/';
      const area = ADMIN_AREA_PERMISSIONS.find((entry) => entry.test.test(path));
      if (!area) {
        return res.status(403).json({
          error: 'This Admin Pass does not include access to this area.',
          code: 'ADMIN_PERMISSION_REQUIRED',
          path
        });
      }
      return requireAdminPermission(area.permission)(req, res, next);
    });
  }

  function getLiveRoomOrRespond(roomId, res) {
    const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
    if (!room || isRoomExpired(room)) {
      if (room) expireElapsedRooms(db, broadcastToRoom);
      res.status(410).json({ error: 'Live room not found or episode has ended.' });
      return null;
    }
    return room;
  }

  function applyAccountStatus(targetId, status, statusUntil = null) {
    expireElapsedRooms(db, broadcastToRoom);
    const shouldRevoke = status === 'suspended' || status === 'banned';
    const masterRooms = shouldRevoke
      ? db.prepare("SELECT id FROM rooms WHERE master_user_id = ? AND status = 'live'").all(targetId).map((row) => row.id)
      : [];
    const seats = shouldRevoke
      ? db.prepare("SELECT id, room_id, seat_number, role_name FROM room_seats WHERE user_id = ? AND seat_number > 1 AND occupant_type = 'participant'").all(targetId)
      : [];

    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('UPDATE users SET account_status = ?, account_status_until = ? WHERE id = ?')
        .run(status, statusUntil, targetId);
      if (shouldRevoke) {
        db.prepare("UPDATE rooms SET status = 'closed_by_admin', ended_at = COALESCE(ended_at, ?) WHERE master_user_id = ? AND status = 'live'")
          .run(new Date().toISOString(), targetId);
        const vacate = db.prepare(`
          UPDATE room_seats
          SET occupant_type = 'empty', user_id = NULL, character_id = NULL, character_name_snapshot = '',
              character_avatar_snapshot = '', is_muted = 0, joined_at = NULL
          WHERE id = ? AND occupant_type = 'participant' AND user_id = ?
        `);
        const insertSystemMessage = db.prepare(`
          INSERT INTO room_messages (room_id, sender_user_id, sender_character_id, sender_type, character_name_snapshot, character_avatar_snapshot, role_name_snapshot, masked_content, original_content)
          VALUES (?, NULL, NULL, 'system', 'Platform Admin', '/avatars/admin-arya.jpg?v=1', 'Moderator', ?, ?)
        `);
        for (const seat of seats) {
          if (vacate.run(seat.id, targetId).changes) {
            const notice = `A participant seat (${seat.role_name}) was cleared by moderation.`;
            insertSystemMessage.run(seat.room_id, notice, notice);
          }
        }
      }
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch (rollbackError) {
        throw new AggregateError([err, rollbackError], 'Account status update and rollback both failed.');
      }
      throw err;
    }

    if (shouldRevoke) {
      const affectedRoomIds = new Set([...masterRooms, ...seats.map((seat) => seat.room_id)]);
      for (const roomId of affectedRoomIds) {
        if (masterRooms.includes(roomId)) {
          clearAiTimersForRoom(roomId);
          broadcastToRoom(roomId, 'ai_typing', { roomId, is_typing: false });
        }
        broadcastToRoom(roomId, 'room_updated', { roomId });
      }
      disconnectUser(targetId);
    }
  }

  router.get('/summary', (req, res) => {
    const totalReports = db.prepare('SELECT COUNT(*) AS cnt FROM reports').get().cnt;
    const newReports = db.prepare("SELECT COUNT(*) AS cnt FROM reports WHERE status = 'received'").get().cnt;
    const highPriorityReports = db.prepare("SELECT COUNT(*) AS cnt FROM reports WHERE priority IN ('high','critical') AND status != 'closed'").get().cnt;
    const pendingMedia = db.prepare("SELECT COUNT(*) AS cnt FROM media_items WHERE moderation_status IN ('pending_review','hidden_by_report')").get().cnt;
    const pendingProfileImages = db.prepare("SELECT COUNT(*) AS cnt FROM profile_avatar_requests WHERE status = 'pending'").get().cnt;
    const pendingKyc = db.prepare("SELECT COUNT(*) AS cnt FROM users WHERE payout_kyc_status = 'pending'").get().cnt;
    const liveRooms = db.prepare("SELECT COUNT(*) AS cnt FROM rooms WHERE status = 'live'").get().cnt;
    const activeBypassTokens = db.prepare("SELECT COUNT(*) AS cnt FROM admin_bypass_tokens WHERE revoked = 0 AND use_count < max_uses AND datetime(expires_at) > datetime('now')").get().cnt;
    const activeRoomPasses = db.prepare("SELECT COUNT(*) AS cnt FROM admin_room_passes WHERE revoked = 0 AND (expires_at IS NULL OR datetime(expires_at) > datetime('now'))").get().cnt;
    const grossRevenue = db.prepare("SELECT COALESCE(SUM(gross_inr), 0) AS total FROM payments WHERE status = 'paid'").get().total;
    const platformRevenue = db.prepare("SELECT COALESCE(SUM(platform_share_inr), 0) AS total FROM payments WHERE status = 'paid'").get().total;
    const trialTotals = trialAdminTotals(db);

    return res.json({
      summary: {
        total_reports: totalReports,
        new_reports: newReports,
        high_priority_reports: highPriorityReports,
        pending_media: pendingMedia,
        pending_profile_images: pendingProfileImages,
        pending_kyc: pendingKyc,
        live_rooms: liveRooms,
        active_bypass_tokens: activeBypassTokens,
        active_room_passes: activeRoomPasses,
        gross_revenue_inr: Number(grossRevenue.toFixed(2)),
        platform_revenue_inr: Number(platformRevenue.toFixed(2)),
        trial_issued_inr: trialTotals.issued_inr,
        trial_spent_inr: trialTotals.spent_inr,
        trial_earned_inr: trialTotals.earned_inr
      }
    });
  });

  // Who is on the site right now: humans in each live room, AI characters in
  // each room, and how much the AI is used. The owner reads this instead of
  // opening the database.
  router.get('/live', (req, res) => {
    expireElapsedRooms(db, broadcastToRoom);

    const rooms = db.prepare(`
      SELECT r.id, r.code, r.title, r.topic, r.story_title, r.primary_genre, r.status,
             r.capacity, r.started_at,
             COALESCE(t.title, '') AS theme_title,
             u.username AS master_username,
             COALESCE(s.humans, 0) AS humans,
             COALESCE(s.ai, 0) AS ai,
             COALESCE(sp.spectators, 0) AS spectators
      FROM rooms r
      LEFT JOIN themes t ON t.id = r.theme_id
      LEFT JOIN users u ON u.id = r.master_user_id
      LEFT JOIN (
        SELECT room_id,
               SUM(CASE WHEN occupant_type IN ('master','participant') THEN 1 ELSE 0 END) AS humans,
               SUM(CASE WHEN occupant_type = 'ai_npc' THEN 1 ELSE 0 END) AS ai
        FROM room_seats GROUP BY room_id
      ) s ON s.room_id = r.id
      LEFT JOIN (
        SELECT room_id, COUNT(*) AS spectators FROM room_spectators
        WHERE status IN ('preview','paid') GROUP BY room_id
      ) sp ON sp.room_id = r.id
      WHERE r.status = 'live'
      ORDER BY r.id DESC
      LIMIT 200
    `).all().map((room) => ({
      id: room.id,
      code: room.code,
      title: room.title,
      topic: room.topic || '',
      story_title: room.story_title || '',
      primary_genre: room.primary_genre || 'roleplay',
      theme_title: room.theme_title,
      master_username: room.master_username || '',
      capacity: Math.max(1, Number(room.capacity || 6)),
      humans: Number(room.humans || 0),
      ai: Number(room.ai || 0),
      spectators: Number(room.spectators || 0),
      started_at: room.started_at
    }));

    const humansOnSite = db.prepare(`
      SELECT COUNT(DISTINCT COALESCE('u' || user_id, visitor_key)) AS cnt
      FROM visitor_sessions
      WHERE datetime(last_seen_at) >= datetime('now', '-15 minute')
    `).get().cnt;

    const aiReplies15m = db.prepare(`
      SELECT COUNT(*) AS cnt FROM room_messages
      WHERE sender_type = 'ai_npc' AND datetime(created_at) >= datetime('now', '-15 minute')
    `).get().cnt;

    return res.json({
      generated_at: new Date().toISOString(),
      totals: {
        live_rooms: rooms.length,
        humans_in_rooms: rooms.reduce((sum, room) => sum + room.humans, 0),
        ai_in_rooms: rooms.reduce((sum, room) => sum + room.ai, 0),
        spectators: rooms.reduce((sum, room) => sum + room.spectators, 0),
        humans_on_site: Number(humansOnSite || 0),
        ai_replies_15m: Number(aiReplies15m || 0)
      },
      rooms
    });
  });

  router.get('/reports', (req, res) => {
    const status = req.query.status ? String(req.query.status) : null;
    const priority = req.query.priority ? String(req.query.priority) : null;

    let sql = `
      SELECT r.*,
             rep_u.username AS reported_username,
             rep_u.account_status AS reported_account_status,
             reporter_u.username AS reporter_username,
             rm.title AS room_title, rm.code AS room_code
      FROM reports r
      LEFT JOIN users rep_u ON rep_u.id = r.reported_user_id
      LEFT JOIN users reporter_u ON reporter_u.id = r.reporter_user_id
      LEFT JOIN rooms rm ON rm.id = r.room_id
      WHERE 1=1
    `;
    const params = [];
    if (status) {
      sql += ' AND r.status = ?';
      params.push(status);
    }
    if (priority) {
      sql += ' AND r.priority = ?';
      params.push(priority);
    }
    sql += " ORDER BY CASE r.priority WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END, r.id DESC LIMIT 100";

    const reports = db.prepare(sql).all(...params);
    return res.json({ reports });
  });

  router.get('/reports/:id', (req, res) => {
    const reportId = Number(req.params.id);
    const report = db.prepare(`
      SELECT r.*,
             rep_u.username AS reported_username, rep_u.display_name AS reported_display_name, rep_u.account_status AS reported_account_status,
             reporter_u.username AS reporter_username,
             rm.title AS room_title, rm.code AS room_code
      FROM reports r
      LEFT JOIN users rep_u ON rep_u.id = r.reported_user_id
      LEFT JOIN users reporter_u ON reporter_u.id = r.reporter_user_id
      LEFT JOIN rooms rm ON rm.id = r.room_id
      WHERE r.id = ?
    `).get(reportId);

    if (!report) return res.status(404).json({ error: 'Report not found.' });

    const evidence = db.prepare('SELECT * FROM report_evidence WHERE report_id = ?').all(reportId).map((e) => ({
      ...e,
      snapshot: JSON.parse(e.snapshot_json || '{}')
    }));

    // Authorised moderator sees surrounding room context including unmasked original_content
    const surroundingMessages = report.room_id
      ? db.prepare(`
          SELECT id, sender_user_id, sender_type, character_name_snapshot, role_name_snapshot, masked_content, original_content, created_at
          FROM room_messages
          WHERE room_id = ?
          ORDER BY id DESC LIMIT 20
        `).all(report.room_id).reverse()
      : [];

    const pastActions = report.reported_user_id
      ? db.prepare('SELECT * FROM moderation_actions WHERE target_user_id = ? ORDER BY id DESC LIMIT 20').all(report.reported_user_id)
      : [];

    const auditLogs = db.prepare('SELECT * FROM moderation_audit_logs WHERE report_id = ? ORDER BY id DESC').all(reportId);

    return res.json({ report, evidence, surrounding_messages: surroundingMessages, past_actions: pastActions, audit_logs: auditLogs });
  });

  router.post('/reports/:id/action', (req, res) => {
    const reportId = Number(req.params.id);
    const actionType = String(req.body.action_type || '').trim();
    const reason = String(req.body.reason || '').trim();
    const requestedHours = Number(req.body.duration_hours || 24);
    const durationHours = Number.isFinite(requestedHours) && requestedHours > 0
      ? Math.min(Math.round(requestedHours), 24 * 365)
      : 24;

    if (!reason || reason.length < 4) {
      return res.status(400).json({ error: 'A written moderation reason is mandatory for all actions.' });
    }

    const report = db.prepare('SELECT * FROM reports WHERE id = ?').get(reportId);
    if (!report) return res.status(404).json({ error: 'Report not found.' });

    const validActions = ['no_violation', 'warning', 'remove_media', 'mute', 'temp_suspend', 'perm_ban'];
    if (!validActions.includes(actionType)) {
      return res.status(400).json({ error: 'Invalid moderation action.' });
    }

    const oldStatus = report.status;
    let newStatus = 'action_taken';

    if (actionType === 'no_violation') {
      newStatus = 'no_violation';
      // Restore temporarily hidden media if moderator cleared it
      if (report.reported_entity_type === 'media') {
        db.prepare("UPDATE media_items SET moderation_status = 'approved' WHERE id = ? AND moderation_status = 'hidden_by_report'").run(report.reported_entity_id);
      }
      if (report.reported_entity_type === 'message') {
        db.prepare('UPDATE room_messages SET is_hidden = 0 WHERE id = ?').run(report.reported_entity_id);
      }
    } else if (actionType === 'warning' && report.reported_user_id) {
      db.prepare("INSERT INTO notifications (user_id, kind, title, body) VALUES (?, 'moderation', 'Community Guidelines Warning', ?)")
        .run(report.reported_user_id, `Warning issued: ${reason}. Repeated violations may result in suspension.`);
    } else if (actionType === 'remove_media') {
      if (report.reported_entity_type === 'media') {
        const med = db.prepare('SELECT * FROM media_items WHERE id = ?').get(report.reported_entity_id);
        if (med) {
          db.prepare("UPDATE media_items SET moderation_status = 'rejected', moderation_notes = ? WHERE id = ?").run(reason, med.id);
          deleteMediaFiles(med.temp_filename, med.approved_filename);
        }
      }
      if (report.reported_entity_type === 'message') {
        db.prepare('UPDATE room_messages SET is_hidden = 1 WHERE id = ?').run(report.reported_entity_id);
      }
    } else if (actionType === 'mute' && report.reported_user_id) {
      db.prepare("UPDATE users SET account_status = 'muted', account_status_until = datetime('now', ?) WHERE id = ?")
        .run(`+${durationHours} hours`, report.reported_user_id);
      db.prepare("INSERT INTO notifications (user_id, kind, title, body) VALUES (?, 'moderation', 'Account Muted', ?)")
        .run(report.reported_user_id, `Messaging restricted (${durationHours}h): ${reason}. Contact support@connecting-rooms.online to appeal.`);
    } else if (actionType === 'temp_suspend' && report.reported_user_id) {
      applyAccountStatus(
        report.reported_user_id,
        'suspended',
        new Date(Date.now() + durationHours * 60 * 60 * 1000).toISOString()
      );
      db.prepare("INSERT INTO notifications (user_id, kind, title, body) VALUES (?, 'moderation', 'Account Temporarily Suspended', ?)")
        .run(report.reported_user_id, `Account suspended for ${durationHours}h: ${reason}. It will reactivate automatically.`);
    } else if (actionType === 'perm_ban' && report.reported_user_id) {
      applyAccountStatus(report.reported_user_id, 'banned');
    }

    db.prepare(`
      UPDATE reports SET status = ?, assigned_moderator_id = ?, updated_at = datetime('now'), closed_at = datetime('now')
      WHERE id = ?
    `).run(newStatus, req.user.id, reportId);

    db.prepare(`
      INSERT INTO moderation_actions (report_id, target_user_id, moderator_id, action_type, reason, duration_hours)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(reportId, report.reported_user_id, req.user.id, actionType, reason, durationHours);

    db.prepare(`
      INSERT INTO moderation_audit_logs (moderator_id, report_id, event_type, old_value, new_value, reason)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(req.user.id, reportId, `action:${actionType}`, oldStatus, newStatus, reason);

    if (report.reporter_user_id) {
      db.prepare("INSERT INTO notifications (user_id, kind, title, body) VALUES (?, 'report', 'Report Review Completed', ?)")
        .run(report.reporter_user_id, `Review completed for ${report.report_number} under our Community Guidelines.`);
    }

    if (report.room_id) {
      broadcastToRoom(report.room_id, 'room_updated', { roomId: report.room_id });
    }

    return res.json({ ok: true, status: newStatus });
  });

  // Word Dictionary Management (Section 11)
  router.get('/word-dictionary', (req, res) => {
    const words = db.prepare('SELECT * FROM word_dictionary ORDER BY id DESC').all();
    const audit = db.prepare('SELECT * FROM word_dictionary_audit ORDER BY id DESC LIMIT 50').all();
    return res.json({ words, audit });
  });

  router.post('/word-dictionary', (req, res) => {
    const word = String(req.body.word || '').trim().toLowerCase();
    const language = ['en', 'hi', 'hinglish'].includes(req.body.language) ? req.body.language : 'hinglish';
    if (word.length < 2) return res.status(400).json({ error: 'Word must be at least 2 characters.' });

    try {
      db.prepare('INSERT INTO word_dictionary (word, language, enabled, updated_by_user_id) VALUES (?, ?, 1, ?)')
        .run(word, language, req.user.id);
      db.prepare("INSERT INTO word_dictionary_audit (admin_user_id, action, word, details) VALUES (?, 'add', ?, ?)")
        .run(req.user.id, word, `Language: ${language}`);
      return res.status(201).json({ ok: true });
    } catch {
      return res.status(409).json({ error: 'Word already exists in dictionary.' });
    }
  });

  router.patch('/word-dictionary/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM word_dictionary WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Word not found.' });

    const nextWord = req.body.word ? String(req.body.word).trim().toLowerCase() : existing.word;
    const nextEnabled = req.body.enabled !== undefined ? (req.body.enabled ? 1 : 0) : existing.enabled;
    const nextLang = ['en', 'hi', 'hinglish'].includes(req.body.language) ? req.body.language : existing.language;

    db.prepare("UPDATE word_dictionary SET word = ?, language = ?, enabled = ?, updated_by_user_id = ?, updated_at = datetime('now') WHERE id = ?")
      .run(nextWord, nextLang, nextEnabled, req.user.id, id);
    db.prepare("INSERT INTO word_dictionary_audit (admin_user_id, action, word, details) VALUES (?, 'update', ?, ?)")
      .run(req.user.id, nextWord, `enabled=${nextEnabled}, lang=${nextLang}`);
    return res.json({ ok: true });
  });

  router.delete('/word-dictionary/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM word_dictionary WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Word not found.' });
    db.prepare('DELETE FROM word_dictionary WHERE id = ?').run(id);
    db.prepare("INSERT INTO word_dictionary_audit (admin_user_id, action, word, details) VALUES (?, 'delete', ?, 'Removed by admin')")
      .run(req.user.id, existing.word);
    return res.json({ ok: true });
  });

  router.post('/word-dictionary/import', (req, res) => {
    const list = Array.isArray(req.body.words) ? req.body.words : [];
    let added = 0;
    const insertStmt = db.prepare('INSERT OR IGNORE INTO word_dictionary (word, language, enabled, updated_by_user_id) VALUES (?, ?, 1, ?)');
    for (const item of list) {
      const w = typeof item === 'string' ? item.trim().toLowerCase() : String(item.word || '').trim().toLowerCase();
      const lang = typeof item === 'object' && ['en', 'hi', 'hinglish'].includes(item.language) ? item.language : 'hinglish';
      if (w.length >= 2) {
        const resInsert = insertStmt.run(w, lang, req.user.id);
        if (resInsert.changes > 0) added += 1;
      }
    }
    db.prepare("INSERT INTO word_dictionary_audit (admin_user_id, action, word, details) VALUES (?, 'import', '*', ?)")
      .run(req.user.id, `Imported ${added} new words`);
    return res.json({ ok: true, added });
  });

  // Media Review Queue
  router.get('/media-queue', (req, res) => {
    const items = db.prepare(`
      SELECT m.*, u.username AS uploader_username, r.title AS room_title
      FROM media_items m
      JOIN users u ON u.id = m.uploader_user_id
      JOIN rooms r ON r.id = m.room_id
      WHERE m.moderation_status IN ('pending_review','hidden_by_report')
      ORDER BY m.id DESC LIMIT 50
    `).all();
    return res.json({ items });
  });

  router.get('/media/:id/preview', (req, res) => {
    const med = db.prepare('SELECT * FROM media_items WHERE id = ?').get(Number(req.params.id));
    if (!med) return res.status(404).json({ error: 'Media not found.' });
    const tempPath = path.join(config.tempUploadDir, path.basename(med.temp_filename));
    const apprPath = med.approved_filename ? path.join(config.approvedMediaDir, path.basename(med.approved_filename)) : '';
    const file = fs.existsSync(tempPath) ? tempPath : (apprPath && fs.existsSync(apprPath) ? apprPath : null);
    if (!file) return res.status(404).json({ error: 'Media file missing.' });
    res.setHeader('Content-Type', med.mime_type);
    return res.sendFile(file);
  });

  router.post('/media/:id/decision', (req, res) => {
    const mediaId = Number(req.params.id);
    const approve = Boolean(req.body.approve);
    const notes = String(req.body.notes || (approve ? 'Approved by human moderator' : 'Rejected by human moderator')).slice(0, 200);
    const med = db.prepare('SELECT * FROM media_items WHERE id = ?').get(mediaId);
    if (!med) return res.status(404).json({ error: 'Media not found.' });

    if (approve) {
      let approvedFilename = med.approved_filename;
      let movedNow = false;
      if (!approvedFilename) {
        const ext = path.extname(med.original_filename) || '.png';
        approvedFilename = `med_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`;
        // Promote first, and only mark the row approved when the file really
        // landed in approved storage; otherwise the room would show a broken
        // media card forever.
        const moved = promoteToApprovedStorage(med.temp_filename, approvedFilename);
        if (!moved) {
          return res.status(500).json({ error: 'Uploaded file is missing from temporary storage.' });
        }
        movedNow = true;
      }
      try {
        db.exec('BEGIN IMMEDIATE');
        db.prepare("UPDATE media_items SET moderation_status = 'approved', approved_filename = ?, moderation_notes = ?, reviewed_at = datetime('now') WHERE id = ?")
          .run(approvedFilename, notes, mediaId);
        db.prepare("INSERT INTO moderation_audit_logs (moderator_id, event_type, old_value, new_value, reason) VALUES (?, 'media_review', ?, ?, ?)")
          .run(req.user.id, med.moderation_status, 'approved', notes);
        db.exec('COMMIT');
      } catch (err) {
        try { db.exec('ROLLBACK'); } catch { /* ignore */ }
        if (movedNow) {
          try { deleteMediaFiles(null, approvedFilename); } catch { /* ignore */ }
        }
        return res.status(500).json({ error: 'Could not save the media decision. Please retry.' });
      }
      broadcastToRoom(med.room_id, 'room_updated', { roomId: med.room_id });
      return res.json({ ok: true });
    } else {
      db.prepare("UPDATE media_items SET moderation_status = 'rejected', moderation_notes = ?, reviewed_at = datetime('now') WHERE id = ?")
        .run(notes, mediaId);
      deleteMediaFiles(med.temp_filename, med.approved_filename);
    }

    db.prepare("INSERT INTO moderation_audit_logs (moderator_id, event_type, old_value, new_value, reason) VALUES (?, 'media_review', ?, ?, ?)")
      .run(req.user.id, med.moderation_status, 'rejected', notes);

    broadcastToRoom(med.room_id, 'room_updated', { roomId: med.room_id });
    return res.json({ ok: true });
  });

  // Profile Avatar Moderation Queue (User & Master uploads — updates profile ONLY, never group chat)
  router.get('/profile-images', (req, res) => {
    const items = db.prepare(`
      SELECT p.id, p.user_id, p.original_filename, p.mime_type, p.size_bytes, p.status, p.moderation_notes, p.created_at,
             u.username, u.display_name, u.role, u.avatar_url AS current_avatar_url
      FROM profile_avatar_requests p
      JOIN users u ON u.id = p.user_id
      WHERE p.status = 'pending'
      ORDER BY p.id DESC LIMIT 50
    `).all();
    return res.json({ items });
  });

  router.get('/profile-images/:id/preview', (req, res) => {
    const reqId = Number(req.params.id);
    const row = db.prepare('SELECT * FROM profile_avatar_requests WHERE id = ?').get(reqId);
    if (!row) return res.status(404).json({ error: 'Profile image request not found.' });
    const tempPath = path.join(config.tempUploadDir, path.basename(row.temp_filename));
    const apprPath = row.approved_filename ? path.join(config.approvedMediaDir, path.basename(row.approved_filename)) : '';
    const file = fs.existsSync(tempPath) ? tempPath : (apprPath && fs.existsSync(apprPath) ? apprPath : null);
    if (!file) return res.status(404).json({ error: 'Uploaded image file missing.' });
    res.setHeader('Content-Type', row.mime_type || 'image/jpeg');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.sendFile(file);
  });

  router.post('/profile-images/:id/decision', (req, res) => {
    const reqId = Number(req.params.id);
    const approve = Boolean(req.body.approve);
    const notes = String(req.body.notes || (approve ? 'Approved for profile only' : 'Rejected by moderator')).trim().slice(0, 200);
    const row = db.prepare('SELECT * FROM profile_avatar_requests WHERE id = ?').get(reqId);
    if (!row) return res.status(404).json({ error: 'Profile image request not found.' });
    if (row.status !== 'pending') {
      return res.status(409).json({ error: `Profile image request has already been ${row.status}.` });
    }

    if (approve) {
      const extMap = { 'image/png': '.png', 'image/webp': '.webp', 'image/jpeg': '.jpg' };
      const ext = extMap[row.mime_type] || '.jpg';
      const approvedFilename = `pav_${row.user_id}_${row.id}_${Math.random().toString(36).slice(2, 8)}${ext}`;
      const moved = promoteToApprovedStorage(row.temp_filename, approvedFilename);
      if (!moved) {
        return res.status(500).json({ error: 'Uploaded file missing from temporary storage.' });
      }
      const nextAvatarUrl = `/api/auth/profile-image/${row.id}/file?v=${Date.now()}`;
      db.prepare(`
        UPDATE profile_avatar_requests
        SET status = 'approved', approved_filename = ?, moderation_notes = ?, reviewed_by_admin_id = ?, reviewed_at = datetime('now')
        WHERE id = ?
      `).run(approvedFilename, notes, req.user.id, row.id);

      // Update ONLY the user's profile avatar_url — NEVER group chat avatars (characters, room_seats, room_messages)
      db.prepare('UPDATE users SET avatar_url = ? WHERE id = ?').run(nextAvatarUrl, row.user_id);

      db.prepare(`
        INSERT INTO notifications (user_id, kind, title, body)
        VALUES (?, 'profile_photo', 'Profile Photo Approved', 'Your uploaded photo is now active on your profile only. Group chats continue using your character avatar.')
      `).run(row.user_id);
    } else {
      db.prepare(`
        UPDATE profile_avatar_requests
        SET status = 'rejected', moderation_notes = ?, reviewed_by_admin_id = ?, reviewed_at = datetime('now')
        WHERE id = ?
      `).run(notes, req.user.id, row.id);
      deleteMediaFiles(row.temp_filename, row.approved_filename);

      db.prepare(`
        INSERT INTO notifications (user_id, kind, title, body)
        VALUES (?, 'profile_photo', 'Profile Photo Rejected', ?)
      `).run(row.user_id, `Your submitted profile photo was not approved: ${notes}`);
    }

    logAdminAudit(db, {
      moderatorId: req.user.id,
      eventType: 'profile_image_review',
      oldValue: `user#${row.user_id}:pending`,
      newValue: approve ? `user#${row.user_id}:approved` : `user#${row.user_id}:rejected`,
      reason: notes
    });

    return res.json({ ok: true, status: approve ? 'approved' : 'rejected' });
  });

  // User, Master KYC & Financial Management
  router.get('/users', (req, res) => {
    const users = db.prepare(`
      SELECT id, phone, email, username, display_name, viewer_code, role, admin_tier, account_status, payout_kyc_status, payout_pan_masked, payout_bank_last4, created_at
      FROM users ORDER BY id DESC LIMIT 100
    `).all();
    return res.json({ users });
  });

  // Every account with its sign-in history and the time it spent on the site.
  // The password itself is never stored, so this reports whether a password is
  // set and when it last changed, not the secret.
  const SIGNIN_REPORT_SQL = `
    SELECT u.id, u.email, u.username, u.display_name, u.role, u.account_status,
           u.created_at, u.email_verified_at, u.password_updated_at,
           CASE WHEN COALESCE(u.password_hash, '') = '' THEN 0 ELSE 1 END AS password_set,
           COALESCE(ev.login_count, 0) AS login_count,
           ev.last_login_at,
           COALESCE(ev.last_method, '') AS last_method,
           COALESCE(v.visits, 0) AS visits,
           COALESCE(v.seconds, 0) AS total_seconds,
           COALESCE(v.page_views, 0) AS page_views,
           v.last_seen,
           COALESCE(a.ai_ms, 0) AS ai_ms
    FROM users u
    LEFT JOIN (
      SELECT user_id, COUNT(*) AS login_count, MAX(created_at) AS last_login_at,
             (SELECT method FROM login_events e2
               WHERE e2.user_id = login_events.user_id
               ORDER BY e2.id DESC LIMIT 1) AS last_method
      FROM login_events WHERE user_id IS NOT NULL GROUP BY user_id
    ) ev ON ev.user_id = u.id
    LEFT JOIN (
      SELECT user_id, COUNT(*) AS visits, SUM(seconds) AS seconds,
             SUM(page_views) AS page_views, MAX(last_seen_at) AS last_seen
      FROM visitor_sessions WHERE user_id IS NOT NULL GROUP BY user_id
    ) v ON v.user_id = u.id
    LEFT JOIN (
      SELECT user_id, SUM(duration_ms) AS ai_ms FROM ai_usage
      WHERE user_id IS NOT NULL GROUP BY user_id
    ) a ON a.user_id = u.id
    ORDER BY COALESCE(ev.last_login_at, v.last_seen, u.created_at) DESC, u.id DESC
    LIMIT 5000
  `;

  function csvCell(value) {
    const text = String(value === null || value === undefined ? '' : value);
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  router.get('/login-events', (req, res) => {
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 200));
    const events = db.prepare(`
      SELECT e.id, e.user_id, e.email, e.method, e.created_at,
             COALESCE(u.username, '') AS username,
             COALESCE(u.display_name, '') AS display_name
      FROM login_events e
      LEFT JOIN users u ON u.id = e.user_id
      ORDER BY e.id DESC LIMIT ?
    `).all(limit);
    return res.json({ events });
  });

  router.get('/users/signins', (req, res) => {
    const rows = db.prepare(SIGNIN_REPORT_SQL).all();
    const totals = rows.reduce((acc, row) => {
      acc.users_total += 1;
      if (Number(row.password_set)) acc.passwords_set += 1;
      if (row.email_verified_at) acc.verified += 1;
      if (Number(row.login_count) > 0) acc.ever_signed_in += 1;
      acc.total_seconds += Number(row.total_seconds) || 0;
      acc.page_views += Number(row.page_views) || 0;
      return acc;
    }, {
      users_total: 0,
      passwords_set: 0,
      verified: 0,
      ever_signed_in: 0,
      total_seconds: 0,
      page_views: 0
    });
    const guestSeconds = db.prepare(
      'SELECT COALESCE(SUM(seconds), 0) AS seconds FROM visitor_sessions WHERE user_id IS NULL'
    ).get().seconds;
    totals.guest_seconds = Number(guestSeconds) || 0;

    if (String(req.query.format || '') === 'csv') {
      const header = [
        'User ID', 'Email', 'Username', 'Display name', 'Role', 'Account status',
        'Password set', 'Password changed', 'Email verified', 'Sign-ins',
        'Last sign-in', 'Last method', 'Total time (minutes)', 'Visits',
        'Page views', 'Last seen', 'Joined'
      ];
      const lines = rows.map((row) => [
        row.id, row.email || '', row.username, row.display_name || '', row.role, row.account_status,
        Number(row.password_set) ? 'yes' : 'no', row.password_updated_at || '', row.email_verified_at || '',
        row.login_count, row.last_login_at || '', row.last_method,
        Math.round((Number(row.total_seconds) || 0) / 60), row.visits, row.page_views,
        row.last_seen || '', row.created_at || ''
      ].map(csvCell).join(','));
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="connecting-rooms-accounts-${new Date().toISOString().slice(0, 10)}.csv"`);
      return res.send(`\uFEFF${[header.map(csvCell).join(','), ...lines].join('\r\n')}`);
    }

    return res.json({ users: rows, totals });
  });

  router.post('/users/:id/status', (req, res) => {
    const targetId = Number(req.params.id);
    const status = String(req.body.account_status || '');
    const reason = String(req.body.reason || 'Admin status update').trim();
    if (!['active', 'muted', 'suspended', 'banned'].includes(status)) {
      return res.status(400).json({ error: 'Invalid account status.' });
    }
    const existing = db.prepare('SELECT account_status, account_status_until FROM users WHERE id = ?').get(targetId);
    if (!existing) return res.status(404).json({ error: 'User not found.' });

    applyAccountStatus(targetId, status, status === 'active' ? null : existing.account_status_until);
    db.prepare("INSERT INTO moderation_audit_logs (moderator_id, event_type, old_value, new_value, reason) VALUES (?, 'user_status', ?, ?, ?)")
      .run(req.user.id, existing.account_status, status, reason);
    return res.json({ ok: true });
  });

  router.post('/users/:id/kyc', (req, res) => {
    const targetId = Number(req.params.id);
    const status = req.body.approve ? 'approved' : 'rejected';
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId);
    if (!user) return res.status(404).json({ error: 'User not found.' });

    db.prepare('UPDATE users SET payout_kyc_status = ? WHERE id = ?').run(status, targetId);
    if (status === 'approved') {
      db.prepare("UPDATE creator_ledger SET status = 'available' WHERE master_user_id = ? AND status = 'pending'").run(targetId);
    }
    db.prepare("INSERT INTO moderation_audit_logs (moderator_id, event_type, old_value, new_value, reason) VALUES (?, 'master_kyc', ?, ?, ?)")
      .run(req.user.id, user.payout_kyc_status, status, String(req.body.reason || 'Provider KYC review'));
    return res.json({ ok: true, payout_kyc_status: status });
  });

  router.get('/finances', (req, res) => {
    const payments = db.prepare(`
      SELECT p.*, u.username AS buyer_username, m.username AS master_username, r.code AS room_code
      FROM payments p
      JOIN users u ON u.id = p.user_id
      JOIN users m ON m.id = p.master_user_id
      JOIN rooms r ON r.id = p.room_id
      ORDER BY p.id DESC LIMIT 100
    `).all();
    return res.json({ payments, trial_totals: trialAdminTotals(db) });
  });

  // Update User Role (participant <-> master <-> admin)
  router.post('/users/:id/role', (req, res) => {
    const targetId = Number(req.params.id);
    const nextRole = String(req.body.role || '').trim();
    const reason = String(req.body.reason || 'Admin role change').trim();
    if (!['participant', 'master', 'admin'].includes(nextRole)) {
      return res.status(400).json({ error: 'Invalid role. Must be participant, master, or admin.' });
    }
    const existing = db.prepare('SELECT id, username, role FROM users WHERE id = ?').get(targetId);
    if (!existing) return res.status(404).json({ error: 'User not found.' });

    if (existing.role === 'admin' && nextRole !== 'admin') {
      if (targetId === req.user.id) {
        return res.status(400).json({ error: 'Cannot demote your own admin account.' });
      }
      const adminCount = db.prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin' AND account_status = 'active'").get().cnt;
      if (adminCount <= 1) {
        return res.status(400).json({ error: 'At least one active admin must remain.' });
      }
    }

    db.prepare("UPDATE users SET role = ?, admin_tier = ?, admin_permissions_json = '[]' WHERE id = ?")
      .run(nextRole, nextRole === 'admin' ? 'root' : '', targetId);
    logAdminAudit(db, {
      moderatorId: req.user.id,
      eventType: 'user_role',
      oldValue: `${existing.username}:${existing.role}`,
      newValue: `${existing.username}:${nextRole}`,
      reason
    });
    return res.json({ ok: true, role: nextRole });
  });

  // Admin Bypass Login Links / Codes
  router.get('/bypass-tokens', (req, res) => {
    const tokens = db.prepare(`
      SELECT bt.id, bt.token_prefix, bt.label, bt.target_user_id, bt.issued_by_admin_id,
             bt.max_uses, bt.use_count, bt.expires_at, bt.revoked, bt.last_used_at, bt.created_at,
             u.username AS target_username, u.display_name AS target_display_name, u.role AS target_role, u.phone AS target_phone,
             adm.username AS issued_by_username
      FROM admin_bypass_tokens bt
      JOIN users u ON u.id = bt.target_user_id
      JOIN users adm ON adm.id = bt.issued_by_admin_id
      ORDER BY bt.id DESC LIMIT 100
    `).all();
    return res.json({ tokens });
  });

  router.post('/bypass-tokens', (req, res) => {
    let targetUser = null;
    if (req.body.create_user && typeof req.body.create_user === 'object') {
      const cu = req.body.create_user;
      const cleanPhone = String(cu.phone || '').replace(/\D/g, '').slice(-10);
      if (cleanPhone.length !== 10) {
        return res.status(400).json({ error: 'Enter a valid 10-digit mobile number for the new user.' });
      }
      const existingPhone = db.prepare('SELECT * FROM users WHERE phone = ?').get(cleanPhone);
      if (existingPhone) {
        targetUser = existingPhone;
      } else {
        targetUser = createUserWithStarterCharacter(db, {
          phone: cleanPhone,
          username: cu.username,
          displayName: cu.display_name,
          role: cu.role || 'participant'
        });
      }
    } else if (req.body.target_user_id) {
      targetUser = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(req.body.target_user_id));
    } else if (req.body.username) {
      targetUser = db.prepare('SELECT * FROM users WHERE username = ?').get(String(req.body.username).trim());
    }

    if (!targetUser) {
      return res.status(404).json({ error: 'Target user not found.' });
    }
    if (targetUser.account_status === 'banned' || targetUser.account_status === 'suspended') {
      return res.status(400).json({ error: `Target account is ${targetUser.account_status}. Reactivate before issuing bypass login.` });
    }

    const hours = Math.max(1, Math.min(720, Number(req.body.expires_in_hours || 24)));
    const maxUses = Math.max(1, Math.min(50, Math.round(Number(req.body.max_uses || 1))));
    const label = String(req.body.label || `Bypass for @${targetUser.username}`).trim().slice(0, 80);
    const expiresAt = new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();

    const rawToken = `rwbp_${crypto.randomBytes(16).toString('hex')}`;
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const tokenPrefix = `${rawToken.slice(0, 12)}...`;

    const info = db.prepare(`
      INSERT INTO admin_bypass_tokens (token_hash, token_prefix, label, target_user_id, issued_by_admin_id, max_uses, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(tokenHash, tokenPrefix, label, targetUser.id, req.user.id, maxUses, expiresAt);

    logAdminAudit(db, {
      moderatorId: req.user.id,
      eventType: 'bypass_token_created',
      oldValue: targetUser.username,
      newValue: `${tokenPrefix} (${maxUses}x, ${hours}h)`,
      reason: label
    });

    const tokenRecord = db.prepare(`
      SELECT bt.id, bt.token_prefix, bt.label, bt.target_user_id, bt.issued_by_admin_id,
             bt.max_uses, bt.use_count, bt.expires_at, bt.revoked, bt.last_used_at, bt.created_at,
             u.username AS target_username, u.display_name AS target_display_name, u.role AS target_role
      FROM admin_bypass_tokens bt
      JOIN users u ON u.id = bt.target_user_id
      WHERE bt.id = ?
    `).get(info.lastInsertRowid);

    return res.status(201).json({
      ok: true,
      token_record: tokenRecord,
      raw_token: rawToken,
      // The code is returned once for manual entry and is never placed in a URL.
      login_path: '/'
    });
  });

  router.post('/bypass-tokens/:id/revoke', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM admin_bypass_tokens WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Bypass token not found.' });
    db.prepare('UPDATE admin_bypass_tokens SET revoked = 1 WHERE id = ?').run(id);
    logAdminAudit(db, {
      moderatorId: req.user.id,
      eventType: 'bypass_token_revoked',
      oldValue: existing.token_prefix,
      newValue: 'revoked',
      reason: String(req.body.reason || 'Revoked by admin')
    });
    return res.json({ ok: true });
  });

  // Complimentary Room Passes (Spectator Pass / Cast Seat / All Access)
  router.get('/room-passes', (req, res) => {
    const passes = db.prepare(`
      SELECT rp.*, u.username, u.display_name, u.role,
             rm.code AS room_code, rm.title AS room_title,
             adm.username AS granted_by_username
      FROM admin_room_passes rp
      JOIN users u ON u.id = rp.user_id
      LEFT JOIN rooms rm ON rm.id = rp.room_id
      JOIN users adm ON adm.id = rp.granted_by_admin_id
      ORDER BY rp.id DESC LIMIT 100
    `).all();
    return res.json({ passes });
  });

  router.post('/room-passes', (req, res) => {
    let targetUser = null;
    if (req.body.user_id) {
      targetUser = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(req.body.user_id));
    } else if (req.body.username) {
      targetUser = db.prepare('SELECT * FROM users WHERE username = ?').get(String(req.body.username).trim());
    }
    if (!targetUser) return res.status(404).json({ error: 'User not found.' });

    const passType = ['spectator_pass', 'cast_seat', 'all_access'].includes(req.body.pass_type)
      ? req.body.pass_type
      : 'spectator_pass';

    const roomId = req.body.room_id ? Number(req.body.room_id) : null;
    let room = null;
    if (roomId) {
      room = getLiveRoomOrRespond(roomId, res);
      if (!room) return;
    }

    const hoursRaw = req.body.expires_in_hours;
    const expiresAt = hoursRaw !== undefined && hoursRaw !== null && Number(hoursRaw) > 0
      ? new Date(Date.now() + Math.min(24 * 365, Number(hoursRaw)) * 60 * 60 * 1000).toISOString()
      : null;
    const note = String(req.body.note || 'Complimentary VIP access').trim().slice(0, 120);

    const info = db.prepare(`
      INSERT INTO admin_room_passes (user_id, room_id, pass_type, granted_by_admin_id, note, expires_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(targetUser.id, roomId, passType, req.user.id, note, expiresAt);

    if (roomId) {
      db.prepare(`
        INSERT INTO room_spectators (room_id, user_id, status, preview_started_at, paid_at)
        VALUES (?, ?, 'paid', ?, ?)
        ON CONFLICT(room_id, user_id) DO UPDATE SET status = 'paid', paid_at = excluded.paid_at
      `).run(roomId, targetUser.id, new Date().toISOString(), new Date().toISOString());
      broadcastToRoom(roomId, 'room_updated', { roomId });
    }

    db.prepare(`
      INSERT INTO notifications (user_id, kind, title, body)
      VALUES (?, 'pass', 'Complimentary Room Pass Granted', ?)
    `).run(targetUser.id, `Admin granted you a ${passType.replace('_', ' ')} pass${room ? ` for ${room.title}` : ' for All Rooms'}.`);

    logAdminAudit(db, {
      moderatorId: req.user.id,
      eventType: 'room_pass_granted',
      oldValue: targetUser.username,
      newValue: `${passType}:${room ? room.title : 'ALL_ROOMS'}`,
      reason: note
    });

    const pass = db.prepare('SELECT * FROM admin_room_passes WHERE id = ?').get(info.lastInsertRowid);
    return res.status(201).json({ ok: true, pass });
  });

  router.post('/room-passes/:id/revoke', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM admin_room_passes WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Room pass not found.' });
    if (existing.room_id && !getLiveRoomOrRespond(existing.room_id, res)) return;
    db.prepare('UPDATE admin_room_passes SET revoked = 1 WHERE id = ?').run(id);

    if (existing.room_id) {
      const paidReceipt = db.prepare(
        "SELECT id FROM payments WHERE user_id = ? AND room_id = ? AND purchase_type = 'spectator_pass' AND status = 'paid'"
      ).get(existing.user_id, existing.room_id);
      const stillHasOtherPass = db.prepare(
        "SELECT id FROM admin_room_passes WHERE user_id = ? AND revoked = 0 AND (room_id = ? OR room_id IS NULL) AND (expires_at IS NULL OR datetime(expires_at) > datetime('now'))"
      ).get(existing.user_id, existing.room_id);
      if (!paidReceipt && !stillHasOtherPass) {
        db.prepare("DELETE FROM room_spectators WHERE room_id = ? AND user_id = ? AND status = 'paid'").run(existing.room_id, existing.user_id);
      }
      broadcastToRoom(existing.room_id, 'room_updated', { roomId: existing.room_id });
    }

    logAdminAudit(db, {
      moderatorId: req.user.id,
      eventType: 'room_pass_revoked',
      oldValue: `${existing.pass_type}#${existing.id}`,
      newValue: 'revoked',
      reason: String(req.body.reason || 'Pass revoked by admin')
    });
    return res.json({ ok: true });
  });

  // Live & Ended Rooms Operations
  router.get('/rooms', (req, res) => {
    const rooms = db.prepare(`
      SELECT rm.*, u.username AS master_username, u.display_name AS master_display_name, th.title AS theme_title
      FROM rooms rm
      JOIN users u ON u.id = rm.master_user_id
      LEFT JOIN themes th ON th.id = rm.theme_id
      ORDER BY CASE rm.status WHEN 'live' THEN 0 ELSE 1 END, rm.id DESC
      LIMIT 60
    `).all();

    const enriched = rooms.map((rm) => {
      const seats = db.prepare('SELECT id, seat_number, role_name, occupant_type, user_id, character_name_snapshot FROM room_seats WHERE room_id = ? ORDER BY seat_number ASC').all(rm.id);
      const spectatorCount = db.prepare("SELECT COUNT(*) AS cnt FROM room_spectators WHERE room_id = ? AND status IN ('preview','paid')").get(rm.id).cnt;
      return {
        ...rm,
        seats,
        occupied_seats: seats.filter((s) => s.seat_number > 1 && s.occupant_type === 'participant').length,
        spectator_count: spectatorCount
      };
    });
    return res.json({ rooms: enriched });
  });

  router.patch('/rooms/:id', (req, res) => {
    const roomId = Number(req.params.id);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;

    const nextCast = req.body.cast_price_inr !== undefined ? Math.max(0, Math.min(999, Number(req.body.cast_price_inr))) : room.cast_price_inr;
    const nextSpec = req.body.spectator_price_inr !== undefined ? Math.max(0, Math.min(499, Number(req.body.spectator_price_inr))) : room.spectator_price_inr;
    const nextAccess = ['open_preview', 'approval_only'].includes(req.body.spectator_access) ? req.body.spectator_access : room.spectator_access;
    const nextTitle = req.body.title ? String(req.body.title).trim().slice(0, 80) : room.title;
    const nextSpectators = req.body.spectators_enabled !== undefined
      ? ([false, 0, '0', 'false'].includes(req.body.spectators_enabled) ? 0 : 1)
      : Number(room.spectators_enabled ?? 1);

    db.prepare(`
      UPDATE rooms SET title = ?, cast_price_inr = ?, spectator_price_inr = ?, spectator_access = ?, spectators_enabled = ? WHERE id = ?
    `).run(nextTitle, nextCast, nextSpec, nextAccess, nextSpectators, roomId);

    logAdminAudit(db, {
      moderatorId: req.user.id,
      eventType: 'room_updated',
      oldValue: `room #${room.id}:₹${room.cast_price_inr}/₹${room.spectator_price_inr}/${room.spectator_access}/spectators=${Number(room.spectators_enabled ?? 1) ? 'on' : 'off'}`,
      newValue: `room #${room.id}:₹${nextCast}/₹${nextSpec}/${nextAccess}/spectators=${nextSpectators ? 'on' : 'off'}`,
      reason: String(req.body.reason || 'Admin updated room settings')
    });
    broadcastToRoom(roomId, 'room_updated', { roomId });
    return res.json({ ok: true });
  });

  router.post('/rooms/:id/close', (req, res) => {
    const roomId = Number(req.params.id);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
    if (Number(room.is_always_on || 0) === 1) {
      return res.status(400).json({ error: 'The always-on room cannot be closed.' });
    }
    const reason = String(req.body.reason || 'Closed by administrator').trim().slice(0, 200);
    db.prepare("UPDATE rooms SET status = 'closed_by_admin', ended_at = ? WHERE id = ?")
      .run(new Date().toISOString(), roomId);
    clearAiTimersForRoom(roomId);
    broadcastToRoom(roomId, 'ai_typing', { roomId, is_typing: false });
    logAdminAudit(db, {
      moderatorId: req.user.id,
      eventType: 'room_closed',
      oldValue: `${room.code}:${room.status}`,
      newValue: `${room.code}:closed_by_admin`,
      reason
    });
    broadcastToRoom(roomId, 'room_updated', { roomId });
    return res.json({ ok: true });
  });

  router.post('/rooms/:id/seats/:seatNumber/vacate', (req, res) => {
    const roomId = Number(req.params.id);
    const seatNumber = Number(req.params.seatNumber);
    if (!getLiveRoomOrRespond(roomId, res)) return;
    if (seatNumber < 2 || seatNumber > 6) {
      return res.status(400).json({ error: 'Only participant seats 2-6 can be vacated.' });
    }
    const seat = db.prepare('SELECT * FROM room_seats WHERE room_id = ? AND seat_number = ?').get(roomId, seatNumber);
    if (!seat) return res.status(404).json({ error: 'Seat not found.' });

    const prevOccupant = seat.character_name_snapshot || seat.occupant_type;
    db.prepare(`
      UPDATE room_seats
      SET occupant_type = 'empty', user_id = NULL, character_id = NULL, character_name_snapshot = '', character_avatar_snapshot = '', is_muted = 0, joined_at = NULL
      WHERE id = ?
    `).run(seat.id);

    const sysMsg = `Admin cleared seat ${seatNumber} (${seat.role_name}).`;
    db.prepare(`
      INSERT INTO room_messages (room_id, sender_user_id, sender_character_id, sender_type, character_name_snapshot, character_avatar_snapshot, role_name_snapshot, masked_content, original_content)
      VALUES (?, NULL, NULL, 'system', 'Platform Admin', '/avatars/admin-arya.jpg?v=1', 'Moderator', ?, ?)
    `).run(roomId, sysMsg, sysMsg);

    logAdminAudit(db, {
      moderatorId: req.user.id,
      eventType: 'seat_vacated',
      oldValue: `room#${roomId}:seat${seatNumber}:${prevOccupant}`,
      newValue: 'empty',
      reason: String(req.body.reason || 'Seat cleared by admin')
    });
    broadcastToRoom(roomId, 'room_updated', { roomId });
    return res.json({ ok: true });
  });

  // ---- Platform expansion: communities, categories, flags, sessions, analytics ----
  router.get('/communities', (req, res) => {
    const rows = db.prepare(`
      SELECT c.*, u.username AS host_username, u.display_name AS host_display_name,
        (SELECT COUNT(*) FROM community_members m WHERE m.community_id = c.id AND m.status = 'active') AS member_count,
        (SELECT COUNT(*) FROM community_sessions s WHERE s.community_id = c.id AND s.status = 'live') AS live_session_count
      FROM communities c
      LEFT JOIN users u ON u.id = c.host_user_id
      ORDER BY c.id DESC LIMIT 100
    `).all();
    return res.json({ communities: rows });
  });

  router.post('/communities/:id/status', (req, res) => {
    const community = db.prepare('SELECT * FROM communities WHERE id = ?').get(Number(req.params.id));
    if (!community) return res.status(404).json({ error: 'Community not found.' });
    const status = String(req.body.status || '').trim().toLowerCase();
    if (!['active', 'suspended', 'archived'].includes(status)) {
      return res.status(400).json({ error: 'Status must be active, suspended or archived.' });
    }
    db.prepare("UPDATE communities SET status = ?, updated_at = datetime('now') WHERE id = ?")
      .run(status, community.id);
    if (status !== 'active') {
      db.prepare("UPDATE community_sessions SET status = 'cancelled', ended_at = COALESCE(ended_at, ?) WHERE community_id = ? AND status IN ('scheduled','live')")
        .run(new Date().toISOString(), community.id);
    }
    logAdminAudit(db, {
      moderatorId: req.user.id,
      eventType: 'community_status',
      oldValue: community.status,
      newValue: status,
      reason: String(req.body.reason || 'Community moderation action')
    });
    return res.json({ ok: true, status });
  });

  router.get('/categories', (req, res) => {
    const categories = db.prepare('SELECT * FROM community_categories ORDER BY sort_order ASC, id ASC').all();
    return res.json({ categories });
  });

  router.post('/categories', (req, res) => {
    const label = String(req.body.label || '').trim().slice(0, 60);
    const slug = String(req.body.slug || label).trim().toLowerCase()
      .normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
    if (!label || !slug) return res.status(400).json({ error: 'Category label and slug are required.' });
    if (db.prepare('SELECT 1 FROM community_categories WHERE slug = ?').get(slug)) {
      return res.status(409).json({ error: 'Category slug already exists.' });
    }
    const info = db.prepare('INSERT INTO community_categories (slug, label, sort_order) VALUES (?, ?, ?)')
      .run(slug, label, Number(db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM community_categories').get().next));
    logAdminAudit(db, {
      moderatorId: req.user.id,
      eventType: 'category_created',
      oldValue: '',
      newValue: slug,
      reason: 'Community category added'
    });
    return res.status(201).json({ category: db.prepare('SELECT * FROM community_categories WHERE id = ?').get(info.lastInsertRowid) });
  });

  router.patch('/categories/:id', (req, res) => {
    const category = db.prepare('SELECT * FROM community_categories WHERE id = ?').get(Number(req.params.id));
    if (!category) return res.status(404).json({ error: 'Category not found.' });
    const label = req.body.label === undefined ? category.label : String(req.body.label).trim().slice(0, 60);
    const isActive = req.body.is_active === undefined ? category.is_active : (req.body.is_active ? 1 : 0);
    const sortOrder = req.body.sort_order === undefined ? category.sort_order : Number(req.body.sort_order) || 0;
    if (!label) return res.status(400).json({ error: 'Category label is required.' });
    db.prepare('UPDATE community_categories SET label = ?, is_active = ?, sort_order = ? WHERE id = ?')
      .run(label, isActive, sortOrder, category.id);
    logAdminAudit(db, {
      moderatorId: req.user.id,
      eventType: 'category_updated',
      oldValue: `${category.label}/${category.is_active}`,
      newValue: `${label}/${isActive}`,
      reason: 'Community category updated'
    });
    return res.json({ category: db.prepare('SELECT * FROM community_categories WHERE id = ?').get(category.id) });
  });

  router.get('/feature-flags', (req, res) => {
    return res.json({ flags: db.prepare('SELECT * FROM feature_flags ORDER BY key ASC').all() });
  });

  router.patch('/feature-flags/:key', (req, res) => {
    const flag = db.prepare('SELECT * FROM feature_flags WHERE key = ?').get(String(req.params.key));
    if (!flag) return res.status(404).json({ error: 'Feature flag not found.' });
    const enabled = Boolean(req.body.enabled);
    if (['monetization', 'media_uploads', 'direct_messages', 'explicit_adult_roleplay'].includes(flag.key) && enabled) {
      return res.status(403).json({
        error: 'This feature stays disabled until its separate legal, provider or safety approval is complete.'
      });
    }
    db.prepare("UPDATE feature_flags SET enabled = ?, updated_by_user_id = ?, updated_at = datetime('now') WHERE key = ?")
      .run(enabled ? 1 : 0, req.user.id, flag.key);
    logAdminAudit(db, {
      moderatorId: req.user.id,
      eventType: 'feature_flag',
      oldValue: `${flag.key}=${flag.enabled}`,
      newValue: `${flag.key}=${enabled ? 1 : 0}`,
      reason: String(req.body.reason || 'Feature flag update')
    });
    return res.json({ flag: db.prepare('SELECT * FROM feature_flags WHERE key = ?').get(flag.key) });
  });

  router.get('/sessions', (req, res) => {
    const rows = db.prepare(`
      SELECT s.*, c.name AS community_name, u.display_name AS host_display_name
      FROM community_sessions s
      JOIN communities c ON c.id = s.community_id
      LEFT JOIN users u ON u.id = s.host_user_id
      ORDER BY CASE s.status WHEN 'live' THEN 0 WHEN 'scheduled' THEN 1 ELSE 2 END, s.id DESC
      LIMIT 100
    `).all();
    return res.json({ sessions: rows });
  });

  router.get('/community-reports', (req, res) => {
    const status = String(req.query.status || '').trim().toLowerCase();
    const allowed = ['received', 'under_review', 'action_taken', 'no_violation', 'closed'];
    const baseSelect = `
      SELECT r.*, c.name AS community_name, c.slug AS community_slug,
        u.username AS reporter_username
      FROM community_reports r
      JOIN communities c ON c.id = r.community_id
      LEFT JOIN users u ON u.id = r.reporter_user_id
    `;
    const rows = allowed.includes(status)
      ? db.prepare(`${baseSelect} WHERE r.status = ? ORDER BY r.id DESC LIMIT 100`).all(status)
      : db.prepare(`${baseSelect} ORDER BY r.id DESC LIMIT 100`).all();
    return res.json({ reports: rows });
  });

  router.patch('/community-reports/:id', (req, res) => {
    const report = db.prepare('SELECT * FROM community_reports WHERE id = ?')
      .get(Number(req.params.id));
    if (!report) return res.status(404).json({ error: 'Community report not found.' });
    const status = String(req.body.status || '').trim().toLowerCase();
    const allowed = ['received', 'under_review', 'action_taken', 'no_violation', 'closed'];
    if (!allowed.includes(status)) {
      return res.status(400).json({ error: 'Unknown community report status.' });
    }
    db.prepare(`
      UPDATE community_reports
      SET status = ?, reviewed_by_user_id = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(status, req.user.id, report.id);
    logAdminAudit(db, {
      moderatorId: req.user.id,
      eventType: 'community_report_status',
      oldValue: report.status,
      newValue: status,
      reason: String(req.body.reason || 'Community report reviewed')
    });
    return res.json({
      report: db.prepare('SELECT * FROM community_reports WHERE id = ?').get(report.id)
    });
  });

  router.get('/appeals', (req, res) => {
    const status = String(req.query.status || '').trim().toLowerCase();
    const allowed = ['pending', 'under_review', 'approved', 'rejected'];
    const baseSelect = `
      SELECT a.*, u.username, u.display_name, u.phone, u.account_status AS account_status_now
      FROM account_appeals a
      JOIN users u ON u.id = a.user_id
    `;
    const rows = allowed.includes(status)
      ? db.prepare(`${baseSelect} WHERE a.status = ? ORDER BY a.id DESC LIMIT 100`).all(status)
      : db.prepare(`${baseSelect} ORDER BY CASE a.status WHEN 'pending' THEN 0 WHEN 'under_review' THEN 1 ELSE 2 END, a.id DESC LIMIT 100`).all();
    return res.json({ appeals: rows });
  });

  router.patch('/appeals/:id', (req, res) => {
    const appeal = db.prepare('SELECT * FROM account_appeals WHERE id = ?')
      .get(Number(req.params.id));
    if (!appeal) return res.status(404).json({ error: 'Appeal not found.' });
    if (!['pending', 'under_review'].includes(appeal.status)) {
      return res.status(409).json({ error: 'This appeal has already been decided.' });
    }
    const decision = String(req.body.decision || '').trim().toLowerCase();
    if (!['approve', 'reject'].includes(decision)) {
      return res.status(400).json({ error: 'Decision must be approve or reject.' });
    }
    const note = String(req.body.note || '').trim().slice(0, 500);
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(appeal.user_id);
    if (!user) return res.status(404).json({ error: 'Appeal account not found.' });

    const nextStatus = decision === 'approve' ? 'approved' : 'rejected';
    if (decision === 'approve') applyAccountStatus(user.id, 'active', null);
    db.prepare(`
      UPDATE account_appeals
      SET status = ?, decision_note = ?, reviewed_by_user_id = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(nextStatus, note, req.user.id, appeal.id);

    db.prepare(`
      INSERT INTO notifications (user_id, kind, title, body)
      VALUES (?, ?, ?, ?)
    `).run(
      user.id,
      decision === 'approve' ? 'appeal_approved' : 'appeal_rejected',
      decision === 'approve' ? 'Appeal approved' : 'Appeal rejected',
      decision === 'approve'
        ? 'Your account restriction was lifted. You can sign in again.'
        : `Your appeal was rejected.${note ? ` ${note}` : ''}`
    );

    logAdminAudit(db, {
      moderatorId: req.user.id,
      eventType: 'account_appeal',
      oldValue: appeal.status,
      newValue: nextStatus,
      reason: note || 'Appeal reviewed from admin console'
    });

    return res.json({
      ok: true,
      status: nextStatus,
      appeal: db.prepare('SELECT * FROM account_appeals WHERE id = ?').get(appeal.id)
    });
  });

  router.get('/analytics', (req, res) => {
    const count = (sql) => db.prepare(sql).get().cnt;
    return res.json({
      users: {
        total: count('SELECT COUNT(*) AS cnt FROM users'),
        active: count("SELECT COUNT(*) AS cnt FROM users WHERE account_status = 'active'"),
        restricted: count("SELECT COUNT(*) AS cnt FROM users WHERE account_status IN ('muted','suspended','banned')")
      },
      communities: {
        total: count('SELECT COUNT(*) AS cnt FROM communities'),
        active: count("SELECT COUNT(*) AS cnt FROM communities WHERE status = 'active'"),
        memberships: count("SELECT COUNT(*) AS cnt FROM community_members WHERE status = 'active'"),
        pending_requests: count("SELECT COUNT(*) AS cnt FROM community_members WHERE status = 'pending'")
      },
      sessions: {
        live: count("SELECT COUNT(*) AS cnt FROM community_sessions WHERE status = 'live'"),
        scheduled: count("SELECT COUNT(*) AS cnt FROM community_sessions WHERE status = 'scheduled'")
      },
      story_worlds: {
        live_rooms: count("SELECT COUNT(*) AS cnt FROM rooms WHERE status = 'live'"),
        ended_rooms: count("SELECT COUNT(*) AS cnt FROM rooms WHERE status = 'ended'")
      },
      safety: {
        open_reports: count("SELECT COUNT(*) AS cnt FROM reports WHERE status NOT IN ('closed','no_violation')"),
        pending_media: count("SELECT COUNT(*) AS cnt FROM media_items WHERE moderation_status = 'pending_review'"),
        pending_profile_photos: count("SELECT COUNT(*) AS cnt FROM profile_avatar_requests WHERE status = 'pending'"),
        open_community_reports: count("SELECT COUNT(*) AS cnt FROM community_reports WHERE status NOT IN ('closed','no_violation')"),
        pending_appeals: count("SELECT COUNT(*) AS cnt FROM account_appeals WHERE status IN ('pending','under_review')")
      },
      monetization: {
        payment_mode: config.paymentMode,
        paid_records: count("SELECT COUNT(*) AS cnt FROM payments WHERE status = 'paid'")
      }
    });
  });

  // Traffic & usage analytics: how many humans visited, how long they stayed,
  // how long the AI ran, and what each customer has paid — one compact,
  // sortable, paginated table so the console does not load every row at once.
  router.get('/analytics/usage', (req, res) => {
    const page = Math.max(1, Number(req.query.page) || 1);
    const perPage = Math.min(100, Math.max(10, Number(req.query.per_page) || 20));
    const sortKey = String(req.query.sort || 'human_seconds');
    const dir = String(req.query.dir || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';
    const q = String(req.query.q || '').trim();

    const SORTS = {
      name: 'LOWER(username)',
      visits: 'visits',
      human_seconds: 'human_seconds',
      ai_seconds: 'ai_ms',
      ai_messages: 'ai_messages',
      messages: 'messages',
      paid: 'paid_inr',
      last_seen: 'last_seen',
      joined: 'created_at'
    };
    const orderBy = SORTS[sortKey] || SORTS.human_seconds;

    // A seat is capped at 4 hours so a forgotten tab cannot inflate the totals.
    // Heartbeat time and historical room time are never added together for the
    // same customer — whichever is larger is that customer's human time.
    const CTES = `
      visits AS (
        SELECT user_id, COUNT(*) AS visits, SUM(seconds) AS seconds, MAX(last_seen_at) AS last_seen
        FROM visitor_sessions WHERE user_id IS NOT NULL GROUP BY user_id
      ),
      ai AS (
        SELECT user_id, SUM(duration_ms) AS ms FROM ai_usage WHERE user_id IS NOT NULL GROUP BY user_id
      ),
      paid AS (
        SELECT user_id, SUM(gross_inr) AS paid_inr, COUNT(*) AS payment_count
        FROM payments WHERE status = 'paid' GROUP BY user_id
      ),
      seat_time AS (
        SELECT user_id, SUM(MIN(14400, MAX(0, (julianday(COALESCE(r.ended_at, datetime('now'))) - julianday(s.joined_at)) * 86400))) AS seconds
        FROM room_seats s JOIN rooms r ON r.id = s.room_id
        WHERE s.user_id IS NOT NULL AND s.occupant_type IN ('master','participant') AND s.joined_at IS NOT NULL
        GROUP BY user_id
      ),
      room_time AS (
        SELECT master_user_id AS user_id, SUM(MIN(14400, MAX(0, (julianday(COALESCE(ended_at, datetime('now'))) - julianday(started_at)) * 86400))) AS seconds
        FROM rooms WHERE started_at IS NOT NULL GROUP BY master_user_id
      ),
      sent AS (
        SELECT sender_user_id AS user_id, COUNT(*) AS messages
        FROM room_messages WHERE sender_user_id IS NOT NULL AND sender_type IN ('master','participant')
        GROUP BY sender_user_id
      ),
      ai_msgs AS (
        SELECT r.master_user_id AS user_id, COUNT(*) AS n
        FROM room_messages m JOIN rooms r ON r.id = m.room_id
        WHERE m.sender_type = 'ai_npc' GROUP BY r.master_user_id
      )
    `;

    const rowSource = `
      SELECT u.id, u.username, u.display_name, u.email, u.role, u.created_at,
             COALESCE(v.visits, 0) AS visits,
             MAX(COALESCE(v.seconds, 0), COALESCE(st.seconds, 0) + COALESCE(rt.seconds, 0)) AS human_seconds,
             COALESCE(a.ms, 0) AS ai_ms,
             COALESCE(am.n, 0) AS ai_messages,
             COALESCE(sd.messages, 0) AS messages,
             COALESCE(p.paid_inr, 0) AS paid_inr,
             COALESCE(p.payment_count, 0) AS payment_count,
             v.last_seen AS last_seen
      FROM users u
      LEFT JOIN visits v ON v.user_id = u.id
      LEFT JOIN ai a ON a.user_id = u.id
      LEFT JOIN paid p ON p.user_id = u.id
      LEFT JOIN seat_time st ON st.user_id = u.id
      LEFT JOIN room_time rt ON rt.user_id = u.id
      LEFT JOIN sent sd ON sd.user_id = u.id
      LEFT JOIN ai_msgs am ON am.user_id = u.id
    `;

    const filter = q ? 'WHERE u.username LIKE ? OR u.display_name LIKE ? OR u.email LIKE ?' : '';
    const filterParams = q ? [`%${q}%`, `%${q}%`, `%${q}%`] : [];

    const total = db.prepare(`
      WITH ${CTES} SELECT COUNT(*) AS n FROM (${rowSource} ${filter})
    `).get(...filterParams).n;

    const rows = db.prepare(`
      WITH ${CTES}
      SELECT * FROM (${rowSource} ${filter})
      ORDER BY ${orderBy} ${dir}
      LIMIT ? OFFSET ?
    `).all(...filterParams, perPage, (page - 1) * perPage).map((row) => ({
      ...row,
      human_seconds: Math.round(Number(row.human_seconds) || 0),
      ai_ms: Math.round(Number(row.ai_ms) || 0)
    }));

    const totals = db.prepare(`
      WITH ${CTES}
      SELECT COALESCE(SUM(human_seconds), 0) AS human_seconds,
             COALESCE(SUM(ai_ms), 0) AS ai_ms,
             COALESCE(SUM(ai_messages), 0) AS ai_messages,
             COALESCE(SUM(messages), 0) AS messages,
             COALESCE(SUM(paid_inr), 0) AS paid_inr,
             COALESCE(SUM(CASE WHEN paid_inr > 0 THEN 1 ELSE 0 END), 0) AS paying_customers
      FROM (${rowSource})
    `).get();

    const visitStats = db.prepare(`
      SELECT COUNT(*) AS visits,
             COALESCE(SUM(seconds), 0) AS seconds,
             COALESCE(SUM(page_views), 0) AS page_views,
             COUNT(DISTINCT COALESCE('u' || user_id, visitor_key)) AS humans_total,
             COUNT(DISTINCT CASE WHEN julianday(last_seen_at) >= julianday('now', '-1 day') THEN COALESCE('u' || user_id, visitor_key) END) AS humans_24h,
             COUNT(DISTINCT CASE WHEN julianday(last_seen_at) >= julianday('now', '-7 day') THEN COALESCE('u' || user_id, visitor_key) END) AS humans_7d,
             MIN(started_at) AS tracking_since
      FROM visitor_sessions
    `).get();

    const anonymousSeconds = db.prepare(
      'SELECT COALESCE(SUM(seconds), 0) AS seconds FROM visitor_sessions WHERE user_id IS NULL'
    ).get().seconds;

    return res.json({
      summary: {
        humans_total: Number(visitStats.humans_total || 0),
        humans_24h: Number(visitStats.humans_24h || 0),
        humans_7d: Number(visitStats.humans_7d || 0),
        visits: Number(visitStats.visits || 0),
        page_views: Number(visitStats.page_views || 0),
        human_seconds: Math.round(Number(totals.human_seconds || 0) + Number(anonymousSeconds || 0)),
        ai_ms: Number(totals.ai_ms || 0),
        ai_messages: Number(totals.ai_messages || 0),
        messages: Number(totals.messages || 0),
        paid_inr: Number(Number(totals.paid_inr || 0).toFixed(2)),
        paying_customers: Number(totals.paying_customers || 0),
        tracking_since: visitStats.tracking_since || null
      },
      rows,
      page,
      per_page: perPage,
      total,
      total_pages: Math.max(1, Math.ceil(total / perPage))
    });
  });

  // Hide secret-looking values (pass codes, keys, tokens) in audit details.
  const redactSecrets = (value) => {
    if (!value) return value;
    return String(value)
      .replace(/\b(code|pass|password|key|secret|token)\b\s*[:=]?\s*[A-Za-z0-9_-]{3,}/gi, '$1 [hidden]')
      .replace(/\bRW-(?:MST|ADM)-[A-Z0-9-]{6,}\b/gi, '[hidden]')
      .replace(/\bRM-[A-Z0-9]{4,}\b/g, '[hidden]')
      .replace(/\b[A-Z0-9]{6}\b/g, (match) => (/\d/.test(match) ? '[hidden]' : match));
  };

  router.get('/audit-logs', (req, res) => {
    const moderation = db.prepare(`
      SELECT l.*, u.username AS moderator_username
      FROM moderation_audit_logs l
      LEFT JOIN users u ON u.id = l.moderator_id
      ORDER BY l.id DESC LIMIT 100
    `).all();
    let security = [];
    try {
      security = db.prepare(`
        SELECT l.id, l.created_at, l.action AS event_type, l.scope AS old_value,
               l.target AS new_value, l.reason, u.username AS moderator_username
        FROM security_audit_logs l
        LEFT JOIN users u ON u.id = l.actor_user_id
        ORDER BY l.id DESC LIMIT 100
      `).all();
    } catch {
      security = [];
    }
    let signins = [];
    try {
      signins = db.prepare(`
        SELECT e.id, e.created_at, 'sign_in_' || e.method AS event_type,
               e.email AS old_value, '' AS new_value,
               'Signed in with ' || e.method AS reason,
               u.username AS moderator_username
        FROM login_events e
        LEFT JOIN users u ON u.id = e.user_id
        ORDER BY e.id DESC LIMIT 100
      `).all();
    } catch {
      signins = [];
    }
    const logs = [...moderation, ...security, ...signins]
      .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
      .slice(0, 200)
      .map((row) => ({
        ...row,
        new_value: redactSecrets(row.new_value),
        reason: redactSecrets(row.reason)
      }));
    return res.json({ logs });
  });

  return router;
}
