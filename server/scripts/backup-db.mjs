// Creates a verified AES-256-GCM encrypted local SQLite snapshot, optionally uploads it to R2/S3,
// and prunes old local copies beyond BACKUP_KEEP.
import path from 'node:path';
import { config } from '../src/config.js';
import { runSqliteBackup } from '../src/backup.js';
import { isOffsiteBackupConfigured, uploadEncryptedBackupToOffsite } from '../src/offsiteBackup.js';

const keep = Number(process.env.BACKUP_KEEP || config.backupKeep || 14);
const backupDir = process.env.BACKUP_DIR || config.backupDir || path.join(path.dirname(config.dbPath), 'backups');

try {
  const result = runSqliteBackup({ dbPath: config.dbPath, backupDir, keep, encryptionKey: config.backupEncryptionKey });
  console.log(`Encrypted local backup written & verified: ${result.backupPath} (${result.sizeBytes} bytes)`);
  for (const name of result.pruned) {
    console.log(`Pruned old backup: ${name}`);
  }
  console.log(`Retention: keeping newest ${keep} (stored: ${result.totalCount}).`);

  if (isOffsiteBackupConfigured(config)) {
    const remote = await uploadEncryptedBackupToOffsite({ snapshotPath: result.backupPath, cfg: config });
    console.log(`Encrypted off-site backup uploaded: ${remote.objectKey} (${remote.encryptedBytes} bytes)`);
  } else {
    console.log('Off-site backup skipped: BACKUP_S3_* / BACKUP_ENCRYPTION_KEY not configured.');
  }
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
