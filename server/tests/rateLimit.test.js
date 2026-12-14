import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createRateLimiter } from '../src/rateLimit.js';

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS rate_limit_counters (
    bucket TEXT PRIMARY KEY,
    window_start INTEGER NOT NULL,
    count INTEGER NOT NULL
  );
`;

function makeHarness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-ratelimit-'));
  const dbPath = path.join(dir, 'ratelimit.sqlite');
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  return {
    db,
    cleanup() {
      try { db.close(); } catch {}
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  };
}

function makeReq(ip) {
  return { ip, socket: { remoteAddress: ip }, body: {} };
}

function makeRes() {
  const state = { statusCode: 200, body: null, headers: {} };
  return {
    state,
    setHeader(name, value) { state.headers[name] = String(value); },
    status(code) { state.statusCode = code; return this; },
    json(payload) { state.body = payload; return this; }
  };
}

test('Rate limiting: two API instances sharing one database enforce the same counter', () => {
  const { db, cleanup } = makeHarness();
  try {
    const keyGenerator = (req) => `test:ip:${req.ip}`;
    const instanceA = createRateLimiter({ db, windowMs: 60_000, max: 2, keyGenerator });
    const instanceB = createRateLimiter({ db, windowMs: 60_000, max: 2, keyGenerator });
    const req = makeReq('203.0.113.7');

    let nextCalls = 0;
    const next = () => { nextCalls += 1; };

    const res1 = makeRes();
    instanceA(req, res1, next);
    assert.equal(nextCalls, 1, 'first request passes on instance A');
    assert.equal(res1.state.statusCode, 200);

    const res2 = makeRes();
    instanceB(req, res2, next);
    assert.equal(nextCalls, 2, 'second request passes on instance B');
    assert.equal(res2.state.headers['RateLimit-Remaining'], '0');

    const res3 = makeRes();
    instanceA(req, res3, next);
    assert.equal(nextCalls, 2, 'third request is blocked even though instance A state was fresh');
    assert.equal(res3.state.statusCode, 429);
    assert.equal(res3.state.body.error, 'Too many requests. Please try again later.');
    assert.ok(Number(res3.state.headers['Retry-After']) >= 1);

    const res4 = makeRes();
    instanceB(req, res4, next);
    assert.equal(res4.state.statusCode, 429, 'instance B also sees the shared counter');

    const otherRes = makeRes();
    instanceB(makeReq('198.51.100.9'), otherRes, next);
    assert.equal(otherRes.state.statusCode, 200, 'a different client has its own bucket');
  } finally {
    cleanup();
  }
});

test('Rate limiting: stored buckets are hashed and contain no raw IPs or phone numbers', () => {
  const { db, cleanup } = makeHarness();
  try {
    const keyGenerator = (req) => `reqotp:phone:${req.body.phone}`;
    const limiter = createRateLimiter({ db, windowMs: 60_000, max: 10, keyGenerator });
    const req = { ip: '203.0.113.5', socket: {}, body: { phone: '9876543210' } };
    limiter(req, makeRes(), () => {});

    const rows = db.prepare('SELECT bucket, window_start, count FROM rate_limit_counters').all();
    assert.equal(rows.length, 1);
    assert.match(rows[0].bucket, /^[0-9a-f]{64}$/);
    assert.equal(rows[0].bucket.includes('9876543210'), false);
    assert.equal(rows[0].bucket.includes('203.0.113.5'), false);
    assert.equal(
      rows[0].bucket,
      crypto.createHash('sha256').update('reqotp:phone:9876543210').digest('hex')
    );
  } finally {
    cleanup();
  }
});

test('Rate limiting: an expired window restarts the counter instead of staying blocked', () => {
  const { db, cleanup } = makeHarness();
  try {
    const key = 'test:ip:203.0.113.11';
    const bucket = crypto.createHash('sha256').update(key).digest('hex');
    const staleStart = Math.floor(Date.now() / 60_000) * 60_000 - 60_000;
    db.prepare('INSERT INTO rate_limit_counters (bucket, window_start, count) VALUES (?, ?, ?)').run(bucket, staleStart, 99);

    const limiter = createRateLimiter({ db, windowMs: 60_000, max: 2, keyGenerator: () => key });
    const res = makeRes();
    let passed = false;
    limiter(makeReq('203.0.113.11'), res, () => { passed = true; });

    assert.equal(passed, true, 'new window allows the request again');
    assert.equal(res.state.statusCode, 200);
    const row = db.prepare('SELECT count FROM rate_limit_counters WHERE bucket = ?').get(bucket);
    assert.equal(row.count, 1, 'counter was reset for the new window');
  } finally {
    cleanup();
  }
});

test('Rate limiting: limiter fails open when its counter table is unavailable', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-ratelimit-broken-'));
  const db = new DatabaseSync(path.join(dir, 'broken.sqlite'));
  try {
    const limiter = createRateLimiter({ db, windowMs: 60_000, max: 1, keyGenerator: () => 'x' });
    let passed = false;
    assert.doesNotThrow(() => limiter(makeReq('203.0.113.1'), makeRes(), () => { passed = true; }));
    assert.equal(passed, true);
  } finally {
    try { db.close(); } catch {}
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});
