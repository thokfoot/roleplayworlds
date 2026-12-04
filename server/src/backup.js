import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { decryptBackupBuffer, encryptBackupBuffer, validateBackupEncryptionKey } from './backupEncryption.js';

const PRIVATE_TEMP_PREFIX = 'roleplay-worlds-backup-';
const PRIVATE_TEMP_MARKER = '.rw-private-temp';
export const PRIVATE_RESTORE_TEMP_PREFIX = '.rw-restore-';
const STALE_PRIVATE_TEMP_AGE_MS = 24 * 60 * 60 * 1000;

export function isSqliteBackupFilename(name) {
  return /^roleplay-\d{8}-\d{6}-\d{3}\.sqlite(?:\.enc)?$/.test(name);
}

export function cleanupStalePrivateTempDirs({
  parentDir = os.tmpdir(),
  prefix = PRIVATE_TEMP_PREFIX,
  nowMs = Date.now()
} = {}) {
  const ownerId = typeof process.getuid === 'function' ? process.getuid() : null;
  for (const entry of fs.readdirSync(parentDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith(prefix)) continue;
    const dirPath = path.join(parentDir, entry.name);
    const stat = fs.lstatSync(dirPath);
    if (!stat.isDirectory() || stat.isSymbolicLink() || (ownerId !== null && stat.uid !== ownerId)) continue;
    if (!fs.existsSync(path.join(dirPath, PRIVATE_TEMP_MARKER))) continue;
    if (nowMs - stat.mtimeMs < STALE_PRIVATE_TEMP_AGE_MS) continue;
    fs.rmSync(dirPath, { recursive: true, force: true });
  }
}

export function createPrivateTempDir(parentDir = os.tmpdir(), prefix = PRIVATE_TEMP_PREFIX) {
  const dirPath = fs.mkdtempSync(path.join(parentDir, prefix));
  try {
    fs.chmodSync(dirPath, 0o700);
    if (process.platform === 'win32') {
      const username = process.env.USERNAME;
      const domain = process.env.USERDOMAIN;
      if (!username || !domain) throw new Error('Cannot restrict backup temp directory ACL to the current Windows user.');
      execFileSync('icacls.exe', [
        dirPath,
        '/inheritance:r',
        '/grant:r',
        `${domain}\\${username}:(OI)(CI)F`
      ], { stdio: 'ignore', windowsHide: true });
    } else if ((fs.statSync(dirPath).mode & 0o077) !== 0) {
      throw new Error('Private backup temp directory permissions are not restrictive.');
    }
    fs.writeFileSync(path.join(dirPath, PRIVATE_TEMP_MARKER), '', { flag: 'wx', mode: 0o600 });
    return dirPath;
  } catch (err) {
    fs.rmSync(dirPath, { recursive: true, force: true });
    throw err;
  }
}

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

export function restoreSqliteBackupToPath({ sourceDbPath, targetDbPath }) {
  if (!fs.existsSync(sourceDbPath) || !verifySqliteBackup(sourceDbPath)) {
    throw new Error('Source SQLite backup failed PRAGMA integrity_check.');
  }
  const resolvedTarget = path.resolve(targetDbPath);
  const targetDir = path.dirname(resolvedTarget);
  fs.mkdirSync(targetDir, { recursive: true });
  cleanupStalePrivateTempDirs({ parentDir: targetDir, prefix: PRIVATE_RESTORE_TEMP_PREFIX });
  const privateTempDir = createPrivateTempDir(targetDir, PRIVATE_RESTORE_TEMP_PREFIX);
  const tempDbPath = path.join(privateTempDir, 'restore.sqlite');
  try {
    fs.copyFileSync(sourceDbPath, tempDbPath, fs.constants.COPYFILE_EXCL);
    if (!verifySqliteBackup(tempDbPath)) {
      throw new Error('Copied SQLite backup failed PRAGMA integrity_check.');
    }
    fs.renameSync(tempDbPath, resolvedTarget);
  } finally {
    fs.rmSync(privateTempDir, { recursive: true, force: true });
  }
  return { ok: true, restoredBytes: fs.statSync(resolvedTarget).size, targetDbPath: resolvedTarget };
}

/**
 * Creates a consistent SQLite snapshot using VACUUM INTO (WAL-safe),
 * verifies its integrity, and prunes older snapshots beyond `keep`.
 */
