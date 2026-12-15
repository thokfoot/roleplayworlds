import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

export const MAX_MEDIA_UPLOAD_BYTES = 10 * 1024 * 1024;
const PENDING_REVIEW_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export function ensureStorageDirs() {
  fs.mkdirSync(config.tempUploadDir, { recursive: true });
  fs.mkdirSync(config.approvedMediaDir, { recursive: true });
}

function hasValidMp4Container(tempFilePath) {
  const data = fs.readFileSync(tempFilePath);
  let offset = 0;
  let firstBoxIsFtyp = false;
  let hasMovieMetadata = false;
  let hasMediaData = false;

  while (offset < data.length) {
    if (data.length - offset < 8) return false;
    const size32 = data.readUInt32BE(offset);
    const type = data.toString('ascii', offset + 4, offset + 8);
    let headerSize = 8;
    let boxSize = size32;
    if (size32 === 1) {
      if (data.length - offset < 16) return false;
      const extendedSize = data.readBigUInt64BE(offset + 8);
      if (extendedSize > BigInt(Number.MAX_SAFE_INTEGER)) return false;
      boxSize = Number(extendedSize);
      headerSize = 16;
    } else if (size32 === 0) {
      boxSize = data.length - offset;
    }

    if (boxSize < headerSize || boxSize > data.length - offset) return false;
    if (offset === 0) {
      if (type !== 'ftyp' || boxSize < headerSize + 8) return false;
      firstBoxIsFtyp = true;
    }
    if (type === 'moov' || type === 'moof') hasMovieMetadata = true;
    if (type === 'mdat' && boxSize > headerSize) hasMediaData = true;
    offset += boxSize;
  }

  return firstBoxIsFtyp && hasMovieMetadata && hasMediaData;
}

export function inspectUploadedMediaFile({ tempFilePath, mimeType, sizeBytes }) {
  if (!tempFilePath || !fs.existsSync(tempFilePath)) {
    return { valid: false, error: 'Uploaded file is missing.' };
  }
  try {
    const stat = fs.statSync(tempFilePath);
    if (!stat.isFile() || stat.size === 0 || stat.size > MAX_MEDIA_UPLOAD_BYTES || stat.size !== Number(sizeBytes)) {
      return { valid: false, error: 'Uploaded file size is invalid.' };
    }

    const fd = fs.openSync(tempFilePath, 'r');
    let buf;
    try {
      buf = Buffer.alloc(Math.min(stat.size, 512));
      fs.readSync(fd, buf, 0, buf.length, 0);
    } finally {
      fs.closeSync(fd);
    }

    const isPng = buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const isJpeg = buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    const isGif = ['GIF87a', 'GIF89a'].includes(buf.toString('ascii', 0, 6));
    const isWebp = buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
    const hasFtypSignature = buf.length >= 8 && buf.toString('ascii', 4, 8) === 'ftyp';
    const isMp4 = hasFtypSignature && hasValidMp4Container(tempFilePath);
    const textStart = buf.toString('utf8').trimStart().toLowerCase();
    const isSvg = /^(?:<\?xml[^>]*>\s*)?<svg(?:\s|>)/.test(textStart)
      || String(mimeType || '').toLowerCase() === 'image/svg+xml';
    if (isSvg) return { valid: false, error: 'SVG uploads are not permitted.' };

    const detectedType = isPng ? 'image/png'
      : isJpeg ? 'image/jpeg'
        : isGif ? 'image/gif'
          : isWebp ? 'image/webp'
            : isMp4 ? 'video/mp4'
              : '';
    if (!detectedType || detectedType !== String(mimeType || '').toLowerCase()) {
      return { valid: false, error: 'Uploaded file content does not match an allowed media type.' };
    }
    return { valid: true, mimeType: detectedType, sizeBytes: stat.size };
  } catch {
    return { valid: false, error: 'Could not verify uploaded file content.' };
  }
}

