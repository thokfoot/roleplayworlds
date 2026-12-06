/**
 * Google Sign-In verification without an SDK or paid service.
 *
 * The browser obtains an ID token from Google Identity Services (free), and
 * this module verifies its RS256 signature against Google's public JWKS, then
 * checks issuer, audience, expiry and verified email. Cost: ₹0 — Google does
 * not charge for OAuth/OpenID Connect sign-in.
 *
 * `createGoogleVerifier` takes an injectable fetch so tests can serve a local
 * JWKS and prove the signature path without network access.
 */
import crypto from 'node:crypto';

const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const GOOGLE_ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];
const JWKS_TTL_MS = 60 * 60 * 1000;

function b64urlJson(segment) {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
}

async function defaultFetchJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error(`Google key fetch failed (${response.status}).`);
  return response.json();
}

export function createGoogleVerifier({ clientId, fetchJson = defaultFetchJson, jwksUrl = GOOGLE_JWKS_URL } = {}) {
  let cache = { keys: [], fetchedAt: 0 };

  async function getKeys(force = false) {
    if (!force && cache.keys.length && Date.now() - cache.fetchedAt < JWKS_TTL_MS) return cache.keys;
    const body = await fetchJson(jwksUrl);
    cache = { keys: Array.isArray(body?.keys) ? body.keys : [], fetchedAt: Date.now() };
    return cache.keys;
  }

  return async function verifyGoogleIdToken(idToken) {
    const configuredClientId = clientId || '';
    if (!configuredClientId) {
      throw Object.assign(new Error('Google Sign-In is not configured on this deployment.'), {
        code: 'GOOGLE_NOT_CONFIGURED',
        statusCode: 503
      });
    }
    const parts = String(idToken || '').split('.');
    if (parts.length !== 3) {
      throw Object.assign(new Error('Google credential is malformed.'), { code: 'GOOGLE_BAD_TOKEN', statusCode: 400 });
    }
    const header = b64urlJson(parts[0]);
    const payload = b64urlJson(parts[1]);
    if (header.alg !== 'RS256') {
      throw Object.assign(new Error('Google credential must be RS256.'), { code: 'GOOGLE_BAD_TOKEN', statusCode: 400 });
    }

    let keys = await getKeys();
    let jwk = keys.find((key) => key.kid === header.kid) || null;
    if (!jwk) {
      keys = await getKeys(true);
      jwk = keys.find((key) => key.kid === header.kid) || null;
    }
    if (!jwk) {
      throw Object.assign(new Error('Google signing key is unknown.'), { code: 'GOOGLE_BAD_TOKEN', statusCode: 401 });
    }

    const signature = Buffer.from(parts[2].replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    const key = crypto.createPublicKey({ key: jwk, format: 'jwk' });
    const verified = crypto.verify(
      'RSA-SHA256',
      Buffer.from(`${parts[0]}.${parts[1]}`),
      key,
      signature
    );
    if (!verified) {
      throw Object.assign(new Error('Google credential signature did not verify.'), { code: 'GOOGLE_BAD_TOKEN', statusCode: 401 });
    }

    if (!GOOGLE_ISSUERS.includes(String(payload.iss || ''))) {
      throw Object.assign(new Error('Google credential issuer is wrong.'), { code: 'GOOGLE_BAD_TOKEN', statusCode: 401 });
    }
    const audience = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!audience.includes(configuredClientId)) {
      throw Object.assign(new Error('Google credential audience is wrong.'), { code: 'GOOGLE_BAD_TOKEN', statusCode: 401 });
    }
    // `azp` names the party the token was issued to; if present it must be this
    // client, otherwise a token minted for another app could be replayed here.
    if (payload.azp !== undefined && String(payload.azp) !== configuredClientId) {
      throw Object.assign(new Error('Google credential authorized party is wrong.'), { code: 'GOOGLE_BAD_TOKEN', statusCode: 401 });
    }
    const nowSeconds = Math.floor(Date.now() / 1000);
    if (!payload.exp || Number(payload.exp) <= nowSeconds - 30) {
      throw Object.assign(new Error('Google credential has expired.'), { code: 'GOOGLE_TOKEN_EXPIRED', statusCode: 401 });
    }
    if (payload.email_verified !== true && payload.email_verified !== 'true') {
      throw Object.assign(new Error('Google account email is not verified.'), { code: 'GOOGLE_EMAIL_UNVERIFIED', statusCode: 403 });
    }
    if (!payload.sub || !payload.email) {
      throw Object.assign(new Error('Google credential is missing identity claims.'), { code: 'GOOGLE_BAD_TOKEN', statusCode: 401 });
    }

    return {
      subject: String(payload.sub),
      email: String(payload.email).trim().toLowerCase(),
      name: payload.name ? String(payload.name) : ''
    };
  };
}
