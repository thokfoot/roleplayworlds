import crypto from 'node:crypto';

const MAGIC_HEADER = Buffer.from('RWENC01', 'ascii');
const IV_BYTES = 12;
const TAG_BYTES = 16;

export function validateBackupEncryptionKey(hexKey) {
  const clean = String(hexKey || '').trim();
  if (!/^[0-9a-fA-F]{64}$/.test(clean)) {
    throw new Error('BACKUP_ENCRYPTION_KEY must be a 64-character hex string (32 bytes for AES-256-GCM).');
  }
  return Buffer.from(clean, 'hex');
}

export function encryptBackupBuffer(plainBuffer, hexKey) {
  const key = validateBackupEncryptionKey(hexKey);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plainBuffer), cipher.final()]);
  return Buffer.concat([MAGIC_HEADER, iv, cipher.getAuthTag(), ciphertext]);
}

export function decryptBackupBuffer(encryptedBuffer, hexKey) {
  const key = validateBackupEncryptionKey(hexKey);
  const minLen = MAGIC_HEADER.length + IV_BYTES + TAG_BYTES;
  if (!Buffer.isBuffer(encryptedBuffer) || encryptedBuffer.length < minLen) {
    throw new Error('Encrypted backup payload is truncated or invalid.');
  }
  if (!encryptedBuffer.subarray(0, MAGIC_HEADER.length).equals(MAGIC_HEADER)) {
    throw new Error('Invalid encrypted backup header.');
  }

  const ivStart = MAGIC_HEADER.length;
  const tagStart = ivStart + IV_BYTES;
  const cipherStart = tagStart + TAG_BYTES;
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, encryptedBuffer.subarray(ivStart, tagStart));
  decipher.setAuthTag(encryptedBuffer.subarray(tagStart, cipherStart));
  return Buffer.concat([
    decipher.update(encryptedBuffer.subarray(cipherStart)),
    decipher.final()
  ]);
}
