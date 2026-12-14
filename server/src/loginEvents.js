/**
 * One small row per successful sign-in.
 *
 * The owner asked for "who signed in, and when". A row is written only after
 * the server has accepted the credentials, so the table is a sign-in history,
 * not a record of attempts. Failed attempts stay in security_audit_logs.
 *
 * The email is copied here on purpose: it shows which address was used, even
 * if the member later changes the account email. No secret is stored, and the
 * write never fails a sign-in.
 */

const MAX_EMAIL = 160;
const MAX_METHOD = 32;
const MAX_IP_HASH = 64;
const MAX_USER_AGENT = 240;

export const LOGIN_METHODS = {
  PASSWORD: 'email_password',
  EMAIL_CODE: 'email_code',
  GOOGLE: 'google',
  PASSKEY: 'passkey',
  PHONE_OTP: 'phone_otp',
  ACCESS_CODE: 'access_code',
  ADMIN_PASSWORD: 'admin_password'
};

export function recordLoginEvent(db, {
  userId = null,
  email = '',
  method = '',
  ipHash = '',
  userAgent = ''
} = {}) {
  const id = Number(userId);
  if (!Number.isInteger(id) || id <= 0) return null;
  try {
    db.prepare(`
      INSERT INTO login_events (user_id, email, method, ip_hash, user_agent, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      id,
      String(email || '').trim().toLowerCase().slice(0, MAX_EMAIL),
      String(method || 'unknown').slice(0, MAX_METHOD),
      String(ipHash || '').slice(0, MAX_IP_HASH),
      String(userAgent || '').slice(0, MAX_USER_AGENT),
      new Date().toISOString()
    );
    return true;
  } catch {
    // A sign-in must never fail because its history row could not be written.
    return null;
  }
}
