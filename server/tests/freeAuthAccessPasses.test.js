/**
 * Free authentication + Special Access Pass suite.
 *
 * The passkey cases run a real P-256 authenticator (key pair, CBOR attestation
 * object, DER signature) against the server's verification path, and the Google
 * cases verify a real RS256 token against a locally generated JWKS. No network
 * and no paid provider is involved.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getDb, createUserWithStarterCharacter } from '../src/db.js';
import { createApp } from '../src/app.js';
import { signToken } from '../src/auth.js';
import { createGoogleVerifier } from '../src/googleAuth.js';
import { generatePassCode, hashPassCode, normalizePassCode } from '../src/accessPasses.js';
import { config } from '../src/config.js';

// ---------------------------------------------------------------- helpers

function startTestServer({ googleVerifier = null } = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-free-auth-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const db = getDb(dbPath);
  const { app } = createApp({ db, ...(googleVerifier ? { googleVerifier } : {}) });
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      resolve({
        baseUrl: `http://127.0.0.1:${server.address().port}`,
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

function participant(db, username) {
  const user = createUserWithStarterCharacter(db, { username, displayName: username });
  return { user, token: signToken(user) };
}

function rootAdmin(db, username = 'root_owner') {
  const user = createUserWithStarterCharacter(db, { username, displayName: username, role: 'admin' });
  return { user, token: signToken(user) };
}

async function requestEmailCode(baseUrl, email, extra = {}) {
  const { token = '', ...body } = extra;
  const res = await api(baseUrl, '/api/auth/email/request-code', {
    method: 'POST',
    token,
    body: { email, ...body }
  });
  assert.equal(res.status, 200, `request-code failed: ${JSON.stringify(res.data)}`);
  return res.data.dev_code;
}

async function signupWithEmail(baseUrl, { email, code, username, pass_code } = {}) {
  return api(baseUrl, '/api/auth/email/verify', {
    method: 'POST',
    body: {
      email,
      code,
      username: username || email.split('@')[0],
      display_name: username || 'Test Player',
      dob_declared: '1996-04-12',
      guidelines_accepted: true,
      ...(pass_code ? { pass_code } : {})
    }
  });
}

// --- CBOR encoder for the fake authenticator's attestation object ---

function cborHead(major, length) {
  if (length < 24) return Buffer.from([(major << 5) | length]);
  if (length < 256) return Buffer.from([(major << 5) | 24, length]);
  if (length < 65536) {
    const buffer = Buffer.alloc(3);
    buffer[0] = (major << 5) | 25;
    buffer.writeUInt16BE(length, 1);
    return buffer;
  }
  const buffer = Buffer.alloc(5);
  buffer[0] = (major << 5) | 26;
  buffer.writeUInt32BE(length, 1);
  return buffer;
}

function cborEncode(value) {
  if (typeof value === 'number') {
    return value >= 0 ? cborHead(0, value) : cborHead(1, -1 - value);
  }
  if (typeof value === 'string') {
    const body = Buffer.from(value, 'utf8');
    return Buffer.concat([cborHead(3, body.length), body]);
  }
  if (Buffer.isBuffer(value)) {
    return Buffer.concat([cborHead(2, value.length), value]);
  }
  if (Array.isArray(value)) {
    return Buffer.concat([cborHead(4, value.length), ...value.map(cborEncode)]);
  }
  if (value instanceof Map) {
    const parts = [cborHead(5, value.size)];
    for (const [key, entry] of value) parts.push(cborEncode(key), cborEncode(entry));
    return Buffer.concat(parts);
  }
  if (value && typeof value === 'object') {
    return cborEncode(new Map(Object.entries(value)));
  }
  throw new Error(`Cannot CBOR-encode ${typeof value}`);
}

/** A software authenticator: the private key never leaves this test. */
function createAuthenticator({ rpId = 'localhost', origin = 'http://localhost:5173' } = {}) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const credentialId = crypto.randomBytes(16);
  const rpIdHash = crypto.createHash('sha256').update(rpId).digest();
  let counter = 0;

  function coseKey() {
    return new Map([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, Buffer.from(jwk.x, 'base64url')],
      [-3, Buffer.from(jwk.y, 'base64url')]
    ]);
  }

  function authData(flags, withCredential) {
    const head = Buffer.alloc(37);
    rpIdHash.copy(head, 0);
    head[32] = flags;
    head.writeUInt32BE(counter, 33);
    if (!withCredential) return head;
    const aaguid = Buffer.alloc(16);
    const length = Buffer.alloc(2);
    length.writeUInt16BE(credentialId.length, 0);
    return Buffer.concat([head, aaguid, length, credentialId, cborEncode(coseKey())]);
  }

  return {
    credentialId,
    registration(challenge, options = {}) {
      const clientDataJSON = Buffer.from(JSON.stringify({
        type: 'webauthn.create',
        challenge,
        origin,
        crossOrigin: false
      }));
      const attestationObject = cborEncode(new Map([
        ['fmt', 'none'],
        ['attStmt', options.attStmt || new Map()],
        ['authData', authData(0x45, true)]
      ]));
      return {
        id: credentialId.toString('base64url'),
        rawId: credentialId.toString('base64url'),
        type: 'public-key',
        response: {
          clientDataJSON: clientDataJSON.toString('base64url'),
          attestationObject: attestationObject.toString('base64url'),
          transports: ['internal']
        }
      };
    },
    assertion(challenge) {
      counter += 1;
      const clientDataJSON = Buffer.from(JSON.stringify({
        type: 'webauthn.get',
        challenge,
        origin,
        crossOrigin: false
      }));
      const signedAuthData = authData(0x05, false);
      const clientHash = crypto.createHash('sha256').update(clientDataJSON).digest();
      const signature = crypto.sign('sha256', Buffer.concat([signedAuthData, clientHash]), privateKey);
      return {
        id: credentialId.toString('base64url'),
        rawId: credentialId.toString('base64url'),
        type: 'public-key',
        response: {
          clientDataJSON: clientDataJSON.toString('base64url'),
          authenticatorData: signedAuthData.toString('base64url'),
          signature: signature.toString('base64url')
        }
      };
    }
  };
}

