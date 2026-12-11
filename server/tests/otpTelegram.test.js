import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { getDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';

const CONFIG_KEYS = [
  'demoOtpMode',
  'authMode',
  'otpWebhookUrl',
  'telegramBotToken',
  'telegramBotUsername',
  'telegramWebhookSecret',
  'resendApiKey',
  'otpEmailFrom'
];

function snapshotConfig() {
  return Object.fromEntries(CONFIG_KEYS.map((key) => [key, config[key]]));
}

function restoreConfig(snapshot) {
  Object.assign(config, snapshot);
}

function startTestServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-otp-telegram-'));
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
        close: () => new Promise((resClose) => {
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

async function api(baseUrl, pathStr, { method = 'GET', body = null, headers = {} } = {}) {
  const finalHeaders = { ...headers };
  let payload = body;
  if (body && typeof body === 'object') {
    finalHeaders['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${pathStr}`, { method, headers: finalHeaders, body: payload });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

function installFetchMock({ telegramStatus = 200 } = {}) {
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    let body = null;
    try {
      body = options.body ? JSON.parse(options.body) : null;
    } catch {
      body = options.body;
    }
    if (target.startsWith('https://api.telegram.org/')) {
      calls.push({ channel: 'telegram', url: target, body });
      if (telegramStatus >= 400) {
        return new Response(JSON.stringify({ ok: false }), { status: telegramStatus });
      }
      return new Response(JSON.stringify({ ok: true, result: { message_id: calls.length } }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
    if (target.startsWith('https://api.resend.com/')) {
      calls.push({ channel: 'email', url: target, body });
      return new Response(JSON.stringify({ id: 'email_1' }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
    return realFetch(url, options);
  };
  return { calls, restore: () => { globalThis.fetch = realFetch; } };
}

function enableTelegram() {
  config.demoOtpMode = false;
  config.authMode = 'otp_webhook';
  config.otpWebhookUrl = '';
  config.telegramBotToken = '123:test-token';
  config.telegramBotUsername = 'rw_test_bot';
  config.telegramWebhookSecret = '';
}

function lastTelegramCall(calls) {
  return [...calls].reverse().find((call) => call.channel === 'telegram');
}

test('OTP is delivered to a linked Telegram chat and the delivered code verifies', async () => {
  const srv = await startTestServer();
  const snapshot = snapshotConfig();
  const mock = installFetchMock();
  try {
    enableTelegram();
    const phone = '9811100001';
    srv.db.prepare('INSERT INTO telegram_links (phone, chat_id, telegram_user_id) VALUES (?, ?, ?)')
      .run(phone, '4242', '99');

    const request = await api(srv.baseUrl, '/api/auth/request-otp', { method: 'POST', body: { phone } });
    assert.equal(request.status, 200);
    assert.equal(request.data.channel, 'telegram');
    assert.equal(request.data.demo_otp, undefined);
    assert.equal(mock.calls.length, 1);
    assert.match(mock.calls[0].url, /\/bot123:test-token\/sendMessage$/);
    assert.equal(mock.calls[0].body.chat_id, '4242');
    assert.match(mock.calls[0].body.text, /Connecting Rooms OTP is \d{6}/);

    const code = mock.calls[0].body.text.match(/\b(\d{6})\b/)[1];
    const verify = await api(srv.baseUrl, '/api/auth/verify-otp', {
      method: 'POST',
      body: {
        phone,
        code,
        username: 'telegram_user',
        display_name: 'Telegram User',
        dob_declared: '1990-01-01',
        guidelines_accepted: true
      }
    });
    assert.equal(verify.status, 200);
    assert.ok(verify.data.token);
  } finally {
    mock.restore();
    restoreConfig(snapshot);
    await srv.close();
  }
});

test('OTP request fails closed and discards the code when Telegram rejects it', async () => {
  const srv = await startTestServer();
  const snapshot = snapshotConfig();
  const mock = installFetchMock({ telegramStatus: 400 });
  try {
    enableTelegram();
    const phone = '9811100002';
    srv.db.prepare('INSERT INTO telegram_links (phone, chat_id) VALUES (?, ?)').run(phone, '4243');

    const request = await api(srv.baseUrl, '/api/auth/request-otp', { method: 'POST', body: { phone } });
    assert.equal(request.status, 502);
    assert.equal(request.data.demo_otp, undefined);

    const remaining = srv.db.prepare('SELECT COUNT(*) AS count FROM otp_codes WHERE phone = ?').get(phone);
    assert.equal(remaining.count, 0);
    assert.equal(mock.calls.length, 1);
  } finally {
    mock.restore();
    restoreConfig(snapshot);
    await srv.close();
  }
});

test('Email OTP is used as the fallback when the phone has no Telegram link', async () => {
  const srv = await startTestServer();
  const snapshot = snapshotConfig();
  const mock = installFetchMock();
  try {
    enableTelegram();
    config.resendApiKey = 're_test_key';
    config.otpEmailFrom = 'login@example.com';

    const phone = '9811100003';
    const request = await api(srv.baseUrl, '/api/auth/request-otp', {
      method: 'POST',
      body: { phone, email: 'player@example.com' }
    });
    assert.equal(request.status, 200);
    assert.equal(request.data.channel, 'email');
    assert.equal(mock.calls.filter((call) => call.channel === 'telegram').length, 0);
    assert.equal(mock.calls.length, 1);
    assert.deepEqual(mock.calls[0].body.to, ['player@example.com']);
    assert.equal(mock.calls[0].body.from, 'login@example.com');

    const code = mock.calls[0].body.text.match(/\b(\d{6})\b/)[1];
    const verify = await api(srv.baseUrl, '/api/auth/verify-otp', {
      method: 'POST',
      body: {
        phone,
        code,
        username: 'email_user',
        display_name: 'Email User',
        dob_declared: '1990-01-01',
        guidelines_accepted: true
      }
    });
    assert.equal(verify.status, 200);
  } finally {
    mock.restore();
    restoreConfig(snapshot);
    await srv.close();
  }
});

test('Telegram link tokens bind phone to chat only after a matching contact share', async () => {
  const srv = await startTestServer();
  const snapshot = snapshotConfig();
  const mock = installFetchMock();
  try {
    enableTelegram();
    const phone = '9811100004';

    const statusBefore = await api(srv.baseUrl, '/api/auth/telegram/link-status?phone=' + phone);
    assert.equal(statusBefore.status, 200);
    assert.equal(statusBefore.data.linked, false);

    const link = await api(srv.baseUrl, '/api/auth/telegram/link', { method: 'POST', body: { phone } });
    assert.equal(link.status, 200);
    const token = link.data.url.match(/^https:\/\/t\.me\/rw_test_bot\?start=([a-f0-9]+)$/)?.[1];
    assert.ok(token, 'deep link should carry a start token');

    const started = await api(srv.baseUrl, '/api/telegram/webhook', {
      method: 'POST',
      body: { message: { chat: { id: 5151 }, from: { id: 77 }, text: `/start ${token}` } }
    });
    assert.equal(started.status, 200);
    const startReply = lastTelegramCall(mock.calls);
    assert.equal(startReply.body.chat_id, '5151');
    assert.equal(startReply.body.reply_markup.keyboard[0][0].request_contact, true);

    const wrongPhone = await api(srv.baseUrl, '/api/telegram/webhook', {
      method: 'POST',
      body: {
        message: {
          chat: { id: 5151 },
          from: { id: 77 },
          contact: { phone_number: '+919999999999' }
        }
      }
    });
    assert.equal(wrongPhone.status, 200);
    assert.match(lastTelegramCall(mock.calls).body.text, /does not match/);
    assert.equal(
      (await api(srv.baseUrl, `/api/auth/telegram/link-status?phone=${phone}`)).data.linked,
      false
    );

    const sharedPhone = await api(srv.baseUrl, '/api/telegram/webhook', {
      method: 'POST',
      body: {
        message: {
          chat: { id: 5151 },
          from: { id: 77 },
          contact: { phone_number: '+919811100004' }
        }
      }
    });
    assert.equal(sharedPhone.status, 200);
    assert.match(lastTelegramCall(mock.calls).body.text, /Linked/);
    assert.equal(
      (await api(srv.baseUrl, `/api/auth/telegram/link-status?phone=${phone}`)).data.linked,
      true
    );

    // Single-use: replaying the same start token is rejected.
    await api(srv.baseUrl, '/api/telegram/webhook', {
      method: 'POST',
      body: { message: { chat: { id: 6161 }, from: { id: 88 }, text: `/start ${token}` } }
    });
    assert.match(lastTelegramCall(mock.calls).body.text, /expired/);
  } finally {
    mock.restore();
    restoreConfig(snapshot);
    await srv.close();
  }
});

test('Telegram webhook enforces the configured secret token', async () => {
  const srv = await startTestServer();
  const snapshot = snapshotConfig();
  const mock = installFetchMock();
  try {
    enableTelegram();
    config.telegramWebhookSecret = 'super-secret';

    const update = { message: { chat: { id: 7171 }, text: '/start' } };
    const rejected = await api(srv.baseUrl, '/api/telegram/webhook', { method: 'POST', body: update });
    assert.equal(rejected.status, 401);

    const accepted = await api(srv.baseUrl, '/api/telegram/webhook', {
      method: 'POST',
      body: update,
      headers: { 'x-telegram-bot-api-secret-token': 'super-secret' }
    });
    assert.equal(accepted.status, 200);
    assert.equal(mock.calls.length, 1);
  } finally {
    mock.restore();
    restoreConfig(snapshot);
    await srv.close();
  }
});
