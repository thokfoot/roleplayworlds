import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { config } from '../config.js';
import {
  cleanupOrphanedTempFiles,
  ensureStorageDirs,
  inspectChatAttachmentFile,
  inspectUploadedMediaFile,
  MAX_MEDIA_UPLOAD_BYTES,
  promoteToApprovedStorage,
  scanUploadedMedia
} from '../mediaModeration.js';
import { canViewRoomContent, getRoomContentAccess } from '../roomAccess.js';
import { alertTimeLabel, notifyAdmin } from '../adminAlerts.js';
import { expireElapsedRooms, isRoomExpired } from '../roomExpiry.js';

const SERIOUS_CATEGORIES = new Set([
  'suspected_underage',
  'nudity_or_sexual_content',
  'threats_or_intimidation'
]);

const REPORT_CATEGORIES = new Set([
  'suspected_underage',
  'nudity_or_sexual_content',
  'harassment_or_bullying',
  'threats_or_intimidation',
  'fake_profile_or_impersonation',
  'fraud_or_payment_scam',
  'unwanted_sexual_messages',
  'hate_speech',
  'spam',
  'other'
]);

export function createSafetyRoutes(db, { requireAuth, optionalAuth, broadcastToRoom }) {
  const router = express.Router();
  ensureStorageDirs();
  cleanupOrphanedTempFiles(db);

  const upload = multer({
    dest: config.tempUploadDir,
    limits: { fileSize: MAX_MEDIA_UPLOAD_BYTES },
    fileFilter: (req, file, cb) => {
      if (file.mimetype.startsWith('image/') || file.mimetype.startsWith('video/')) {
        cb(null, true);
      } else {
        cb(new Error('Only image and video files are permitted.'));
      }
    }
  });

  // Upload media -> Private temp storage -> Automated scan -> Approve/Pending/Reject
  router.post('/media/upload', requireAuth, upload.single('file'), async (req, res) => {
    let approvedFilename = '';
    try {
      if (!config.mediaUploadsEnabled) {
        if (req.file?.path) {
          try {
            fs.unlinkSync(req.file.path);
          } catch {
          }
        }
        return res.status(403).json({ error: 'Media uploads are disabled for this deployment.' });
      }
      if (!req.file) {
        return res.status(400).json({ error: 'Media file is required.' });
      }
      const roomId = Number(req.body.room_id);
      const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
      if (!room || isRoomExpired(room)) {
        if (room) expireElapsedRooms(db, broadcastToRoom);
        fs.unlinkSync(req.file.path);
        return res.status(410).json({ error: 'Live room not found or episode has ended.' });
      }
      if (room.master_user_id !== req.user.id) {
        fs.unlinkSync(req.file.path);
        return res.status(403).json({ error: 'Only the room Master can upload story media.' });
      }

      const inspection = inspectUploadedMediaFile({
        tempFilePath: req.file.path,
        mimeType: req.file.mimetype,
        sizeBytes: req.file.size
      });
      if (!inspection.valid) {
        fs.unlinkSync(req.file.path);
        return res.status(415).json({ error: inspection.error });
      }

      const mediaType = req.file.mimetype.startsWith('video/') ? 'video' : 'image';
      const scan = await scanUploadedMedia({
        originalFilename: req.file.originalname,
        mimeType: req.file.mimetype,
        sizeBytes: req.file.size,
        tempFilePath: req.file.path,
        scannerMode: config.allowTestHooks ? req.headers['x-test-scanner-mode'] : undefined
      });

      if (scan.status === 'approved') {
        const ext = path.extname(req.file.originalname) || (mediaType === 'video' ? '.mp4' : '.png');
        approvedFilename = `med_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`;
        promoteToApprovedStorage(req.file.filename, approvedFilename);
      } else if (scan.status === 'rejected') {
        try {
          fs.unlinkSync(req.file.path);
        } catch {
          // ignore
        }
      }

      const info = db.prepare(`
        INSERT INTO media_items (room_id, uploader_user_id, media_type, original_filename, mime_type, size_bytes, temp_filename, approved_filename, moderation_status, moderation_notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        roomId,
        req.user.id,
        mediaType,
        req.file.originalname.slice(0, 120),
        req.file.mimetype,
        req.file.size,
        req.file.filename,
        approvedFilename,
        scan.status,
        scan.notes
      );

      const media = db.prepare('SELECT id, room_id, media_type, original_filename, moderation_status, moderation_notes, created_at FROM media_items WHERE id = ?')
        .get(info.lastInsertRowid);

      return res.status(201).json({
        media: {
          ...media,
          url: media.moderation_status === 'approved' ? `/api/media/${media.id}/view` : null
        }
      });
    } catch (err) {
      for (const filePath of [
        req.file?.path,
        approvedFilename ? path.join(config.approvedMediaDir, path.basename(approvedFilename)) : ''
      ]) {
        if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
      }
      return res.status(400).json({ error: err.message || 'Media upload failed.' });
    }
  });

  const chatUpload = multer({
    dest: config.tempUploadDir,
    limits: { fileSize: MAX_MEDIA_UPLOAD_BYTES },
    fileFilter: (req, file, cb) => {
      const mime = String(file.mimetype || '').toLowerCase();
      if (mime.startsWith('image/') || mime.startsWith('audio/') || mime.startsWith('video/webm')) {
        cb(null, true);
      } else {
        cb(new Error('Only images and voice notes are allowed.'));
      }
    }
  });

  // Chat attachments: images and voice notes that a room member sends in the
  // live room or in a side chat. The file is checked by magic bytes and shared
  // at once, so chat does not wait for the Master story-media queue.
  router.post('/media/chat-upload', requireAuth, chatUpload.single('file'), (req, res) => {
    let approvedFilename = '';
    try {
      if (!req.file) {
        return res.status(400).json({ error: 'File is required.' });
      }
      const removeTemp = () => {
        if (req.file?.path && fs.existsSync(req.file.path)) {
          try { fs.unlinkSync(req.file.path); } catch { /* ignore */ }
        }
      };
      if (req.user.account_status === 'muted') {
        removeTemp();
        return res.status(403).json({ error: 'Your account is temporarily muted from sending messages.' });
      }
      const roomId = Number(req.body.room_id);
      const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
      if (!room || isRoomExpired(room)) {
        if (room) expireElapsedRooms(db, broadcastToRoom);
        removeTemp();
        return res.status(410).json({ error: 'Live room not found or episode has ended.' });
      }
      if (!getRoomContentAccess(db, room, req.user.id).allowed) {
        removeTemp();
        return res.status(403).json({ error: 'Only people in this room can send attachments.' });
      }
      const inspection = inspectChatAttachmentFile({
        tempFilePath: req.file.path,
        mimeType: req.file.mimetype,
        sizeBytes: req.file.size
      });
      if (!inspection.valid) {
        removeTemp();
        return res.status(415).json({ error: inspection.error });
      }
      const extByMime = {
        'image/png': '.png',
        'image/jpeg': '.jpg',
        'image/gif': '.gif',
        'image/webp': '.webp',
        'audio/webm': '.webm',
        'audio/ogg': '.ogg',
        'audio/wav': '.wav',
        'audio/mpeg': '.mp3',
        'audio/mp4': '.m4a'
      };
      const ext = extByMime[inspection.mimeType] || '.bin';
      approvedFilename = `med_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`;
      promoteToApprovedStorage(req.file.filename, approvedFilename);
      const info = db.prepare(`
        INSERT INTO media_items (room_id, uploader_user_id, media_type, original_filename, mime_type, size_bytes, temp_filename, approved_filename, moderation_status, moderation_notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'approved', 'Chat attachment checked on upload.')
      `).run(
        roomId,
        req.user.id,
        inspection.mediaType,
        String(req.file.originalname || `chat${ext}`).slice(0, 120),
        inspection.mimeType,
        req.file.size,
        req.file.filename,
        approvedFilename
      );
      return res.status(201).json({
        media: {
          id: Number(info.lastInsertRowid),
          room_id: roomId,
          media_type: inspection.mediaType,
          mime_type: inspection.mimeType,
          url: `/api/media/${info.lastInsertRowid}/view`
        }
      });
    } catch (err) {
      for (const filePath of [
        req.file?.path,
        approvedFilename ? path.join(config.approvedMediaDir, path.basename(approvedFilename)) : ''
      ]) {
        if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
      }
      return res.status(400).json({ error: err.message || 'Attachment upload failed.' });
    }
  });

  // Serve ONLY approved media (never pending, rejected, or hidden_by_report)
  router.get('/media/:id/view', optionalAuth, (req, res) => {
    const mediaId = Number(req.params.id);
    const media = db.prepare('SELECT * FROM media_items WHERE id = ?').get(mediaId);
    if (!media) return res.status(404).json({ error: 'Media not found.' });

    if (media.moderation_status !== 'approved') {
      return res.status(403).json({ error: 'Media is not publicly available.' });
    }

    if (String(media.mime_type).toLowerCase() === 'image/svg+xml') {
      return res.status(403).json({ error: 'SVG media is not available.' });
    }

    const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(media.room_id);
    if (!canViewRoomContent(db, room, req.user?.id)) {
      if (room?.status === 'live') expireElapsedRooms(db, broadcastToRoom);
      return res.status(403).json({ error: 'Room content is not available to this viewer.' });
    }

    const filePath = path.join(config.approvedMediaDir, path.basename(media.approved_filename));
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Approved media file missing.' });
    }

    res.setHeader('Content-Type', media.mime_type);
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.sendFile(filePath);
  });

  // One-Tap Report Submission (Section 12)
  router.post('/reports', requireAuth, (req, res) => {
    const entityType = String(req.body.reported_entity_type || '').trim();
    const entityId = Number(req.body.reported_entity_id);
    const category = String(req.body.report_category || '').trim();
    const description = String(req.body.description || '').trim().slice(0, 500);
    const roomId = req.body.room_id ? Number(req.body.room_id) : null;

    if (!['user', 'master', 'message', 'media', 'room'].includes(entityType) || !entityId || !category) {
      return res.status(400).json({ error: 'Valid reported target and reason are required.' });
    }

    if (!REPORT_CATEGORIES.has(category)) {
      return res.status(400).json({ error: 'Unknown report category.' });
    }

    // Duplicate click / flood protection (60-second window for same reporter + target)
    const duplicate = db.prepare(`
      SELECT id, report_number FROM reports
      WHERE reporter_user_id = ? AND reported_entity_type = ? AND reported_entity_id = ?
        AND created_at >= datetime('now', '-60 seconds')
    `).get(req.user.id, entityType, entityId);

    if (duplicate) {
      return res.status(409).json({
        error: `Report already submitted (${duplicate.report_number}). Duplicate submissions are prevented.`,
        report_number: duplicate.report_number
      });
    }

    let reportedUserId = req.body.reported_user_id ? Number(req.body.reported_user_id) : null;
    let reportedCharacterId = req.body.reported_character_id ? Number(req.body.reported_character_id) : null;
    let characterNameSnapshot = String(req.body.character_name_snapshot || '').slice(0, 60);
    let resolvedRoomId = roomId;
    let evidenceSnapshot = { submitted_description: description };

    if (entityType === 'message') {
      const msg = db.prepare('SELECT * FROM room_messages WHERE id = ?').get(entityId);
      if (!msg) return res.status(404).json({ error: 'Reported message not found.' });
      reportedUserId = msg.sender_user_id;
      reportedCharacterId = msg.sender_character_id;
      characterNameSnapshot = msg.character_name_snapshot;
      resolvedRoomId = msg.room_id;
      evidenceSnapshot = {
        message_id: msg.id,
        original_content: msg.original_content,
        masked_content: msg.masked_content,
        sender_type: msg.sender_type,
        role_name: msg.role_name_snapshot,
        character_name: msg.character_name_snapshot,
        created_at: msg.created_at
      };
    } else if (entityType === 'media') {
      const med = db.prepare('SELECT * FROM media_items WHERE id = ?').get(entityId);
      if (!med) return res.status(404).json({ error: 'Reported media not found.' });
      reportedUserId = med.uploader_user_id;
      resolvedRoomId = med.room_id;
      evidenceSnapshot = { media_id: med.id, media_type: med.media_type, original_filename: med.original_filename };
    } else if (entityType === 'room') {
      const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(entityId);
      if (!room) return res.status(404).json({ error: 'Reported room not found.' });
      reportedUserId = room.master_user_id;
      resolvedRoomId = room.id;
      evidenceSnapshot = { room_id: room.id, code: room.code, title: room.title };
    } else if (entityType === 'user' || entityType === 'master') {
      const u = db.prepare('SELECT id, username, display_name, role FROM users WHERE id = ?').get(entityId);
      if (!u) return res.status(404).json({ error: 'Reported account not found.' });
      reportedUserId = u.id;
      if (!characterNameSnapshot && roomId) {
        const seat = db.prepare('SELECT character_id, character_name_snapshot FROM room_seats WHERE room_id = ? AND user_id = ?').get(roomId, u.id);
        if (seat) {
          reportedCharacterId = seat.character_id;
          characterNameSnapshot = seat.character_name_snapshot;
        }
      }
      evidenceSnapshot = { username: u.username, display_name: u.display_name, role: u.role };
    }

    const isSerious = SERIOUS_CATEGORIES.has(category);
    const priority = category === 'suspected_underage' ? 'critical' : isSerious ? 'high' : 'medium';
    const reportNumber = `RPT-${new Date().getFullYear()}-${String(Math.floor(100000 + Math.random() * 900000))}`;

    const info = db.prepare(`
      INSERT INTO reports (report_number, reporter_user_id, reported_user_id, reported_character_id, character_name_snapshot, reported_entity_type, reported_entity_id, room_id, report_category, description, priority, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'received')
    `).run(
      reportNumber,
      req.user.id,
      reportedUserId,
      reportedCharacterId,
      characterNameSnapshot,
      entityType,
      entityId,
      resolvedRoomId,
      category,
      description,
      priority
    );

    const reportId = Number(info.lastInsertRowid);
    db.prepare(`
      INSERT INTO report_evidence (report_id, evidence_type, evidence_reference_id, snapshot_json)
      VALUES (?, ?, ?, ?)
    `).run(reportId, entityType, String(entityId), JSON.stringify(evidenceSnapshot));

    // Protective measure (NOT permanent ban): hide reported media/message pending human review on serious reports
    if (isSerious && entityType === 'media') {
      db.prepare("UPDATE media_items SET moderation_status = 'hidden_by_report' WHERE id = ?").run(entityId);
      if (resolvedRoomId) broadcastToRoom(resolvedRoomId, 'room_updated', { roomId: resolvedRoomId });
    }
    if (isSerious && entityType === 'message') {
      db.prepare('UPDATE room_messages SET is_hidden = 1 WHERE id = ?').run(entityId);
      if (resolvedRoomId) broadcastToRoom(resolvedRoomId, 'room_updated', { roomId: resolvedRoomId });
    }

    db.prepare(`
      INSERT INTO notifications (user_id, kind, title, body)
      VALUES (?, 'report', 'Report Received', ?)
    `).run(req.user.id, `We have received your report (${reportNumber}). Our moderation team will review it.`);

    const urgent = priority === 'critical' || priority === 'high';
    notifyAdmin(`${urgent ? 'RED FLAG' : 'Report'} ${reportNumber} (${priority})`, [
      `Category: ${category}`,
      `Target: ${entityType} #${entityId}${resolvedRoomId ? ` in room #${resolvedRoomId}` : ''}`,
      `Reported user id: ${reportedUserId ?? '-'}`,
      `Reporter user id: ${req.user.id}`,
      `Description: ${description || '-'}`,
      `Time: ${alertTimeLabel()}`
    ], { panelPath: '/admin', tag: 'Safety' });

    return res.status(201).json({
      ok: true,
      report: {
        id: reportId,
        report_number: reportNumber,
        status: 'received',
        priority,
        created_at: new Date().toISOString()
      }
    });
  });

  // Reporter can view only their own reports (never exposes confidential info about another user)
  router.get('/reports/my-reports', requireAuth, (req, res) => {
    const rows = db.prepare(`
      SELECT id, report_number, reported_entity_type, report_category, priority, status, created_at, updated_at, closed_at
      FROM reports
      WHERE reporter_user_id = ?
      ORDER BY id DESC LIMIT 50
    `).all(req.user.id);
    return res.json({ reports: rows });
  });

  // Block / Unblock User (separate from reporting)
  router.get('/users/blocks', requireAuth, (req, res) => {
    const blocks = db.prepare(`
      SELECT ub.blocked_user_id, u.username, u.display_name, u.avatar_url, ub.created_at
      FROM user_blocks ub
      JOIN users u ON u.id = ub.blocked_user_id
      WHERE ub.blocker_user_id = ?
      ORDER BY ub.id DESC
    `).all(req.user.id);
    return res.json({ blocks });
  });

  router.post('/users/:id/block', requireAuth, (req, res) => {
    const targetId = Number(req.params.id);
    if (targetId === req.user.id) return res.status(400).json({ error: 'Cannot block yourself.' });
    const exists = db.prepare('SELECT id FROM users WHERE id = ?').get(targetId);
    if (!exists) return res.status(404).json({ error: 'User not found.' });

    db.prepare('INSERT OR IGNORE INTO user_blocks (blocker_user_id, blocked_user_id) VALUES (?, ?)').run(req.user.id, targetId);
    return res.json({ ok: true, blocked: true });
  });

  router.delete('/users/:id/block', requireAuth, (req, res) => {
    const targetId = Number(req.params.id);
    db.prepare('DELETE FROM user_blocks WHERE blocker_user_id = ? AND blocked_user_id = ?').run(req.user.id, targetId);
    return res.json({ ok: true, blocked: false });
  });

  // Follow / Unfollow Master
  router.post('/masters/:id/follow', requireAuth, (req, res) => {
    const masterId = Number(req.params.id);
    const master = db.prepare("SELECT id FROM users WHERE id = ? AND role IN ('master','admin')").get(masterId);
    if (!master) return res.status(404).json({ error: 'Master not found.' });
    db.prepare('INSERT OR IGNORE INTO master_follows (follower_user_id, master_user_id) VALUES (?, ?)').run(req.user.id, masterId);
    return res.json({ ok: true, following: true });
  });

  router.delete('/masters/:id/follow', requireAuth, (req, res) => {
    const masterId = Number(req.params.id);
    db.prepare('DELETE FROM master_follows WHERE follower_user_id = ? AND master_user_id = ?').run(req.user.id, masterId);
    return res.json({ ok: true, following: false });
  });

  // Public Profile (Master reputation or Participant public info — zero sensitive PII)
  router.get('/users/:id/public', optionalAuth, (req, res) => {
    const targetId = Number(req.params.id);
    const u = db.prepare('SELECT id, username, display_name, avatar_url, bio, role, payout_kyc_status, created_at, age_band FROM users WHERE id = ?').get(targetId);
    if (!u) return res.status(404).json({ error: 'Profile not found.' });

    const viewerId = req.user?.id ?? null;
    const isSelf = viewerId === targetId;
    const prefs = db.prepare('SELECT profile_visibility, age_visibility FROM user_preferences WHERE user_id = ?').get(targetId);
    const visibility = prefs?.profile_visibility || 'public';

    // Profile visibility is enforced here, server-side. Private profiles are
    // never served to anyone else; members-only profiles are reduced to the
    // public handle unless the viewer shares an active community.
    if (visibility === 'private' && !isSelf) {
      return res.status(403).json({ error: 'This profile is private.' });
    }
    const sharesCommunity = viewerId && !isSelf
      ? Boolean(db.prepare(`
          SELECT 1 FROM community_members a
          JOIN community_members b ON b.community_id = a.community_id
          WHERE a.user_id = ? AND b.user_id = ? AND a.status = 'active' AND b.status = 'active'
          LIMIT 1
        `).get(viewerId, targetId))
      : false;
    if (visibility === 'members' && !isSelf && !sharesCommunity) {
      return res.json({
        profile: {
          id: u.id,
          username: u.username,
          display_name: u.display_name,
          avatar_url: u.avatar_url,
          role: u.role,
          restricted: true
        }
      });
    }

    const characters = db.prepare('SELECT id, name, avatar_url, bio, personality, badges_json, episodes_played FROM characters WHERE user_id = ?').all(targetId)
      .map((c) => ({ ...c, badges: JSON.parse(c.badges_json || '[]') }));
    const completedEpisodes = db.prepare("SELECT COUNT(*) AS cnt FROM rooms WHERE master_user_id = ? AND status = 'ended'").get(targetId).cnt;
    const followerCount = db.prepare('SELECT COUNT(*) AS cnt FROM master_follows WHERE master_user_id = ?').get(targetId).cnt;
    const isFollowing = req.user
      ? Boolean(db.prepare('SELECT 1 FROM master_follows WHERE follower_user_id = ? AND master_user_id = ?').get(req.user.id, targetId))
      : false;
    const isBlocked = req.user
      ? Boolean(db.prepare('SELECT 1 FROM user_blocks WHERE blocker_user_id = ? AND blocked_user_id = ?').get(req.user.id, targetId))
      : false;
    const interests = db.prepare('SELECT interest_key FROM user_interests WHERE user_id = ? ORDER BY interest_key ASC')
      .all(targetId).map((row) => row.interest_key);
    const communityCount = db.prepare("SELECT COUNT(*) AS cnt FROM community_members WHERE user_id = ? AND status = 'active'")
      .get(targetId).cnt;
    const ageBand = prefs?.age_visibility === 'band' ? String(u.age_band || '') : '';

    return res.json({
      profile: {
        id: u.id,
        username: u.username,
        display_name: u.display_name,
        avatar_url: u.avatar_url,
        bio: u.bio,
        role: u.role,
        verified_creator: u.payout_kyc_status === 'approved',
        completed_episodes: completedEpisodes,
        follower_count: followerCount,
        is_following: isFollowing,
        is_blocked: isBlocked,
        interests,
        age_band: ageBand,
        community_count: communityCount,
        characters
      }
    });
  });

  return router;
}