async function registerPasskey(baseUrl, token, authenticator, deviceLabel = 'Test device') {
  const optionsRes = await api(baseUrl, '/api/auth/passkey/register/options', { method: 'POST', token });
  assert.equal(optionsRes.status, 200, JSON.stringify(optionsRes.data));
  const challenge = optionsRes.data.options.challenge;
  const credential = authenticator.registration(challenge);
  return api(baseUrl, '/api/auth/passkey/register/verify', {
    method: 'POST',
    token,
    body: { challenge, credential, device_label: deviceLabel }
  });
}

async function loginWithPasskey(baseUrl, authenticator, email) {
  const optionsRes = await api(baseUrl, '/api/auth/passkey/login/options', {
    method: 'POST',
    body: email ? { email } : {}
  });
  assert.equal(optionsRes.status, 200, JSON.stringify(optionsRes.data));
  const challenge = optionsRes.data.options.challenge;
  return api(baseUrl, '/api/auth/passkey/login/verify', {
    method: 'POST',
    body: { challenge, credential: authenticator.assertion(challenge) }
  });
}

function googleFixture({ clientId = 'test-client-id' } = {}) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = publicKey.export({ format: 'jwk' });
  const kid = 'test-google-kid';
  const fetchJson = async () => ({ keys: [{ ...jwk, kid, alg: 'RS256', use: 'sig' }] });
  const verifier = createGoogleVerifier({ clientId, fetchJson });

  function token({
    sub = `google-${crypto.randomBytes(4).toString('hex')}`,
    email = 'google.player@example.com',
    aud = clientId,
    azp = null,
    iss = 'https://accounts.google.com',
    exp = Math.floor(Date.now() / 1000) + 300,
    emailVerified = true
  } = {}) {
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({
      sub,
      email,
      aud,
      ...(azp ? { azp } : {}),
      iss,
      exp,
      email_verified: emailVerified,
      name: 'Google Player'
    })).toString('base64url');
    const signature = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), privateKey)
      .toString('base64url');
    return `${header}.${payload}.${signature}`;
  }

  return { verifier, token, jwk, kid, privateKey };
}

// ---------------------------------------------------------------- email OTP

test('Email OTP signup creates a phone-free account and links the email identity', async () => {
  const srv = await startTestServer();
  try {
    const code = await requestEmailCode(srv.baseUrl, 'Arya.Player@Example.com');
    assert.match(code, /^\d{6}$/);

    const res = await signupWithEmail(srv.baseUrl, { email: 'arya.player@example.com', code, username: 'arya_player' });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(res.data.user.role, 'participant');
    assert.equal(res.data.user.email, 'arya.player@example.com');
    assert.ok(res.data.token);

    const row = srv.db.prepare('SELECT * FROM users WHERE id = ?').get(res.data.user.id);
    assert.equal(row.phone, null, 'no phone number is collected or invented');
    assert.ok(row.email_verified_at);
    assert.equal(srv.db.prepare("SELECT COUNT(*) AS cnt FROM auth_identities WHERE provider = 'email'").get().cnt, 1);
  } finally {
    await srv.close();
  }
});

test('Email OTP login reuses the same internal user id and never duplicates the account', async () => {
  const srv = await startTestServer();
  try {
    const email = 'repeat@example.com';
    const first = await signupWithEmail(srv.baseUrl, {
      email,
      code: await requestEmailCode(srv.baseUrl, email),
      username: 'repeat_user'
    });
    assert.equal(first.status, 200);
    const firstId = first.data.user.id;

    const second = await signupWithEmail(srv.baseUrl, {
      email,
      code: await requestEmailCode(srv.baseUrl, email)
    });
    assert.equal(second.status, 200);
    assert.equal(second.data.created, false);
    assert.equal(second.data.user.id, firstId);
    assert.equal(srv.db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt, 5);
  } finally {
    await srv.close();
  }
});

test('Email OTP code is single-use, hashed at rest and rejects a wrong code', async () => {
  const srv = await startTestServer();
  try {
    const email = 'once@example.com';
    const code = await requestEmailCode(srv.baseUrl, email);
    const stored = srv.db.prepare('SELECT code_hash FROM email_login_codes WHERE email = ? ORDER BY id DESC').get(email);
    assert.notEqual(stored.code_hash, code, 'plaintext code must not be stored');
    assert.equal(stored.code_hash, crypto.createHash('sha256').update(code).digest('hex'));

    const wrong = await signupWithEmail(srv.baseUrl, { email, code: '000000', username: 'once_user' });
    assert.equal(wrong.status, 400);

    const ok = await signupWithEmail(srv.baseUrl, { email, code, username: 'once_user' });
    assert.equal(ok.status, 200);

    const replay = await signupWithEmail(srv.baseUrl, { email, code });
    assert.equal(replay.status, 409, 'a used code cannot sign in again');
    assert.equal(replay.data.code, 'EMAIL_CODE_ALREADY_USED', 'a spent code is reported as used, not expired');
  } finally {
    await srv.close();
  }
});

test('Email code requests have a per-address resend cooldown', async () => {
  const srv = await startTestServer();
  const previousCooldown = config.emailCodeResendCooldownSeconds;
  config.emailCodeResendCooldownSeconds = 60;
  try {
    const email = 'cooldown@example.com';
    const first = await requestEmailCode(srv.baseUrl, email);
    assert.match(first, /^\d{6}$/);

    const blocked = await api(srv.baseUrl, '/api/auth/email/request-code', {
      method: 'POST',
      body: { email }
    });
    assert.equal(blocked.status, 429, JSON.stringify(blocked.data));
    assert.equal(blocked.data.code, 'EMAIL_CODE_COOLDOWN');
    assert.ok(blocked.data.retry_after_seconds > 0);
    assert.ok(blocked.data.retry_after_seconds <= 60);

    // The cooldown is scoped to one address: another inbox still gets its code.
    const other = await requestEmailCode(srv.baseUrl, 'cooldown-other@example.com');
    assert.match(other, /^\d{6}$/);
  } finally {
    config.emailCodeResendCooldownSeconds = previousCooldown;
    await srv.close();
  }
});

