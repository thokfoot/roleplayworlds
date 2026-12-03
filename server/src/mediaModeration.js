import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

export function ensureStorageDirs() {
  fs.mkdirSync(config.tempUploadDir, { recursive: true });
  fs.mkdirSync(config.approvedMediaDir, { recursive: true });
}

/**
 * Section 13: Media Upload & Moderation Pipeline
 * Flow: Upload -> Private Temp Storage -> Automated Scan -> Decision -> Publish / Reject / Pending Human Review.
 * Fails closed: If scan fails or returns uncertain, media remains pending and is NEVER publicly displayed.
 */
export async function scanUploadedMedia({ originalFilename, mimeType, sizeBytes, tempFilePath, scannerMode }) {
  const mode = scannerMode || config.mediaScannerMode;

  if (mode === 'unavailable') {
    return { status: 'pending_review', notes: 'Moderation service unavailable — held for human review.' };
  }

  // Validate basic file existence & integrity
  if (!tempFilePath || !fs.existsSync(tempFilePath)) {
    return { status: 'rejected', notes: 'Uploaded file missing in temp storage.' };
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

  // Verify allowed magic bytes for common image types when running local heuristic scanner
  try {
    const fd = fs.openSync(tempFilePath, 'r');
    const buf = Buffer.alloc(16);
    fs.readSync(fd, buf, 0, 16, 0);
    fs.closeSync(fd);

    const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    const isGif = buf.toString('ascii', 0, 3) === 'GIF';
    const isWebp = buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
    const isSvg = buf.toString('utf8', 0, 16).trimStart().startsWith('<');
    const isMp4 = buf.toString('ascii', 4, 8) === 'ftyp';

    if (mimeType.startsWith('image/') && !isPng && !isJpeg && !isGif && !isWebp && !isSvg) {
      return { status: 'pending_review', notes: 'Image signature mismatch — held for manual review.' };
    }
    if (mimeType.startsWith('video/') && !isMp4) {
      return { status: 'pending_review', notes: 'Video signature requires manual review.' };
    }
  } catch {
    return { status: 'pending_review', notes: 'Scan error — fail-closed to human review.' };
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
