import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { config, assertProductionConfig } from './config.js';
import { getDb } from './db.js';
import { attachWsHub } from './wsHub.js';
import { createApp } from './app.js';
import { expireElapsedRooms } from './roomExpiry.js';
import {
  cleanupStalePrivateTempDirs,
  isSqliteBackupFilename,
  PRIVATE_RESTORE_TEMP_PREFIX,
  runSqliteBackup
} from './backup.js';
import { isOffsiteBackupConfigured, uploadEncryptedBackupToOffsite } from './offsiteBackup.js';
import { cleanupOrphanedTempFiles } from './mediaModeration.js';
import { startSessionReminderScheduler } from './sessionReminders.js';

try {
  assertProductionConfig();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

const db = getDb();
let hubRef = { broadcastToRoom: () => {}, broadcastToSession: () => {}, disconnectUser: () => {} };

const { app } = createApp({
  db,
  broadcastToRoom: (roomId, eventType, payload) => hubRef.broadcastToRoom(roomId, eventType, payload),
  broadcastToSession: (sessionId, eventType, payload) => hubRef.broadcastToSession(sessionId, eventType, payload),
  disconnectUser: (userId) => hubRef.disconnectUser(userId)
});

const server = http.createServer(app);
hubRef = attachWsHub(server, db);

const broadcast = (roomId, eventType, payload) => hubRef.broadcastToRoom(roomId, eventType, payload);

// Sweep elapsed live rooms every 30-60s (idempotent)
expireElapsedRooms(db, broadcast);
const expiryIntervalMs = Math.max(30_000, Math.min(60_000, Number(config.roomExpiryCheckMs || 30_000)));
const expiryTimer = setInterval(() => {
  try {
    expireElapsedRooms(db, broadcast);
  } catch (err) {
    console.error('Room expiry sweep error:', err.message);
  }
}, expiryIntervalMs);
if (typeof expiryTimer.unref === 'function') expiryTimer.unref();

const mediaCleanupTimer = setInterval(() => {
  try {
    cleanupOrphanedTempFiles(db);
  } catch (err) {
    console.error('Temporary media cleanup error:', err.message);
  }
}, 24 * 60 * 60 * 1000);
if (typeof mediaCleanupTimer.unref === 'function') mediaCleanupTimer.unref();

// Reminder sweep: notify active community members shortly before a session starts.
const sessionReminderTimer = startSessionReminderScheduler(db, { intervalMs: 60_000 });

// Automated WAL-safe SQLite backups with integrity check & retention
let backupTimer = null;
async function runScheduledBackupIfDue({ minAgeMs = 60 * 60 * 1000 } = {}) {
  cleanupStalePrivateTempDirs();
  if (!config.dbPath || config.dbPath === ':memory:') return;
  cleanupStalePrivateTempDirs({
    parentDir: path.dirname(config.dbPath),
    prefix: PRIVATE_RESTORE_TEMP_PREFIX
  });
  const resolvedDir = config.backupDir || path.join(path.dirname(config.dbPath), 'backups');
  if (fs.existsSync(resolvedDir)) {
    const newest = fs.readdirSync(resolvedDir)
      .filter(isSqliteBackupFilename)
      .map((name) => fs.statSync(path.join(resolvedDir, name)).mtimeMs)
      .sort((a, b) => b - a)[0];
    if (newest && Date.now() - newest < minAgeMs) return;
  }
  const result = runSqliteBackup({
    dbPath: config.dbPath,
    backupDir: resolvedDir,
    keep: config.backupKeep,
    encryptionKey: config.backupEncryptionKey
  });
  console.log(`Automated SQLite backup verified: ${path.basename(result.backupPath)} (${result.sizeBytes} bytes, kept ${result.totalCount})`);
  if (isOffsiteBackupConfigured(config)) {
    const remote = await uploadEncryptedBackupToOffsite({ snapshotPath: result.backupPath, cfg: config });
    console.log(`Encrypted off-site backup synced: ${remote.objectKey} (${remote.encryptedBytes} bytes)`);
  }
}

if (config.dbPath && config.dbPath !== ':memory:') {
  runScheduledBackupIfDue().catch((err) => {
    console.error('Initial automated backup failed:', err.message);
  });
  const intervalMs = Math.max(60_000, Number(config.backupIntervalMs || 6 * 60 * 60 * 1000));
  backupTimer = setInterval(() => {
    runScheduledBackupIfDue({ minAgeMs: 0 }).catch((err) => {
      console.error('Scheduled SQLite backup failed:', err.message);
    });
  }, intervalMs);
  if (typeof backupTimer.unref === 'function') backupTimer.unref();
}

function shutdown() {
  clearInterval(expiryTimer);
  clearInterval(sessionReminderTimer);
  if (backupTimer) clearInterval(backupTimer);
  server.close(() => {
    try {
      db.close();
    } catch {
      // Exiting anyway; a failed close must not block shutdown.
    }
    process.exit(0);
  });
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

server.listen(config.port, config.host, () => {
  console.log(`Roleplay Worlds API + WS listening on http://${config.host}:${config.port}`);
});