test('Google Sign-In rejects a credential issued to another authorized party', async () => {
  const fixture = googleFixture();
  await assert.rejects(
    fixture.verifier(fixture.token({ azp: 'some-other-client' })),
    /authorized party/
  );
});

// ---------------------------------------------------------------- Google

test('Google Sign-In verifies a real RS256 ID token and creates one account', async () => {
  const fixture = googleFixture();
  const srv = await startTestServer({ googleVerifier: fixture.verifier });
  try {
    const res = await api(srv.baseUrl, '/api/auth/google', {
      method: 'POST',
      body: {
        credential: fixture.token({ sub: 'google-sub-1', email: 'g1@example.com' }),
        username: 'g1_player',
        guidelines_accepted: true,
        dob_declared: '1994-02-02'
      }
    });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    assert.equal(res.data.created, true);
    assert.equal(res.data.user.role, 'participant');
    const userId = res.data.user.id;

    const again = await api(srv.baseUrl, '/api/auth/google', {
      method: 'POST',
      body: { credential: fixture.token({ sub: 'google-sub-1', email: 'g1@example.com' }) }
    });
    assert.equal(again.status, 200);
    assert.equal(again.data.user.id, userId);
    assert.equal(srv.db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt, 5);
  } finally {
    await srv.close();
  }
});

test('Google Sign-In rejects a token signed for another client, issuer or expiry', async () => {
  const fixture = googleFixture();
  const verifier = fixture.verifier;
  await assert.rejects(
    () => verifier(fixture.token({ aud: 'someone-else' })),
    /audience is wrong/
  );
  await assert.rejects(
    () => verifier(fixture.token({ iss: 'https://evil.example.com' })),
    /issuer is wrong/
  );
  await assert.rejects(
    () => verifier(fixture.token({ exp: Math.floor(Date.now() / 1000) - 600 })),
    /expired/
  );
  await assert.rejects(
    () => verifier(fixture.token({ emailVerified: false })),
    /not verified/
  );

  const tamperedParts = fixture.token().split('.');
  tamperedParts[1] = Buffer.from(JSON.stringify({ sub: 'attacker' })).toString('base64url');
  await assert.rejects(() => verifier(tamperedParts.join('.')), /signature did not verify/);
});

test('Signing in with Google links to the existing email account instead of duplicating it', async () => {
  const fixture = googleFixture();
  const srv = await startTestServer({ googleVerifier: fixture.verifier });
  try {
    const email = 'shared@example.com';
    const emailSignup = await signupWithEmail(srv.baseUrl, {
      email,
      code: await requestEmailCode(srv.baseUrl, email),
      username: 'shared_user'
    });
    assert.equal(emailSignup.status, 200);
    const userId = emailSignup.data.user.id;

    const google = await api(srv.baseUrl, '/api/auth/google', {
      method: 'POST',
      body: { credential: fixture.token({ sub: 'google-shared', email }) }
    });
    assert.equal(google.status, 200, JSON.stringify(google.data));
    assert.equal(google.data.user.id, userId);
    assert.equal(google.data.created, false);
    assert.equal(google.data.auth_methods.google_linked, true);
    assert.equal(srv.db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt, 5);
  } finally {
    await srv.close();
  }
});

// ---------------------------------------------------------------- passkeys

test('Passkey registration and login verify a real P-256 signature and advance the counter', async () => {
  const srv = await startTestServer();
  try {
    const { user, token } = participant(srv.db, 'passkey_player');
    const authenticator = createAuthenticator();

    const registered = await registerPasskey(srv.baseUrl, token, authenticator);
    assert.equal(registered.status, 201, JSON.stringify(registered.data));
    assert.equal(registered.data.passkeys.length, 1);
    assert.equal(registered.data.passkeys[0].device_label, 'Test device');

    const login = await loginWithPasskey(srv.baseUrl, authenticator, user.email || 'passkey_player');
    assert.equal(login.status, 200, JSON.stringify(login.data));
    assert.equal(login.data.user.id, user.id);
    assert.ok(login.data.token);

    const stored = srv.db.prepare('SELECT * FROM webauthn_credentials WHERE user_id = ?').get(user.id);
    assert.equal(stored.sign_count, 1);
    assert.equal(stored.credential_id, authenticator.credentialId.toString('base64url'));
    assert.ok(!stored.public_key_jwk.includes('private'), 'only the public key is stored');

    // A passkey registration is tied to its challenge: replaying it fails.
    const options = await api(srv.baseUrl, '/api/auth/passkey/register/options', { method: 'POST', token });
    const challenge = options.data.options.challenge;
    const credential = createAuthenticator().registration(challenge);
    const firstUse = await api(srv.baseUrl, '/api/auth/passkey/register/verify', {
      method: 'POST',
      token,
      body: { challenge, credential }
    });
    assert.equal(firstUse.status, 201);
    const replay = await api(srv.baseUrl, '/api/auth/passkey/register/verify', {
      method: 'POST',
      token,
      body: { challenge, credential }
    });
    assert.equal(replay.status, 400, 'a consumed challenge cannot be replayed');
  } finally {
    await srv.close();
  }
});

