import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { verifySqliteBackup } from './backup.js';

const MAGIC_HEADER = Buffer.from('RWENC01', 'ascii'); // 7 bytes
const IV_BYTES = 12;
const TAG_BYTES = 16;

function parseEncryptionKey(hexKey) {
  const clean = String(hexKey || '').trim();
  if (!/^[0-9a-fA-F]{64}$/.test(clean)) {
    throw new Error('BACKUP_ENCRYPTION_KEY must be a 64-character hex string (32 bytes for AES-256-GCM).');
  }
  return Buffer.from(clean, 'hex');
}

export function isOffsiteBackupConfigured(cfg) {
  return Boolean(
    cfg?.backupS3Endpoint &&
    cfg?.backupS3Bucket &&
    cfg?.backupS3AccessKeyId &&
    cfg?.backupS3SecretAccessKey &&
    cfg?.backupEncryptionKey
  );
}

export function encryptBackupBuffer(plainBuffer, hexKey) {
  const key = parseEncryptionKey(hexKey);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plainBuffer), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([MAGIC_HEADER, iv, authTag, ciphertext]);
}

export function decryptBackupBuffer(encryptedBuffer, hexKey) {
  const key = parseEncryptionKey(hexKey);
  const minLen = MAGIC_HEADER.length + IV_BYTES + TAG_BYTES;
  if (!Buffer.isBuffer(encryptedBuffer) || encryptedBuffer.length < minLen) {
    throw new Error('Encrypted backup payload is truncated or invalid.');
  }
  const magic = encryptedBuffer.subarray(0, MAGIC_HEADER.length);
  if (!magic.equals(MAGIC_HEADER)) {
    throw new Error('Invalid encrypted backup header.');
  }
  const ivStart = MAGIC_HEADER.length;
  const tagStart = ivStart + IV_BYTES;
  const cipherStart = tagStart + TAG_BYTES;

  const iv = encryptedBuffer.subarray(ivStart, tagStart);
  const authTag = encryptedBuffer.subarray(tagStart, cipherStart);
  const ciphertext = encryptedBuffer.subarray(cipherStart);

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

function hmacSha256(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function buildS3SignedHeaders({ method, urlObj, region, accessKeyId, secretAccessKey, payloadHash, extraHeaders = {} }) {
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const service = 's3';

  const baseHeaders = {
    host: urlObj.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    ...extraHeaders
  };

  const sortedKeys = Object.keys(baseHeaders).map((k) => k.toLowerCase()).sort();
  const canonicalHeaders = sortedKeys.map((k) => {
    const origKey = Object.keys(baseHeaders).find((ok) => ok.toLowerCase() === k);
    return `${k}:${String(baseHeaders[origKey]).trim()}\n`;
  }).join('');
  const signedHeaders = sortedKeys.join(';');

  const canonicalRequest = [
    method.toUpperCase(),
    urlObj.pathname,
    urlObj.search ? urlObj.search.slice(1) : '',
    canonicalHeaders,
    signedHeaders,
    payloadHash
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest)
  ].join('\n');

  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  return {
    ...baseHeaders,
    Authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
  };
}

function buildObjectUrl(cfg, objectKey) {
  const endpoint = String(cfg.backupS3Endpoint).replace(/\/+$/, '');
  const cleanBucket = encodeURIComponent(String(cfg.backupS3Bucket).trim());
  const cleanKey = String(objectKey).split('/').map(encodeURIComponent).join('/');
  return new URL(`${endpoint}/${cleanBucket}/${cleanKey}`);
}

export async function uploadEncryptedBackupToOffsite({ snapshotPath, cfg, objectPrefix = 'backups' }) {
  if (!isOffsiteBackupConfigured(cfg)) {
    return { uploaded: false, reason: 'Off-site R2/S3 credentials or BACKUP_ENCRYPTION_KEY not configured.' };
  }

  const plainBytes = fs.readFileSync(snapshotPath);
  const encryptedBytes = encryptBackupBuffer(plainBytes, cfg.backupEncryptionKey);
  const filename = `${path.basename(snapshotPath)}.enc`;
  const objectKey = objectPrefix ? `${objectPrefix.replace(/\/+$/, '')}/${filename}` : filename;
  const urlObj = buildObjectUrl(cfg, objectKey);
  const region = cfg.backupS3Region || 'auto';
  const payloadHash = sha256Hex(encryptedBytes);

  const headers = buildS3SignedHeaders({
    method: 'PUT',
    urlObj,
    region,
    accessKeyId: cfg.backupS3AccessKeyId,
    secretAccessKey: cfg.backupS3SecretAccessKey,
    payloadHash,
    extraHeaders: {
      'content-type': 'application/octet-stream',
      'content-length': String(encryptedBytes.length)
    }
  });

  const res = await fetch(urlObj.toString(), {
    method: 'PUT',
    headers,
    body: encryptedBytes,
    signal: AbortSignal.timeout(15_000)
  });

  if (!res.ok) {
    throw new Error(`Off-site backup upload failed with HTTP ${res.status}`);
  }

  return {
    uploaded: true,
    objectKey,
    encryptedBytes: encryptedBytes.length
  };
}

export async function downloadAndRestoreOffsiteBackup({ objectKey, cfg, targetDbPath }) {
  if (!isOffsiteBackupConfigured(cfg)) {
    throw new Error('Off-site R2/S3 credentials and BACKUP_ENCRYPTION_KEY are required for remote restore.');
  }

  const urlObj = buildObjectUrl(cfg, objectKey);
  const region = cfg.backupS3Region || 'auto';
  const payloadHash = sha256Hex('');
  const headers = buildS3SignedHeaders({
    method: 'GET',
    urlObj,
    region,
    accessKeyId: cfg.backupS3AccessKeyId,
    secretAccessKey: cfg.backupS3SecretAccessKey,
    payloadHash
  });

  const res = await fetch(urlObj.toString(), {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(15_000)
  });

  if (!res.ok) {
    throw new Error(`Off-site backup download failed with HTTP ${res.status}`);
  }

  const encryptedBuf = Buffer.from(await res.arrayBuffer());
  return restoreEncryptedBufferToPath({ encryptedBuffer: encryptedBuf, hexKey: cfg.backupEncryptionKey, targetDbPath });
}

export function restoreEncryptedBufferToPath({ encryptedBuffer, hexKey, targetDbPath }) {
  const plainBuf = decryptBackupBuffer(encryptedBuffer, hexKey);
  const tempCheckPath = `${targetDbPath}.verifying.${Date.now()}`;
  fs.mkdirSync(path.dirname(targetDbPath), { recursive: true });
  fs.writeFileSync(tempCheckPath, plainBuf);
  try {
    if (!verifySqliteBackup(tempCheckPath)) {
      throw new Error('Decrypted backup failed PRAGMA integrity_check.');
    }
    fs.renameSync(tempCheckPath, targetDbPath);
  } finally {
    if (fs.existsSync(tempCheckPath)) {
      fs.rmSync(tempCheckPath, { force: true });
    }
  }
  return { ok: true, restoredBytes: plainBuf.length, targetDbPath };
}