// Chat attachments (images and voice notes sent by room members) are checked
// on upload and published at once. These files do not pass through the Master
// story-media moderation queue. Magic bytes decide the type, never the name.
export function inspectChatAttachmentFile({ tempFilePath, mimeType, sizeBytes }) {
  if (!tempFilePath || !fs.existsSync(tempFilePath)) {
    return { valid: false, error: 'Uploaded file is missing.' };
  }
  try {
    const stat = fs.statSync(tempFilePath);
    if (!stat.isFile() || stat.size === 0 || stat.size > MAX_MEDIA_UPLOAD_BYTES || stat.size !== Number(sizeBytes)) {
      return { valid: false, error: 'Uploaded file size is invalid.' };
    }
    const fd = fs.openSync(tempFilePath, 'r');
    let buf;
    try {
      buf = Buffer.alloc(Math.min(stat.size, 512));
      fs.readSync(fd, buf, 0, buf.length, 0);
    } finally {
      fs.closeSync(fd);
    }
    const mime = String(mimeType || '').split(';')[0].trim().toLowerCase();
    const isPng = buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const isJpeg = buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    const isGif = ['GIF87a', 'GIF89a'].includes(buf.toString('ascii', 0, 6));
    const isWebp = buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
    if (isPng && mime === 'image/png') return { valid: true, mediaType: 'image', mimeType: 'image/png' };
    if (isJpeg && mime === 'image/jpeg') return { valid: true, mediaType: 'image', mimeType: 'image/jpeg' };
    if (isGif && mime === 'image/gif') return { valid: true, mediaType: 'image', mimeType: 'image/gif' };
    if (isWebp && mime === 'image/webp') return { valid: true, mediaType: 'image', mimeType: 'image/webp' };

    const isEbml = buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
    const isOgg = buf.length >= 4 && buf.toString('ascii', 0, 4) === 'OggS';
    const isWav = buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WAVE';
    const isMp3 = (buf.length >= 3 && buf.toString('ascii', 0, 3) === 'ID3')
      || (buf.length >= 2 && buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0);
    const isMp4Audio = buf.length >= 8 && buf.toString('ascii', 4, 8) === 'ftyp' && hasValidMp4Container(tempFilePath);
    if (isEbml && (mime === 'audio/webm' || mime === 'video/webm')) return { valid: true, mediaType: 'audio', mimeType: 'audio/webm' };
    if (isOgg && (mime === 'audio/ogg' || mime === 'application/ogg')) return { valid: true, mediaType: 'audio', mimeType: 'audio/ogg' };
    if (isWav && ['audio/wav', 'audio/x-wav', 'audio/wave'].includes(mime)) return { valid: true, mediaType: 'audio', mimeType: 'audio/wav' };
    if (isMp3 && ['audio/mpeg', 'audio/mp3'].includes(mime)) return { valid: true, mediaType: 'audio', mimeType: 'audio/mpeg' };
    if (isMp4Audio && ['audio/mp4', 'audio/m4a', 'audio/x-m4a', 'audio/aac'].includes(mime)) return { valid: true, mediaType: 'audio', mimeType: 'audio/mp4' };
    return { valid: false, error: 'Uploaded file content does not match an allowed image or voice type.' };
  } catch {
    return { valid: false, error: 'Could not verify uploaded file content.' };
  }
}

export function cleanupOrphanedTempFiles(db, {
  olderThanMs = 24 * 60 * 60 * 1000,
  pendingReviewOlderThanMs = PENDING_REVIEW_RETENTION_MS,
  nowMs = Date.now()
} = {}) {
  ensureStorageDirs();
  const pendingCutoff = new Date(nowMs - pendingReviewOlderThanMs).toISOString().replace('T', ' ').slice(0, 19);
  const expiredPending = db.prepare(`
    SELECT id, temp_filename
    FROM media_items
    WHERE moderation_status = 'pending_review' AND datetime(created_at) <= datetime(?)
  `).all(pendingCutoff);
  const expirePending = db.prepare(`
    UPDATE media_items
    SET moderation_status = 'rejected',
        moderation_notes = 'Automatically rejected after the moderation review retention period.',
        reviewed_at = datetime('now')
    WHERE id = ? AND moderation_status = 'pending_review'
  `);
  const removed = [];
  for (const media of expiredPending) {
    expirePending.run(media.id);
    const fileName = path.basename(media.temp_filename);
    const filePath = path.join(config.tempUploadDir, fileName);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      removed.push(fileName);
    }
  }
  const expiredProfileRequests = db.prepare(`
    SELECT id, temp_filename
    FROM profile_avatar_requests
    WHERE status = 'pending' AND datetime(created_at) <= datetime(?)
  `).all(pendingCutoff);
  const expireProfileRequest = db.prepare(`
    UPDATE profile_avatar_requests
    SET status = 'rejected',
        moderation_notes = 'Automatically rejected after the moderation review retention period.',
        reviewed_at = datetime('now')
    WHERE id = ? AND status = 'pending'
  `);
  for (const request of expiredProfileRequests) {
    expireProfileRequest.run(request.id);
    const fileName = path.basename(request.temp_filename);
    const filePath = path.join(config.tempUploadDir, fileName);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      removed.push(fileName);
    }
  }

  const referenced = new Set([
    ...db.prepare("SELECT temp_filename FROM media_items WHERE moderation_status IN ('pending_review','hidden_by_report')").all().map((row) => path.basename(row.temp_filename)),
    ...db.prepare("SELECT temp_filename FROM profile_avatar_requests WHERE status = 'pending'").all().map((row) => path.basename(row.temp_filename))
  ]);
  const cutoff = nowMs - olderThanMs;
  for (const entry of fs.readdirSync(config.tempUploadDir, { withFileTypes: true })) {
    if (!entry.isFile() || referenced.has(entry.name)) continue;
    const filePath = path.join(config.tempUploadDir, entry.name);
    // Another sweep/process can remove the file between readdir and stat.
    let stat = null;
    try {
      stat = fs.statSync(filePath);
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err;
    }
    if (!stat || stat.mtimeMs >= cutoff) continue;
    try {
      fs.unlinkSync(filePath);
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err;
      continue;
    }
    removed.push(entry.name);
  }

  const approvedMediaReferences = new Set(
    db.prepare("SELECT approved_filename FROM media_items WHERE approved_filename IS NOT NULL AND approved_filename != ''")
      .all()
      .map((row) => path.basename(row.approved_filename))
  );
  for (const entry of fs.readdirSync(config.approvedMediaDir, { withFileTypes: true })) {
    if (!entry.isFile() || !/^med_[A-Za-z0-9._-]+$/.test(entry.name) || approvedMediaReferences.has(entry.name)) continue;
    const filePath = path.join(config.approvedMediaDir, entry.name);
    let stat = null;
    try {
      stat = fs.statSync(filePath);
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err;
    }
    if (!stat || stat.mtimeMs >= cutoff) continue;
    try {
      fs.unlinkSync(filePath);
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err;
      continue;
    }
    removed.push(entry.name);
  }
  return removed;
}