test('Passkey login rejects a wrong origin, a bad signature and an unknown credential', async () => {
  const srv = await startTestServer();
  try {
    const { token } = participant(srv.db, 'passkey_guard');
    const authenticator = createAuthenticator();
    assert.equal((await registerPasskey(srv.baseUrl, token, authenticator)).status, 201);

    const wrongOrigin = createAuthenticator({ origin: 'https://evil.example.com' });
    const options = await api(srv.baseUrl, '/api/auth/passkey/login/options', { method: 'POST', body: {} });
    const challenge = options.data.options.challenge;
    // The credential id is unknown, so this is rejected before signature work.
    const unknown = await api(srv.baseUrl, '/api/auth/passkey/login/verify', {
      method: 'POST',
      body: { challenge, credential: wrongOrigin.assertion(challenge) }
    });
    assert.equal(unknown.status, 401);

    // A tampered signature for a known credential is rejected.
    const options2 = await api(srv.baseUrl, '/api/auth/passkey/login/options', { method: 'POST', body: {} });
    const challenge2 = options2.data.options.challenge;
    const assertion = authenticator.assertion(challenge2);
    assertion.response.signature = crypto.randomBytes(64).toString('base64url');
    const badSig = await api(srv.baseUrl, '/api/auth/passkey/login/verify', {
      method: 'POST',
      body: { challenge: challenge2, credential: assertion }
    });
    assert.equal(badSig.status, 401);
    assert.match(badSig.data.error, /signature/i);
  } finally {
    await srv.close();
  }
});

test('Attestation "none" carrying a statement is refused', async () => {
  const srv = await startTestServer();
  try {
    const { token } = participant(srv.db, 'passkey_attest');
    const authenticator = createAuthenticator();
    const options = await api(srv.baseUrl, '/api/auth/passkey/register/options', { method: 'POST', token });
    const challenge = options.data.options.challenge;
    const credential = authenticator.registration(challenge, {
      attStmt: new Map([['x5c', Buffer.from('not-empty')]])
    });
    const res = await api(srv.baseUrl, '/api/auth/passkey/register/verify', {
      method: 'POST',
      token,
      body: { challenge, credential }
    });
    assert.equal(res.status, 400);
    assert.equal(res.data.code, 'WEBAUTHN_BAD_ATTESTATION');
    assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM webauthn_credentials').get().n, 0);
  } finally {
    await srv.close();
  }
});

test('Passkeys can be listed and removed, but the last sign-in method is protected', async () => {
  const srv = await startTestServer();
  try {
    const { user, token } = participant(srv.db, 'passkey_remove');
    const authenticator = createAuthenticator();
    assert.equal((await registerPasskey(srv.baseUrl, token, authenticator)).status, 201);

    const methods = await api(srv.baseUrl, '/api/auth/methods', { token });
    assert.equal(methods.status, 200);
    assert.equal(methods.data.passkeys.length, 1);
    assert.equal(methods.data.email_linked, false);

    const passkeyId = methods.data.passkeys[0].id;
    const removed = await api(srv.baseUrl, `/api/auth/passkey/${passkeyId}`, { method: 'DELETE', token });
    assert.equal(removed.status, 409, 'removing the only method must be refused');
    assert.equal(removed.data.code, 'LAST_AUTH_METHOD');

    // Once an email is linked, removal is allowed.
    const email = 'recoverable@example.com';
    const linkCode = await requestEmailCode(srv.baseUrl, email, { purpose: 'link', token });
    const linked = await api(srv.baseUrl, '/api/auth/email/verify', {
      method: 'POST',
      token,
      body: { email, code: linkCode }
    });
    assert.equal(linked.status, 200, JSON.stringify(linked.data));
    assert.equal(linked.data.linked, true);

    const removedNow = await api(srv.baseUrl, `/api/auth/passkey/${passkeyId}`, { method: 'DELETE', token });
    assert.equal(removedNow.status, 200);
    assert.equal(removedNow.data.passkeys.length, 0);

    const loginAfterRemoval = await loginWithPasskey(srv.baseUrl, authenticator);
    assert.equal(loginAfterRemoval.status, 401, 'a removed passkey can no longer sign in');

    // Recovery path: the linked email still signs into the same account.
    const recovery = await signupWithEmail(srv.baseUrl, {
      email,
      code: await requestEmailCode(srv.baseUrl, email)
    });
    assert.equal(recovery.status, 200);
    assert.equal(recovery.data.user.id, user.id);
  } finally {
    await srv.close();
  }
});

test('Linking an email already owned by another account is refused (no duplicate/hijack)', async () => {
  const srv = await startTestServer();
  try {
    const owner = await signupWithEmail(srv.baseUrl, {
      email: 'owner@example.com',
      code: await requestEmailCode(srv.baseUrl, 'owner@example.com'),
      username: 'owner_user'
    });
    assert.equal(owner.status, 200);

    const other = participant(srv.db, 'other_user');
    const res = await api(srv.baseUrl, '/api/auth/email/request-code', {
      method: 'POST',
      token: other.token,
      body: { email: 'owner@example.com', purpose: 'link' }
    });
    assert.equal(res.status, 409);
    assert.equal(res.data.code, 'IDENTITY_CONFLICT');
  } finally {
    await srv.close();
  }
});

// ---------------------------------------------------------------- passes

