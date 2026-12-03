// Restore & verify SQLite backup from local .sqlite, encrypted .sqlite.enc, or Cloudflare R2 / S3 object key.
// Usage:
//   npm run restore -- --file ./data/backups/roleplay-....sqlite --out ./data/roleplay.sqlite
//   npm run restore -- --s3-key backups/roleplay-....sqlite.enc --out ./data/roleplay.sqlite
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../src/config.js';
import { verifySqliteBackup } from '../src/backup.js';
import { downloadAndRestoreOffsiteBackup, restoreEncryptedBufferToPath } from '../src/offsiteBackup.js';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i].startsWith('--') && i + 1 < argv.length) {
      out[argv[i].slice(2)] = argv[i + 1];
      i += 1;
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const targetDbPath = path.resolve(args.out || config.dbPath);

try {
  if (args['s3-key']) {
    const result = await downloadAndRestoreOffsiteBackup({
      objectKey: args['s3-key'],
      cfg: config,
      targetDbPath
    });
    console.log(`Remote encrypted backup downloaded, verified, and restored (${result.restoredBytes} bytes).`);
  } else if (args.file) {
    const srcPath = path.resolve(args.file);
    if (!fs.existsSync(srcPath)) {
      throw new Error(`Backup file not found: ${srcPath}`);
    }
    if (srcPath.endsWith('.enc')) {
      const buf = fs.readFileSync(srcPath);
      const result = restoreEncryptedBufferToPath({
        encryptedBuffer: buf,
        hexKey: config.backupEncryptionKey,
        targetDbPath
      });
      console.log(`Encrypted local backup decrypted, verified, and restored (${result.restoredBytes} bytes).`);
    } else {
      if (!verifySqliteBackup(srcPath)) {
        throw new Error('Source SQLite backup failed PRAGMA integrity_check.');
      }
      fs.mkdirSync(path.dirname(targetDbPath), { recursive: true });
      fs.copyFileSync(srcPath, targetDbPath);
      console.log(`Local SQLite backup verified and restored cleanly (${fs.statSync(targetDbPath).size} bytes).`);
    }
  } else {
    console.error('Provide either --file <path> or --s3-key <objectKey>');
    process.exit(1);
  }
} catch (err) {
  console.error(`Restore failed: ${err.message}`);
  process.exit(1);
}
