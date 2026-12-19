import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { WebSocket } from 'ws';
import { getDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { attachWsHub } from '../src/wsHub.js';
import { config, validateProductionConfig, assertProductionConfig } from '../src/config.js';
import { applyWordMasking } from '../src/wordMasker.js';
import { requestGoogleTranslations } from '../src/googleTranslation.js';
import { calculateSplit } from '../src/routes/paymentRoutes.js';
import { expireElapsedRooms } from '../src/roomExpiry.js';
import { clearAiTimersForRoom, computeHumanTypingDelayMs, scheduleAiNpcReply } from '../src/aiNpcResponder.js';
import { restoreSqliteBackupToPath, runSqliteBackup, verifySqliteBackup } from '../src/backup.js';
import {
  decryptBackupBuffer,
  downloadAndRestoreOffsiteBackup,
  encryptBackupBuffer,
  restoreEncryptedBufferToPath,
  uploadEncryptedBackupToOffsite
} from '../src/offsiteBackup.js';
import { provisionInitialAdminInvite } from '../scripts/provision-admin-invite.mjs';

function startTestServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-test-'));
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
  if (body && !(body instanceof FormData) && typeof body === 'object') {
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

test('Word Masking matches Section 11 specs and preserves normal words', () => {
  const dict = [
    { word: 'penis', enabled: 1 },
    { word: 'boobs', enabled: 1 },
    { word: 'sex', enabled: 1 },
    { word: 'ass', enabled: 1 },
    { word: 'mc', enabled: 1 }
  ];

  const r1 = applyWordMasking('classic pass assume penis boobs sex mc', dict);
  assert.equal(r1.maskedText, 'classic pass assume p**s b**s s**x **');
  assert.equal(r1.matchCount, 4);

  const r2 = applyWordMasking('spaced p e n i s and b.o.o.b.s check', dict);
  assert.equal(r2.maskedText, 'spaced p**s and b**s check');
  assert.equal(r2.matchCount, 2);
});

test('Payment split math takes 5% platform commission and gives 95% to the Master', () => {
  const s = calculateSplit(100);
  assert.equal(s.gross, 100);
  assert.equal(s.platformShare, 5);
  assert.equal(s.masterShare, 95);
  assert.equal(s.masterShare + s.platformShare, 100);
});

test('Wallet flow: top-up, pay Master with 5% commission, auto-withdraw at ₹100', async () => {
  const srv = await startTestServer();
  const prevMode = config.paymentMode;
  config.paymentMode = 'sandbox';
  try {
    const masterLogin = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'master_kabir' } });
    const userLogin = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'rohan_rp' } });
    const masterToken = masterLogin.data.token;
    const userToken = userLogin.data.token;
    const masterId = masterLogin.data.user.id;

    const roomId = 2;
    srv.db.prepare('UPDATE rooms SET cast_price_inr = 200, status = \'live\', ends_at = ? WHERE id = ?')
      .run(new Date(Date.now() + 3600_000).toISOString(), roomId);
    srv.db.prepare("DELETE FROM room_seats WHERE room_id = ? AND seat_number = 2 AND occupant_type IN ('participant','master')").run(roomId);
    srv.db.prepare("UPDATE room_seats SET occupant_type = 'empty', user_id = NULL, character_id = NULL WHERE room_id = ? AND seat_number = 2").run(roomId);
    const chars = await api(srv.baseUrl, '/api/characters', { token: userToken });

    const noMoney = await api(srv.baseUrl, '/api/payments/checkout', {
      method: 'POST',
      token: userToken,
      body: { room_id: roomId, purchase_type: 'cast_seat', seat_number: 2, character_id: chars.data.characters[0].id, disclosure_accepted: true }
    });
    assert.equal(noMoney.status, 402);

    const topup = await api(srv.baseUrl, '/api/payments/wallet/topup', {
      method: 'POST', token: userToken, body: { amount_inr: 200 }
    });
    assert.equal(topup.status, 201);
    assert.equal(topup.data.balance_inr, 200);

    const pay = await api(srv.baseUrl, '/api/payments/checkout', {
      method: 'POST',
      token: userToken,
      body: { room_id: roomId, purchase_type: 'cast_seat', seat_number: 2, character_id: chars.data.characters[0].id, disclosure_accepted: true }
    });
    assert.equal(pay.status, 201);
    assert.equal(pay.data.payment.gross_inr, 200);
    assert.equal(pay.data.payment.platform_share_inr, 10);
    assert.equal(pay.data.payment.master_share_inr, 190);
    assert.equal(pay.data.wallet_balance, 0);

    const masterWallet = srv.db.prepare('SELECT balance_inr FROM wallets WHERE user_id = ?').get(masterId);
    assert.equal(masterWallet.balance_inr, 0);
    const payout = srv.db.prepare('SELECT * FROM payout_requests WHERE master_user_id = ?').get(masterId);
    assert.equal(payout.amount_inr, 190);
    assert.equal(payout.status, 'requested');
    const tx = srv.db.prepare('SELECT kind FROM wallet_transactions WHERE user_id = ? ORDER BY id ASC').all(masterId).map((row) => row.kind);
    assert.deepEqual(tx, ['earning', 'payout']);
  } finally {
    config.paymentMode = prevMode;
    await srv.close();
  }
});

test('Word masking handles short terms, leetspeak, case, separators, and Unicode', () => {
  const dict = [
    { word: 'sex', enabled: 1 },
    { word: 'dick', enabled: 1 },
    { word: 'penis', enabled: 1 },
    { word: 'loda', enabled: 1 },
    { word: 'सेक्स', enabled: 1 }
  ];

  assert.equal(applyWordMasking('sex', dict).maskedText, 's**x');
  assert.equal(applyWordMasking('dick', dict).maskedText, 'd**k');
  assert.equal(applyWordMasking('classic pass', dict).maskedText, 'classic pass');
  assert.equal(applyWordMasking('DICK', dict).maskedText, 'D**K');
  assert.equal(applyWordMasking('p3n1s', dict).maskedText, 'p**s');
  assert.equal(applyWordMasking('l.o.d.a', dict).maskedText, 'l**a');
  assert.equal(applyWordMasking('sex dick loda', dict).matchCount, 3);

  const hindi = applyWordMasking('सेक्स', dict);
  assert.equal(hindi.matchCount, 1);
  assert.notEqual(hindi.maskedText, 'सेक्स');
});

test('Google Translation helper batches text and decodes returned entities', async () => {
  const result = await requestGoogleTranslations(
    ['Hello & welcome'],
    'hi',
    'unit-test-key',
    async (url, options) => {
      const requestUrl = new URL(url);
      assert.equal(requestUrl.origin, 'https://translation.googleapis.com');
      assert.equal(requestUrl.searchParams.has('key'), false);
      assert.equal(options.method, 'POST');
      assert.equal(options.headers['X-Goog-Api-Key'], 'unit-test-key');
      assert.deepEqual(JSON.parse(options.body), {
        q: ['Hello & welcome'],
        target: 'hi',
        format: 'text'
      });
      return new Response(JSON.stringify({
        data: { translations: [{ translatedText: 'नमस्ते &amp; स्वागत है' }] }
      }), { status: 200 });
    }
  );
  assert.deepEqual(result, ['नमस्ते & स्वागत है']);
});

test('A production database without demo users reopens without re-seeding themes', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-reseed-'));
  const dbPath = path.join(tmpDir, 'reseed.sqlite');
  let db = getDb(dbPath);
  try {
    const themeCount = db.prepare('SELECT COUNT(*) AS c FROM themes').get().c;
    assert.ok(themeCount > 0, 'curated themes are seeded on first boot');

    // Production seeds no demo accounts, so `users` stays empty there. Simulate
    // that and reopen the same file: the second boot must not seed again.
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('DELETE FROM users;');
    db.close();

    db = getDb(dbPath);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM themes').get().c, themeCount);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM users').get().c, 0);
  } finally {
    try {
      db.close();
    } catch {
      // already closed
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Production config validation rejects unsafe defaults and accepts safe values', () => {
  const unsafe = validateProductionConfig({
    isProduction: true,
    demoOtpMode: true,
    otpWebhookUrl: '',
    jwtSecret: 'dev-roleplay-worlds-secret-change-in-prod',
    clientOrigin: '*',
    paymentMode: 'sandbox',
    mediaUploadsEnabled: true,
    mediaScannerMode: 'local_heuristic',
    backupEncryptionKey: ''
  });
  // Production now also requires a real WebAuthn RP ID (passkeys cannot work
  // against localhost in production), so the unsafe set has one more error.
  assert.equal(unsafe.length, 6);
  assert.ok(unsafe.some((error) => error.includes('WEBAUTHN_RP_ID')));
  const missingWebhook = validateProductionConfig({
    isProduction: true,
    demoOtpMode: false,
    otpWebhookUrl: '',
    jwtSecret: 'a'.repeat(64),
    clientOrigin: 'https://example.com',
    paymentMode: 'disabled',
    mediaUploadsEnabled: false,
    mediaScannerMode: 'local_heuristic',
    backupEncryptionKey: 'a'.repeat(64),
    webauthnRpId: 'beta.roleplayworlds.in'
  });
  assert.deepEqual(missingWebhook, ['OTP delivery is not configured: set TELEGRAM_BOT_TOKEN, OTP_WEBHOOK_URL, or RESEND_API_KEY + OTP_EMAIL_FROM when DEMO_OTP_MODE=false in production.']);
  assert.throws(() => assertProductionConfig({
    isProduction: true,
    demoOtpMode: true,
    otpWebhookUrl: '',
    jwtSecret: 'short',
    clientOrigin: '*',
    paymentMode: 'sandbox',
    mediaUploadsEnabled: true,
    mediaScannerMode: 'local_heuristic'
  }), /Unsafe production configuration/);

  const safe = validateProductionConfig({
    isProduction: true,
    demoOtpMode: false,
    otpWebhookUrl: 'https://sms.example.com/send',
    jwtSecret: 'a'.repeat(64),
    clientOrigin: 'https://example.com',
    paymentMode: 'disabled',
    mediaUploadsEnabled: false,
    mediaScannerMode: 'local_heuristic',
    backupEncryptionKey: 'a'.repeat(64),
    webauthnRpId: 'example.com'
  });
  assert.deepEqual(safe, []);

  const insecureWebauthnOrigin = validateProductionConfig({
    isProduction: true,
    authMode: 'otp_webhook',
    demoOtpMode: false,
    otpWebhookUrl: 'https://sms.example.com/send',
    jwtSecret: 'a'.repeat(64),
    clientOrigin: 'https://example.com',
    paymentMode: 'disabled',
    mediaUploadsEnabled: false,
    backupEncryptionKey: 'a'.repeat(64),
    webauthnRpId: 'example.com',
    webauthnOrigins: ['http://example.com']
  });
  assert.ok(insecureWebauthnOrigin.some((error) => error.includes('WEBAUTHN_ORIGINS must list HTTPS')));
  assert.deepEqual(validateProductionConfig({ isProduction: false }), []);
  const unsupportedPaymentMode = validateProductionConfig({
    isProduction: true,
    authMode: 'invite_only',
    demoOtpMode: false,
    otpWebhookUrl: '',
    jwtSecret: 'c'.repeat(64),
    clientOrigin: 'https://example.com',
    paymentMode: 'razorpay',
    mediaUploadsEnabled: false,
    backupEncryptionKey: 'd'.repeat(64),
    webauthnRpId: 'example.com'
  });
  assert.ok(unsupportedPaymentMode.some((error) => error.includes('PAYMENT_MODE must be disabled')));
  const insecureBackupEndpoint = validateProductionConfig({
    isProduction: true,
    authMode: 'invite_only',
    demoOtpMode: false,
    otpWebhookUrl: '',
    jwtSecret: 'c'.repeat(64),
    clientOrigin: 'https://example.com',
    paymentMode: 'disabled',
    mediaUploadsEnabled: false,
    backupEncryptionKey: 'd'.repeat(64),
    backupS3Endpoint: 'http://backup.example.com',
    backupS3Bucket: 'backups',
    backupS3AccessKeyId: 'key',
    backupS3SecretAccessKey: 'secret',
    webauthnRpId: 'example.com'
  });
  assert.ok(insecureBackupEndpoint.some((error) => error.includes('BACKUP_S3_ENDPOINT must use HTTPS')));
});

test('Payment checkout is blocked when payments are disabled', async () => {
  const srv = await startTestServer();
  const originalMode = config.paymentMode;
  try {
    const login = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'rohan_rp' } });
    const token = login.data.token;
    const myChars = await api(srv.baseUrl, '/api/characters', { token });
    const charId = myChars.data.characters[0].id;

    config.paymentMode = 'disabled';
    const blocked = await api(srv.baseUrl, '/api/payments/checkout', {
      method: 'POST',
      token,
      body: { room_id: 1, purchase_type: 'cast_seat', seat_number: 2, character_id: charId, disclosure_accepted: true }
    });
    assert.equal(blocked.status, 503);
    config.paymentMode = 'razorpay';
    const unsupported = await api(srv.baseUrl, '/api/payments/checkout', {
      method: 'POST',
      token,
      body: { room_id: 1, purchase_type: 'spectator_pass', disclosure_accepted: true }
    });
    assert.equal(unsupported.status, 503);
    assert.equal(srv.db.prepare('SELECT COUNT(*) AS count FROM payments').get().count, 0);
  } finally {
    config.paymentMode = originalMode;
    await srv.close();
  }
});

test('OTP request fails closed when demo mode is off and no webhook is configured', async () => {
  const srv = await startTestServer();
  const originalDemo = config.demoOtpMode;
  const originalUrl = config.otpWebhookUrl;
  const originalTelegramToken = config.telegramBotToken;
  const originalResendKey = config.resendApiKey;
  try {
    config.demoOtpMode = false;
    config.otpWebhookUrl = '';
    config.telegramBotToken = '';
    config.resendApiKey = '';
    const response = await api(srv.baseUrl, '/api/auth/request-otp', {
      method: 'POST',
      body: { phone: '9876543210' }
    });
    assert.equal(response.status, 503);
  } finally {
    config.demoOtpMode = originalDemo;
    config.otpWebhookUrl = originalUrl;
    config.telegramBotToken = originalTelegramToken;
    config.resendApiKey = originalResendKey;
    await srv.close();
  }
});

