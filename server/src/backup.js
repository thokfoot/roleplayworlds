import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Verifies SQLite integrity on a snapshot file before trusting it for retention/recovery.
 */
export function verifySqliteBackup(backupFilePath) {
  const checkDb = new DatabaseSync(backupFilePath, { readOnly: true });
  try {
    const row = checkDb.prepare('PRAGMA integrity_check;').get();
    return row?.integrity_check === 'ok';
  } finally {
    checkDb.close();
  }
}

/**
 * Creates a consistent SQLite snapshot using VACUUM INTO (WAL-safe),
 * verifies its integrity, and prunes older snapshots beyond `keep`.
 */
export function runSqliteBackup({ dbPath, backupDir, keep = 14 }) {
  if (!dbPath || dbPath === ':memory:' || !fs.existsSync(dbPath)) {
    throw new Error(`Database not found at ${dbPath}`);
  }

  const resolvedBackupDir = backupDir || path.join(path.dirname(dbPath), 'backups');
  fs.mkdirSync(resolvedBackupDir, { recursive: true });

  const now = new Date();
  const pad = (n, width = 2) => String(n).padStart(width, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-`
    + `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}-${pad(now.getMilliseconds(), 3)}`;
  const target = path.join(resolvedBackupDir, `roleplay-${stamp}.sqlite`);
  const sqlTarget = target.replace(/\\/g, '/').replace(/'/g, "''");

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA busy_timeout = 5000;');
  try {
    db.exec(`VACUUM INTO '${sqlTarget}';`);
  } finally {
    db.close();
  }

  if (!verifySqliteBackup(target)) {
    fs.rmSync(target, { force: true });
    throw new Error(`Backup integrity check failed for ${target}`);
  }

  const sizeBytes = fs.statSync(target).size;
  const retentionKeep = Math.max(1, Number(keep || 14));
  const copies = fs.readdirSync(resolvedBackupDir)
    .filter((name) => name.startsWith('roleplay-') && name.endsWith('.sqlite'))
    .map((name) => ({ name, mtime: fs.statSync(path.join(resolvedBackupDir, name)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);

  const pruned = [];
  for (const stale of copies.slice(retentionKeep)) {
    fs.rmSync(path.join(resolvedBackupDir, stale.name), { force: true });
    pruned.push(stale.name);
  }

  return {
    backupPath: target,
    sizeBytes,
    totalCount: Math.min(copies.length, retentionKeep),
    pruned
  };
}