/**
 * Section 13: Media Upload & Moderation Pipeline
 * Flow: Upload -> Private Temp Storage -> Automated Scan -> Decision -> Publish / Reject / Pending Human Review.
 * Fails closed: If scan fails or returns uncertain, media remains pending and is NEVER publicly displayed.
 */
export async function scanUploadedMedia({ originalFilename, mimeType, sizeBytes, tempFilePath, scannerMode }) {
  const mode = scannerMode || config.mediaScannerMode;

  const inspection = inspectUploadedMediaFile({ tempFilePath, mimeType, sizeBytes });
  if (!inspection.valid) {
    return { status: 'rejected', notes: inspection.error };
  }

  if (mode === 'unavailable') {
    return { status: 'pending_review', notes: 'Moderation service unavailable — held for human review.' };
  }

  const lowerName = String(originalFilename || '').toLowerCase();
  const explicitBlockedKeywords = ['nude', 'nudity', 'porn', 'xxx', 'explicit', 'nsfw', 'sex'];
  if (explicitBlockedKeywords.some((kw) => lowerName.includes(kw))) {
    return { status: 'rejected', notes: 'Rejected by automated safety metadata scan (prohibited explicit indicator).' };
  }

  // Flag suspiciously named files or oversized videos for human moderation review
  if (lowerName.includes('review') || lowerName.includes('uncertain') || (mimeType.startsWith('video/') && sizeBytes > 5 * 1024 * 1024)) {
    return { status: 'pending_review', notes: 'Flagged by automated check — queued for human moderator review.' };
  }

  // Local heuristic mode performs filename + file-signature sanity checks only;
  // it is NOT AI content moderation and always fails closed to pending_review for Admin approval.
  return {
    status: 'pending_review',
    notes: 'Held for admin review (local filename/magic-byte check only — not AI moderation).'
  };
}

export function inspectProfileImageFile(tempFilePath, originalFilename = '') {
  if (!tempFilePath || !fs.existsSync(tempFilePath)) {
    return { valid: false, error: 'Uploaded file is missing.' };
  }
  const lowerName = String(originalFilename || '').toLowerCase();
  const explicitBlockedKeywords = ['nude', 'nudity', 'porn', 'xxx', 'explicit', 'nsfw', 'sex'];
  if (explicitBlockedKeywords.some((kw) => lowerName.includes(kw))) {
    return { valid: false, error: 'Image filename failed automated safety check.' };
  }
  try {
    const fd = fs.openSync(tempFilePath, 'r');
    const buf = Buffer.alloc(16);
    const bytesRead = fs.readSync(fd, buf, 0, 16, 0);
    fs.closeSync(fd);
    if (bytesRead < 12) {
      return { valid: false, error: 'Invalid or truncated image file.' };
    }
    const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    const isWebp = buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
    if (isPng) return { valid: true, mimeType: 'image/png', ext: '.png' };
    if (isJpeg) return { valid: true, mimeType: 'image/jpeg', ext: '.jpg' };
    if (isWebp) return { valid: true, mimeType: 'image/webp', ext: '.webp' };
    return { valid: false, error: 'Only verified PNG, JPEG, or WebP images are permitted.' };
  } catch {
    return { valid: false, error: 'Could not verify uploaded image file.' };
  }
}

export function promoteToApprovedStorage(tempFilename, approvedFilename) {
  ensureStorageDirs();
  const src = path.join(config.tempUploadDir, path.basename(tempFilename));
  const dest = path.join(config.approvedMediaDir, path.basename(approvedFilename));
  if (fs.existsSync(src)) {
    fs.renameSync(src, dest);
    return true;
  }
  return false;
}

export function deleteMediaFiles(tempFilename, approvedFilename) {
  for (const [dir, name] of [
    [config.tempUploadDir, tempFilename],
    [config.approvedMediaDir, approvedFilename]
  ]) {
    if (!name) continue;
    const full = path.join(dir, path.basename(name));
    if (fs.existsSync(full)) {
      try {
        fs.unlinkSync(full);
      } catch {
        // Ignore cleanup failure
      }
    }
  }
}
