/**
 * Email + password sign-in.
 *
 * A password is proven once by an email code and then used on every later
 * sign-in, so the member does not wait for a code each time. Only a salted
 * scrypt hash is stored; the plaintext password never touches the database or
 * the logs.
 */
import crypto from 'node:crypto';

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 200;

// 128 * N * r bytes of memory (16 MB here) per hash. Node's default maxmem of
// 32 MB is enough, so no extra option is needed.
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LENGTH = 64;

/** Returns an error message, or '' when the password is usable. */
export function passwordProblem(value) {
  const text = String(value ?? '');
  if (!text) return 'Enter a password.';
  if (text.length < PASSWORD_MIN_LENGTH) {
    return `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`;
  }
  if (text.length > PASSWORD_MAX_LENGTH) {
    return `Password must be at most ${PASSWORD_MAX_LENGTH} characters.`;
  }
  return '';
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(String(password), salt, KEY_LENGTH, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P
  });
  return [
    'scrypt',
    SCRYPT_N,
    SCRYPT_R,
    SCRYPT_P,
    salt.toString('base64'),
    derived.toString('base64')
  ].join('$');
}

/**
 * True only when `password` reproduces the stored hash. A malformed or missing
 * hash is a failed check, never a pass.
 */
export function verifyPassword(password, stored) {
  const text = String(password ?? '');
  const parts = String(stored ?? '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, hashB64] = parts;
  const salt = Buffer.from(saltB64, 'base64');
  const expected = Buffer.from(hashB64, 'base64');
  if (!salt.length || !expected.length) return false;

  let derived;
  try {
    derived = crypto.scryptSync(text, salt, expected.length, {
      N: Number(n),
      r: Number(r),
      p: Number(p)
    });
  } catch {
    return false;
  }
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}