test('OTP request delivers through the webhook and the delivered code verifies', async () => {
  const payloads = [];
  const receiver = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      payloads.push(JSON.parse(raw));
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
    });
  });
  await new Promise((resolve) => receiver.listen(0, '127.0.0.1', resolve));
  const receiverPort = receiver.address().port;

  const srv = await startTestServer();
  const originalDemo = config.demoOtpMode;
  const originalUrl = config.otpWebhookUrl;
  try {
    config.demoOtpMode = false;
    config.otpWebhookUrl = `http://127.0.0.1:${receiverPort}/send`;

    const phone = '9876543211';
    const request = await api(srv.baseUrl, '/api/auth/request-otp', {
      method: 'POST',
      body: { phone }
    });
    assert.equal(request.status, 200);
    assert.equal(request.data.demo_otp, undefined);
    assert.equal(payloads.length, 1);
    assert.equal(payloads[0].phone, phone);
    assert.match(payloads[0].code, /^\d{6}$/);

    const verify = await api(srv.baseUrl, '/api/auth/verify-otp', {
      method: 'POST',
      body: {
        phone,
        code: payloads[0].code,
        username: 'webhook_user',
        display_name: 'Webhook User',
        dob_declared: '1990-01-01',
        guidelines_accepted: true
      }
    });
    assert.equal(verify.status, 200);
    assert.ok(verify.data.token);

    // Public phone OTP must never create or sign in an Admin account
    const adminPhone = '9876543212';
    const adminReq = await api(srv.baseUrl, '/api/auth/request-otp', { method: 'POST', body: { phone: adminPhone } });
    assert.equal(adminReq.status, 200);
    const adminCode = payloads[payloads.length - 1].code;
    const adminVerify = await api(srv.baseUrl, '/api/auth/verify-otp', {
      method: 'POST',
      body: {
        phone: adminPhone,
        code: adminCode,
        username: 'fake_admin',
        display_name: 'Fake Admin',
        dob_declared: '1990-01-01',
        guidelines_accepted: true,
        role: 'admin'
      }
    });
    assert.equal(adminVerify.status, 403);
  } finally {
    config.demoOtpMode = originalDemo;
    config.otpWebhookUrl = originalUrl;
    await srv.close();
    await new Promise((resolve) => receiver.close(resolve));
  }
});

test('OTP request fails closed when the webhook rejects delivery', async () => {
  const payloads = [];
  const receiver = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      payloads.push(JSON.parse(raw));
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end('{"error":"provider down"}');
    });
  });
  await new Promise((resolve) => receiver.listen(0, '127.0.0.1', resolve));
  const receiverPort = receiver.address().port;

  const srv = await startTestServer();
  const originalDemo = config.demoOtpMode;
  const originalUrl = config.otpWebhookUrl;
  try {
    config.demoOtpMode = false;
    config.otpWebhookUrl = `http://127.0.0.1:${receiverPort}/send`;

    const phone = '9876543212';
    const request = await api(srv.baseUrl, '/api/auth/request-otp', {
      method: 'POST',
      body: { phone }
    });
    assert.equal(request.status, 502);
    assert.equal(payloads.length, 1);

    const verify = await api(srv.baseUrl, '/api/auth/verify-otp', {
      method: 'POST',
      body: { phone, code: payloads[0].code }
    });
    assert.equal(verify.status, 400);
  } finally {
    config.demoOtpMode = originalDemo;
    config.otpWebhookUrl = originalUrl;
    await srv.close();
    await new Promise((resolve) => receiver.close(resolve));
  }
});

test('Report submission rejects unknown/missing categories and accepts a known one', async () => {
  const srv = await startTestServer();
  try {
    const login = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'rohan_rp' } });
    const token = login.data.token;

    const unknown = await api(srv.baseUrl, '/api/reports', {
      method: 'POST',
      token,
      body: { reported_entity_type: 'room', reported_entity_id: 1, report_category: 'not_a_real_category' }
    });
    assert.equal(unknown.status, 400);

    const missing = await api(srv.baseUrl, '/api/reports', {
      method: 'POST',
      token,
      body: { reported_entity_type: 'room', reported_entity_id: 1, report_category: '' }
    });
    assert.equal(missing.status, 400);

    const valid = await api(srv.baseUrl, '/api/reports', {
      method: 'POST',
      token,
      body: { reported_entity_type: 'room', reported_entity_id: 1, report_category: 'other', description: 'Category validation check' }
    });
    assert.equal(valid.status, 201);
  } finally {
    await srv.close();
  }
});

test('Temporary suspension/mute stores an expiry and auto-lifts when it passes', async () => {
  const srv = await startTestServer();
  try {
    const userLogin = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'rohan_rp' } });
    const userToken = userLogin.data.token;
    const userId = userLogin.data.user.id;

    const adminLogin = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'admin_arya' } });
    const adminToken = adminLogin.data.token;

    const report = await api(srv.baseUrl, '/api/reports', {
      method: 'POST',
      token: userToken,
      body: { reported_entity_type: 'user', reported_entity_id: userId, report_category: 'harassment_or_bullying', description: 'expiry test' }
    });
    assert.equal(report.status, 201);
    const reportId = srv.db.prepare('SELECT id FROM reports ORDER BY id DESC LIMIT 1').get().id;

    const suspend = await api(srv.baseUrl, `/api/admin/reports/${reportId}/action`, {
      method: 'POST',
      token: adminToken,
      body: { action_type: 'temp_suspend', reason: 'Temporary cooldown', duration_hours: 1 }
    });
    assert.equal(suspend.status, 200);

    const suspendedRow = srv.db.prepare('SELECT account_status, account_status_until FROM users WHERE id = ?').get(userId);
    assert.equal(suspendedRow.account_status, 'suspended');
    assert.ok(suspendedRow.account_status_until, 'expected an expiry to be stored');

    const blocked = await api(srv.baseUrl, '/api/auth/me', { token: userToken });
    assert.equal(blocked.status, 403);

    srv.db.prepare("UPDATE users SET account_status_until = datetime('now', '-1 hour') WHERE id = ?").run(userId);
    const lifted = await api(srv.baseUrl, '/api/auth/me', { token: userToken });
    assert.equal(lifted.status, 200);
    assert.equal(lifted.data.user.account_status, 'active');

    const liftedRow = srv.db.prepare('SELECT account_status, account_status_until FROM users WHERE id = ?').get(userId);
    assert.equal(liftedRow.account_status, 'active');
    assert.equal(liftedRow.account_status_until, null);
  } finally {
    await srv.close();
  }
});

test('End-to-end Connecting Rooms API: auth, 6-seat room, masking + silent alert, media moderation, reporting & admin RBAC', async () => {
  const srv = await startTestServer();
  const prevPaymentMode = config.paymentMode;
  const prevMediaUploads = config.mediaUploadsEnabled;
  config.paymentMode = 'disabled';
  config.mediaUploadsEnabled = true;
  try {
    // 1. Login demo participant, master, admin
    const userLogin = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'rohan_rp' } });
    assert.equal(userLogin.status, 200);
    const userToken = userLogin.data.token;

    const masterLogin = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'master_meera' } });
    const masterToken = masterLogin.data.token;

    const adminLogin = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'admin_arya' } });
    const adminToken = adminLogin.data.token;

    // 2. Normal user blocked from admin endpoint (RBAC)
    const unauthAdmin = await api(srv.baseUrl, '/api/admin/reports', { token: userToken });
    assert.equal(unauthAdmin.status, 403);

    // 3. Enforce 1 Master = 1 Live Room at a time (Meera already owns seeded Room 1)
    const secondRoom = await api(srv.baseUrl, '/api/rooms', {
      method: 'POST',
      token: masterToken,
      body: { theme_id: 1, duration_minutes: 30 }
    });
    assert.equal(secondRoom.status, 409);

    // 4. Payment checkouts remain closed; use the free-seat path for the room workflow test.
    srv.db.prepare('UPDATE rooms SET cast_price_inr = 0 WHERE id = 1').run();
    const myChars = await api(srv.baseUrl, '/api/characters', { token: userToken });
    const charId = myChars.data.characters[0].id;

    const badPay = await api(srv.baseUrl, '/api/payments/checkout', {
      method: 'POST',
      token: userToken,
      body: { room_id: 1, purchase_type: 'cast_seat', seat_number: 2, character_id: charId, disclosure_accepted: false }
    });
    assert.equal(badPay.status, 503);

    const goodPay = await api(srv.baseUrl, '/api/payments/checkout', {
      method: 'POST',
      token: userToken,
      body: { room_id: 1, purchase_type: 'cast_seat', seat_number: 2, character_id: charId, disclosure_accepted: true }
    });
    assert.equal(goodPay.status, 503);
    assert.equal(srv.db.prepare('SELECT COUNT(*) AS count FROM payments').get().count, 0);

    const joinRes = await api(srv.baseUrl, '/api/rooms/1/join-cast', {
      method: 'POST',
      token: userToken,
      body: { seat_number: 2, character_id: charId }
    });
    assert.equal(joinRes.status, 202);
    const approveJoin = await api(srv.baseUrl, `/api/rooms/1/cast-requests/${userLogin.data.user.id}/approve`, {
      method: 'POST',
      token: masterToken,
      body: { approve: true }
    });
    assert.equal(approveJoin.status, 200);

    // Prevent duplicate cast seat by same account in same room
    const dupJoin = await api(srv.baseUrl, '/api/rooms/1/join-cast', {
      method: 'POST',
      token: userToken,
      body: { seat_number: 4, character_id: charId }
    });
    assert.equal(dupJoin.status, 409);

    // 5. Send 5 masked-word hits -> message delivers cleanly with masking, no popup/error, and triggers Silent Admin Alert!
    const msgRes = await api(srv.baseUrl, '/api/rooms/1/messages', {
      method: 'POST',
      token: userToken,
      body: { content: 'classic penis boobs sex dick loda' }
    });
    assert.equal(msgRes.status, 201);
    assert.equal(msgRes.data.message.content, 'classic p**s b**s s**x d**k l**a');

    // Public room GET does NOT expose original_content
    const roomGet = await api(srv.baseUrl, '/api/rooms/1', { token: userToken });
    const postedMsg = roomGet.data.messages.find((m) => m.id === msgRes.data.message.id);
    assert.equal(postedMsg.original_content, undefined);

    // Admin queue received the silent threshold alert
    const adminReports = await api(srv.baseUrl, '/api/admin/reports', { token: adminToken });
    const alertReport = adminReports.data.reports.find((r) => r.reported_entity_type === 'system_mask_alert');
    assert.ok(alertReport, 'Expected silent mask threshold alert in Admin Queue');
    const alertCount = adminReports.data.reports.filter((r) => r.reported_entity_type === 'system_mask_alert').length;

    const duplicateMsg = await api(srv.baseUrl, '/api/rooms/1/messages', {
      method: 'POST',
      token: userToken,
      body: { content: 'classic penis boobs sex dick loda' }
    });
    assert.equal(duplicateMsg.status, 201);

    const adminReports2 = await api(srv.baseUrl, '/api/admin/reports', { token: adminToken });
    const alertCount2 = adminReports2.data.reports.filter((r) => r.reported_entity_type === 'system_mask_alert').length;
    assert.equal(alertCount2, alertCount, 'Duplicate silent mask alert should be suppressed within the window');

    // Admin case review shows unmasked original_content for authorized moderation
    const caseDetail = await api(srv.baseUrl, `/api/admin/reports/${alertReport.id}`, { token: adminToken });
    const ctxMsg = caseDetail.data.surrounding_messages.find((m) => m.id === msgRes.data.message.id);
    assert.equal(ctxMsg.original_content, 'classic penis boobs sex dick loda');

    // 6. Media upload fail-closed when scanner unavailable
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    const formPending = new FormData();
    formPending.append('room_id', '1');
    formPending.append('file', new Blob([pngBytes], { type: 'image/png' }), 'scene.png');
    const pendingUpload = await api(srv.baseUrl, '/api/media/upload', {
      method: 'POST',
      token: masterToken,
      headers: { 'x-test-scanner-mode': 'unavailable' },
      body: formPending
    });
    assert.equal(pendingUpload.status, 201);
    assert.equal(pendingUpload.data.media.moderation_status, 'pending_review');
    const viewPending = await api(srv.baseUrl, `/api/media/${pendingUpload.data.media.id}/view`, { token: userToken });
    assert.equal(viewPending.status, 403);

    // Local heuristic holds upload fail-closed in pending_review until explicit Admin approval
    const formApprove = new FormData();
    formApprove.append('room_id', '1');
    formApprove.append('file', new Blob([pngBytes], { type: 'image/png' }), 'train_window.png');
    const approvedUpload = await api(srv.baseUrl, '/api/media/upload', {
      method: 'POST',
      token: masterToken,
      body: formApprove
    });
    assert.equal(approvedUpload.status, 201);
    assert.equal(approvedUpload.data.media.moderation_status, 'pending_review');

    const adminApproveMedia = await api(srv.baseUrl, `/api/admin/media/${approvedUpload.data.media.id}/decision`, {
      method: 'POST',
      token: adminToken,
      body: { approve: true, notes: 'Verified clean scenic train image' }
    });
    assert.equal(adminApproveMedia.status, 200);

    const viewAfterApprove = await api(srv.baseUrl, `/api/media/${approvedUpload.data.media.id}/view`, { token: userToken });
    assert.equal(viewAfterApprove.status, 200);

    const seriousRpt = await api(srv.baseUrl, '/api/reports', {
      method: 'POST',
      token: userToken,
      body: {
        reported_entity_type: 'media',
        reported_entity_id: approvedUpload.data.media.id,
        room_id: 1,
        report_category: 'nudity_or_sexual_content',
        description: 'Testing serious media protective hide'
      }
    });
    assert.equal(seriousRpt.status, 201);

    const viewAfterReport = await api(srv.baseUrl, `/api/media/${approvedUpload.data.media.id}/view`, { token: userToken });
    assert.equal(viewAfterReport.status, 403);

    // 7. Duplicate report prevented within 60s
    const dupRpt = await api(srv.baseUrl, '/api/reports', {
      method: 'POST',
      token: userToken,
      body: {
        reported_entity_type: 'media',
        reported_entity_id: approvedUpload.data.media.id,
        room_id: 1,
        report_category: 'nudity_or_sexual_content'
      }
    });
    assert.equal(dupRpt.status, 409);

    // 8. Admin action requires reason and writes audit log
    const noReasonAction = await api(srv.baseUrl, `/api/admin/reports/${seriousRpt.data.report.id}/action`, {
      method: 'POST',
      token: adminToken,
      body: { action_type: 'no_violation', reason: '' }
    });
    assert.equal(noReasonAction.status, 400);

    const validAction = await api(srv.baseUrl, `/api/admin/reports/${seriousRpt.data.report.id}/action`, {
      method: 'POST',
      token: adminToken,
      body: { action_type: 'no_violation', reason: 'Verified clean scenic train image.' }
    });
    assert.equal(validAction.status, 200);

    // Restored media becomes viewable again
    const viewRestored = await api(srv.baseUrl, `/api/media/${approvedUpload.data.media.id}/view`, { token: userToken });
    assert.equal(viewRestored.status, 200);

    // 9. Room extension is capped at 30 extra minutes, not at a single request
    const ext1 = await api(srv.baseUrl, '/api/rooms/1/extend', { method: 'POST', token: masterToken, body: { minutes: 10 } });
    assert.equal(ext1.status, 200);
    assert.equal(ext1.data.extension_minutes, 10);
    const ext2 = await api(srv.baseUrl, '/api/rooms/1/extend', { method: 'POST', token: masterToken, body: { minutes: 10 } });
    assert.equal(ext2.status, 200);
    assert.equal(ext2.data.extension_minutes, 20);
    const ext3 = await api(srv.baseUrl, '/api/rooms/1/extend', { method: 'POST', token: masterToken, body: { minutes: 10 } });
    assert.equal(ext3.status, 200);
    assert.equal(ext3.data.extension_minutes, 30);
    const ext4 = await api(srv.baseUrl, '/api/rooms/1/extend', { method: 'POST', token: masterToken, body: { minutes: 10 } });
    assert.equal(ext4.status, 400);
  } finally {
    config.paymentMode = prevPaymentMode;
    config.mediaUploadsEnabled = prevMediaUploads;
    await srv.close();
  }
});

