// Regression tests for the security header middleware and the JSON API 404.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { getDb } from '../src/db.js';
import { createApp } from '../src/app.js';

function start() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-headers-'));
  const db = getDb(path.join(tmpDir, 'test.sqlite'));
  const { app } = createApp({ db });
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      resolve({
        port: server.address().port,
        close: () => new Promise((done) => {
          server.close(() => {
            db.close();
            fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
            done();
          });
        })
      });
    });
  });
}

function request(port, requestPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: requestPath, headers }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('security headers on html and api responses', async (t) => {
  const server = await start();
  t.after(() => server.close());

  const home = await request(server.port, '/');
  assert.equal(home.status, 200);
  assert.equal(home.headers['x-content-type-options'], 'nosniff');
  assert.equal(home.headers['referrer-policy'], 'strict-origin-when-cross-origin');
  assert.equal(home.headers['x-frame-options'], 'DENY');
  assert.match(String(home.headers['permissions-policy']), /camera=\(\)/);
  const csp = String(home.headers['content-security-policy']);
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /base-uri 'none'/);
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /style-src 'self' 'unsafe-inline' https:\/\/fonts\.googleapis\.com https:\/\/accounts\.google\.com/);
  assert.match(csp, /font-src 'self' data: https:\/\/fonts\.gstatic\.com/);
  assert.ok(!/script-src[^;]*fonts\.googleapis/.test(csp), 'fonts must never be script-capable');
  assert.equal(home.headers['strict-transport-security'], undefined, 'no HSTS over plain http');

  const health = await request(server.port, '/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.headers['x-content-type-options'], 'nosniff');
  assert.ok(String(health.headers['content-security-policy']).includes("frame-ancestors 'none'"));
});

test('HSTS only when the request is https (direct or via trusted proxy)', async (t) => {
  const server = await start();
  t.after(() => server.close());

  const proxied = await request(server.port, '/api/health', { 'X-Forwarded-Proto': 'https' });
  assert.equal(proxied.status, 200);
  assert.match(String(proxied.headers['strict-transport-security']), /max-age=15552000/);

  const plain = await request(server.port, '/api/health', { 'X-Forwarded-Proto': 'http' });
  assert.equal(plain.headers['strict-transport-security'], undefined);
});

test('unknown api route returns json 404, never html or the shell', async (t) => {
  const server = await start();
  t.after(() => server.close());

  const res = await request(server.port, '/api/definitely-not-a-route');
  assert.equal(res.status, 404);
  assert.match(String(res.headers['content-type']), /application\/json/);
  assert.deepEqual(JSON.parse(res.body), { error: 'Not found.' });
});
