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
import { sweepAiIdleRooms, sweepAutoPilotRooms } from './aiNpcResponder.js';
import { ensureAlwaysOnRoom } from './alwaysOnRoom.js';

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
  broadcastToUsers: (userIds, eventType, payload) => hubRef.broadcastToUsers(userIds, eventType, payload),
  broadcastToSession: (sessionId, eventType, payload) => hubRef.broadcastToSession(sessionId, eventType, payload),
  disconnectUser: (userId) => hubRef.disconnectUser(userId)
});

const server = http.createServer(app);
hubRef = attachWsHub(server, db);

const broadcast = (roomId, eventType, payload) => hubRef.broadcastToRoom(roomId, eventType, payload);

// Keep the always-on open lounge alive even after a restart.
try {
  ensureAlwaysOnRoom(db);
} catch (err) {
  console.error('Always-on room setup error:', err.message);
}

// Sweep elapsed live rooms every 30-60s (idempotent)
expireElapsedRooms(db, broadcast);
const expiryIntervalMs = Math.max(30_000, Math.min(60_000, Number(config.roomExpiryCheckMs || 30_000)));
const expiryTimer = setInterval(() => {
  try {
    expireElapsedRooms(db, broadcast);
    ensureAlwaysOnRoom(db);
  } catch (err) {
    console.error('Room expiry sweep error:', err.message);
  }
}, expiryIntervalMs);
if (typeof expiryTimer.unref === 'function') expiryTimer.unref();

// AI Characters keep a quiet live room moving (never more than three nudges
// without a human message; any human message resets the budget).
const aiIdleTimer = setInterval(() => {
  try {
    sweepAiIdleRooms({ db, broadcastToRoom: broadcast, cfg: config });
  } catch (err) {
    console.error('AI idle sweep error:', err.message);
  }
}, Math.max(15_000, 30_000));
if (typeof aiIdleTimer.unref === 'function') aiIdleTimer.unref();

// Auto-pilot seats keep the scene moving while a player is away.
const autoPilotTimer = setInterval(() => {
  try {
    sweepAutoPilotRooms({ db, broadcastToRoom: broadcast, cfg: config });
  } catch (err) {
    console.error('Auto-pilot sweep error:', err.message);
  }
}, 20_000);
if (typeof autoPilotTimer.unref === 'function') autoPilotTimer.unref();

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

// Ops restart: a deployment update touches state/restart.request and this process
// exits so the supervisor starts it again with the new code (no elevation needed).
function resolveOpsRestartFile() {
  const explicit = String(process.env.OPS_RESTART_FILE || '').trim();
  if (explicit) return path.resolve(explicit);
  if (!config.dbPath || config.dbPath === ':memory:') return '';
  return path.resolve(path.dirname(config.dbPath), '..', '..', '..', 'state', 'restart.request');
}

const opsRestartFile = resolveOpsRestartFile();
let opsRestartTimer = null;
if (opsRestartFile) {
  if (fs.existsSync(opsRestartFile)) {
    // A leftover request from before this boot must not bounce us again.
    try {
      fs.unlinkSync(opsRestartFile);
    } catch {
      // Ignore; the watcher retries removal.
    }
  }
  opsRestartTimer = setInterval(() => {
    if (!fs.existsSync(opsRestartFile)) return;
    try {
      fs.unlinkSync(opsRestartFile);
    } catch (err) {
      console.error('Ops restart request could not be cleared:', err.message);
      return;
    }
    console.log('Ops restart requested via ' + opsRestartFile + '; exiting for supervisor restart');
    clearInterval(opsRestartTimer);
    shutdown();
    const forceExit = setTimeout(() => process.exit(0), 5000);
    if (typeof forceExit.unref === 'function') forceExit.unref();
  }, 5000);
  if (typeof opsRestartTimer.unref === 'function') opsRestartTimer.unref();
}

function shutdown() {
  clearInterval(expiryTimer);
  clearInterval(aiIdleTimer);
  clearInterval(sessionReminderTimer);
  if (opsRestartTimer) clearInterval(opsRestartTimer);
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
  console.log(`Connecting Rooms API + WS listening on http://${config.host}:${config.port}`);
});
