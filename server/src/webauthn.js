/**
 * Minimal WebAuthn (passkey) verification built on `node:crypto`.
 *
 * No third-party service and no biometric data: the browser's authenticator
 * creates the key pair on the user's own device and only the PUBLIC key plus a
 * signature counter ever reaches this server.
 *
 * Supported attestation: `none` / self-attestation (which is what platform and
 * synced passkeys use). Attestation *statement* signatures are deliberately not
 * validated; the ceremony itself (challenge, origin, RP ID hash, user presence
 * and the assertion signature) is fully verified.
 */
import crypto from 'node:crypto';
import { config } from './config.js';

export const CHALLENGE_TTL_MS = 5 * 60 * 1000;

export function b64urlToBuffer(value) {
  const normalized = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  return Buffer.from(padded, 'base64');
}

export function bufferToB64url(buffer) {
  return Buffer.from(buffer).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeHeader(buffer, offset) {
  const first = buffer[offset];
  if (first === undefined) throw new Error('Unexpected end of CBOR input.');
  const major = first >> 5;
  const additional = first & 0x1f;
  let length = additional;
  let cursor = offset + 1;
  if (additional === 24) {
    length = buffer.readUInt8(cursor);
    cursor += 1;
  } else if (additional === 25) {
    length = buffer.readUInt16BE(cursor);
    cursor += 2;
  } else if (additional === 26) {
    length = buffer.readUInt32BE(cursor);
    cursor += 4;
  } else if (additional === 27) {
    const high = buffer.readUInt32BE(cursor);
    const low = buffer.readUInt32BE(cursor + 4);
    length = high * 2 ** 32 + low;
    cursor += 8;
  } else if (additional >= 28) {
    throw new Error('Indefinite-length CBOR is not supported.');
  }
  return { major, length, cursor };
}

/** Decodes the CBOR subset a WebAuthn attestation object and COSE key use. */
export function decodeCbor(buffer, offset = 0) {
  const { major, length, cursor } = decodeHeader(buffer, offset);
  if (major === 0) return { value: length, offset: cursor };
  if (major === 1) return { value: -1 - length, offset: cursor };
  if (major === 2) return { value: buffer.subarray(cursor, cursor + length), offset: cursor + length };
  if (major === 3) return { value: buffer.subarray(cursor, cursor + length).toString('utf8'), offset: cursor + length };
  if (major === 4) {
    const items = [];
    let next = cursor;
    for (let i = 0; i < length; i += 1) {
      const decoded = decodeCbor(buffer, next);
      items.push(decoded.value);
      next = decoded.offset;
    }
    return { value: items, offset: next };
  }
  if (major === 5) {
    const map = new Map();
    let next = cursor;
    for (let i = 0; i < length; i += 1) {
      const key = decodeCbor(buffer, next);
      const value = decodeCbor(buffer, key.offset);
      map.set(key.value, value.value);
      next = value.offset;
    }
    return { value: map, offset: next };
  }
  if (major === 6) {
    // Tag: the meaning is irrelevant for the fields we read.
    return decodeCbor(buffer, cursor);
  }
  if (major === 7) {
    if (length === 20) return { value: false, offset: cursor };
    if (length === 21) return { value: true, offset: cursor };
    if (length === 22) return { value: null, offset: cursor };
    return { value: null, offset: cursor };
  }
  throw new Error(`Unsupported CBOR major type ${major}.`);
}

export function defaultWebAuthnOrigins(cfg = config) {
  const configured = Array.isArray(cfg.webauthnOrigins) ? cfg.webauthnOrigins : [];
  if (configured.length) return configured;
  const fromClient = String(cfg.clientOrigin || '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry && entry !== '*')
    .map((entry) => {
      try {
        return new URL(entry).origin;
      } catch {
        return null;
      }
    })
    .filter(Boolean);
  if (fromClient.length) return [...new Set(fromClient)];
  return ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:4000', 'http://127.0.0.1:4000'];
}

export function getWebAuthnConfig(cfg = config) {
  return {
    rpId: cfg.webauthnRpId || 'localhost',
    rpName: cfg.webauthnRpName || 'Connecting Rooms',
    origins: defaultWebAuthnOrigins(cfg)
  };
}

function assertCeremony({ clientDataJson, expectedType, expectedChallenge, origins }) {
  let clientData;
  try {
    clientData = JSON.parse(clientDataJson.toString('utf8'));
  } catch {
    throw Object.assign(new Error('Malformed client data.'), { code: 'WEBAUTHN_BAD_CLIENT_DATA' });
  }
  if (clientData.type !== expectedType) {
    throw Object.assign(new Error(`Passkey ceremony type must be ${expectedType}.`), { code: 'WEBAUTHN_BAD_TYPE' });
  }
  const received = b64urlToBuffer(clientData.challenge);
  const expected = b64urlToBuffer(expectedChallenge);
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
    throw Object.assign(new Error('Passkey challenge did not match.'), { code: 'WEBAUTHN_BAD_CHALLENGE' });
  }
  const origin = String(clientData.origin || '');
  if (!origins.includes(origin)) {
    throw Object.assign(new Error(`Passkey origin ${origin || '(missing)'} is not allowed.`), { code: 'WEBAUTHN_BAD_ORIGIN' });
  }
  return clientData;
}

function parseAuthData(authData, rpId) {
  if (authData.length < 37) {
    throw Object.assign(new Error('Authenticator data is too short.'), { code: 'WEBAUTHN_BAD_AUTH_DATA' });
  }
  const rpIdHash = authData.subarray(0, 32);
  const expectedHash = crypto.createHash('sha256').update(rpId).digest();
  if (!crypto.timingSafeEqual(rpIdHash, expectedHash)) {
    throw Object.assign(new Error('Passkey was created for a different domain.'), { code: 'WEBAUTHN_BAD_RP_ID' });
  }
  const flags = authData[32];
  if (!(flags & 0x01)) {
    throw Object.assign(new Error('Passkey user presence flag is missing.'), { code: 'WEBAUTHN_NO_USER_PRESENCE' });
  }
  return {
    flags,
    signCount: authData.readUInt32BE(33),
    userVerified: Boolean(flags & 0x04),
    hasAttestedCredential: Boolean(flags & 0x40)
  };
}

function coseToJwk(cose) {
  if (!(cose instanceof Map)) {
    throw Object.assign(new Error('Credential public key is malformed.'), { code: 'WEBAUTHN_BAD_KEY' });
  }
  const kty = cose.get(1);
  const alg = cose.get(3);
  if (kty === 2) {
    const crv = cose.get(-1);
    if (crv !== 1) {
      throw Object.assign(new Error('Only P-256 passkeys are supported.'), { code: 'WEBAUTHN_UNSUPPORTED_KEY' });
    }
    const x = cose.get(-2);
    const y = cose.get(-3);
    if (!Buffer.isBuffer(x) || !Buffer.isBuffer(y)) {
      throw Object.assign(new Error('EC public key coordinates are missing.'), { code: 'WEBAUTHN_BAD_KEY' });
    }
    return {
      algorithm: alg === -7 ? -7 : -7,
      jwk: { kty: 'EC', crv: 'P-256', x: bufferToB64url(x), y: bufferToB64url(y), ext: true }
    };
  }
  if (kty === 3) {
    const n = cose.get(-1);
    const e = cose.get(-2);
    if (!Buffer.isBuffer(n) || !Buffer.isBuffer(e)) {
      throw Object.assign(new Error('RSA public key parameters are missing.'), { code: 'WEBAUTHN_BAD_KEY' });
    }
    return {
      algorithm: -257,
      jwk: { kty: 'RSA', n: bufferToB64url(n), e: bufferToB64url(e), ext: true }
    };
  }
  throw Object.assign(new Error('Unsupported passkey key type.'), { code: 'WEBAUTHN_UNSUPPORTED_KEY' });
}

export function verifyPasskeyRegistration({ credential, expectedChallenge, origins, rpId }) {
  const response = credential?.response || {};
  if (!response.clientDataJSON || !response.attestationObject) {
    throw Object.assign(new Error('Passkey registration response is incomplete.'), { code: 'WEBAUTHN_BAD_RESPONSE' });
  }
  const clientDataJson = b64urlToBuffer(response.clientDataJSON);
  assertCeremony({ clientDataJson, expectedType: 'webauthn.create', expectedChallenge, origins });

  const attestation = decodeCbor(b64urlToBuffer(response.attestationObject)).value;
  if (!(attestation instanceof Map)) {
    throw Object.assign(new Error('Attestation object is malformed.'), { code: 'WEBAUTHN_BAD_RESPONSE' });
  }
  const authData = attestation.get('authData');
  if (!Buffer.isBuffer(authData)) {
    throw Object.assign(new Error('Attestation data is missing.'), { code: 'WEBAUTHN_BAD_RESPONSE' });
  }
  // We request attestation `none`, so a statement must not be smuggled in.
  // Any other format is accepted for the ceremony but its statement is not
  // interpreted; the credential key and signature path are still verified.
  const format = attestation.get('fmt');
  if (format === 'none') {
    const statement = attestation.get('attStmt');
    if (statement instanceof Map && statement.size > 0) {
      throw Object.assign(new Error('Attestation "none" must not include a statement.'), {
        code: 'WEBAUTHN_BAD_ATTESTATION'
      });
    }
  }

  const parsed = parseAuthData(authData, rpId);
  if (!parsed.hasAttestedCredential || authData.length < 55) {
    throw Object.assign(new Error('Passkey registration is missing the credential key.'), { code: 'WEBAUTHN_BAD_RESPONSE' });
  }

  const credentialIdLength = authData.readUInt16BE(53);
  const credentialId = authData.subarray(55, 55 + credentialIdLength);
  if (!credentialId.length) {
    throw Object.assign(new Error('Passkey credential id is empty.'), { code: 'WEBAUTHN_BAD_RESPONSE' });
  }
  const coseKey = decodeCbor(authData, 55 + credentialIdLength).value;
  const { jwk, algorithm } = coseToJwk(coseKey);

  return {
    credentialId: bufferToB64url(credentialId),
    publicKeyJwk: jwk,
    algorithm,
    signCount: parsed.signCount,
    userVerified: parsed.userVerified,
    transports: Array.isArray(response.transports) ? response.transports.join(',') : ''
  };
}

export function verifyPasskeyAssertion({ credential, storedCredential, expectedChallenge, origins, rpId }) {
  const response = credential?.response || {};
  if (!response.clientDataJSON || !response.authenticatorData || !response.signature) {
    throw Object.assign(new Error('Passkey sign-in response is incomplete.'), { code: 'WEBAUTHN_BAD_RESPONSE' });
  }
  if (String(credential.id || credential.rawId || '') !== storedCredential.credential_id) {
    throw Object.assign(new Error('Passkey credential id did not match.'), { code: 'WEBAUTHN_BAD_CREDENTIAL' });
  }

  const clientDataJson = b64urlToBuffer(response.clientDataJSON);
  assertCeremony({ clientDataJson, expectedType: 'webauthn.get', expectedChallenge, origins });

  const authData = b64urlToBuffer(response.authenticatorData);
  const parsed = parseAuthData(authData, rpId);
  const clientHash = crypto.createHash('sha256').update(clientDataJson).digest();
  const signedData = Buffer.concat([authData, clientHash]);
  const signature = b64urlToBuffer(response.signature);

  let jwk;
  try {
    jwk = JSON.parse(storedCredential.public_key_jwk);
  } catch {
    throw Object.assign(new Error('Stored passkey is unreadable.'), { code: 'WEBAUTHN_BAD_KEY' });
  }
  let verified = false;
  try {
    const key = crypto.createPublicKey({ key: jwk, format: 'jwk' });
    verified = crypto.verify('sha256', signedData, key, signature);
  } catch {
    verified = false;
  }
  if (!verified) {
    throw Object.assign(new Error('Passkey signature did not verify.'), { code: 'WEBAUTHN_BAD_SIGNATURE' });
  }

  // A counter of 0 means the authenticator does not implement one (common for
  // synced passkeys). Otherwise it must move strictly forward, which catches a
  // cloned credential.
  const previous = Number(storedCredential.sign_count) || 0;
  if (parsed.signCount !== 0 && previous !== 0 && parsed.signCount <= previous) {
    throw Object.assign(new Error('Passkey counter did not advance.'), { code: 'WEBAUTHN_COUNTER_REPLAY' });
  }

  return { newSignCount: parsed.signCount, userVerified: parsed.userVerified };
}

export function startChallenge(db, { kind, userId = null, email = '' }) {
  const challenge = bufferToB64url(crypto.randomBytes(32));
  const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS).toISOString();
  db.prepare(`
    INSERT INTO webauthn_challenges (challenge, user_id, kind, email, expires_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(challenge, userId, kind, String(email || '').toLowerCase(), expiresAt);
  db.prepare("DELETE FROM webauthn_challenges WHERE datetime(expires_at) < datetime('now', '-1 day')").run();
  return { challenge, expiresAt };
}

/** Single-use: marks the stored challenge used and returns it, or null. */
export function consumeChallenge(db, { challenge, kind }) {
  const row = db.prepare(`
    SELECT * FROM webauthn_challenges
    WHERE challenge = ? AND kind = ? AND used = 0 AND datetime(expires_at) > datetime('now')
  `).get(String(challenge || ''), kind);
  if (!row) return null;
  const marked = db.prepare('UPDATE webauthn_challenges SET used = 1 WHERE challenge = ? AND used = 0').run(row.challenge);
  if (marked.changes !== 1) return null;
  return row;
}