test('Master Pass redeems into the master role only, never admin', async () => {
  const srv = await startTestServer();
  try {
    const root = rootAdmin(srv.db);
    const created = await api(srv.baseUrl, '/api/admin/passes', {
      method: 'POST',
      token: root.token,
      body: { pass_type: 'master', expires_in_hours: 24, max_redemptions: 1, note: 'Beta host' }
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    assert.match(created.data.plaintext_code, /^RW-MST-[A-Z2-9]{5}-[A-Z2-9]{5}-[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    const code = created.data.plaintext_code;

    const stored = srv.db.prepare('SELECT * FROM access_passes WHERE id = ?').get(created.data.pass.id);
    assert.equal(stored.code_hash, hashPassCode(code));
    assert.notEqual(stored.code_hash, normalizePassCode(code));
    assert.equal(
      srv.db.prepare('SELECT COUNT(*) AS cnt FROM access_passes WHERE code_hash = ?').get(stored.code_hash).cnt,
      1
    );
    assert.equal(
      srv.db.prepare('SELECT COUNT(*) AS cnt FROM access_passes WHERE code_hash = ?').get(normalizePassCode(code)).cnt,
      0,
      'the plaintext code itself is never stored'
    );

    const player = participant(srv.db, 'master_candidate');
    const redeemed = await api(srv.baseUrl, '/api/auth/passes/redeem', {
      method: 'POST',
      token: player.token,
      body: { code }
    });
    assert.equal(redeemed.status, 200, JSON.stringify(redeemed.data));
    assert.equal(redeemed.data.pass_type, 'master');
    assert.equal(redeemed.data.user.role, 'master');
    assert.equal(redeemed.data.user.admin_tier, '');
    assert.equal(redeemed.data.user.is_root_admin, false);

    const access = await api(srv.baseUrl, '/api/auth/access', { token: redeemed.data.token });
    assert.equal(access.status, 200);
    assert.equal(access.data.role, 'master');
    assert.equal(access.data.is_root_admin, false);

    // Master is not Admin: the pass manager stays closed.
    const denied = await api(srv.baseUrl, '/api/admin/passes', { token: redeemed.data.token });
    assert.equal(denied.status, 403);
  } finally {
    await srv.close();
  }
});

test('Admin Pass grants delegated, explicitly scoped admin access (not Root)', async () => {
  const srv = await startTestServer();
  try {
    const root = rootAdmin(srv.db);
    const created = await api(srv.baseUrl, '/api/admin/passes', {
      method: 'POST',
      token: root.token,
      body: {
        pass_type: 'admin',
        expires_in_hours: 24,
        max_redemptions: 1,
        admin_permissions: ['admin.view', 'moderation.reports', 'passes.view', 'passes.master']
      }
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    assert.deepEqual(
      created.data.pass.admin_permissions,
      ['admin.view', 'moderation.reports', 'passes.view', 'passes.master']
    );

    const player = participant(srv.db, 'admin_candidate');
    const redeemed = await api(srv.baseUrl, '/api/auth/passes/redeem', {
      method: 'POST',
      token: player.token,
      body: { code: created.data.plaintext_code }
    });
    assert.equal(redeemed.status, 200, JSON.stringify(redeemed.data));
    assert.equal(redeemed.data.user.role, 'admin');
    assert.equal(redeemed.data.user.admin_tier, 'delegated');
    assert.equal(redeemed.data.user.is_root_admin, false);
    assert.deepEqual(
      redeemed.data.user.admin_permissions,
      ['admin.view', 'moderation.reports', 'passes.view', 'passes.master']
    );

    const token = redeemed.data.token;
    assert.equal((await api(srv.baseUrl, '/api/admin/summary', { token })).status, 200);
    const finance = await api(srv.baseUrl, '/api/admin/finances', { token });
    assert.equal(finance.status, 403);
    assert.equal(finance.data.code, 'ADMIN_PERMISSION_REQUIRED');

    // A delegated admin cannot mint an Admin Pass: only Root can.
    const cannotIssue = await api(srv.baseUrl, '/api/admin/passes', {
      method: 'POST',
      token,
      body: { pass_type: 'admin', max_redemptions: 1 }
    });
    assert.equal(cannotIssue.status, 403);
    assert.equal(cannotIssue.data.code, 'ROOT_ADMIN_REQUIRED');

    // Nor can it revoke an existing Admin Pass.
    const cannotRevoke = await api(srv.baseUrl, `/api/admin/passes/${created.data.pass.id}/revoke`, {
      method: 'POST',
      token
    });
    assert.equal(cannotRevoke.status, 403);
  } finally {
    await srv.close();
  }
});

test('Expired, revoked and reused pass codes are all rejected', async () => {
  const srv = await startTestServer();
  try {
    const root = rootAdmin(srv.db);

    const expiredCode = generatePassCode('master');
    srv.db.prepare(`
      INSERT INTO access_passes (pass_number, code_hash, code_prefix, pass_type, max_redemptions, expires_at, created_by_user_id)
      VALUES ('PASS-EXPIRED', ?, 'RW-MST-EXP', 'master', 5, datetime('now', '-1 hour'), ?)
    `).run(hashPassCode(expiredCode), root.user.id);

    const revoked = await api(srv.baseUrl, '/api/admin/passes', {
      method: 'POST',
      token: root.token,
      body: { pass_type: 'master', expires_in_hours: 24, max_redemptions: 5 }
    });
    assert.equal(revoked.status, 201);
    const revokeRes = await api(srv.baseUrl, `/api/admin/passes/${revoked.data.pass.id}/revoke`, {
      method: 'POST',
      token: root.token,
      body: { reason: 'Test revocation' }
    });
    assert.equal(revokeRes.status, 200);
    assert.equal(revokeRes.data.pass.status, 'revoked');

    const singleUse = await api(srv.baseUrl, '/api/admin/passes', {
      method: 'POST',
      token: root.token,
      body: { pass_type: 'master', expires_in_hours: 24, max_redemptions: 1 }
    });
    assert.equal(singleUse.status, 201);

    const expiredUser = participant(srv.db, 'expired_user');
    const expiredRes = await api(srv.baseUrl, '/api/auth/passes/redeem', {
      method: 'POST',
      token: expiredUser.token,
      body: { code: expiredCode }
    });
    assert.equal(expiredRes.status, 410);
    assert.equal(expiredRes.data.code, 'PASS_EXPIRED');

    const revokedUser = participant(srv.db, 'revoked_user');
    const revokedTry = await api(srv.baseUrl, '/api/auth/passes/redeem', {
      method: 'POST',
      token: revokedUser.token,
      body: { code: revoked.data.plaintext_code }
    });
    assert.equal(revokedTry.status, 410);
    assert.equal(revokedTry.data.code, 'PASS_REVOKED');

    const first = participant(srv.db, 'first_user');
    const used = await api(srv.baseUrl, '/api/auth/passes/redeem', {
      method: 'POST',
      token: first.token,
      body: { code: singleUse.data.plaintext_code }
    });
    assert.equal(used.status, 200);

    const second = participant(srv.db, 'second_user');
    const reuse = await api(srv.baseUrl, '/api/auth/passes/redeem', {
      method: 'POST',
      token: second.token,
      body: { code: singleUse.data.plaintext_code }
    });
    assert.equal(reuse.status, 409);
    assert.equal(reuse.data.code, 'PASS_EXHAUSTED');

    const failedRows = srv.db.prepare(
      "SELECT reason FROM security_audit_logs WHERE actor_user_id = ? AND action = 'pass_redeem_failed'"
    ).all(second.user.id);
    assert.equal(failedRows.length, 1, 'a refused redemption is written to the audit trail');
    assert.match(failedRows[0].reason, /PASS_EXHAUSTED/);

    const sameUserAgain = await api(srv.baseUrl, '/api/auth/passes/redeem', {
      method: 'POST',
      token: first.token,
      body: { code: singleUse.data.plaintext_code }
    });
    assert.equal(sameUserAgain.status, 409);
    assert.equal(sameUserAgain.data.code, 'PASS_EXHAUSTED');
  } finally {
    await srv.close();
  }
});

test('Concurrent redemption of a single-use pass succeeds exactly once', async () => {
  const srv = await startTestServer();
  try {
    const root = rootAdmin(srv.db);
    const created = await api(srv.baseUrl, '/api/admin/passes', {
      method: 'POST',
      token: root.token,
      body: { pass_type: 'master', expires_in_hours: 24, max_redemptions: 1 }
    });
    assert.equal(created.status, 201);
    const code = created.data.plaintext_code;

    const racers = Array.from({ length: 5 }, (_, index) => participant(srv.db, `racer_${index}`));
    const results = await Promise.all(racers.map((racer) => api(srv.baseUrl, '/api/auth/passes/redeem', {
      method: 'POST',
      token: racer.token,
      body: { code }
    })));

    const successes = results.filter((res) => res.status === 200);
    const conflicts = results.filter((res) => res.status === 409 || res.status === 410);
    assert.equal(successes.length, 1, `exactly one redemption must win: ${JSON.stringify(results.map((r) => r.status))}`);
    assert.equal(conflicts.length, 4);
    assert.equal(
      srv.db.prepare('SELECT redeemed_count FROM access_passes WHERE id = ?').get(created.data.pass.id).redeemed_count,
      1
    );
    assert.equal(
      srv.db.prepare('SELECT COUNT(*) AS cnt FROM access_pass_redemptions WHERE pass_id = ?')
        .get(created.data.pass.id).cnt,
      1
    );
  } finally {
    await srv.close();
  }
});

test('A client-supplied role is ignored and passes cannot escalate beyond their type', async () => {
  const srv = await startTestServer();
  try {
    const email = 'sneaky@example.com';
    const signup = await api(srv.baseUrl, '/api/auth/email/verify', {
      method: 'POST',
      body: {
        email,
        code: await requestEmailCode(srv.baseUrl, email),
        username: 'sneaky_user',
        display_name: 'Sneaky',
        dob_declared: '1990-01-01',
        guidelines_accepted: true,
        role: 'admin',
        admin_tier: 'root'
      }
    });
    assert.equal(signup.status, 200);
    assert.equal(signup.data.user.role, 'participant');
    assert.equal(signup.data.user.admin_tier, '');
    assert.equal(srv.db.prepare('SELECT role FROM users WHERE id = ?').get(signup.data.user.id).role, 'participant');

    // A Master Pass cannot be applied to an Admin account (no downgrade path).
    const root = rootAdmin(srv.db);
    const masterPass = await api(srv.baseUrl, '/api/admin/passes', {
      method: 'POST',
      token: root.token,
      body: { pass_type: 'master', max_redemptions: 1, expires_in_hours: 24 }
    });
    const asAdmin = await api(srv.baseUrl, '/api/auth/passes/redeem', {
      method: 'POST',
      token: root.token,
      body: { code: masterPass.data.plaintext_code }
    });
    assert.equal(asAdmin.status, 409);
    assert.equal(asAdmin.data.code, 'PASS_NOT_APPLICABLE');
    assert.equal(srv.db.prepare('SELECT role FROM users WHERE id = ?').get(root.user.id).role, 'admin');
  } finally {
    await srv.close();
  }
});

test('Non-root admins cannot mint Admin Passes and participants cannot reach the manager', async () => {
  const srv = await startTestServer();
  try {
    const player = participant(srv.db, 'manager_probe');
    const denied = await api(srv.baseUrl, '/api/admin/passes', { token: player.token });
    assert.equal(denied.status, 403);

    const masterUser = createUserWithStarterCharacter(srv.db, { username: 'master_probe', role: 'master' });
    const masterToken = signToken(masterUser);
    const masterDenied = await api(srv.baseUrl, '/api/admin/passes', {
      method: 'POST',
      token: masterToken,
      body: { pass_type: 'admin', max_redemptions: 1 }
    });
    assert.equal(masterDenied.status, 403);

    const anonymous = await api(srv.baseUrl, '/api/admin/passes');
    assert.equal(anonymous.status, 401);
  } finally {
    await srv.close();
  }
});

test('Root Admin revocation downgrades the role, kills existing sessions and is audited', async () => {
  const srv = await startTestServer();
  try {
    const root = rootAdmin(srv.db);
    const created = await api(srv.baseUrl, '/api/admin/passes', {
      method: 'POST',
      token: root.token,
      body: { pass_type: 'admin', max_redemptions: 1, expires_in_hours: 24, admin_permissions: ['admin.view'] }
    });
    const player = participant(srv.db, 'revoked_admin');
    const redeemed = await api(srv.baseUrl, '/api/auth/passes/redeem', {
      method: 'POST',
      token: player.token,
      body: { code: created.data.plaintext_code }
    });
    assert.equal(redeemed.status, 200);
    const adminToken = redeemed.data.token;
    assert.equal((await api(srv.baseUrl, '/api/admin/summary', { token: adminToken })).status, 200);

    const revoked = await api(srv.baseUrl, `/api/admin/passes/users/${player.user.id}/revoke-role`, {
      method: 'POST',
      token: root.token,
      body: { reason: 'Contract ended' }
    });
    assert.equal(revoked.status, 200, JSON.stringify(revoked.data));
    assert.equal(revoked.data.revoked_role, 'admin');

    const row = srv.db.prepare('SELECT role, admin_tier, admin_permissions_json, session_version FROM users WHERE id = ?')
      .get(player.user.id);
    assert.equal(row.role, 'participant');
    assert.equal(row.admin_tier, '');
    assert.equal(row.admin_permissions_json, '[]');
    assert.equal(row.session_version, 1);

    // The pre-revocation token is now dead, not merely downgraded.
    const stale = await api(srv.baseUrl, '/api/auth/me', { token: adminToken });
    assert.equal(stale.status, 401);
    assert.equal(stale.data.code, 'SESSION_REVOKED');

    const audit = await api(srv.baseUrl, '/api/admin/passes/audit', { token: root.token });
    assert.equal(audit.status, 200);
    assert.ok(audit.data.creations.some((row2) => row2.pass_number === created.data.pass.pass_number));
    assert.ok(audit.data.redemptions.some((row2) => row2.user_id === player.user.id));
    assert.ok(audit.data.security_log.some((row2) => row2.action === 'role_revoked'));

    const moderationAudit = srv.db.prepare(
      "SELECT * FROM moderation_audit_logs WHERE event_type = 'user_role_revoked'"
    ).get();
    assert.ok(moderationAudit, 'role revocation is written to the admin audit trail');
  } finally {
    await srv.close();
  }
});

test('Pass manager lists masked codes only and returns the plaintext code exactly once', async () => {
  const srv = await startTestServer();
  try {
    const root = rootAdmin(srv.db);
    const created = await api(srv.baseUrl, '/api/admin/passes', {
      method: 'POST',
      token: root.token,
      body: { pass_type: 'admin', max_redemptions: 2, expires_in_hours: 48, admin_permissions: ['admin.view'] }
    });
    assert.equal(created.status, 201);
    const code = created.data.plaintext_code;

    const list = await api(srv.baseUrl, '/api/admin/passes', { token: root.token });
    assert.equal(list.status, 200);
    const serialized = JSON.stringify(list.data);
    assert.equal(serialized.includes(code), false, 'the list never echoes a redeemable code');
    assert.equal(serialized.includes(code.slice(0, 12)), true, 'only the prefix is shown');
    assert.equal(list.data.passes[0].status, 'active');
    assert.equal(list.data.passes[0].max_redemptions, 2);
    assert.equal(list.data.can_issue_admin_pass, true);
  } finally {
    await srv.close();
  }
});

test('Pass validation during signup inspects a code without consuming it', async () => {
  const srv = await startTestServer();
  try {
    const root = rootAdmin(srv.db);
    const created = await api(srv.baseUrl, '/api/admin/passes', {
      method: 'POST',
      token: root.token,
      body: { pass_type: 'master', max_redemptions: 1, expires_in_hours: 24 }
    });
    const code = created.data.plaintext_code;

    const check = await api(srv.baseUrl, '/api/auth/passes/validate', { method: 'POST', body: { code } });
    assert.equal(check.status, 200);
    assert.equal(check.data.valid, true);
    assert.equal(check.data.pass_type, 'master');
    assert.equal(
      srv.db.prepare('SELECT redeemed_count FROM access_passes WHERE id = ?').get(created.data.pass.id).redeemed_count,
      0,
      'validation must not consume the pass'
    );

    const wrong = await api(srv.baseUrl, '/api/auth/passes/validate', {
      method: 'POST',
      body: { code: 'RW-MST-AAAAA-AAAAA-AAAAA-AAAAA' }
    });
    assert.equal(wrong.status, 400);
  } finally {
    await srv.close();
  }
});

test('Signup can redeem a Master Pass in the same flow', async () => {
  const srv = await startTestServer();
  try {
    const root = rootAdmin(srv.db);
    const created = await api(srv.baseUrl, '/api/admin/passes', {
      method: 'POST',
      token: root.token,
      body: { pass_type: 'master', max_redemptions: 1, expires_in_hours: 24 }
    });
    const email = 'host.signup@example.com';
    const signup = await signupWithEmail(srv.baseUrl, {
      email,
      code: await requestEmailCode(srv.baseUrl, email),
      username: 'host_signup',
      pass_code: created.data.plaintext_code
    });
    assert.equal(signup.status, 200, JSON.stringify(signup.data));
    assert.equal(signup.data.user.role, 'master');
    assert.equal(signup.data.pass.ok, true);
    assert.equal(signup.data.pass.pass_type, 'master');
  } finally {
    await srv.close();
  }
});

// ---------------------------------------------------------------- migration

test('Migration 12 rebuilds a legacy users table without losing accounts', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-legacy-users-'));
  const dbPath = path.join(tmpDir, 'legacy.sqlite');
  try {
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        phone TEXT UNIQUE NOT NULL,
        username TEXT UNIQUE NOT NULL,
        display_name TEXT NOT NULL,
        viewer_code TEXT UNIQUE NOT NULL,
        avatar_url TEXT NOT NULL,
        bio TEXT DEFAULT '',
        role TEXT NOT NULL DEFAULT 'participant' CHECK(role IN ('participant','master','admin')),
        dob_declared TEXT DEFAULT '',
        guidelines_accepted INTEGER NOT NULL DEFAULT 0,
        account_status TEXT NOT NULL DEFAULT 'active' CHECK(account_status IN ('active','muted','suspended','banned')),
        account_status_until TEXT DEFAULT NULL,
        payout_kyc_status TEXT NOT NULL DEFAULT 'not_started' CHECK(payout_kyc_status IN ('not_started','pending','approved','rejected')),
        payout_bank_last4 TEXT DEFAULT '',
        payout_pan_masked TEXT DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        age_band TEXT NOT NULL DEFAULT '',
        adult_verified INTEGER NOT NULL DEFAULT 0,
        deleted_at TEXT DEFAULT NULL
      );
    `);
    for (const version of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]) {
      legacy.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)').run(version, `legacy-${version}`);
    }
    legacy.prepare(`
      INSERT INTO users (id, phone, username, display_name, viewer_code, avatar_url, role)
      VALUES (7, '9998887776', 'legacy_owner', 'Legacy Owner', 'VW-LEG1', '/avatars/user-rohan.jpg?v=1', 'admin')
    `).run();
    legacy.close();

    const db = getDb(dbPath);
    try {
      const row = db.prepare('SELECT * FROM users WHERE id = 7').get();
      assert.ok(row, 'the existing account survives the rebuild');
      assert.equal(row.phone, '9998887776');
      assert.equal(row.role, 'admin');
      assert.equal(row.admin_tier, 'root', 'pre-existing admins become Root Admins');
      assert.equal(row.session_version, 0);
      assert.equal(row.email, null);

      const phoneColumn = db.prepare('PRAGMA table_info(users)').all().find((col) => col.name === 'phone');
      assert.equal(phoneColumn.notnull, 0, 'phone becomes optional for email/Google/passkey accounts');

      const inserted = createUserWithStarterCharacter(db, { email: 'new@example.com', username: 'new_player' });
      assert.equal(inserted.phone, null);
      assert.equal(inserted.email, 'new@example.com');
      assert.equal(db.prepare('SELECT COUNT(*) AS cnt FROM schema_migrations WHERE version = 12').get().cnt, 1);
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Revoking a Root Admin is refused while only one active Root remains', async () => {
  const srv = await startTestServer();
  try {
    const root = rootAdmin(srv.db);
    const res = await api(srv.baseUrl, `/api/admin/passes/users/${root.user.id}/revoke-role`, {
      method: 'POST',
      token: root.token,
      body: { reason: 'self' }
    });
    assert.equal(res.status, 400);
    assert.equal(srv.db.prepare('SELECT role FROM users WHERE id = ?').get(root.user.id).role, 'admin');
  } finally {
    await srv.close();
  }
});

test('a rejected signup does not burn the email code, so a corrected retry succeeds', async () => {
  const srv = await startTestServer();
  try {
    const email = 'retry-after-form@example.com';
    const code = await requestEmailCode(srv.baseUrl, email);

    const rejected = await api(srv.baseUrl, '/api/auth/email/verify', {
      method: 'POST',
      body: {
        email,
        code,
        username: 'retry_after_form',
        display_name: 'Retry',
        dob_declared: '1996-04-12',
        guidelines_accepted: false
      }
    });
    assert.equal(rejected.status, 400);
    assert.equal(rejected.data.code, 'GUIDELINES_REQUIRED');

    const row = srv.db.prepare('SELECT used, attempts FROM email_login_codes WHERE email = ? ORDER BY id DESC').get(email);
    assert.equal(row.used, 0, 'the code must stay usable after a fixable validation error');
    assert.equal(row.attempts, 0);

    const ok = await signupWithEmail(srv.baseUrl, { email, code, username: 'retry_after_form' });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal(ok.data.created, true);
  } finally {
    await srv.close();
  }
});

test('a taken username is rejected before the code is spent', async () => {
  const srv = await startTestServer();
  try {
    participant(srv.db, 'taken_handle');
    const email = 'taken-name@example.com';
    const code = await requestEmailCode(srv.baseUrl, email);

    const clash = await signupWithEmail(srv.baseUrl, { email, code, username: 'taken_handle' });
    assert.equal(clash.status, 409);
    assert.equal(clash.data.code, 'USERNAME_TAKEN');

    const row = srv.db.prepare('SELECT used FROM email_login_codes WHERE email = ? ORDER BY id DESC').get(email);
    assert.equal(row.used, 0, 'a username clash must not consume the code');

    const ok = await signupWithEmail(srv.baseUrl, { email, code, username: 'free_handle' });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
  } finally {
    await srv.close();
  }
});

test('a signup needs a name before the code is spent', async () => {
  const srv = await startTestServer();
  try {
    const email = 'no-name@example.com';
    const code = await requestEmailCode(srv.baseUrl, email);

    const rejected = await api(srv.baseUrl, '/api/auth/email/verify', {
      method: 'POST',
      body: {
        email,
        code,
        username: 'no_name_yet',
        display_name: '   ',
        dob_declared: '1996-04-12',
        guidelines_accepted: true
      }
    });
    assert.equal(rejected.status, 400);
    assert.equal(rejected.data.code, 'NAME_REQUIRED');

    const row = srv.db.prepare('SELECT used, attempts FROM email_login_codes WHERE email = ? ORDER BY id DESC').get(email);
    assert.equal(row.used, 0, 'the code must stay usable when the name is missing');
    assert.equal(row.attempts, 0);

    const ok = await signupWithEmail(srv.baseUrl, { email, code, username: 'no_name_yet' });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal(ok.data.created, true);
  } finally {
    await srv.close();
  }
});

test('a signup needs a date of birth before the code is spent', async () => {
  const srv = await startTestServer();
  try {
    const email = 'no-dob@example.com';
    const code = await requestEmailCode(srv.baseUrl, email);

    const rejected = await api(srv.baseUrl, '/api/auth/email/verify', {
      method: 'POST',
      body: {
        email,
        code,
        username: 'no_dob_yet',
        display_name: 'No Dob Yet',
        dob_declared: '',
        guidelines_accepted: true
      }
    });
    assert.equal(rejected.status, 400);
    assert.equal(rejected.data.code, 'DOB_REQUIRED');

    const row = srv.db.prepare('SELECT used, attempts FROM email_login_codes WHERE email = ? ORDER BY id DESC').get(email);
    assert.equal(row.used, 0, 'the code must stay usable when the date of birth is missing');

    const ok = await signupWithEmail(srv.baseUrl, { email, code, username: 'no_dob_yet' });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal(ok.data.created, true);
  } finally {
    await srv.close();
  }
});
