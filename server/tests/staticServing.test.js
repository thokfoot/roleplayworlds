// Regression tests for public static serving: SPA shell allowlist, blocked
// sensitive paths, untouched API routes, and loopback-only listener binding.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getDb } from '../src/db.js';
import { createApp, isBlockedPublicPath, servesSpaShell } from '../src/app.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverDir = path.resolve(here, '..');
const distDir = path.resolve(serverDir, '..', 'client', 'dist');

function startTestServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-static-'));
  const db = getDb(path.join(tmpDir, 'test.sqlite'));
  const { app } = createApp({ db });
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise((done) => {
          server.close(() => {
            db.close();
            fs.rmSync(tmpDir, { recursive: true, force: true });
            done();
          });
        })
      });
    });
  });
}

function get(baseUrl, requestPath) {
  return new Promise((resolve, reject) => {
    const req = http.get(baseUrl + requestPath, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, type: String(res.headers['content-type'] || ''), body }));
    });
    req.on('error', reject);
  });
}

test('path rules: shell allowlist and blocked patterns', () => {
  assert.equal(servesSpaShell('/'), true);
  assert.equal(servesSpaShell('/worlds'), true);
  assert.equal(servesSpaShell('/worlds/midnight-train'), true);
  assert.equal(servesSpaShell('/rooms'), true);
  assert.equal(servesSpaShell('/my-space'), true);
  assert.equal(servesSpaShell('/totally-unknown'), false);
  assert.equal(servesSpaShell('/assets/missing-file.js'), false);
  assert.equal(servesSpaShell('/worlds/cover.jpg'), false);

  for (const blocked of [
    '/.env',
    '/.git/config',
    '/server/.env',
    '/server/package.json',
    '/server/data/roleplay.sqlite',
    '/server/data/roleplay.sqlite-wal',
    '/data/backups/roleplay-1.sqlite.enc',
    '/logs/app-1.err.log',
    '/ops/supervisor.ps1',
    '/scripts/backup-db.mjs',
    '/node_modules/express/package.json',
    '/storage/upload.jpg',
    '/uploads/../../.env',
    '/.env%00.txt'
  ]) {
    assert.equal(isBlockedPublicPath(blocked), true, `expected blocked: ${blocked}`);
  }
  assert.equal(isBlockedPublicPath('/'), false);
  assert.equal(isBlockedPublicPath('/worlds/midnight-train'), false);
});

test('http: shell, blocked paths, unknown routes and API stay intact', async (t) => {
  if (!fs.existsSync(distDir)) {
    t.skip('client/dist not built');
    return;
  }
  const server = await startTestServer();
  t.after(() => server.close());

  const shell = await get(server.baseUrl, '/');
  assert.equal(shell.status, 200);
  assert.match(shell.type, /text\/html/);
  assert.match(shell.body, /<div id="root"|<html/i);

  const deepLink = await get(server.baseUrl, '/worlds/midnight-train');
  assert.equal(deepLink.status, 200);
  assert.match(deepLink.type, /text\/html/);

  const blockedPaths = [
    '/.env',
    '/.git/config',
    '/server/.env',
    '/server/data/roleplay.sqlite',
    '/data/backups/roleplay-1.sqlite.enc',
    '/logs/app-1.err.log',
    '/ops/supervisor.ps1'
  ];
  for (const blocked of blockedPaths) {
    const res = await get(server.baseUrl, blocked);
    assert.equal(res.status, 404, `expected 404 for ${blocked}`);
    assert.ok(!/<!doctype html/i.test(res.body), `${blocked} must not return the SPA shell`);
    assert.ok(!/JWT_SECRET|ENCRYPTION_KEY|sqlite format|REPLACE_WITH/.test(res.body), `${blocked} leaked file-like content`);
  }

  const unknown = await get(server.baseUrl, '/totally-unknown-route');
  assert.equal(unknown.status, 404);
  assert.ok(!/<!doctype html/i.test(unknown.body));

  const missingAsset = await get(server.baseUrl, '/assets/definitely-missing.js');
  assert.equal(missingAsset.status, 404);
  assert.ok(!/<!doctype html/i.test(missingAsset.body));

  const health = await get(server.baseUrl, '/api/health');
  assert.equal(health.status, 200);
  assert.match(health.type, /application\/json/);
  assert.equal(JSON.parse(health.body).ok, true);

  const unknownApi = await get(server.baseUrl, '/api/definitely-not-a-route');
  assert.equal(unknownApi.status, 404);
  assert.ok(!/<!doctype html/i.test(unknownApi.body));
  assert.match(unknownApi.type, /application\/json/);

  const assetsDir = path.join(distDir, 'assets');
  if (fs.existsSync(assetsDir)) {
    const asset = fs.readdirSync(assetsDir).find((name) => name.endsWith('.js'));
    if (asset) {
      const res = await get(server.baseUrl, '/assets/' + encodeURIComponent(asset));
      assert.equal(res.status, 200, 'real asset must still be served');
      assert.match(res.type, /javascript/);
    }
  }
});

test('listener binds loopback only by default', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-bind-'));
  const port = await new Promise((resolve) => {
    const probe = net.createServer();
    probe.listen(0, '127.0.0.1', () => {
      const chosen = probe.address().port;
      probe.close(() => resolve(chosen));
    });
  });

  const child = spawn(process.execPath, ['src/index.js'], {
    cwd: serverDir,
    env: {
      ...process.env,
      HOST: '',
      PORT: String(port),
      NODE_ENV: 'test',
      DB_PATH: path.join(tmpDir, 'bind.sqlite'),
      BACKUP_DIR: path.join(tmpDir, 'backups'),
      CLIENT_ORIGIN: '*',
      DEMO_OTP_MODE: 'true',
      AUTH_MODE: '',
      RESEND_API_KEY: '',
      OTP_EMAIL_FROM: '',
      TELEGRAM_BOT_TOKEN: '',
      TELEGRAM_BOT_USERNAME: ''
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let output = '';
  child.stdout.on('data', (chunk) => { output += String(chunk); });
  child.stderr.on('data', (chunk) => { output += String(chunk); });

  t.after(async () => {
    if (child.exitCode === null) {
      child.kill();
      await new Promise((resolve) => {
        const done = () => resolve();
        child.once('exit', done);
        setTimeout(done, 5000);
      });
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
    } catch {
      // Temp dir may still be locked by the OS on Windows; harmless for the test result.
    }
  });

  const deadline = Date.now() + 30_000;
  while (!/listening/i.test(output) && Date.now() < deadline && child.exitCode === null) {
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.equal(child.exitCode, null, 'server process exited early: ' + output.slice(-400));
  assert.match(output, /http:\/\/127\.0\.0\.1:/, 'startup banner must report the loopback bind');

  const health = await get(`http://127.0.0.1:${port}`, '/api/health');
  assert.equal(health.status, 200);

  const lanAddress = Object.values(os.networkInterfaces())
    .flat()
    .find((entry) => entry && entry.family === 'IPv4' && !entry.internal);
  if (lanAddress) {
    const outcome = await new Promise((resolve) => {
      const socket = net.connect({ host: lanAddress.address, port, timeout: 3000 });
      socket.once('connect', () => { socket.destroy(); resolve('connected'); });
      socket.once('error', () => resolve('refused'));
      socket.once('timeout', () => { socket.destroy(); resolve('timeout'); });
    });
    assert.notEqual(outcome, 'connected', `server must not accept connections on LAN address ${lanAddress.address}`);
  }
});
