/**
 * Email + password sign-in.
 *
 * The email code proves the address once and sets the password. Every later
 * sign-in sends no code: the member enters the email and the password, like on
 * any other site. These tests run on a throwaway database.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { getDb, createUserWithStarterCharacter } from '../src/db.js';
import { createApp } from '../src/app.js';
import { hashPassword, passwordProblem, verifyPassword } from '../src/passwords.js';
import { signToken } from '../src/auth.js';

function startTestServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-password-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const db = getDb(dbPath);
  const { app } = createApp({ db });
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      resolve({
        baseUrl: `http://127.0.0.1:${server.address().port}`,
        db,
        close: () => new Promise((resClose) => {
          server.close(() => {
            db.close();
            try {
              fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
            } catch {
              // Best effort cleanup only.
            }
            resClose();
          });
        })
      });
    });
  });
}

async function api(baseUrl, pathStr, { method = 'GET', token = '', body = null } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload = body;
  if (body && typeof body === 'object') {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${pathStr}`, { method, headers, body: payload });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, data: json };
}

async function requestEmailCode(baseUrl, email) {
  const res = await api(baseUrl, '/api/auth/email/request-code', {
    method: 'POST',
    body: { email }
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return res.data.dev_code;
}

const PASSWORD = 'purple-otter-42';

// ------------------------------------------------------------ hash helpers

test('A stored password is a salted scrypt hash that verifies only the same text', () => {
  const stored = hashPassword(PASSWORD);
  assert.match(stored, /^scrypt\$16384\$8\$1\$/);
  assert.equal(stored.includes(PASSWORD), false);
  assert.equal(verifyPassword(PASSWORD, stored), true);
  assert.equal(verifyPassword('purple-otter-43', stored), false);
  assert.equal(verifyPassword('', stored), false);
  assert.equal(verifyPassword(PASSWORD, ''), false);
  assert.equal(verifyPassword(PASSWORD, 'not-a-hash'), false);
  assert.notEqual(hashPassword(PASSWORD), stored, 'each hash carries its own salt');

  assert.match(passwordProblem('short'), /at least 8/);
  assert.equal(passwordProblem(PASSWORD), '');
});

// ------------------------------------------------------------ signup + login

test('Email signup sets a password and later sign-in needs no code', async () => {
  const srv = await startTestServer();
  try {
    const email = 'member@example.com';
    const signup = await api(srv.baseUrl, '/api/auth/email/verify', {
      method: 'POST',
      body: {
        email,
        code: await requestEmailCode(srv.baseUrl, email),
        password: PASSWORD,
        username: 'member_one',
        display_name: 'Member One',
        dob_declared: '1995-05-05',
        guidelines_accepted: true
      }
    });
    assert.equal(signup.status, 200, JSON.stringify(signup.data));
    const userId = signup.data.user.id;

    const row = srv.db.prepare('SELECT password_hash, email_verified_at FROM users WHERE id = ?').get(userId);
    assert.ok(row.password_hash, 'a password hash is stored');
    assert.notEqual(row.password_hash, PASSWORD);
    assert.equal(JSON.stringify(signup.data).includes(row.password_hash), false, 'the hash never leaves the server');
    assert.ok(row.email_verified_at);

    const login = await api(srv.baseUrl, '/api/auth/email/login', {
      method: 'POST',
      body: { email: email.toUpperCase(), password: PASSWORD }
    });
    assert.equal(login.status, 200, JSON.stringify(login.data));
    assert.equal(login.data.user.id, userId);
    assert.ok(login.data.token);

    const wrong = await api(srv.baseUrl, '/api/auth/email/login', {
      method: 'POST',
      body: { email, password: 'wrong-password-1' }
    });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.data.code, 'PASSWORD_INVALID');

    const unknown = await api(srv.baseUrl, '/api/auth/email/login', {
      method: 'POST',
      body: { email: 'nobody@example.com', password: PASSWORD }
    });
    assert.equal(unknown.status, 401);
    assert.equal(unknown.data.code, 'PASSWORD_INVALID', 'an unknown address looks like a wrong password');

    const audit = srv.db.prepare(
      "SELECT action FROM security_audit_logs WHERE actor_user_id = ? ORDER BY id"
    ).all(userId).map((r) => r.action);
    assert.ok(audit.includes('password_login'));
    assert.ok(audit.includes('password_login_failed'));
  } finally {
    await srv.close();
  }
});

test('A new email signup must choose a password, and a short one does not burn the code', async () => {
  const srv = await startTestServer();
  try {
    const email = 'needspw@example.com';
    const code = await requestEmailCode(srv.baseUrl, email);
    const base = {
      email,
      code,
      username: 'needspw_user',
      display_name: 'Needs Password',
      dob_declared: '1995-05-05',
      guidelines_accepted: true
    };

    const short = await api(srv.baseUrl, '/api/auth/email/verify', {
      method: 'POST',
      body: { ...base, password: 'abc' }
    });
    assert.equal(short.status, 400);
    assert.equal(short.data.code, 'PASSWORD_TOO_SHORT');

    const missing = await api(srv.baseUrl, '/api/auth/email/verify', { method: 'POST', body: base });
    assert.equal(missing.status, 400);
    assert.equal(missing.data.code, 'PASSWORD_REQUIRED');

    // The same code still works once a real password is sent.
    const ok = await api(srv.baseUrl, '/api/auth/email/verify', {
      method: 'POST',
      body: { ...base, password: PASSWORD }
    });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));

    const login = await api(srv.baseUrl, '/api/auth/email/login', {
      method: 'POST',
      body: { email, password: PASSWORD }
    });
    assert.equal(login.status, 200);
  } finally {
    await srv.close();
  }
});

test('An account without a password is asked to verify once, then signs in with the new password', async () => {
  const srv = await startTestServer();
  try {
    // An account made before passwords existed (or through Google): verified
    // email, no password.
    const user = createUserWithStarterCharacter(srv.db, {
      email: 'old.member@example.com',
      username: 'old_member',
      displayName: 'Old Member'
    });
    srv.db.prepare("UPDATE users SET email_verified_at = datetime('now') WHERE id = ?").run(user.id);
    srv.db.prepare("INSERT INTO auth_identities (user_id, provider, provider_subject, email) VALUES (?, 'email', ?, ?)")
      .run(user.id, 'old.member@example.com', 'old.member@example.com');

    const before = await api(srv.baseUrl, '/api/auth/email/login', {
      method: 'POST',
      body: { email: 'old.member@example.com', password: PASSWORD }
    });
    assert.equal(before.status, 401);
    assert.equal(before.data.code, 'PASSWORD_NOT_SET');

    // The code flow sets the password on the same account, not a new one.
    const setIt = await api(srv.baseUrl, '/api/auth/email/verify', {
      method: 'POST',
      body: {
        email: 'old.member@example.com',
        code: await requestEmailCode(srv.baseUrl, 'old.member@example.com'),
        password: PASSWORD
      }
    });
    assert.equal(setIt.status, 200, JSON.stringify(setIt.data));
    assert.equal(setIt.data.user.id, user.id);
    assert.equal(srv.db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt, 5);

    const after = await api(srv.baseUrl, '/api/auth/email/login', {
      method: 'POST',
      body: { email: 'old.member@example.com', password: PASSWORD }
    });
    assert.equal(after.status, 200);
    assert.equal(after.data.user.id, user.id);

    const methods = await api(srv.baseUrl, '/api/auth/methods', { token: after.data.token });
    assert.equal(methods.data.password_set, true);
  } finally {
    await srv.close();
  }
});

test('Password login is rate limited and refuses a suspended account', async () => {
  const srv = await startTestServer();
  try {
    const email = 'limited@example.com';
    const signup = await api(srv.baseUrl, '/api/auth/email/verify', {
      method: 'POST',
      body: {
        email,
        code: await requestEmailCode(srv.baseUrl, email),
        password: PASSWORD,
        username: 'limited_user',
        display_name: 'Limited User',
        dob_declared: '1995-05-05',
        guidelines_accepted: true
      }
    });
    assert.equal(signup.status, 200);

    srv.db.prepare("UPDATE users SET account_status = 'suspended' WHERE id = ?").run(signup.data.user.id);
    const blocked = await api(srv.baseUrl, '/api/auth/email/login', {
      method: 'POST',
      body: { email, password: PASSWORD }
    });
    assert.equal(blocked.status, 403);

    srv.db.prepare("UPDATE users SET account_status = 'active' WHERE id = ?").run(signup.data.user.id);
    const codes = [];
    for (let i = 0; i < 11; i += 1) {
      const res = await api(srv.baseUrl, '/api/auth/email/login', {
        method: 'POST',
        body: { email, password: 'wrong-password-1' }
      });
      codes.push(res.status);
    }
    assert.ok(codes.includes(429), `per-address limit must stop guessing: ${codes.join(',')}`);
  } finally {
    await srv.close();
  }
});

// ------------------------------------------------- remember me + sign-in report

test('Remember me keeps the sign-in, and the owner report lists email, password state and time', async () => {
  const srv = await startTestServer();
  try {
    const email = 'report.member@example.com';
    const signup = await api(srv.baseUrl, '/api/auth/email/verify', {
      method: 'POST',
      body: {
        email,
        code: await requestEmailCode(srv.baseUrl, email),
        password: PASSWORD,
        username: 'report_member',
        display_name: 'Report Member',
        dob_declared: '1995-05-05',
        guidelines_accepted: true
      }
    });
    assert.equal(signup.status, 200, JSON.stringify(signup.data));
    const userId = signup.data.user.id;

    const kept = await api(srv.baseUrl, '/api/auth/email/login', {
      method: 'POST',
      body: { email, password: PASSWORD, remember: true }
    });
    assert.equal(kept.status, 200);
    assert.equal(kept.data.remember, true);

    const dayOnly = await api(srv.baseUrl, '/api/auth/email/login', {
      method: 'POST',
      body: { email, password: PASSWORD, remember: false }
    });
    assert.equal(dayOnly.status, 200);
    assert.equal(dayOnly.data.remember, false);
    assert.ok(dayOnly.data.token);

    // Two minutes on the site, recorded by the visit heartbeat.
    srv.db.prepare(`
      INSERT INTO visitor_sessions
        (visitor_key, user_id, started_at, last_seen_at, seconds, page_views, last_path)
      VALUES (?, ?, datetime('now'), datetime('now'), 120, 3, '/home')
    `).run(`u${userId}`, userId);

    const admin = createUserWithStarterCharacter(srv.db, {
      email: 'owner@example.com',
      username: 'report_owner',
      displayName: 'Report Owner',
      role: 'admin'
    });
    srv.db.prepare("UPDATE users SET admin_tier = 'root' WHERE id = ?").run(admin.id);
    const adminToken = signToken(srv.db.prepare('SELECT * FROM users WHERE id = ?').get(admin.id));

    const report = await api(srv.baseUrl, '/api/admin/users/signins', { token: adminToken });
    assert.equal(report.status, 200, JSON.stringify(report.data));
    const row = report.data.users.find((entry) => entry.id === userId);
    assert.ok(row, 'the account is in the report');
    assert.equal(row.email, email);
    assert.equal(row.password_set, 1);
    // Three: the signup verify signed the new member in, then the two logins.
    assert.equal(row.login_count, 3);
    assert.ok(row.last_login_at);
    assert.equal(row.total_seconds, 120);
    assert.equal(row.page_views, 3);
    assert.equal(JSON.stringify(report.data).includes('scrypt$'), false, 'no password hash leaves the server');
    assert.ok(report.data.totals.users_total >= 2);

    const events = await api(srv.baseUrl, '/api/admin/login-events', { token: adminToken });
    assert.equal(events.status, 200);
    assert.ok(events.data.events.some((event) => event.user_id === userId && event.email === email));

    const csv = await fetch(`${srv.baseUrl}/api/admin/users/signins?format=csv`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(csv.status, 200);
    const text = await csv.text();
    assert.match(text, /Email,Username/);
    assert.ok(text.includes(email));
  } finally {
    await srv.close();
  }
});

test('A signed-in member cannot read the owner sign-in report', async () => {
  const srv = await startTestServer();
  try {
    const user = createUserWithStarterCharacter(srv.db, {
      email: 'plain.member@example.com',
      username: 'plain_member',
      displayName: 'Plain Member'
    });
    const token = signToken(srv.db.prepare('SELECT * FROM users WHERE id = ?').get(user.id));
    const res = await api(srv.baseUrl, '/api/admin/users/signins', { token });
    assert.equal(res.status, 403);
  } finally {
    await srv.close();
  }
});
