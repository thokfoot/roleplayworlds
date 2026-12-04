import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { config } from '../config.js';
import { clearAiTimersForRoom } from '../aiNpcResponder.js';
import { createUserWithStarterCharacter, logAdminAudit } from '../db.js';
import { deleteMediaFiles, promoteToApprovedStorage } from '../mediaModeration.js';
import { expireElapsedRooms, isRoomExpired } from '../roomExpiry.js';

export function createAdminRoutes(db, { requireAuth, requireRole, broadcastToRoom, disconnectUser = () => {} }) {
  const router = express.Router();
  router.use(requireAuth, requireRole('admin'));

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
        platform_revenue_inr: Number(platformRevenue.toFixed(2))
      }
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
        .run(report.reported_user_id, `Messaging restricted (${durationHours}h): ${reason}. Contact support@roleplayworlds.local to appeal.`);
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
      if (!approvedFilename) {
        const ext = path.extname(med.original_filename) || '.png';
        approvedFilename = `med_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`;
        promoteToApprovedStorage(med.temp_filename, approvedFilename);
      }
      db.prepare("UPDATE media_items SET moderation_status = 'approved', approved_filename = ?, moderation_notes = ?, reviewed_at = datetime('now') WHERE id = ?")
        .run(approvedFilename, notes, mediaId);
    } else {
      db.prepare("UPDATE media_items SET moderation_status = 'rejected', moderation_notes = ?, reviewed_at = datetime('now') WHERE id = ?")
        .run(notes, mediaId);
      deleteMediaFiles(med.temp_filename, med.approved_filename);
    }

    db.prepare("INSERT INTO moderation_audit_logs (moderator_id, event_type, old_value, new_value, reason) VALUES (?, 'media_review', ?, ?, ?)")
      .run(req.user.id, med.moderation_status, approve ? 'approved' : 'rejected', notes);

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
      SELECT id, phone, username, display_name, viewer_code, role, account_status, payout_kyc_status, payout_pan_masked, payout_bank_last4, created_at
      FROM users ORDER BY id DESC LIMIT 100
    `).all();
    return res.json({ users });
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
    return res.json({ payments });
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

    db.prepare('UPDATE users SET role = ? WHERE id = ?').run(nextRole, targetId);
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
      login_path: `/?bypass_token=${rawToken}`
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
      newValue: `${passType}:${room ? room.code : 'ALL_ROOMS'}`,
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

    db.prepare(`
      UPDATE rooms SET title = ?, cast_price_inr = ?, spectator_price_inr = ?, spectator_access = ? WHERE id = ?
    `).run(nextTitle, nextCast, nextSpec, nextAccess, roomId);

    logAdminAudit(db, {
      moderatorId: req.user.id,
      eventType: 'room_updated',
      oldValue: `${room.code}:₹${room.cast_price_inr}/₹${room.spectator_price_inr}/${room.spectator_access}`,
      newValue: `${room.code}:₹${nextCast}/₹${nextSpec}/${nextAccess}`,
      reason: String(req.body.reason || 'Admin updated room settings')
    });
    broadcastToRoom(roomId, 'room_updated', { roomId });
    return res.json({ ok: true });
  });

  router.post('/rooms/:id/close', (req, res) => {
    const roomId = Number(req.params.id);
    const room = getLiveRoomOrRespond(roomId, res);
    if (!room) return;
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

  router.get('/audit-logs', (req, res) => {
    const logs = db.prepare(`
      SELECT l.*, u.username AS moderator_username
      FROM moderation_audit_logs l
      LEFT JOIN users u ON u.id = l.moderator_id
      ORDER BY l.id DESC LIMIT 100
    `).all();
    return res.json({ logs });
  });

  return router;
}