test('Admin Console backend: bypass logins, complimentary room passes, room management, user role updates & audit logs', async () => {
  const srv = await startTestServer();
  const prevDemoOtpMode = config.demoOtpMode;
  try {
    const adminLogin = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'admin_arya' } });
    const adminToken = adminLogin.data.token;
    const rohanLogin = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'rohan_rp' } });
    const rohanToken = rohanLogin.data.token;
    const rohanId = rohanLogin.data.user.id;

    // 1. RBAC blocks non-admins from admin bypass/pass endpoints
    const nonAdminBypass = await api(srv.baseUrl, '/api/admin/bypass-tokens', {
      method: 'POST',
      token: rohanToken,
      body: { target_user_id: rohanId }
    });
    assert.equal(nonAdminBypass.status, 403);

    // 2. Admin creates a brand-new user + single-use bypass login token
    const createBypass = await api(srv.baseUrl, '/api/admin/bypass-tokens', {
      method: 'POST',
      token: adminToken,
      body: {
        create_user: {
          phone: '9876501234',
          username: 'vip_guest',
          display_name: 'VIP Guest',
          role: 'participant'
        },
        label: 'VIP Launch Tester',
        expires_in_hours: 24,
        max_uses: 1
      }
    });
    assert.equal(createBypass.status, 201);
    assert.ok(createBypass.data.raw_token.startsWith('rwbp_'));

    // Admin sign-in needs an Admin-owned code; a participant code is rejected without being consumed
    const adminMismatch = await api(srv.baseUrl, '/api/auth/bypass-login', {
      method: 'POST',
      body: { bypass_token: createBypass.data.raw_token, as_role: 'admin' }
    });
    assert.equal(adminMismatch.status, 403);

    // Bypass login must still work even when DEMO_OTP_MODE is false
    config.demoOtpMode = false;
    const redeemRes = await api(srv.baseUrl, '/api/auth/bypass-login', {
      method: 'POST',
      body: { bypass_token: createBypass.data.raw_token }
    });
    assert.equal(redeemRes.status, 200);
    assert.equal(redeemRes.data.user.username, 'vip_guest');
    const vipToken = redeemRes.data.token;

    // Single-use token rejects 2nd redemption
    const reuseRes = await api(srv.baseUrl, '/api/auth/bypass-login', {
      method: 'POST',
      body: { bypass_token: createBypass.data.raw_token }
    });
    assert.equal(reuseRes.status, 401);

    // Revocable multi-use bypass token
    const multiBypass = await api(srv.baseUrl, '/api/admin/bypass-tokens', {
      method: 'POST',
      token: adminToken,
      body: { target_user_id: rohanId, max_uses: 5, label: 'Multi test' }
    });
    assert.equal(multiBypass.status, 201);
    const revokeBp = await api(srv.baseUrl, `/api/admin/bypass-tokens/${multiBypass.data.token_record.id}/revoke`, {
      method: 'POST',
      token: adminToken
    });
    assert.equal(revokeBp.status, 200);
    const revokedRedeem = await api(srv.baseUrl, '/api/auth/bypass-login', {
      method: 'POST',
      body: { bypass_token: multiBypass.data.raw_token }
    });
    assert.equal(revokedRedeem.status, 401);

    // 3. Complimentary Room Pass unlocks paid spectator + cast seat without payment
    const vipChars = await api(srv.baseUrl, '/api/characters', { token: vipToken });
    const vipCharId = vipChars.data.characters[0].id;

    // Before pass: paid cast seat join returns 402 payment_required
    const joinBeforePass = await api(srv.baseUrl, '/api/rooms/2/join-cast', {
      method: 'POST',
      token: vipToken,
      body: { seat_number: 2, character_id: vipCharId }
    });
    assert.equal(joinBeforePass.status, 402);

    // Grant all_access pass on room 2
    const grantPass = await api(srv.baseUrl, '/api/admin/room-passes', {
      method: 'POST',
      token: adminToken,
      body: {
        user_id: redeemRes.data.user.id,
        room_id: 2,
        pass_type: 'all_access',
        note: 'VIP Complimentary Entry'
      }
    });
    assert.equal(grantPass.status, 201);

    const roomWithPass = await api(srv.baseUrl, '/api/rooms/2', { token: vipToken });
    assert.equal(roomWithPass.status, 200);
    assert.equal(roomWithPass.data.viewer_state.spectator.status, 'paid');
    assert.equal(roomWithPass.data.viewer_state.complimentary_pass.pass_type, 'all_access');

    // Join paid cast seat for free via pass: the Master still allows the entry.
    const kabirId = srv.db.prepare("SELECT id FROM users WHERE username = 'master_kabir'").get().id;
    const kabirBypass = await api(srv.baseUrl, '/api/admin/bypass-tokens', {
      method: 'POST',
      token: adminToken,
      body: { target_user_id: kabirId, max_uses: 1, label: 'Room 2 master approval' }
    });
    assert.equal(kabirBypass.status, 201);
    const kabirRedeem = await api(srv.baseUrl, '/api/auth/bypass-login', {
      method: 'POST',
      body: { bypass_token: kabirBypass.data.raw_token }
    });
    assert.equal(kabirRedeem.status, 200);
    const joinWithPass = await api(srv.baseUrl, '/api/rooms/2/join-cast', {
      method: 'POST',
      token: vipToken,
      body: { seat_number: 2, character_id: vipCharId }
    });
    assert.equal(joinWithPass.status, 202);
    const approveWithPass = await api(srv.baseUrl, `/api/rooms/2/cast-requests/${redeemRes.data.user.id}/approve`, {
      method: 'POST',
      token: kabirRedeem.data.token,
      body: { approve: true }
    });
    assert.equal(approveWithPass.status, 200);

    // 4. Admin Rooms management: update prices/access, vacate seat, close room
    const patchRoom = await api(srv.baseUrl, '/api/admin/rooms/2', {
      method: 'PATCH',
      token: adminToken,
      body: { cast_price_inr: 79, spectator_price_inr: 29, spectator_access: 'approval_only' }
    });
    assert.equal(patchRoom.status, 200);

    const vacateSeat = await api(srv.baseUrl, '/api/admin/rooms/2/seats/2/vacate', {
      method: 'POST',
      token: adminToken,
      body: { reason: 'Testing admin vacate' }
    });
    assert.equal(vacateSeat.status, 200);

    // Revoke pass -> unpaid cast join should revert to 402
    const revokePass = await api(srv.baseUrl, `/api/admin/room-passes/${grantPass.data.pass.id}/revoke`, {
      method: 'POST',
      token: adminToken
    });
    assert.equal(revokePass.status, 200);

    const joinAfterRevoke = await api(srv.baseUrl, '/api/rooms/2/join-cast', {
      method: 'POST',
      token: vipToken,
      body: { seat_number: 2, character_id: vipCharId }
    });
    assert.equal(joinAfterRevoke.status, 402);

    const closeRoom = await api(srv.baseUrl, '/api/admin/rooms/2/close', {
      method: 'POST',
      token: adminToken,
      body: { reason: 'End of QA session' }
    });
    assert.equal(closeRoom.status, 200);

    // 5. Role update + audit log verification
    const promoteRole = await api(srv.baseUrl, `/api/admin/users/${redeemRes.data.user.id}/role`, {
      method: 'POST',
      token: adminToken,
      body: { role: 'master', reason: 'Verified host' }
    });
    assert.equal(promoteRole.status, 200);

    const auditRes = await api(srv.baseUrl, '/api/admin/audit-logs', { token: adminToken });
    assert.equal(auditRes.status, 200);
    assert.ok(auditRes.data.logs.some((l) => l.event_type === 'bypass_token_created'));
    assert.ok(auditRes.data.logs.some((l) => l.event_type === 'room_pass_granted'));
    assert.ok(auditRes.data.logs.some((l) => l.event_type === 'room_closed'));
    assert.ok(auditRes.data.logs.some((l) => l.event_type === 'user_role'));
  } finally {
    config.demoOtpMode = prevDemoOtpMode;
    await srv.close();
  }
});

test('Option A PII privacy: standard user/profile/room APIs hide phone, DOB, PAN & bank fields while admin users retains review data', async () => {
  const srv = await startTestServer();
  try {
    const userLogin = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'rohan_rp' } });
    assert.equal(userLogin.status, 200);
    assert.equal(userLogin.data.user.phone, undefined);
    assert.equal(userLogin.data.user.dob_declared, undefined);
    assert.equal(userLogin.data.user.payout_pan_masked, undefined);
    assert.equal(userLogin.data.user.payout_bank_last4, undefined);

    const meRes = await api(srv.baseUrl, '/api/auth/me', { token: userLogin.data.token });
    assert.equal(meRes.status, 200);
    assert.equal(meRes.data.user.phone, undefined);
    assert.equal(meRes.data.user.dob_declared, undefined);

    const roomsPublic = await api(srv.baseUrl, '/api/rooms?status=live');
    assert.equal(roomsPublic.status, 200);
    assert.equal(roomsPublic.data.rooms[0].master.phone, undefined);

    const roomDetail = await api(srv.baseUrl, '/api/rooms/1', { token: userLogin.data.token });
    assert.equal(roomDetail.status, 200);
    assert.equal(roomDetail.data.room.master.phone, undefined);

    const adminLogin = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'admin_arya' } });
    const adminUsers = await api(srv.baseUrl, '/api/admin/users', { token: adminLogin.data.token });
    assert.equal(adminUsers.status, 200);
    assert.ok(adminUsers.data.users.some((u) => typeof u.phone === 'string' && u.phone.length === 10));
  } finally {
    await srv.close();
  }
});