function verifyEncryptedSqliteBackup(filePath, encryptionKey, privateTempDir) {
  const plain = decryptBackupBuffer(fs.readFileSync(filePath), encryptionKey);
  const tempPath = path.join(privateTempDir, `verify-${process.pid}-${Math.random().toString(36).slice(2)}.sqlite`);
  fs.writeFileSync(tempPath, plain, { flag: 'wx', mode: 0o600 });
  try {
    if (!verifySqliteBackup(tempPath)) throw new Error(`Encrypted backup integrity check failed for ${filePath}`);
  } finally {
    if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
  }
}

function migratePlaintextBackups(backupDir, encryptionKey, privateTempDir) {
  const legacyNames = fs.readdirSync(backupDir)
    .filter((name) => /^roleplay-\d{8}-\d{6}-\d{3}\.sqlite$/.test(name));
  for (const name of legacyNames) {
    const sourcePath = path.join(backupDir, name);
    const encryptedPath = `${sourcePath}.enc`;
    if (!verifySqliteBackup(sourcePath)) {
      throw new Error(`Legacy SQLite backup failed integrity check and was left untouched: ${name}`);
    }

    if (!fs.existsSync(encryptedPath)) {
      const encrypted = encryptBackupBuffer(fs.readFileSync(sourcePath), encryptionKey);
      const pendingPath = `${encryptedPath}.pending-${process.pid}-${Math.random().toString(36).slice(2)}`;
      fs.writeFileSync(pendingPath, encrypted, { flag: 'wx', mode: 0o600 });
      try {
        verifyEncryptedSqliteBackup(pendingPath, encryptionKey, privateTempDir);
        fs.renameSync(pendingPath, encryptedPath);
      } finally {
        if (fs.existsSync(pendingPath)) fs.unlinkSync(pendingPath);
      }
    } else {
      verifyEncryptedSqliteBackup(encryptedPath, encryptionKey, privateTempDir);
    }

    fs.unlinkSync(sourcePath);
  }
}

export function runSqliteBackup({ dbPath, backupDir, keep = 14, encryptionKey }) {
  if (!dbPath || dbPath === ':memory:' || !fs.existsSync(dbPath)) {
    throw new Error(`Database not found at ${dbPath}`);
  }
  validateBackupEncryptionKey(encryptionKey);
  cleanupStalePrivateTempDirs();

  const resolvedBackupDir = backupDir || path.join(path.dirname(dbPath), 'backups');
  fs.mkdirSync(resolvedBackupDir, { recursive: true, mode: 0o700 });
  const privateTempDir = createPrivateTempDir();

  const now = new Date();
  const pad = (n, width = 2) => String(n).padStart(width, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-`
    + `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}-${pad(now.getMilliseconds(), 3)}`;
  const target = path.join(resolvedBackupDir, `roleplay-${stamp}.sqlite.enc`);
  const snapshot = path.join(privateTempDir, `snapshot-${stamp}.sqlite`);
  const sqlTarget = snapshot.replace(/\\/g, '/').replace(/'/g, "''");

  let targetCreated = false;
  try {
    const db = new DatabaseSync(dbPath);
    db.exec('PRAGMA busy_timeout = 5000;');
    try {
      db.exec(`VACUUM INTO '${sqlTarget}';`);
    } finally {
      db.close();
    }
    if (!verifySqliteBackup(snapshot)) {
      throw new Error(`Backup integrity check failed for ${snapshot}`);
    }
    fs.writeFileSync(target, encryptBackupBuffer(fs.readFileSync(snapshot), encryptionKey), { flag: 'wx', mode: 0o600 });
    targetCreated = true;
    verifyEncryptedSqliteBackup(target, encryptionKey, privateTempDir);
    migratePlaintextBackups(resolvedBackupDir, encryptionKey, privateTempDir);
  } catch (err) {
    if (targetCreated && fs.existsSync(target)) fs.unlinkSync(target);
    throw err;
  } finally {
    fs.rmSync(privateTempDir, { recursive: true, force: true });
  }

  const sizeBytes = fs.statSync(target).size;
  const retentionKeep = Math.max(1, Number(keep || 14));
  const copies = fs.readdirSync(resolvedBackupDir)
    .filter(isSqliteBackupFilename)
    .map((name) => ({ name, mtime: fs.statSync(path.join(resolvedBackupDir, name)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);

  const pruned = [];
  for (const stale of copies.slice(retentionKeep)) {
    fs.unlinkSync(path.join(resolvedBackupDir, stale.name));
    pruned.push(stale.name);
  }

  return {
    backupPath: target,
    sizeBytes,
    totalCount: Math.min(copies.length, retentionKeep),
    pruned
  };
}
