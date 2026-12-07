import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { getDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import { provisionInitialAdminInvite } from '../scripts/provision-admin-invite.mjs';

function startTestServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-admin-auth-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const db = getDb(dbPath);
  const { app } = createApp({ db });
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        db,
        close: () =>
          new Promise((resClose) => {
            server.close(() => {
              db.close();
              fs.rmSync(tmpDir, { recursive: true, force: true });
              resClose();
            });
          })
      });
    });
  });
}

async function api(baseUrl, pathStr, { method = 'GET', token = '', body = null, headers = {} } = {}) {
  const reqHeaders = { ...headers };
  if (token) reqHeaders.Authorization = `Bearer ${token}`;
  let payload = body;
  if (body && typeof body === 'object') {
    reqHeaders['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${pathStr}`, { method, headers: reqHeaders, body: payload });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, data: json };
}

function bypassLogin(baseUrl, bypassToken, extra = {}) {
  return api(baseUrl, '/api/auth/bypass-login', {
    method: 'POST',
    body: { bypass_token: bypassToken, ...extra }
  });
}

function tokenRow(db, tokenPrefix) {
  return db.prepare('SELECT * FROM admin_bypass_tokens WHERE token_prefix = ?').get(tokenPrefix);
}

function captureConsole() {
  const original = { log: console.log, error: console.error, warn: console.warn };
  const lines = [];
  const record = (...args) => {
    lines.push(args.map(String).join(' '));
  };
  console.log = (...args) => {
    record(...args);
    original.log(...args);
  };
  console.error = (...args) => {
    record(...args);
    original.error(...args);
  };
  console.warn = (...args) => {
    record(...args);
    original.warn(...args);
  };
  return {
    lines,
    restore: () => {
      console.log = original.log;
      console.error = original.error;
      console.warn = original.warn;
    }
  };
}

test('Admin auth: valid CLI-issued invite signs in as Admin and unlocks Admin panel APIs', async () => {
  const srv = await startTestServer();
  try {
    const boot = provisionInitialAdminInvite(srv.db, { username: 'admin_arya', displayName: 'Owner Arya', expiresInHours: 1 });
    assert.match(boot.rawToken, /^rwbp_[0-9a-f]{32}$/);

    const anonymous = await api(srv.baseUrl, '/api/admin/summary');
    assert.equal(anonymous.status, 401);

    const login = await bypassLogin(srv.baseUrl, boot.rawToken, { as_role: 'admin' });
    assert.equal(login.status, 200);
    assert.equal(login.data.user.role, 'admin');
    assert.equal(login.data.user.username, 'admin_arya');
    assert.ok(login.data.token);

    const me = await api(srv.baseUrl, '/api/auth/me', { token: login.data.token });
    assert.equal(me.status, 200);
    assert.equal(me.data.user.role, 'admin');

    // Admin panel itself (not only the login response) is reachable with the issued session
    const summary = await api(srv.baseUrl, '/api/admin/summary', { token: login.data.token });
    assert.equal(summary.status, 200);
    assert.equal(typeof summary.data.summary.live_rooms, 'number');

    const users = await api(srv.baseUrl, '/api/admin/users', { token: login.data.token });
    assert.equal(users.status, 200);

    const invites = await api(srv.baseUrl, '/api/admin/bypass-tokens', { token: login.data.token });
    assert.equal(invites.status, 200);
    assert.ok(invites.data.tokens.some((row) => row.token_prefix === boot.tokenPrefix));
  } finally {
    await srv.close();
  }
});

test('Admin auth: generated invite URLs never contain the access code', async () => {
  const srv = await startTestServer();
  try {
    const boot = provisionInitialAdminInvite(srv.db, { username: 'admin_arya' });
    assert.equal(boot.loginPath, '/');
    assert.equal(boot.loginPath.includes('rwbp_'), false);
    assert.equal(boot.loginPath.includes(boot.rawToken), false);

    const adminLogin = await bypassLogin(srv.baseUrl, boot.rawToken, { as_role: 'admin' });
    assert.equal(adminLogin.status, 200);

    const minted = await api(srv.baseUrl, '/api/admin/bypass-tokens', {
      method: 'POST',
      token: adminLogin.data.token,
      body: { username: 'rohan_rp', max_uses: 1, label: 'URL exposure check' }
    });
    assert.equal(minted.status, 201);
    assert.ok(minted.data.raw_token.startsWith('rwbp_'));
    assert.equal(minted.data.login_path, '/');
    assert.equal(minted.data.login_path.includes('rwbp_'), false);
    assert.equal(minted.data.login_path.includes(minted.data.raw_token), false);
  } finally {
    await srv.close();
  }
});

test('Admin auth: query-string access codes cannot authenticate', async () => {
  const srv = await startTestServer();
  try {
    const boot = provisionInitialAdminInvite(srv.db, { username: 'admin_arya' });
    const queryPath = `/api/auth/bypass-login?bypass_token=${encodeURIComponent(boot.rawToken)}`;

    const posted = await api(srv.baseUrl, queryPath, { method: 'POST', body: {} });
    assert.equal(posted.status, 400);
    assert.equal(tokenRow(srv.db, boot.tokenPrefix).use_count, 0);

    const fetched = await api(srv.baseUrl, queryPath);
    assert.equal(fetched.status, 404);
    assert.equal(tokenRow(srv.db, boot.tokenPrefix).use_count, 0);

    const manual = await bypassLogin(srv.baseUrl, boot.rawToken, { as_role: 'admin' });
    assert.equal(manual.status, 200);
    assert.equal(manual.data.user.role, 'admin');
    assert.equal(tokenRow(srv.db, boot.tokenPrefix).use_count, 1);
  } finally {
    await srv.close();
  }
});

test('Admin auth: expired invite is rejected by the server clock', async () => {
  const srv = await startTestServer();
  try {
    const boot = provisionInitialAdminInvite(srv.db, { username: 'admin_arya' });
    srv.db
      .prepare('UPDATE admin_bypass_tokens SET expires_at = ? WHERE token_prefix = ?')
      .run(new Date(Date.now() - 60_000).toISOString(), boot.tokenPrefix);

    const res = await bypassLogin(srv.baseUrl, boot.rawToken, { as_role: 'admin' });
    assert.equal(res.status, 401);
    assert.equal(tokenRow(srv.db, boot.tokenPrefix).use_count, 0);
  } finally {
    await srv.close();
  }
});

test('Admin auth: already-used single-use invite is rejected and use_count stays 1', async () => {
  const srv = await startTestServer();
  try {
    const boot = provisionInitialAdminInvite(srv.db, { username: 'admin_arya' });

    const first = await bypassLogin(srv.baseUrl, boot.rawToken, { as_role: 'admin' });
    assert.equal(first.status, 200);

    const row = tokenRow(srv.db, boot.tokenPrefix);
    assert.equal(row.use_count, 1);
    assert.equal(row.max_uses, 1);

    const reuse = await bypassLogin(srv.baseUrl, boot.rawToken, { as_role: 'admin' });
    assert.equal(reuse.status, 401);
    assert.equal(tokenRow(srv.db, boot.tokenPrefix).use_count, 1);
  } finally {
    await srv.close();
  }
});

test('Admin auth: revoked invite is rejected and revocation is audited server-side', async () => {
  const srv = await startTestServer();
  try {
    const boot = provisionInitialAdminInvite(srv.db, { username: 'admin_arya' });
    const adminLogin = await bypassLogin(srv.baseUrl, boot.rawToken, { as_role: 'admin' });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.data.token;

    const minted = await api(srv.baseUrl, '/api/admin/bypass-tokens', {
      method: 'POST',
      token: adminToken,
      body: { username: 'admin_arya', max_uses: 1, label: 'Rotation test' }
    });
    assert.equal(minted.status, 201);

    const revoke = await api(srv.baseUrl, `/api/admin/bypass-tokens/${minted.data.token_record.id}/revoke`, {
      method: 'POST',
      token: adminToken,
      body: { reason: 'Rotation test' }
    });
    assert.equal(revoke.status, 200);
    assert.equal(tokenRow(srv.db, minted.data.token_record.token_prefix).revoked, 1);

    const res = await bypassLogin(srv.baseUrl, minted.data.raw_token, { as_role: 'admin' });
    assert.equal(res.status, 401);

    const audit = srv.db
      .prepare("SELECT COUNT(*) AS n FROM moderation_audit_logs WHERE event_type = 'bypass_token_revoked'")
      .get();
    assert.ok(audit.n > 0);
  } finally {
    await srv.close();
  }
});

test('Admin auth: invalid or malformed invite codes are rejected', async () => {
  const srv = await startTestServer();
  try {
    const unknown = await bypassLogin(srv.baseUrl, `rwbp_${crypto.randomBytes(16).toString('hex')}`, { as_role: 'admin' });
    assert.equal(unknown.status, 401);

    const malformed = await bypassLogin(srv.baseUrl, 'rwbp_short');
    assert.equal(malformed.status, 400);
  } finally {
    await srv.close();
  }
});

test('Admin auth: phone OTP can never grant Admin, even with a forged role field', async () => {
  const srv = await startTestServer();
  const prevDemo = config.demoOtpMode;
  const prevAuthMode = config.authMode;
  const prevWebhook = config.otpWebhookUrl;
  try {
    config.authMode = 'demo';
    config.demoOtpMode = true;
    const phone = '9000001234';

    const requested = await api(srv.baseUrl, '/api/auth/request-otp', { method: 'POST', body: { phone } });
    assert.equal(requested.status, 200);

    const forgedAdmin = await api(srv.baseUrl, '/api/auth/verify-otp', {
      method: 'POST',
      body: {
        phone,
        code: '123456',
        role: 'admin',
        username: 'forged_admin',
        display_name: 'Forged Admin',
        dob_declared: '1990-01-01',
        guidelines_accepted: true
      }
    });
    assert.equal(forgedAdmin.status, 403);

    // The rejected Admin claim must not consume the OTP
    const masterLogin = await api(srv.baseUrl, '/api/auth/verify-otp', {
      method: 'POST',
      body: {
        phone,
        code: '123456',
        role: 'master',
        username: 'legit_master',
        display_name: 'Legit Master',
        dob_declared: '1990-01-01',
        guidelines_accepted: true
      }
    });
    assert.equal(masterLogin.status, 200);
    assert.equal(masterLogin.data.user.role, 'master');

    const panel = await api(srv.baseUrl, '/api/admin/summary', { token: masterLogin.data.token });
    assert.equal(panel.status, 403);

    const mint = await api(srv.baseUrl, '/api/admin/bypass-tokens', {
      method: 'POST',
      token: masterLogin.data.token,
      body: { username: 'admin_arya' }
    });
    assert.equal(mint.status, 403);
  } finally {
    config.demoOtpMode = prevDemo;
    config.authMode = prevAuthMode;
    config.otpWebhookUrl = prevWebhook;
    await srv.close();
  }
});

test('Admin auth: participant invite cannot be escalated to Admin by modifying the request', async () => {
  const srv = await startTestServer();
  try {
    const boot = provisionInitialAdminInvite(srv.db, { username: 'admin_arya' });
    const adminLogin = await bypassLogin(srv.baseUrl, boot.rawToken, { as_role: 'admin' });
    assert.equal(adminLogin.status, 200);

    const minted = await api(srv.baseUrl, '/api/admin/bypass-tokens', {
      method: 'POST',
      token: adminLogin.data.token,
      body: { username: 'rohan_rp', max_uses: 1, label: 'Participant invite' }
    });
    assert.equal(minted.status, 201);
    const participantToken = minted.data.raw_token;

    for (const claim of [{ as_role: 'admin' }, { as_role: 'Admin' }, { as_role: 'admin', role: 'admin' }]) {
      const escalated = await bypassLogin(srv.baseUrl, participantToken, claim);
      assert.equal(escalated.status, 403);
    }
    // Rejected escalation attempts must not consume the invite
    assert.equal(tokenRow(srv.db, minted.data.token_record.token_prefix).use_count, 0);

    const normal = await bypassLogin(srv.baseUrl, participantToken);
    assert.equal(normal.status, 200);
    assert.equal(normal.data.user.role, 'participant');

    const panel = await api(srv.baseUrl, '/api/admin/summary', { token: normal.data.token });
    assert.equal(panel.status, 403);

    // A tampered JWT payload claiming the admin role is rejected by signature verification
    const [header, payload, signature] = normal.data.token.split('.');
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    decoded.role = 'admin';
    const forged = `${header}.${Buffer.from(JSON.stringify(decoded)).toString('base64url')}.${signature}`;
    const forgedPanel = await api(srv.baseUrl, '/api/admin/summary', { token: forged });
    assert.equal(forgedPanel.status, 401);
  } finally {
    await srv.close();
  }
});

test('Admin auth: simultaneous redemption of one single-use invite succeeds exactly once', async () => {
  const srv = await startTestServer();
  try {
    const boot = provisionInitialAdminInvite(srv.db, { username: 'admin_arya' });

    const attempts = await Promise.all(
      Array.from({ length: 8 }, () => bypassLogin(srv.baseUrl, boot.rawToken, { as_role: 'admin' }))
    );
    const successes = attempts.filter((res) => res.status === 200);
    const rejected = attempts.filter((res) => res.status === 401);
    assert.equal(successes.length, 1);
    assert.equal(rejected.length, 7);

    const row = tokenRow(srv.db, boot.tokenPrefix);
    assert.equal(row.use_count, 1);
    assert.equal(row.max_uses, 1);
  } finally {
    await srv.close();
  }
});

test('Admin auth: invite storage is hash-only and enforcement is database-side', async () => {
  const srv = await startTestServer();
  try {
    const boot = provisionInitialAdminInvite(srv.db, { username: 'admin_arya' });
    const row = tokenRow(srv.db, boot.tokenPrefix);

    assert.equal(row.token_hash, crypto.createHash('sha256').update(boot.rawToken).digest('hex'));
    assert.equal(row.token_hash.length, 64);
    assert.equal(JSON.stringify(row).includes(boot.rawToken), false);
    assert.ok(boot.tokenPrefix.length < boot.rawToken.length);
    assert.equal(row.max_uses, 1);
    assert.equal(row.use_count, 0);
    assert.equal(row.revoked, 0);

    // Flipping the persisted flags blocks redemption even with the exact raw code
    srv.db.prepare('UPDATE admin_bypass_tokens SET revoked = 1 WHERE id = ?').run(row.id);
    assert.equal((await bypassLogin(srv.baseUrl, boot.rawToken, { as_role: 'admin' })).status, 401);

    const second = provisionInitialAdminInvite(srv.db, { username: 'admin_arya' });
    srv.db
      .prepare('UPDATE admin_bypass_tokens SET use_count = max_uses WHERE token_prefix = ?')
      .run(second.tokenPrefix);
    assert.equal((await bypassLogin(srv.baseUrl, second.rawToken, { as_role: 'admin' })).status, 401);
  } finally {
    await srv.close();
  }
});

test('Admin auth: invite codes and OTPs never appear in application logs', async () => {
  const srv = await startTestServer();
  const prevDemo = config.demoOtpMode;
  const prevAuthMode = config.authMode;
  const captured = captureConsole();
  try {
    config.authMode = 'demo';
    config.demoOtpMode = true;

    const boot = provisionInitialAdminInvite(srv.db, { username: 'admin_arya' });
    const login = await bypassLogin(srv.baseUrl, boot.rawToken, { as_role: 'admin' });
    assert.equal(login.status, 200);

    // Failed (reused) code path must not be logged verbatim either
    const reuse = await bypassLogin(srv.baseUrl, boot.rawToken, { as_role: 'admin' });
    assert.equal(reuse.status, 401);

    const phone = '9000005678';
    assert.equal((await api(srv.baseUrl, '/api/auth/request-otp', { method: 'POST', body: { phone } })).status, 200);
    const otpLogin = await api(srv.baseUrl, '/api/auth/verify-otp', {
      method: 'POST',
      body: {
        phone,
        code: '123456',
        role: 'participant',
        username: 'log_check_user',
        display_name: 'Log Check',
        dob_declared: '1995-05-05',
        guidelines_accepted: true
      }
    });
    assert.equal(otpLogin.status, 200);

    const logText = captured.lines.join('\n');
    assert.equal(logText.includes(boot.rawToken), false);
    assert.equal(logText.includes(boot.rawToken.slice(5)), false);
    assert.equal(/123456/.test(logText), false);
  } finally {
    captured.restore();
    config.demoOtpMode = prevDemo;
    config.authMode = prevAuthMode;
    await srv.close();
  }
});

test('Admin auth: demo OTP codes are never returned when demo mode is off', async () => {
  const srv = await startTestServer();
  const prevDemo = config.demoOtpMode;
  const prevAuthMode = config.authMode;
  const prevWebhook = config.otpWebhookUrl;
  const prevTelegramToken = config.telegramBotToken;
  const prevResendKey = config.resendApiKey;
  try {
    config.authMode = 'otp_webhook';
    config.demoOtpMode = false;
    config.otpWebhookUrl = '';
    config.telegramBotToken = '';
    config.resendApiKey = '';
    const res = await api(srv.baseUrl, '/api/auth/request-otp', { method: 'POST', body: { phone: '9000009999' } });
    assert.equal(res.status, 503);
    assert.equal(res.data.demo_otp, undefined);
    assert.equal(res.data.code, undefined);
  } finally {
    config.demoOtpMode = prevDemo;
    config.authMode = prevAuthMode;
    config.otpWebhookUrl = prevWebhook;
    config.telegramBotToken = prevTelegramToken;
    config.resendApiKey = prevResendKey;
    await srv.close();
  }
});
