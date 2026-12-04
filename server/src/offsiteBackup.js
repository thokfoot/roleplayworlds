import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  cleanupStalePrivateTempDirs,
  createPrivateTempDir,
  PRIVATE_RESTORE_TEMP_PREFIX,
  verifySqliteBackup
} from './backup.js';
import { decryptBackupBuffer, encryptBackupBuffer } from './backupEncryption.js';
export { decryptBackupBuffer, encryptBackupBuffer } from './backupEncryption.js';

export function isOffsiteBackupConfigured(cfg) {
  return Boolean(
    cfg?.backupS3Endpoint &&
    cfg?.backupS3Bucket &&
    cfg?.backupS3AccessKeyId &&
    cfg?.backupS3SecretAccessKey &&
    cfg?.backupEncryptionKey
  );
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
  const url = new URL(`${endpoint}/${cleanBucket}/${cleanKey}`);
  const localTestHttp = cfg.allowTestHooks
    && url.protocol === 'http:'
    && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !localTestHttp) {
    throw new Error('Off-site backup endpoints must use HTTPS.');
  }
  return url;
}

export async function uploadEncryptedBackupToOffsite({ snapshotPath, cfg, objectPrefix = 'backups' }) {
  if (!isOffsiteBackupConfigured(cfg)) {
    return { uploaded: false, reason: 'Off-site R2/S3 credentials or BACKUP_ENCRYPTION_KEY not configured.' };
  }

  const sourceBytes = fs.readFileSync(snapshotPath);
  const encryptedBytes = snapshotPath.endsWith('.enc')
    ? sourceBytes
    : encryptBackupBuffer(sourceBytes, cfg.backupEncryptionKey);
  if (snapshotPath.endsWith('.enc')) decryptBackupBuffer(encryptedBytes, cfg.backupEncryptionKey);
  const filename = snapshotPath.endsWith('.enc') ? path.basename(snapshotPath) : `${path.basename(snapshotPath)}.enc`;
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
  const resolvedTarget = path.resolve(targetDbPath);
  const targetDir = path.dirname(resolvedTarget);
  fs.mkdirSync(targetDir, { recursive: true });
  cleanupStalePrivateTempDirs({ parentDir: targetDir, prefix: PRIVATE_RESTORE_TEMP_PREFIX });
  const privateTempDir = createPrivateTempDir(targetDir, PRIVATE_RESTORE_TEMP_PREFIX);
  const tempCheckPath = path.join(privateTempDir, 'restore.sqlite');
  try {
    fs.writeFileSync(tempCheckPath, plainBuf, { flag: 'wx', mode: 0o600 });
    if (!verifySqliteBackup(tempCheckPath)) {
      throw new Error('Decrypted backup failed PRAGMA integrity_check.');
    }
    fs.renameSync(tempCheckPath, resolvedTarget);
  } finally {
    fs.rmSync(privateTempDir, { recursive: true, force: true });
  }
  return { ok: true, restoredBytes: plainBuf.length, targetDbPath: resolvedTarget };
}