test('Option A rate limiting: OTP, bypass-login, and room messages enforce 429 + Retry-After headers', async () => {
  const srv = await startTestServer();
  try {
    // 1. OTP request rate limit (max 4 per phone)
    for (let i = 0; i < 4; i++) {
      const r = await api(srv.baseUrl, '/api/auth/request-otp', { method: 'POST', body: { phone: '9111122223' } });
      assert.equal(r.status, 200);
    }
    const otpRes = await fetch(`${srv.baseUrl}/api/auth/request-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '9111122223' })
    });
    assert.equal(otpRes.status, 429);
    assert.ok(Number(otpRes.headers.get('retry-after')) >= 1);

    // 2. OTP verify rate limit (max 6 per phone)
    for (let i = 0; i < 6; i++) {
      const r = await api(srv.baseUrl, '/api/auth/verify-otp', { method: 'POST', body: { phone: '9222233334', code: '000000' } });
      assert.equal(r.status, 400);
    }
    const verRes = await fetch(`${srv.baseUrl}/api/auth/verify-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone: '9222233334', code: '000000' })
    });
    assert.equal(verRes.status, 429);
    assert.ok(Number(verRes.headers.get('retry-after')) >= 1);

    // 3. Bypass-login IP rate limit (max 15 per IP)
    for (let i = 0; i < 15; i++) {
      const r = await api(srv.baseUrl, '/api/auth/bypass-login', { method: 'POST', body: { bypass_token: 'rwbp_invalid_token_1234' } });
      assert.equal(r.status, 401);
    }
    const bpRes = await fetch(`${srv.baseUrl}/api/auth/bypass-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bypass_token: 'rwbp_invalid_token_1234' })
    });
    assert.equal(bpRes.status, 429);
    assert.ok(Number(bpRes.headers.get('retry-after')) >= 1);

    // 4. Room messages account rate limit (max 30 / min)
    const masterLogin = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'master_meera' } });
    const masterToken = masterLogin.data.token;
    for (let i = 0; i < 30; i++) {
      const r = await api(srv.baseUrl, '/api/rooms/1/messages', {
        method: 'POST',
        token: masterToken,
        body: { content: `Line ${i}` }
      });
      assert.equal(r.status, 201);
    }
    const msgLimitRes = await fetch(`${srv.baseUrl}/api/rooms/1/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${masterToken}` },
      body: JSON.stringify({ content: 'Overflow line' })
    });
    assert.equal(msgLimitRes.status, 429);
    assert.ok(Number(msgLimitRes.headers.get('retry-after')) >= 1);
  } finally {
    await srv.close();
  }
});

test('Option A closed-beta guardrails: payments, payouts & media uploads fail closed by default', async () => {
  const srv = await startTestServer();
  try {
    assert.equal(config.paymentMode, 'disabled');
    assert.equal(config.mediaUploadsEnabled, false);

    const masterLogin = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'master_kabir' } });
    const masterToken = masterLogin.data.token;
    const rohanLogin = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'rohan_rp' } });
    const rohanToken = rohanLogin.data.token;

    const payoutBlocked = await api(srv.baseUrl, '/api/payments/payout-request', { method: 'POST', token: masterToken });
    assert.equal(payoutBlocked.status, 503);

    // Unsupported modes cannot enable payments or payouts without a verified provider.
    const prevMode = config.paymentMode;
    config.paymentMode = 'sandbox';
    try {
      const payoutNoRealTransfer = await api(srv.baseUrl, '/api/payments/payout-request', { method: 'POST', token: masterToken });
      assert.equal(payoutNoRealTransfer.status, 400);
    } finally {
      config.paymentMode = prevMode;
    }

    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const form = new FormData();
    form.append('room_id', '2');
    form.append('file', new Blob([pngBytes], { type: 'image/png' }), 'test.png');
    const uploadBlocked = await api(srv.baseUrl, '/api/media/upload', { method: 'POST', token: masterToken, body: form });
    assert.equal(uploadBlocked.status, 403);

    const chars = await api(srv.baseUrl, '/api/characters', { token: rohanToken });
    const checkoutBlocked = await api(srv.baseUrl, '/api/payments/checkout', {
      method: 'POST',
      token: rohanToken,
      body: { room_id: 2, purchase_type: 'cast_seat', seat_number: 2, character_id: chars.data.characters[0].id, disclosure_accepted: true }
    });
    assert.equal(checkoutBlocked.status, 503);
  } finally {
    await srv.close();
  }
});

test('Option A room auto-expiry: ends elapsed rooms idempotently, broadcasts WS events, and rejects joins/spectators', async () => {
  const events = [];
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-expiry-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const db = getDb(dbPath);
  const { app } = createApp({
    db,
    broadcastToRoom: (roomId, eventType, payload) => events.push({ roomId, eventType, payload })
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // Backdate room 1 ends_at into the past
    db.prepare("UPDATE rooms SET ends_at = datetime('now', '-5 minutes') WHERE id = 1").run();

    const expired1 = expireElapsedRooms(db, (id, evt, p) => events.push({ roomId: id, eventType: evt, payload: p }));
    assert.deepEqual(expired1, [1]);
    assert.equal(events.filter((e) => e.eventType === 'room_ended').length, 1);

    // Second sweep must be idempotent (0 updates, 0 duplicate broadcasts)
    const countBefore = events.length;
    const expired2 = expireElapsedRooms(db, (id, evt, p) => events.push({ roomId: id, eventType: evt, payload: p }));
    assert.deepEqual(expired2, []);
    assert.equal(events.length, countBefore);

    const roomRow = db.prepare('SELECT status FROM rooms WHERE id = 1').get();
    assert.equal(roomRow.status, 'ended');

    const rohanLogin = await api(baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'rohan_rp' } });
    const rohanToken = rohanLogin.data.token;
    const masterLogin = await api(baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'master_meera' } });
    const adminLogin = await api(baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'admin_arya' } });
    const chars = await api(baseUrl, '/api/characters', { token: rohanToken });

    const joinExpired = await api(baseUrl, '/api/rooms/1/join-cast', {
      method: 'POST',
      token: rohanToken,
      body: { seat_number: 2, character_id: chars.data.characters[0].id }
    });
    assert.equal(joinExpired.status, 410);

    const spectateExpired = await api(baseUrl, '/api/rooms/1/spectate', {
      method: 'POST',
      token: rohanToken
    });
    assert.equal(spectateExpired.status, 410);

    const expiredMutations = [
      ['/api/rooms/1/ws-ticket', { method: 'POST', token: rohanToken }],
      ['/api/rooms/1/spectators/4/approve', { method: 'POST', token: masterLogin.data.token, body: { approve: true } }],
      ['/api/rooms/1/seats/2/ai-npc', { method: 'POST', token: masterLogin.data.token, body: { enable: true } }],
      ['/api/rooms/1/messages', { method: 'POST', token: masterLogin.data.token, body: { content: 'late message' } }],
      ['/api/rooms/1/polls', { method: 'POST', token: masterLogin.data.token, body: { question: 'Late poll', options: ['A', 'B'] } }],
      ['/api/rooms/1/polls/1/vote', { method: 'POST', token: rohanToken, body: { option_index: 0 } }],
      ['/api/rooms/1/scene', { method: 'POST', token: masterLogin.data.token, body: { mood: 'Late' } }],
      ['/api/rooms/1/extend', { method: 'POST', token: masterLogin.data.token, body: { minutes: 10 } }],
      ['/api/rooms/1/end', { method: 'POST', token: masterLogin.data.token, body: {} }],
      ['/api/rooms/1/moderation/mute', { method: 'POST', token: masterLogin.data.token, body: { user_id: 4 } }],
      ['/api/rooms/1/moderation/kick', { method: 'POST', token: masterLogin.data.token, body: { user_id: 4 } }],
      ['/api/admin/rooms/1', { method: 'PATCH', token: adminLogin.data.token, body: { title: 'Too late' } }],
      ['/api/admin/rooms/1/close', { method: 'POST', token: adminLogin.data.token, body: {} }],
      ['/api/admin/rooms/1/seats/2/vacate', { method: 'POST', token: adminLogin.data.token, body: {} }],
      ['/api/admin/room-passes', { method: 'POST', token: adminLogin.data.token, body: { user_id: 4, room_id: 1, pass_type: 'spectator_pass' } }]
    ];
    for (const [pathStr, options] of expiredMutations) {
      assert.equal((await api(baseUrl, pathStr, options)).status, 410, `${pathStr} should reject expired rooms`);
    }

    const previousPaymentMode = config.paymentMode;
    try {
      config.paymentMode = 'razorpay';
      const expiredCheckout = await api(baseUrl, '/api/payments/checkout', {
        method: 'POST',
        token: rohanToken,
        body: { room_id: 1, purchase_type: 'cast_seat', seat_number: 2, character_id: chars.data.characters[0].id, disclosure_accepted: true }
      });
      assert.equal(expiredCheckout.status, 503);
      assert.equal(db.prepare('SELECT COUNT(*) AS count FROM payments').get().count, 0);
    } finally {
      config.paymentMode = previousPaymentMode;
    }
  } finally {
    await new Promise((resClose) => server.close(resClose));
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Room creation and cast seating remain unique under concurrent requests', async () => {
  const srv = await startTestServer();
  try {
    const master = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'master_meera' } });
    srv.db.prepare("UPDATE rooms SET status = 'ended' WHERE id = 1").run();
    const createRoom = () => api(srv.baseUrl, '/api/rooms', {
      method: 'POST',
      token: master.data.token,
      body: { theme_id: 1, duration_minutes: 20, cast_price_inr: 0 }
    });
    const createResults = await Promise.all([createRoom(), createRoom()]);
    assert.deepEqual(createResults.map((result) => result.status).sort(), [201, 409]);
    const newRoom = createResults.find((result) => result.status === 201).data.room;
    assert.equal(srv.db.prepare("SELECT COUNT(*) AS count FROM rooms WHERE master_user_id = 2 AND status = 'live'").get().count, 1);
    assert.equal(srv.db.prepare('SELECT COUNT(*) AS count FROM room_seats WHERE room_id = ?').get(newRoom.id).count, 6);
    assert.throws(() => srv.db.prepare(`
      INSERT INTO room_seats (room_id, seat_number, role_name, role_avatar)
      VALUES (?, 7, 'Overflow', '/avatars/role-co-passenger.jpg')
    `).run(newRoom.id), /CHECK constraint failed/);

    const rohan = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'rohan_rp' } });
    const rohanChars = await api(srv.baseUrl, '/api/characters', { token: rohan.data.token });
    const charId = rohanChars.data.characters[0].id;
    const sameAccountJoins = await Promise.all([
      api(srv.baseUrl, `/api/rooms/${newRoom.id}/join-cast`, { method: 'POST', token: rohan.data.token, body: { seat_number: 2, character_id: charId } }),
      api(srv.baseUrl, `/api/rooms/${newRoom.id}/join-cast`, { method: 'POST', token: rohan.data.token, body: { seat_number: 3, character_id: charId } })
    ]);
    assert.deepEqual(sameAccountJoins.map((result) => result.status).sort(), [202, 409]);
    assert.equal(srv.db.prepare("SELECT COUNT(*) AS count FROM room_cast_requests WHERE room_id = ? AND user_id = 4 AND status = 'pending'").get(newRoom.id).count, 1);

    const kabir = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'master_kabir' } });
    const admin = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'admin_arya' } });
    const kabirId = srv.db.prepare("SELECT id FROM users WHERE username = 'master_kabir'").get().id;
    const adminId = srv.db.prepare("SELECT id FROM users WHERE username = 'admin_arya'").get().id;
    const kabirCharId = srv.db.prepare('SELECT id FROM characters WHERE user_id = ? ORDER BY id LIMIT 1').get(kabirId).id;
    const adminCharId = Number(srv.db.prepare(`
      INSERT INTO characters (user_id, name, avatar_url) VALUES (?, 'Admin Test Persona', '/avatars/admin-arya.jpg')
    `).run(adminId).lastInsertRowid);
    const sameSeatJoins = await Promise.all([
      api(srv.baseUrl, `/api/rooms/${newRoom.id}/join-cast`, { method: 'POST', token: kabir.data.token, body: { seat_number: 4, character_id: kabirCharId } }),
      api(srv.baseUrl, `/api/rooms/${newRoom.id}/join-cast`, { method: 'POST', token: admin.data.token, body: { seat_number: 4, character_id: adminCharId } })
    ]);
    assert.deepEqual(sameSeatJoins.map((result) => result.status).sort(), [202, 409]);
    assert.equal(srv.db.prepare("SELECT COUNT(*) AS count FROM room_cast_requests WHERE room_id = ? AND seat_number = 4 AND status = 'pending'").get(newRoom.id).count, 1);
    srv.db.prepare("UPDATE rooms SET status = 'ended' WHERE id = ?").run(newRoom.id);
    const duplicateRoles = await api(srv.baseUrl, '/api/rooms', {
      method: 'POST',
      token: master.data.token,
      body: { theme_id: 1, duration_minutes: 20, roles: ['Same', 'Same', 'Third', 'Fourth', 'Fifth'] }
    });
    assert.equal(duplicateRoles.status, 400);
    assert.equal(srv.db.prepare("SELECT COUNT(*) AS count FROM rooms WHERE master_user_id = 2 AND status = 'live'").get().count, 0);
  } finally {
    await srv.close();
  }
});

test('Story and episode language codes are stored, exposed and never inferred', async () => {
  const srv = await startTestServer();
  try {
    const themes = await api(srv.baseUrl, '/api/themes');
    assert.equal(themes.status, 200);
    const seeded = themes.data.themes.find((theme) => theme.slug === 'midnight-train');
    assert.ok(seeded, 'seeded theme should exist');
    assert.equal(seeded.language_code, 'hi');

    const master = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'master_meera' } });
    srv.db.prepare("UPDATE rooms SET status = 'ended' WHERE id = 1").run();

    const inherited = await api(srv.baseUrl, '/api/rooms', {
      method: 'POST',
      token: master.data.token,
      body: { theme_id: seeded.id, duration_minutes: 20 }
    });
    assert.equal(inherited.status, 201);
    assert.equal(inherited.data.room.language_code, 'hi');
    assert.equal(srv.db.prepare('SELECT language_code FROM rooms WHERE id = ?').get(inherited.data.room.id).language_code, 'hi');

    srv.db.prepare("UPDATE rooms SET status = 'ended' WHERE id = ?").run(inherited.data.room.id);
    const explicit = await api(srv.baseUrl, '/api/rooms', {
      method: 'POST',
      token: master.data.token,
      body: { theme_id: seeded.id, duration_minutes: 20, language_code: 'en' }
    });
    assert.equal(explicit.status, 201);
    assert.equal(explicit.data.room.language_code, 'en');
    assert.equal(srv.db.prepare('SELECT language_code FROM rooms WHERE id = ?').get(explicit.data.room.id).language_code, 'en');

    srv.db.prepare("UPDATE rooms SET status = 'ended' WHERE id = ?").run(explicit.data.room.id);
    const invalid = await api(srv.baseUrl, '/api/rooms', {
      method: 'POST',
      token: master.data.token,
      body: { theme_id: seeded.id, duration_minutes: 20, language_code: 'not a code' }
    });
    assert.equal(invalid.status, 400);

    srv.db.prepare('UPDATE themes SET language_code = NULL WHERE id = ?').run(seeded.id);
    const unknown = await api(srv.baseUrl, '/api/rooms', {
      method: 'POST',
      token: master.data.token,
      body: { theme_id: seeded.id, duration_minutes: 20 }
    });
    assert.equal(unknown.status, 201);
    assert.equal(unknown.data.room.language_code, null);
    assert.equal(unknown.data.room.theme.language_code, null);
  } finally {
    await srv.close();
  }
});

test('Room creation rolls back if inserting any seat fails', async () => {
  const srv = await startTestServer();
  try {
    const master = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'master_meera' } });
    srv.db.prepare("UPDATE rooms SET status = 'ended' WHERE id = 1").run();
    srv.db.exec(`
      CREATE TRIGGER reject_test_room_seat
      BEFORE INSERT ON room_seats
      WHEN NEW.role_name = 'Fail Role'
      BEGIN
        SELECT RAISE(ABORT, 'test seat insertion failure');
      END;
    `);
    const result = await api(srv.baseUrl, '/api/rooms', {
      method: 'POST',
      token: master.data.token,
      body: { theme_id: 1, duration_minutes: 20, roles: ['First', 'Fail Role', 'Third', 'Fourth', 'Fifth'] }
    });
    assert.equal(result.status, 400);
    assert.equal(srv.db.prepare("SELECT COUNT(*) AS count FROM rooms WHERE master_user_id = 2 AND status = 'live'").get().count, 0);
    assert.equal(srv.db.prepare('SELECT COUNT(*) AS count FROM room_seats WHERE room_id NOT IN (SELECT id FROM rooms)').get().count, 0);
  } finally {
    await srv.close();
  }
});

test('Suspensions and bans revoke active sockets, vacate participant seats, and close a Master room', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-revocation-'));
  const db = getDb(path.join(tmpDir, 'test.sqlite'));
  const hubRef = { broadcastToRoom: () => {}, disconnectUser: () => {} };
  const { app } = createApp({
    db,
    broadcastToRoom: (...args) => hubRef.broadcastToRoom(...args),
    disconnectUser: (userId) => hubRef.disconnectUser(userId)
  });
  const server = http.createServer(app);
  const hub = attachWsHub(server, db);
  Object.assign(hubRef, hub);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const wsBase = baseUrl.replace(/^http/, 'ws');

  const openSocket = async (token, userId) => {
    const ticket = await api(baseUrl, '/api/rooms/1/ws-ticket', { method: 'POST', token });
    assert.equal(ticket.status, 201);
    const ws = new WebSocket(
      `${wsBase}/ws?roomId=1`,
      ['rw-ticket', `rw-ticket.${ticket.data.ticket}`],
      { headers: { Origin: baseUrl } }
    );
    await new Promise((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });
    return ws;
  };

  try {
    const master = await api(baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'master_meera' } });
    const participant = await api(baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'rohan_rp' } });
    const admin = await api(baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'admin_arya' } });
    db.prepare('UPDATE rooms SET cast_price_inr = 0 WHERE id = 1').run();
    const participantChar = db.prepare('SELECT id FROM characters WHERE user_id = 4 ORDER BY id LIMIT 1').get().id;
    const joined = await api(baseUrl, '/api/rooms/1/join-cast', {
      method: 'POST',
      token: participant.data.token,
      body: { seat_number: 2, character_id: participantChar }
    });
    assert.equal(joined.status, 202);
    const approveJoined = await api(baseUrl, `/api/rooms/1/cast-requests/${participant.data.user.id}/approve`, {
      method: 'POST',
      token: master.data.token,
      body: { approve: true }
    });
    assert.equal(approveJoined.status, 200);

    const participantSocket = await openSocket(participant.data.token, 4);
    const participantClosed = new Promise((resolve) => participantSocket.once('close', (code) => resolve(code)));
    const banned = await api(baseUrl, '/api/admin/users/4/status', {
      method: 'POST',
      token: admin.data.token,
      body: { account_status: 'banned', reason: 'Safety review' }
    });
    assert.equal(banned.status, 200);
    assert.equal(await participantClosed, 1008);
    assert.equal(db.prepare('SELECT occupant_type FROM room_seats WHERE room_id = 1 AND seat_number = 2').get().occupant_type, 'empty');
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM room_seats WHERE room_id = 1 AND user_id = 4").get().count, 0);
    assert.equal(db.prepare('SELECT status FROM rooms WHERE id = 1').get().status, 'live');
    assert.equal((await api(baseUrl, '/api/auth/me', { token: participant.data.token })).status, 403);

    const reportId = Number(db.prepare(`
      INSERT INTO reports (report_number, reported_user_id, reported_entity_type, reported_entity_id, room_id, report_category, description)
      VALUES ('RPT-TEST-MASTER-SUSPEND', 2, 'user', 2, 1, 'harassment_or_bullying', 'test suspension')
    `).run().lastInsertRowid);
    const masterSocket = await openSocket(master.data.token, 2);
    const masterClosed = new Promise((resolve) => masterSocket.once('close', (code) => resolve(code)));
    const suspended = await api(baseUrl, `/api/admin/reports/${reportId}/action`, {
      method: 'POST',
      token: admin.data.token,
      body: { action_type: 'temp_suspend', reason: 'Repeated safety violations', duration_hours: 1 }
    });
    assert.equal(suspended.status, 200);
    assert.equal(await masterClosed, 1008);
    assert.equal(db.prepare('SELECT account_status FROM users WHERE id = 2').get().account_status, 'suspended');
    assert.equal(db.prepare('SELECT status FROM rooms WHERE id = 1').get().status, 'closed_by_admin');
  } finally {
    for (const ws of hub.wss.clients) ws.terminate();
    await new Promise((resolve) => server.close(resolve));
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Room WebSockets require one-use room-scoped tickets and reject invalid origins or subscriptions', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-ws-'));
  const db = getDb(path.join(tmpDir, 'test.sqlite'));
  const { app } = createApp({ db });
  const server = http.createServer(app);
  const hub = attachWsHub(server, db);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const wsBase = baseUrl.replace(/^http/, 'ws');

  const openSocket = (ticket, roomId = 1, origin = baseUrl) => {
    const ws = new WebSocket(
      `${wsBase}/ws?roomId=${roomId}`,
      ['rw-ticket', `rw-ticket.${ticket}`],
      { headers: { Origin: origin } }
    );
    return new Promise((resolve) => {
      ws.once('open', () => resolve({ ws, opened: true }));
      ws.once('error', () => resolve({ ws, opened: false }));
      ws.once('unexpected-response', () => resolve({ ws, opened: false }));
    });
  };

  try {
    const login = await api(baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'master_meera' } });
    const ticketResponse = await api(baseUrl, '/api/rooms/1/ws-ticket', { method: 'POST', token: login.data.token });
    assert.equal(ticketResponse.status, 201);
    assert.notEqual(ticketResponse.data.ticket, login.data.token);

    const first = await openSocket(ticketResponse.data.ticket);
    assert.equal(first.opened, true);
    first.ws.send(JSON.stringify({ type: 'subscribe_room', roomId: 1 }));
    first.ws.send(JSON.stringify({ type: 'subscribe_room', roomId: 2 }));
    const closeCode = await new Promise((resolve) => first.ws.once('close', (code) => resolve(code)));
    assert.equal(closeCode, 1008);

    const replay = await openSocket(ticketResponse.data.ticket);
    assert.equal(replay.opened, false);

    const wrongOriginTicket = await api(baseUrl, '/api/rooms/1/ws-ticket', { method: 'POST', token: login.data.token });
    assert.equal(wrongOriginTicket.status, 201);
    const wrongOrigin = await openSocket(wrongOriginTicket.data.ticket, 1, 'https://attacker.example');
    assert.equal(wrongOrigin.opened, false);

    const outsider = await api(baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'rohan_rp' } });
    const denied = await api(baseUrl, '/api/rooms/1/ws-ticket', { method: 'POST', token: outsider.data.token });
    assert.equal(denied.status, 403);
  } finally {
    for (const ws of hub.wss.clients) ws.terminate();
    await new Promise((resolve) => server.close(resolve));
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Live room REST and media content require membership, spectator approval, and an unexpired preview', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-preview-'));
  const previousApprovedDir = config.approvedMediaDir;
  config.approvedMediaDir = path.join(tmpDir, 'approved');
  fs.mkdirSync(config.approvedMediaDir, { recursive: true });
  const db = getDb(path.join(tmpDir, 'test.sqlite'));
  const { app } = createApp({ db });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const outsider = await api(baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'rohan_rp' } });
    const master = await api(baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'master_meera' } });
    const outsiderId = db.prepare("SELECT id FROM users WHERE username = 'rohan_rp'").get().id;
    const protectedMessageId = Number(db.prepare(`
      INSERT INTO room_messages (room_id, sender_user_id, sender_type, character_name_snapshot, character_avatar_snapshot, role_name_snapshot, masked_content, original_content)
      VALUES (1, 2, 'master', 'Meera', '/avatars/master-meera.jpg', 'Story Master', 'Protected story line', 'Protected story line')
    `).run().lastInsertRowid);
    fs.writeFileSync(path.join(config.approvedMediaDir, 'preview.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const mediaId = Number(db.prepare(`
      INSERT INTO media_items (room_id, uploader_user_id, media_type, original_filename, mime_type, size_bytes, temp_filename, approved_filename, moderation_status)
      VALUES (1, 2, 'image', 'preview.png', 'image/png', 4, 'missing-temp', 'preview.png', 'approved')
    `).run().lastInsertRowid);

    const publicRoom = await api(baseUrl, '/api/rooms/1');
    assert.equal(publicRoom.status, 200);
    assert.equal(publicRoom.data.room.code, 'RM-TRN01');
    assert.equal(publicRoom.data.messages.length, 0);
    assert.equal(publicRoom.data.polls.length, 0);
    assert.equal(publicRoom.data.approved_media.length, 0);
    const mediaBeforeJoin = await api(baseUrl, `/api/media/${mediaId}/view`);
    assert.equal(mediaBeforeJoin.status, 403);

    const preview = await api(baseUrl, '/api/rooms/1/spectate', { method: 'POST', token: outsider.data.token });
    assert.equal(preview.data.spectator.status, 'preview');
    const allowedRoom = await api(baseUrl, '/api/rooms/1', { token: outsider.data.token });
    assert.equal(allowedRoom.data.messages.some((message) => message.content === 'Protected story line'), true);
    assert.equal(allowedRoom.data.approved_media.length, 1);
    assert.equal((await api(baseUrl, `/api/media/${mediaId}/view`, { token: outsider.data.token })).status, 200);

    db.prepare("UPDATE rooms SET spectator_access = 'approval_only' WHERE id = 1").run();
    db.prepare('DELETE FROM room_spectators WHERE room_id = 1 AND user_id = ?').run(outsiderId);
    const pending = await api(baseUrl, '/api/rooms/1/spectate', { method: 'POST', token: outsider.data.token });
    assert.equal(pending.data.spectator.status, 'pending_approval');
    const pendingRoom = await api(baseUrl, '/api/rooms/1', { token: outsider.data.token });
    assert.equal(pendingRoom.data.messages.length, 0);
    assert.equal((await api(baseUrl, `/api/media/${mediaId}/view`, { token: outsider.data.token })).status, 403);
    assert.equal((await api(baseUrl, '/api/rooms/1/messages/translate', {
      method: 'POST',
      token: outsider.data.token,
      body: { message_ids: [protectedMessageId], target_language: 'en' }
    })).status, 403);

    await api(baseUrl, `/api/rooms/1/spectators/${outsiderId}/approve`, { method: 'POST', token: master.data.token, body: { approve: true } });
    const approvedRoom = await api(baseUrl, '/api/rooms/1', { token: outsider.data.token });
    assert.equal(approvedRoom.data.messages.length > 0, true);

    await api(baseUrl, `/api/rooms/1/spectators/${outsiderId}/approve`, { method: 'POST', token: master.data.token, body: { approve: false } });
    const kickedRoom = await api(baseUrl, '/api/rooms/1', { token: outsider.data.token });
    assert.equal(kickedRoom.data.messages.length, 0);
    assert.equal((await api(baseUrl, `/api/media/${mediaId}/view`, { token: outsider.data.token })).status, 403);
    assert.equal((await api(baseUrl, '/api/rooms/1/messages/translate', {
      method: 'POST',
      token: outsider.data.token,
      body: { message_ids: [protectedMessageId], target_language: 'en' }
    })).status, 403);

    db.prepare("UPDATE room_spectators SET status = 'preview', preview_started_at = datetime('now', '-301 seconds') WHERE room_id = 1 AND user_id = ?").run(outsiderId);
    const expiredRoom = await api(baseUrl, '/api/rooms/1', { token: outsider.data.token });
    assert.equal(expiredRoom.data.messages.length, 0);
    assert.equal((await api(baseUrl, `/api/media/${mediaId}/view`, { token: outsider.data.token })).status, 403);
    assert.equal((await api(baseUrl, '/api/rooms/1/messages/translate', {
      method: 'POST',
      token: outsider.data.token,
      body: { message_ids: [protectedMessageId], target_language: 'en' }
    })).status, 403);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    config.approvedMediaDir = previousApprovedDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Room translation requires authorized access and sends only visible masked message content', async () => {
  const srv = await startTestServer();
  const previousApiKey = config.googleTranslateApiKey;
  const originalFetch = globalThis.fetch;
  const providerRequests = [];
  const publicRequests = [];
  let providerFailure = false;
  globalThis.fetch = async (input, options) => {
    const url = new URL(input);
    if (url.hostname === 'clients5.google.com') {
      const params = new URLSearchParams(String(options.body || ''));
      const texts = params.getAll('q');
      publicRequests.push(texts);
      return new Response(JSON.stringify(texts.map((text) => [`public:${text}`, 'en'])), { status: 200 });
    }
    if (url.hostname === 'translation.googleapis.com') {
      const request = { url, body: JSON.parse(options.body) };
      providerRequests.push(request);
      if (providerFailure) return new Response('provider response includes sensitive details', { status: 500 });
      return new Response(JSON.stringify({
        data: { translations: request.body.q.map((text) => ({ translatedText: `translated:${text}` })) }
      }), { status: 200 });
    }
    return originalFetch(input, options);
  };

  try {
    const master = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'master_meera' } });
    const outsider = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'rohan_rp' } });
    const masterId = srv.db.prepare("SELECT id FROM users WHERE username = 'master_meera'").get().id;
    const outsiderId = srv.db.prepare("SELECT id FROM users WHERE username = 'rohan_rp'").get().id;
    const visibleId = Number(srv.db.prepare(`
      INSERT INTO room_messages (room_id, sender_user_id, sender_type, character_name_snapshot, character_avatar_snapshot, role_name_snapshot, masked_content, original_content)
      VALUES (1, ?, 'master', 'Meera', '/avatars/master-meera.jpg', 'Story Master', 'safe masked text', 'private unmasked secret')
    `).run(masterId).lastInsertRowid);
    const blockedId = Number(srv.db.prepare(`
      INSERT INTO room_messages (room_id, sender_user_id, sender_type, character_name_snapshot, character_avatar_snapshot, role_name_snapshot, masked_content, original_content)
      VALUES (1, ?, 'participant', 'Rohan', '/avatars/user-rohan.jpg', 'Cast', 'blocked text', 'blocked text')
    `).run(outsiderId).lastInsertRowid);
    const hiddenId = Number(srv.db.prepare(`
      INSERT INTO room_messages (room_id, sender_user_id, sender_type, character_name_snapshot, character_avatar_snapshot, role_name_snapshot, masked_content, original_content, is_hidden)
      VALUES (1, ?, 'master', 'Meera', '/avatars/master-meera.jpg', 'Story Master', 'hidden text', 'hidden text', 1)
    `).run(masterId).lastInsertRowid);
    const wrongRoomId = Number(srv.db.prepare(`
      INSERT INTO room_messages (room_id, sender_user_id, sender_type, character_name_snapshot, character_avatar_snapshot, role_name_snapshot, masked_content, original_content)
      VALUES (2, ?, 'master', 'Meera', '/avatars/master-meera.jpg', 'Story Master', 'other room text', 'other room text')
    `).run(masterId).lastInsertRowid);
    srv.db.prepare('INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES (?, ?)').run(masterId, outsiderId);

    const path = '/api/rooms/1/messages/translate';
    assert.equal((await api(srv.baseUrl, path, {
      method: 'POST',
      body: { message_ids: [visibleId], target_language: 'hi' }
    })).status, 401);
    assert.equal((await api(srv.baseUrl, path, {
      method: 'POST',
      token: outsider.data.token,
      body: { message_ids: [visibleId], target_language: 'hi' }
    })).status, 403);
    assert.equal((await api(srv.baseUrl, path, {
      method: 'POST',
      token: master.data.token,
      body: { message_ids: [], target_language: 'hi' }
    })).status, 400);
    assert.equal((await api(srv.baseUrl, path, {
      method: 'POST',
      token: master.data.token,
      body: { message_ids: [visibleId], target_language: 'zz' }
    })).status, 400);

    // Without a key the server uses the keyless public translator instead of failing.
    config.googleTranslateApiKey = '';
    const keyless = await api(srv.baseUrl, path, {
      method: 'POST',
      token: master.data.token,
      body: { message_ids: [visibleId], target_language: 'hi' }
    });
    assert.equal(keyless.status, 200);
    assert.deepEqual(keyless.data.translations, [{ message_id: visibleId, content: 'public:safe masked text' }]);
    assert.deepEqual(publicRequests, [['safe masked text']]);

    config.googleTranslateApiKey = 'translation-test-secret';
    const preview = await api(srv.baseUrl, '/api/rooms/1/spectate', {
      method: 'POST',
      token: outsider.data.token
    });
    assert.equal(preview.data.spectator.status, 'preview');
    const previewTranslation = await api(srv.baseUrl, path, {
      method: 'POST',
      token: outsider.data.token,
      body: { message_ids: [visibleId], target_language: 'hi' }
    });
    assert.equal(previewTranslation.status, 200);

    const success = await api(srv.baseUrl, path, {
      method: 'POST',
      token: master.data.token,
      body: {
        message_ids: [visibleId, blockedId, hiddenId, wrongRoomId],
        target_language: 'hi',
        messages: ['client-injected text must be ignored']
      }
    });
    assert.equal(success.status, 200);
    assert.deepEqual(success.data.translations, [{
      message_id: visibleId,
      content: 'translated:safe masked text'
    }]);
    assert.deepEqual(providerRequests.map((request) => request.body.q), [
      ['safe masked text'],
      ['safe masked text']
    ]);
    assert.equal(providerRequests[0].url.searchParams.has('key'), false);
    assert.equal(JSON.stringify(providerRequests[0].body).includes('private unmasked secret'), false);

    // A failing keyed provider falls back to the public translator, so a room
    // keeps its translations instead of showing an error.
    providerFailure = true;
    const failed = await api(srv.baseUrl, path, {
      method: 'POST',
      token: master.data.token,
      body: { message_ids: [visibleId], target_language: 'hi' }
    });
    assert.equal(failed.status, 200);
    assert.deepEqual(failed.data.translations, [{
      message_id: visibleId,
      content: 'public:safe masked text'
    }]);
    assert.deepEqual(publicRequests.at(-1), ['safe masked text']);
    assert.equal(JSON.stringify(failed.data).includes('translation-test-secret'), false);
    assert.equal(JSON.stringify(failed.data).includes('provider response includes'), false);
  } finally {
    globalThis.fetch = originalFetch;
    config.googleTranslateApiKey = previousApiKey;
    await srv.close();
  }
});

test('Media uploads reject SVG and mismatched file contents, return JSON errors, and clean stale orphan files', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-upload-security-'));
  const previousTempDir = config.tempUploadDir;
  const previousApprovedDir = config.approvedMediaDir;
  const previousUploadsEnabled = config.mediaUploadsEnabled;
  config.tempUploadDir = path.join(tmpDir, 'temp');
  config.approvedMediaDir = path.join(tmpDir, 'approved');
  config.mediaUploadsEnabled = true;
  fs.mkdirSync(config.tempUploadDir, { recursive: true });

  const db = getDb(path.join(tmpDir, 'test.sqlite'));
  fs.writeFileSync(path.join(config.tempUploadDir, 'orphan.tmp'), 'orphan');
  fs.utimesSync(path.join(config.tempUploadDir, 'orphan.tmp'), new Date(0), new Date(0));
  fs.writeFileSync(path.join(config.tempUploadDir, 'referenced.tmp'), 'referenced');
  fs.utimesSync(path.join(config.tempUploadDir, 'referenced.tmp'), new Date(0), new Date(0));
  fs.writeFileSync(path.join(config.tempUploadDir, 'old-pending.tmp'), 'old pending');
  fs.writeFileSync(path.join(config.tempUploadDir, 'hidden.tmp'), 'reported media');
  fs.writeFileSync(path.join(config.tempUploadDir, 'profile-avatar.tmp'), 'profile image');
  fs.mkdirSync(config.approvedMediaDir, { recursive: true });
  fs.writeFileSync(path.join(config.approvedMediaDir, 'existing-avatar.png'), 'approved avatar');
  fs.writeFileSync(path.join(config.approvedMediaDir, 'med_orphan.png'), 'orphan approved media');
  fs.writeFileSync(path.join(config.approvedMediaDir, 'med_referenced.png'), 'referenced approved media');
  fs.utimesSync(path.join(config.approvedMediaDir, 'med_orphan.png'), new Date(0), new Date(0));
  fs.utimesSync(path.join(config.approvedMediaDir, 'med_referenced.png'), new Date(0), new Date(0));
  const oldCreatedAt = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
  db.prepare(`
    INSERT INTO media_items (room_id, uploader_user_id, media_type, original_filename, mime_type, size_bytes, temp_filename)
    VALUES (1, 2, 'image', 'pending.png', 'image/png', 10, 'referenced.tmp')
  `).run();
  db.prepare(`
    INSERT INTO media_items (room_id, uploader_user_id, media_type, original_filename, mime_type, size_bytes, temp_filename, created_at)
    VALUES (1, 2, 'image', 'expired.png', 'image/png', 10, 'old-pending.tmp', ?)
  `).run(oldCreatedAt);
  db.prepare(`
    INSERT INTO media_items (room_id, uploader_user_id, media_type, original_filename, mime_type, size_bytes, temp_filename, moderation_status, created_at)
    VALUES (1, 2, 'image', 'reported.png', 'image/png', 10, 'hidden.tmp', 'hidden_by_report', ?)
  `).run(oldCreatedAt);
  db.prepare(`
    INSERT INTO media_items (room_id, uploader_user_id, media_type, original_filename, mime_type, size_bytes, temp_filename, approved_filename, moderation_status)
    VALUES (1, 2, 'image', 'approved.png', 'image/png', 10, 'approved.tmp', 'med_referenced.png', 'approved')
  `).run();
  db.prepare(`
    INSERT INTO profile_avatar_requests (user_id, original_filename, mime_type, size_bytes, temp_filename, created_at)
    VALUES (2, 'profile.png', 'image/png', 10, 'profile-avatar.tmp', ?)
  `).run(oldCreatedAt);
  db.prepare(`
    INSERT INTO profile_avatar_requests (user_id, original_filename, mime_type, size_bytes, temp_filename, approved_filename, status)
    VALUES (2, 'existing.png', 'image/png', 10, 'existing-avatar.tmp', 'existing-avatar.png', 'approved')
  `).run();
  const { app } = createApp({ db });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    assert.equal(fs.existsSync(path.join(config.tempUploadDir, 'orphan.tmp')), false);
    assert.equal(fs.existsSync(path.join(config.tempUploadDir, 'referenced.tmp')), true);
    assert.equal(fs.existsSync(path.join(config.tempUploadDir, 'old-pending.tmp')), false);
    assert.equal(db.prepare("SELECT moderation_status FROM media_items WHERE temp_filename = 'old-pending.tmp'").get().moderation_status, 'rejected');
    assert.equal(fs.existsSync(path.join(config.tempUploadDir, 'hidden.tmp')), true);
    assert.equal(fs.existsSync(path.join(config.tempUploadDir, 'profile-avatar.tmp')), false);
    assert.equal(db.prepare("SELECT status FROM profile_avatar_requests WHERE temp_filename = 'profile-avatar.tmp'").get().status, 'rejected');
    assert.equal(fs.readFileSync(path.join(config.approvedMediaDir, 'existing-avatar.png'), 'utf8'), 'approved avatar');
    assert.equal(fs.existsSync(path.join(config.approvedMediaDir, 'med_orphan.png')), false);
    assert.equal(fs.existsSync(path.join(config.approvedMediaDir, 'med_referenced.png')), true);
    const login = await api(baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'master_meera' } });

    const svgForm = new FormData();
    svgForm.append('room_id', '1');
    svgForm.append('file', new Blob(['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'], { type: 'image/svg+xml' }), 'unsafe.svg');
    const svgUpload = await api(baseUrl, '/api/media/upload', { method: 'POST', token: login.data.token, body: svgForm });
    assert.equal(svgUpload.status, 415);
    assert.match(svgUpload.data.error, /SVG/);

    const mismatchForm = new FormData();
    mismatchForm.append('room_id', '1');
    mismatchForm.append('file', new Blob(['<svg><script>alert(1)</script></svg>'], { type: 'image/png' }), 'mismatch.png');
    const mismatchUpload = await api(baseUrl, '/api/media/upload', { method: 'POST', token: login.data.token, body: mismatchForm });
    assert.equal(mismatchUpload.status, 415);

    const invalidMimeForm = new FormData();
    invalidMimeForm.append('room_id', '1');
    invalidMimeForm.append('file', new Blob(['not an image'], { type: 'text/plain' }), 'not-image.txt');
    const invalidMime = await api(baseUrl, '/api/media/upload', { method: 'POST', token: login.data.token, body: invalidMimeForm });
    assert.equal(invalidMime.status, 400);
    assert.equal(typeof invalidMime.data.error, 'string');

    const ftypOnly = Buffer.alloc(12);
    ftypOnly.writeUInt32BE(12, 0);
    ftypOnly.write('ftyp', 4, 'ascii');
    const malformedMp4Form = new FormData();
    malformedMp4Form.append('room_id', '1');
    malformedMp4Form.append('file', new Blob([ftypOnly], { type: 'video/mp4' }), 'fake.mp4');
    const malformedMp4 = await api(baseUrl, '/api/media/upload', { method: 'POST', token: login.data.token, body: malformedMp4Form });
    assert.equal(malformedMp4.status, 415);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM media_items WHERE original_filename = 'unsafe.svg'").get().count, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
    config.tempUploadDir = previousTempDir;
    config.approvedMediaDir = previousApprovedDir;
    config.mediaUploadsEnabled = previousUploadsEnabled;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Local SQLite backups are encrypted, migrate legacy plaintext safely, enforce retention, and restore data', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-backup-'));
  const dbPath = path.join(tmpDir, 'source.sqlite');
  const backupDir = path.join(tmpDir, 'backups');
  const backupKey = 'c'.repeat(64);
  const privateTempPrefix = 'roleplay-worlds-backup-';
  const tempDirsBefore = new Set(fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith(privateTempPrefix)));
  const db = getDb(dbPath);
  db.prepare("INSERT INTO notifications (user_id, kind, title, body) VALUES (1, 'test', 'Recovery Check', 'Snapshot payload')").run();
  db.close();
  fs.mkdirSync(backupDir, { recursive: true });
  const legacyPath = path.join(backupDir, 'roleplay-20261203-235300-000.sqlite');
  fs.copyFileSync(dbPath, legacyPath);
  const crashedTempDir = fs.mkdtempSync(path.join(os.tmpdir(), `${privateTempPrefix}crash-test-`));
  fs.chmodSync(crashedTempDir, 0o700);
  fs.writeFileSync(path.join(crashedTempDir, '.rw-private-temp'), '');
  fs.writeFileSync(path.join(crashedTempDir, 'snapshot.sqlite'), 'sensitive snapshot');
  const staleDate = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
  fs.utimesSync(crashedTempDir, staleDate, staleDate);

  try {
    assert.throws(() => runSqliteBackup({ dbPath, backupDir, keep: 2 }), /BACKUP_ENCRYPTION_KEY/);
    const b1 = runSqliteBackup({ dbPath, backupDir, keep: 2, encryptionKey: backupKey });
    assert.equal(fs.existsSync(crashedTempDir), false);
    assert.deepEqual(
      new Set(fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith(privateTempPrefix))),
      tempDirsBefore
    );
    assert.ok(b1.backupPath.endsWith('.sqlite.enc'));
    assert.equal(fs.existsSync(legacyPath), false);
    assert.equal(fs.existsSync(`${legacyPath}.enc`), true);
    await new Promise((r) => setTimeout(r, 20));
    const b2 = runSqliteBackup({ dbPath, backupDir, keep: 2, encryptionKey: backupKey });
    await new Promise((r) => setTimeout(r, 20));
    const b3 = runSqliteBackup({ dbPath, backupDir, keep: 2, encryptionKey: backupKey });

    assert.throws(() => verifySqliteBackup(b3.backupPath));
    assert.doesNotThrow(() => decryptBackupBuffer(fs.readFileSync(b3.backupPath), backupKey));
    assert.equal(b3.totalCount, 2);
    assert.equal(b3.pruned.length, 1);
    assert.equal(fs.readdirSync(backupDir).some((name) => name.includes('.snapshot-')), false);
    assert.ok(fs.existsSync(b2.backupPath));
    assert.ok(!fs.existsSync(b1.backupPath));

    // Recover from newest snapshot and verify row
    const recoveredPath = path.join(tmpDir, 'recovered.sqlite');
    restoreEncryptedBufferToPath({
      encryptedBuffer: fs.readFileSync(b3.backupPath),
      hexKey: backupKey,
      targetDbPath: recoveredPath
    });
    const recDb = getDb(recoveredPath);
    const note = recDb.prepare("SELECT body FROM notifications WHERE title = 'Recovery Check'").get();
    assert.equal(note.body, 'Snapshot payload');
    recDb.close();

    const plaintextTargetPath = path.join(tmpDir, 'plaintext-restored.sqlite');
    const targetDb = getDb(plaintextTargetPath);
    targetDb.prepare("INSERT INTO notifications (user_id, kind, title, body) VALUES (1, 'test', 'Prior target', 'Keep only if restore fails')").run();
    targetDb.close();
    const plainRestore = restoreSqliteBackupToPath({ sourceDbPath: dbPath, targetDbPath: plaintextTargetPath });
    assert.equal(verifySqliteBackup(plaintextTargetPath), true);
    assert.equal(plainRestore.restoredBytes, fs.statSync(dbPath).size);
    const invalidRestorePath = path.join(tmpDir, 'invalid-restore.sqlite');
    fs.writeFileSync(invalidRestorePath, 'not a sqlite database');
    assert.throws(() => restoreSqliteBackupToPath({
      sourceDbPath: invalidRestorePath,
      targetDbPath: plaintextTargetPath
    }));
    const verifiedPlainTarget = getDb(plaintextTargetPath);
    assert.equal(verifiedPlainTarget.prepare("SELECT COUNT(*) AS count FROM notifications WHERE title = 'Recovery Check'").get().count, 1);
    assert.equal(verifiedPlainTarget.prepare("SELECT COUNT(*) AS count FROM notifications WHERE title = 'Prior target'").get().count, 0);
    verifiedPlainTarget.close();
    assert.equal(fs.readdirSync(tmpDir).some((name) => name.startsWith('.rw-restore-')), false);

    const invalidLegacyPath = path.join(backupDir, 'roleplay-20260101-000000-001.sqlite');
    fs.writeFileSync(invalidLegacyPath, 'invalid legacy snapshot');
    const tempDirsBeforeFailure = new Set(fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith(privateTempPrefix)));
    await new Promise((r) => setTimeout(r, 10));
    assert.throws(() => runSqliteBackup({ dbPath, backupDir, keep: 2, encryptionKey: backupKey }));
    assert.equal(fs.existsSync(invalidLegacyPath), true);
    assert.deepEqual(
      new Set(fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith(privateTempPrefix))),
      tempDirsBeforeFailure
    );
    assert.equal(fs.readdirSync(backupDir).some((name) => name.includes('.pending-')), false);
  } finally {
    if (fs.existsSync(crashedTempDir)) fs.rmSync(crashedTempDir, { recursive: true, force: true });
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Reverse-proxy trust: ignores spoofed X-Forwarded-For when trustProxy=false, and isolates client IPs when trustProxy=1', async () => {
  const prevTrust = config.trustProxy;
  try {
    // 1. With trustProxy=false, spoofed X-Forwarded-For headers must NOT bypass IP limit
    config.trustProxy = false;
    const directSrv = await startTestServer();
    try {
      for (let i = 0; i < 15; i++) {
        const res = await api(directSrv.baseUrl, '/api/auth/bypass-login', {
          method: 'POST',
          headers: { 'X-Forwarded-For': `198.51.100.${i + 1}` },
          body: { bypass_token: 'rwbp_spoof_check_1234' }
        });
        assert.equal(res.status, 401);
      }
      const blockedSpoof = await api(directSrv.baseUrl, '/api/auth/bypass-login', {
        method: 'POST',
        headers: { 'X-Forwarded-For': '198.51.100.99' },
        body: { bypass_token: 'rwbp_spoof_check_1234' }
      });
      assert.equal(blockedSpoof.status, 429);
    } finally {
      await directSrv.close();
    }

    // 2. With trustProxy=1, forwarded client IPs behind a proxy are isolated cleanly
    config.trustProxy = 1;
    const proxiedSrv = await startTestServer();
    try {
      for (let i = 0; i < 15; i++) {
        const res = await api(proxiedSrv.baseUrl, '/api/auth/bypass-login', {
          method: 'POST',
          headers: { 'X-Forwarded-For': '203.0.113.10' },
          body: { bypass_token: 'rwbp_proxy_check_1234' }
        });
        assert.equal(res.status, 401);
      }
      const client1Blocked = await api(proxiedSrv.baseUrl, '/api/auth/bypass-login', {
        method: 'POST',
        headers: { 'X-Forwarded-For': '203.0.113.10' },
        body: { bypass_token: 'rwbp_proxy_check_1234' }
      });
      assert.equal(client1Blocked.status, 429);

      const client2Allowed = await api(proxiedSrv.baseUrl, '/api/auth/bypass-login', {
        method: 'POST',
        headers: { 'X-Forwarded-For': '203.0.113.11' },
        body: { bypass_token: 'rwbp_proxy_check_1234' }
      });
      assert.equal(client2Allowed.status, 401);
    } finally {
      await proxiedSrv.close();
    }
  } finally {
    config.trustProxy = prevTrust;
  }
});

test('INVITE_ONLY production config validation permits webhook-free invite mode and rejects incomplete R2 encryption settings', () => {
  const validInviteOnly = validateProductionConfig({
    isProduction: true,
    authMode: 'invite_only',
    demoOtpMode: false,
    otpWebhookUrl: '',
    jwtSecret: 'b'.repeat(64),
    clientOrigin: 'https://beta.roleplayworlds.in',
    paymentMode: 'disabled',
    mediaUploadsEnabled: false,
    mediaScannerMode: 'local_heuristic',
    backupEncryptionKey: 'b'.repeat(64),
    webauthnRpId: 'beta.roleplayworlds.in'
  });
  assert.deepEqual(validInviteOnly, []);

  const missingBackupKey = validateProductionConfig({
    isProduction: true,
    authMode: 'invite_only',
    demoOtpMode: false,
    otpWebhookUrl: '',
    jwtSecret: 'b'.repeat(64),
    clientOrigin: 'https://beta.roleplayworlds.in',
    paymentMode: 'disabled',
    mediaUploadsEnabled: false,
    mediaScannerMode: 'local_heuristic',
    backupS3Endpoint: 'https://acct.r2.cloudflarestorage.com',
    backupS3Bucket: 'rw-backups',
    backupS3AccessKeyId: 'ak',
    backupS3SecretAccessKey: 'sk',
    backupEncryptionKey: '',
    webauthnRpId: 'beta.roleplayworlds.in'
  });
  assert.ok(missingBackupKey.some((e) => e.includes('BACKUP_ENCRYPTION_KEY')));
});

test('INVITE_ONLY mode blocks public OTP & demo login while allowing initial Admin CLI bootstrap and Admin-minted invites', async () => {
  const srv = await startTestServer();
  const prevAuthMode = config.authMode;
  const prevDemo = config.demoOtpMode;
  try {
    config.authMode = 'invite_only';
    config.demoOtpMode = false;

    const health = await api(srv.baseUrl, '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.auth_mode, 'invite_only');
    assert.equal(health.data.invite_only, true);

    const otpReq = await api(srv.baseUrl, '/api/auth/request-otp', { method: 'POST', body: { phone: '9876543210' } });
    assert.equal(otpReq.status, 403);

    const otpVer = await api(srv.baseUrl, '/api/auth/verify-otp', { method: 'POST', body: { phone: '9876543210', code: '123456' } });
    assert.equal(otpVer.status, 403);

    const demoAttempt = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'admin_arya' } });
    assert.equal(demoAttempt.status, 404);

    // Bootstrap initial admin via CLI helper and redeem single-use link
    const boot = provisionInitialAdminInvite(srv.db, { username: 'owner_arya', phone: '9988776655', displayName: 'Owner Arya' });
    assert.ok(boot.rawToken.startsWith('rwbp_'));

    const adminRedeem = await api(srv.baseUrl, '/api/auth/bypass-login', { method: 'POST', body: { bypass_token: boot.rawToken } });
    assert.equal(adminRedeem.status, 200);
    assert.equal(adminRedeem.data.user.role, 'admin');
    const adminToken = adminRedeem.data.token;

    // Bootstrap link is single-use
    const adminReuse = await api(srv.baseUrl, '/api/auth/bypass-login', { method: 'POST', body: { bypass_token: boot.rawToken } });
    assert.equal(adminReuse.status, 401);

    // Admin mints invite for participant
    const userInvite = await api(srv.baseUrl, '/api/admin/bypass-tokens', {
      method: 'POST',
      token: adminToken,
      body: { username: 'rohan_rp', max_uses: 1, expires_in_hours: 24, label: 'Invite Beta #1' }
    });
    assert.equal(userInvite.status, 201);

    const userRedeem = await api(srv.baseUrl, '/api/auth/bypass-login', {
      method: 'POST',
      body: { bypass_token: userInvite.data.raw_token }
    });
    assert.equal(userRedeem.status, 200);
    assert.equal(userRedeem.data.user.username, 'rohan_rp');

    // Non-admin cannot mint bypass invites
    const unauthMint = await api(srv.baseUrl, '/api/admin/bypass-tokens', {
      method: 'POST',
      token: userRedeem.data.token,
      body: { username: 'master_meera' }
    });
    assert.equal(unauthMint.status, 403);
  } finally {
    config.authMode = prevAuthMode;
    config.demoOtpMode = prevDemo;
    await srv.close();
  }
});

test('Off-site encrypted backup: AES-256-GCM tamper detection + S3 SigV4 upload, download, decrypt & SQLite restore', async () => {
  const encKey = crypto.randomBytes(32).toString('hex');
  const samplePlain = Buffer.from('SQLite format 3 test buffer');
  const encrypted = encryptBackupBuffer(samplePlain, encKey);
  assert.ok(!encrypted.includes(samplePlain));
  assert.deepEqual(decryptBackupBuffer(encrypted, encKey), samplePlain);

  // Tampering any ciphertext byte must fail GCM authentication
  const tampered = Buffer.from(encrypted);
  tampered[tampered.length - 1] ^= 0xff;
  assert.throws(() => decryptBackupBuffer(tampered, encKey));

  // Mock S3 / R2 HTTP object bucket storing uploaded bytes in memory
  const bucketObjects = new Map();
  const seenAuthHeaders = [];
  const mockS3 = http.createServer((req, res) => {
    seenAuthHeaders.push(req.headers.authorization || '');
    const key = req.url;
    if (req.method === 'PUT') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        bucketObjects.set(key, Buffer.concat(chunks));
        res.writeHead(200);
        res.end();
      });
      return;
    }
    if (req.method === 'GET') {
      const obj = bucketObjects.get(key);
      if (!obj) {
        res.writeHead(404);
        res.end('NotFound');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.end(obj);
      return;
    }
    res.writeHead(405);
    res.end();
  });
  await new Promise((r) => mockS3.listen(0, '127.0.0.1', r));
  const s3Port = mockS3.address().port;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-r2-'));
  const dbPath = path.join(tmpDir, 'src.sqlite');
  const backupDir = path.join(tmpDir, 'backups');
  const restoredPath = path.join(tmpDir, 'restored.sqlite');

  try {
    const db = getDb(dbPath);
    db.prepare("INSERT INTO notifications (user_id, kind, title, body) VALUES (1, 'r2', 'Offsite Check', 'Encrypted R2 OK')").run();
    db.close();

    const snap = runSqliteBackup({ dbPath, backupDir, keep: 2, encryptionKey: encKey });
    const s3Cfg = {
      backupS3Endpoint: `http://127.0.0.1:${s3Port}`,
      allowTestHooks: true,
      backupS3Bucket: 'rw-beta-backups',
      backupS3AccessKeyId: 'AKIA_TEST_KEY',
      backupS3SecretAccessKey: 'SECRET_TEST_KEY',
      backupS3Region: 'auto',
      backupEncryptionKey: encKey
    };

    await assert.rejects(
      uploadEncryptedBackupToOffsite({
        snapshotPath: snap.backupPath,
        cfg: { ...s3Cfg, backupS3Endpoint: 'http://backup.example.com' }
      }),
      /must use HTTPS/
    );
    const up = await uploadEncryptedBackupToOffsite({ snapshotPath: snap.backupPath, cfg: s3Cfg });
    assert.equal(up.uploaded, true);
    assert.ok(seenAuthHeaders[0].startsWith('AWS4-HMAC-SHA256 '));

    // Stored object in bucket is encrypted (does NOT start with 'SQLite format 3')
    const rawStored = bucketObjects.get(`/rw-beta-backups/${up.objectKey}`);
    assert.ok(rawStored.subarray(0, 7).equals(Buffer.from('RWENC01', 'ascii')));

    const down = await downloadAndRestoreOffsiteBackup({
      objectKey: up.objectKey,
      cfg: s3Cfg,
      targetDbPath: restoredPath
    });
    assert.equal(down.ok, true);
    assert.equal(verifySqliteBackup(restoredPath), true);

    const restoredDb = getDb(restoredPath);
    const row = restoredDb.prepare("SELECT body FROM notifications WHERE title = 'Offsite Check'").get();
    assert.equal(row.body, 'Encrypted R2 OK');
    restoredDb.close();
  } finally {
    await new Promise((r) => mockS3.close(r));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('User & Master profile photo upload: Admin approval updates profile ONLY and never group chat', async () => {
  const srv = await startTestServer();
  try {
    const rohanLogin = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'rohan_rp' } });
    const rohanToken = rohanLogin.data.token;
    const rohanOrigAvatar = rohanLogin.data.user.avatar_url;

    const masterLogin = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'master_meera' } });
    const masterToken = masterLogin.data.token;

    const adminLogin = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'admin_arya' } });
    const adminToken = adminLogin.data.token;

    // 1. SVG/XSS file must be rejected with 400
    const badForm = new FormData();
    badForm.append('file', new Blob(['<svg onload=alert(1)></svg>'], { type: 'image/svg+xml' }), 'evil.svg');
    const badRes = await api(srv.baseUrl, '/api/auth/profile-image', { method: 'POST', token: rohanToken, body: badForm });
    assert.equal(badRes.status, 400);

    // 2. Direct PATCH /api/auth/profile cannot bypass moderation to alter avatar_url
    const bypassAttempt = await api(srv.baseUrl, '/api/auth/profile', {
      method: 'PATCH',
      token: rohanToken,
      body: { display_name: 'Rohan Updated', avatar_url: 'https://evil.example/x.jpg' }
    });
    assert.equal(bypassAttempt.status, 200);
    assert.equal(bypassAttempt.data.user.avatar_url, rohanOrigAvatar);

    // 3. Valid PNG upload by Participant (rohan_rp) stays pending and does NOT change profile yet
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    const rohanForm = new FormData();
    rohanForm.append('file', new Blob([pngBytes], { type: 'image/png' }), 'rohan-dp.png');
    const upRohan = await api(srv.baseUrl, '/api/auth/profile-image', { method: 'POST', token: rohanToken, body: rohanForm });
    assert.equal(upRohan.status, 201);
    assert.equal(upRohan.data.request.status, 'pending');

    const pendingFile = await fetch(`${srv.baseUrl}/api/auth/profile-image/${upRohan.data.request.id}/file`);
    assert.equal(pendingFile.status, 403);

    // Non-admin cannot view admin queue or approve
    const forbiddenQueue = await api(srv.baseUrl, '/api/admin/profile-images', { token: rohanToken });
    assert.equal(forbiddenQueue.status, 403);

    // Join a live room with Character Passport BEFORE approval
    const charsRes = await api(srv.baseUrl, '/api/characters', { token: rohanToken });
    const rohanChar = charsRes.data.characters[0];
    // Give rohan a complimentary pass and join Room 2 (Seat 2)
    await api(srv.baseUrl, '/api/admin/room-passes', {
      method: 'POST',
      token: adminToken,
      body: { user_id: rohanLogin.data.user.id, room_id: 2, pass_type: 'cast_seat' }
    });
    const joinRes = await api(srv.baseUrl, '/api/rooms/2/join-cast', {
      method: 'POST',
      token: rohanToken,
      body: { seat_number: 2, character_id: rohanChar.id }
    });
    assert.equal(joinRes.status, 202);
    const kabirLogin = await api(srv.baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'master_kabir' } });
    const approveJoinRes = await api(srv.baseUrl, `/api/rooms/2/cast-requests/${rohanLogin.data.user.id}/approve`, {
      method: 'POST',
      token: kabirLogin.data.token,
      body: { approve: true }
    });
    assert.equal(approveJoinRes.status, 200);

    // 4. Admin previews and approves rohan_rp's profile image
    const queueRes = await api(srv.baseUrl, '/api/admin/profile-images', { token: adminToken });
    assert.equal(queueRes.status, 200);
    assert.ok(queueRes.data.items.some((i) => i.id === upRohan.data.request.id));

    const previewRes = await fetch(`${srv.baseUrl}/api/admin/profile-images/${upRohan.data.request.id}/preview`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(previewRes.status, 200);

    const approveRohan = await api(srv.baseUrl, `/api/admin/profile-images/${upRohan.data.request.id}/decision`, {
      method: 'POST',
      token: adminToken,
      body: { approve: true, notes: 'Looks clean' }
    });
    assert.equal(approveRohan.status, 200);

    // Profile now uses approved URL & serves cleanly; group chat still uses Character Passport avatar!
    const meAfter = await api(srv.baseUrl, '/api/auth/me', { token: rohanToken });
    assert.ok(meAfter.data.user.avatar_url.startsWith(`/api/auth/profile-image/${upRohan.data.request.id}/file`));
    const served = await fetch(`${srv.baseUrl}${meAfter.data.user.avatar_url}`);
    assert.equal(served.status, 200);
    assert.equal(served.headers.get('content-type'), 'image/png');

    // Send a group chat message after approval -> must STILL use character avatar, NOT profile image
    await api(srv.baseUrl, '/api/rooms/2/messages', {
      method: 'POST',
      token: rohanToken,
      body: { content: 'Hello from character!' }
    });
    const room2After = await api(srv.baseUrl, '/api/rooms/2', { token: rohanToken });
    const seat2 = room2After.data.room.seats.find((s) => s.seat_number === 2);
    const rohanMsg = room2After.data.messages.find((m) => m.sender_user_id === rohanLogin.data.user.id && m.sender_type === 'participant');
    assert.equal(seat2.character_avatar_snapshot, rohanChar.avatar_url);
    assert.equal(rohanMsg.character_avatar_snapshot, rohanChar.avatar_url);
    assert.ok(!rohanMsg.character_avatar_snapshot.includes('/api/auth/profile-image/'));

    // 5. Master (master_meera) uploads JPEG photo -> Admin approves -> updates Master profile ONLY, NOT room chat
    const jpgBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
    const masterForm = new FormData();
    masterForm.append('file', new Blob([jpgBytes], { type: 'image/jpeg' }), 'meera-dp.jpg');
    const upMaster = await api(srv.baseUrl, '/api/auth/profile-image', { method: 'POST', token: masterToken, body: masterForm });
    assert.equal(upMaster.status, 201);

    const approveMaster = await api(srv.baseUrl, `/api/admin/profile-images/${upMaster.data.request.id}/decision`, {
      method: 'POST',
      token: adminToken,
      body: { approve: true }
    });
    assert.equal(approveMaster.status, 200);

    const masterMe = await api(srv.baseUrl, '/api/auth/me', { token: masterToken });
    assert.ok(masterMe.data.user.avatar_url.startsWith(`/api/auth/profile-image/${upMaster.data.request.id}/file`));

    // Even in a brand-new room or existing Room 1 group chat, Master's chat/seat avatar stays fictional character portrait
    const room1 = await api(srv.baseUrl, '/api/rooms/1', { token: masterToken });
    assert.equal(room1.data.room.master.avatar_url, masterMe.data.user.avatar_url); // Profile card shows approved photo
    assert.ok(!room1.data.room.seats[0].character_avatar_snapshot.includes('/api/auth/profile-image/')); // Chat seat keeps character
    assert.ok(!room1.data.messages[0].character_avatar_snapshot.includes('/api/auth/profile-image/')); // Chat bubble keeps character

    // 6. Admin rejection workflow leaves avatar untouched
    const rejForm = new FormData();
    rejForm.append('file', new Blob([pngBytes], { type: 'image/png' }), 'reject-me.png');
    const upRej = await api(srv.baseUrl, '/api/auth/profile-image', { method: 'POST', token: rohanToken, body: rejForm });
    const rejRes = await api(srv.baseUrl, `/api/admin/profile-images/${upRej.data.request.id}/decision`, {
      method: 'POST',
      token: adminToken,
      body: { approve: false, notes: 'Blurry image' }
    });
    assert.equal(rejRes.status, 200);
    const rohanAfterRej = await api(srv.baseUrl, '/api/auth/me', { token: rohanToken });
    assert.equal(rohanAfterRej.data.user.avatar_url, meAfter.data.user.avatar_url);
  } finally {
    await srv.close();
  }
});

test('AI NPC characters display * label, emit typing indicator, and reply with human-paced delay', async () => {
  const shortDelay = computeHumanTypingDelayMs('Hi', { minMs: 2200, maxMs: 5200 });
  const longDelay = computeHumanTypingDelayMs('A'.repeat(180), { minMs: 2200, maxMs: 5200 });
  assert.ok(shortDelay.totalMs >= 2200);
  assert.ok(longDelay.totalMs <= 5200);
  assert.ok(longDelay.totalMs > shortDelay.totalMs);
  assert.equal(shortDelay.readPauseMs + shortDelay.typingMs, shortDelay.totalMs);

  const prevMin = config.aiTypingMinMs;
  const prevMax = config.aiTypingMaxMs;
  const prevSendPause = config.aiSendPauseMs;
  const prevProvider = config.aiChatProvider;
  config.aiTypingMinMs = 80;
  config.aiTypingMaxMs = 140;
  // The send beat after the last typed character is a human touch, not part of
  // the typing window this test measures.
  config.aiSendPauseMs = 0;
  // This test checks the local read-and-type clock. With a live provider on,
  // the "stopped typing" beat also waits for that provider's network reply, so
  // the delay measured here would be the provider's and not the clock's. Pin
  // the scripted line path, as the timing overrides above already do.
  config.aiChatProvider = 'off';

  const events = [];
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-ai-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const db = getDb(dbPath);
  const { app } = createApp({
    db,
    broadcastToRoom: (roomId, eventType, payload) => events.push({ roomId, eventType, payload })
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const kabirLogin = await api(baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'master_kabir' } });
    const kabirToken = kabirLogin.data.token;

    // 1. Toggle AI NPC ON in Room 2 seat 3 (Charming Driver) -> seat snapshot gets realistic persona name ("Karan") and message is NOT synchronous
    const toggleOn = await api(baseUrl, '/api/rooms/2/seats/3/ai-npc', { method: 'POST', token: kabirToken });
    assert.equal(toggleOn.status, 200);

    const seat3Row = db.prepare('SELECT role_name, role_title FROM room_seats WHERE room_id = 2 AND seat_number = 3').get();
    const seat3Role = seat3Row.role_name;
    const seat3Title = seat3Row.role_title || seat3Role;
    const immediateRoom = await api(baseUrl, '/api/rooms/2', { token: kabirToken });
    const aiSeat = immediateRoom.data.room.seats.find((s) => s.seat_number === 3);
    assert.equal(aiSeat.occupant_type, 'ai_npc');
    assert.equal(aiSeat.character_name_snapshot, seat3Role);
    assert.equal(aiSeat.role_name, seat3Role);
    assert.ok(!/\bAI\b/.test(aiSeat.character_name_snapshot));
    assert.equal(immediateRoom.data.messages.filter((m) => m.sender_type === 'ai_npc').length, 0);

    // Wait for human-paced typing delay (~80-140ms) -> typing indicator + intro message arrive
    await new Promise((r) => setTimeout(r, 260));
    assert.ok(events.some((e) => e.eventType === 'ai_typing' && e.payload?.is_typing === true));
    assert.ok(events.some((e) => e.eventType === 'ai_typing' && e.payload?.is_typing === false));

    const roomAfterIntro = await api(baseUrl, '/api/rooms/2', { token: kabirToken });
    // The entrance line is a prompt, not a story beat: it is kept out of the
    // main feed (is_hidden) and surfaced as an ai_nudge popup instead.
    const aiIntroMsgs = roomAfterIntro.data.messages.filter((m) => m.sender_type === 'ai_npc');
    assert.equal(aiIntroMsgs.length, 0);
    assert.ok(events.some((e) => e.eventType === 'ai_nudge' && e.payload?.text));
    const hiddenIntro = db.prepare("SELECT character_name_snapshot, role_name_snapshot FROM room_messages WHERE room_id = 2 AND sender_type = 'ai_npc' AND is_hidden = 1").get();
    assert.equal(hiddenIntro?.character_name_snapshot, seat3Role);
    assert.equal(hiddenIntro?.role_name_snapshot, seat3Title);

    // 2. End Room 2, launch custom-named Room with master_character_name "Neha", and join as user "Arjun"
    await api(baseUrl, '/api/rooms/2/end', { method: 'POST', token: kabirToken, body: {} });
    const customRoom = await api(baseUrl, '/api/rooms', {
      method: 'POST',
      token: kabirToken,
      body: { theme_id: 1, duration_minutes: 30, cast_price_inr: 0, master_character_name: 'Neha' }
    });
    assert.equal(customRoom.status, 201);
    assert.equal(customRoom.data.room.seats[0].character_name_snapshot, 'Neha');

    const rohanLogin = await api(baseUrl, '/api/auth/demo-login', { method: 'POST', body: { username: 'rohan_rp' } });
    const rohanChars = await api(baseUrl, '/api/characters', { token: rohanLogin.data.token });
    const joinCustom = await api(baseUrl, `/api/rooms/${customRoom.data.room.id}/join-cast`, {
      method: 'POST',
      token: rohanLogin.data.token,
      body: { seat_number: 2, character_id: rohanChars.data.characters[0].id, character_name: 'Arjun' }
    });
    assert.equal(joinCustom.status, 202);
    const approveCustom = await api(baseUrl, `/api/rooms/${customRoom.data.room.id}/cast-requests/${rohanLogin.data.user.id}/approve`, {
      method: 'POST',
      token: kabirToken,
      body: { approve: true }
    });
    assert.equal(approveCustom.status, 200);
    assert.equal(approveCustom.data.seats[1].character_name_snapshot, 'Arjun');

    // Enable TTE Officer AI with default persona name ("Sumit") & trigger human-paced reply
    await api(baseUrl, `/api/rooms/${customRoom.data.room.id}/seats/3/ai-npc`, {
      method: 'POST',
      token: kabirToken,
      body: { enable: true, character_name: 'Sumit' }
    });
    await new Promise((r) => setTimeout(r, 260));
    events.length = 0;
    const sendRes = await api(baseUrl, `/api/rooms/${customRoom.data.room.id}/messages`, {
      method: 'POST',
      token: kabirToken,
      body: { content: 'Sumit, yeh sealed lifafa abhi kholein?' }
    });
    assert.equal(sendRes.status, 201);

    const rightAfterSend = await api(baseUrl, `/api/rooms/${customRoom.data.room.id}`, { token: kabirToken });
    // The entrance line is hidden from the main feed; only the reply (below) is visible.
    assert.equal(rightAfterSend.data.messages.filter((m) => m.sender_type === 'ai_npc').length, 0);

    await new Promise((r) => setTimeout(r, 260));
    assert.ok(events.some((e) => e.eventType === 'ai_typing' && e.payload?.is_typing === true));
    const roomAfterReply = await api(baseUrl, `/api/rooms/${customRoom.data.room.id}`, { token: kabirToken });
    const aiReplies = roomAfterReply.data.messages.filter((m) => m.sender_type === 'ai_npc');
    // Only the reply is visible; the entrance line is hidden from the feed.
    assert.equal(aiReplies.length, 1);
    assert.equal(aiReplies[0].character_name_snapshot, 'Sumit');
  } finally {
    clearAiTimersForRoom(2);
    clearAiTimersForRoom(3);
    config.aiTypingMinMs = prevMin;
    config.aiTypingMaxMs = prevMax;
    config.aiSendPauseMs = prevSendPause;
    config.aiChatProvider = prevProvider;
    await new Promise((resClose) => server.close(resClose));
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AI NPC callbacks never type or write after logical room expiry', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-ai-expiry-'));
  const db = getDb(path.join(tmpDir, 'test.sqlite'));
  const events = [];
  try {
    const futureEnd = new Date(Date.now() + 60_000).toISOString();
    db.prepare("UPDATE rooms SET status = 'live', ends_at = ? WHERE id = 2").run(futureEnd);
    db.prepare(`
      UPDATE room_seats
      SET occupant_type = 'ai_npc', user_id = NULL, character_id = NULL,
          character_name_snapshot = 'Sumit'
      WHERE room_id = 2 AND seat_number = 3
    `).run();
    const aiMessageCount = () => db.prepare("SELECT COUNT(*) AS count FROM room_messages WHERE room_id = 2 AND sender_type = 'ai_npc'").get().count;
    const before = aiMessageCount();
    const broadcastToRoom = (roomId, eventType, payload) => events.push({ roomId, eventType, payload });

    scheduleAiNpcReply({
      db,
      roomId: 2,
      preferredSeatNumber: 3,
      broadcastToRoom,
      cfg: { aiTypingMinMs: 180, aiTypingMaxMs: 180 }
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    db.prepare("UPDATE rooms SET ends_at = ? WHERE id = 2").run(new Date(Date.now() - 1).toISOString());
    await new Promise((resolve) => setTimeout(resolve, 220));
    assert.equal(aiMessageCount(), before);
    assert.equal(events.some((event) => event.eventType === 'ai_typing' && event.payload?.is_typing === true), false);

    events.length = 0;
    db.prepare("UPDATE rooms SET ends_at = ? WHERE id = 2").run(new Date(Date.now() + 60_000).toISOString());
    scheduleAiNpcReply({
      db,
      roomId: 2,
      preferredSeatNumber: 3,
      broadcastToRoom,
      cfg: { aiTypingMinMs: 180, aiTypingMaxMs: 180 }
    });
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(events.some((event) => event.eventType === 'ai_typing' && event.payload?.is_typing === true), true);
    db.prepare("UPDATE rooms SET ends_at = ? WHERE id = 2").run(new Date(Date.now() - 1).toISOString());
    await new Promise((resolve) => setTimeout(resolve, 180));
    assert.equal(aiMessageCount(), before);

    // A reply that is cancelled while its typing bubble is on must switch the
    // bubble off, or the room shows "typing" for a line that never arrives.
    events.length = 0;
    db.prepare("UPDATE rooms SET ends_at = ? WHERE id = 2").run(new Date(Date.now() + 60_000).toISOString());
    scheduleAiNpcReply({
      db,
      roomId: 2,
      preferredSeatNumber: 3,
      broadcastToRoom,
      cfg: { aiTypingMinMs: 180, aiTypingMaxMs: 180, aiSendPauseMs: 5_000 }
    });
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(events.some((event) => event.eventType === 'ai_typing' && event.payload?.is_typing === true), true);
    clearAiTimersForRoom(2, 3);
    assert.equal(
      events.some((event) => event.eventType === 'ai_typing' && event.payload?.is_typing === false && event.payload?.seat_number === 3),
      true
    );
  } finally {
    clearAiTimersForRoom(2);
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});


test('production seeding creates story content but no demo accounts or rooms', async () => {
  // A fresh production database must never contain the seeded demo logins
  // (including the default Admin phone) or the demo live rooms.
  const previous = config.isProduction;
  config.isProduction = true;
  try {
    const prodDb = getDb(':memory:');
    const count = (sql) => prodDb.prepare(sql).get().n;
    assert.equal(count('SELECT COUNT(*) AS n FROM users'), 0);
    assert.equal(count("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'"), 0);
    assert.equal(count('SELECT COUNT(*) AS n FROM rooms'), 0);
    assert.ok(count('SELECT COUNT(*) AS n FROM themes') > 0);
    assert.ok(count('SELECT COUNT(*) AS n FROM word_dictionary') > 0);
    prodDb.close();
  } finally {
    config.isProduction = previous;
  }
});
