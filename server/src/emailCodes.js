/**
 * Email login codes.
 *
 * Delivery uses Resend's HTTP API when RESEND_API_KEY + OTP_EMAIL_FROM are set
 * (free tier, no card). In development `AUTH_DEMO_EMAIL_CODE=true` prints the
 * code to the server log instead, so testing costs nothing and needs no
 * account. No SMS, no voice call and no paid verification is involved.
 */
import crypto from 'node:crypto';
import { config } from './config.js';

export const EMAIL_CODE_TTL_MINUTES = 10;
export const EMAIL_CODE_MAX_ATTEMPTS = 6;

export function normalizeEmail(raw) {
  return String(raw || '').trim().toLowerCase();
}

export function isValidEmail(email) {
  const value = normalizeEmail(email);
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export function hashEmailCode(code) {
  return crypto.createHash('sha256').update(String(code || '').trim()).digest('hex');
}

export function generateEmailCode() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

/**
 * Seconds left before another code may be mailed to the same address for the
 * same purpose. Stops a client (or a script) from using the endpoint as a mail
 * cannon against one inbox even when the IP keeps changing.
 */
export function emailCodeCooldownRemainingSeconds(db, { email, purpose = 'login', cooldownSeconds = 60 } = {}) {
  if (!Number.isFinite(cooldownSeconds) || cooldownSeconds <= 0) return 0;
  const row = db.prepare(`
    SELECT created_at FROM email_login_codes
    WHERE email = ? AND purpose = ?
    ORDER BY id DESC LIMIT 1
  `).get(normalizeEmail(email), purpose);
  if (!row) return 0;
  const createdMs = Date.parse(`${String(row.created_at).replace(' ', 'T')}Z`);
  if (!Number.isFinite(createdMs)) return 0;
  const remaining = Math.ceil((createdMs + cooldownSeconds * 1000 - Date.now()) / 1000);
  return remaining > 0 ? remaining : 0;
}

export function isEmailCodeDeliveryConfigured(cfg = config) {
  return Boolean(cfg.resendApiKey && cfg.otpEmailFrom);
}

export function isEmailCodeDeliveryAvailable(cfg = config) {
  return isEmailCodeDeliveryConfigured(cfg) || cfg.authDemoEmailCode;
}

function signInCodeHtml(code) {
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#f1f5f9;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">
<div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;padding:24px">
<p style="margin:0 0 4px;font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#0f766e;font-weight:700">Connecting Rooms</p>
<h1 style="margin:0 0 12px;font-size:19px;color:#0f172a">Your sign-in code</h1>
<p style="margin:0 0 14px;font-size:14px;color:#334155">Enter this code to finish signing in:</p>
<p style="margin:0 0 14px;font-size:30px;letter-spacing:.24em;font-weight:700;color:#0f172a">${code}</p>
<p style="margin:0;font-size:13px;color:#475569">It expires in ${EMAIL_CODE_TTL_MINUTES} minutes and works once.</p>
<p style="margin:14px 0 0;font-size:13px;color:#94a3b8">If you did not try to sign in, ignore this email. Never share this code with anyone.</p>
</div></body></html>`;
}

function emailBody(code) {
  return [
    `Your Connecting Rooms sign-in code is ${code}.`,
    '',
    `It expires in ${EMAIL_CODE_TTL_MINUTES} minutes and works once.`,
    'If you did not try to sign in, ignore this email — nobody can use the code without it.',
    '',
    'Never share this code with anyone.'
  ].join('\n');
}

export async function sendLoginCodeEmail({ email, code, cfg = config }) {
  // The development switch wins over any provider credentials in `.env`, so a
  // local test never depends on a real (possibly revoked) mail key.
  if (cfg.authDemoEmailCode) {
    console.log(`[auth] email login code for ${email}: ${code} (expires in ${EMAIL_CODE_TTL_MINUTES}m)`);
    return { channel: 'dev_log' };
  }

  if (isEmailCodeDeliveryConfigured(cfg)) {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${cfg.resendApiKey}`
      },
      body: JSON.stringify({
        from: cfg.otpEmailFrom,
        to: [email],
        subject: 'Your Connecting Rooms sign-in code',
        text: emailBody(code),
        html: signInCodeHtml(code)
      }),
      signal: AbortSignal.timeout(6000)
    });
    if (!response.ok) {
      throw new Error(`Email delivery failed (${response.status}).`);
    }
    return { channel: 'email' };
  }

  throw Object.assign(new Error('Email sign-in is not configured for this deployment.'), {
    code: 'EMAIL_NOT_CONFIGURED',
    statusCode: 503
  });
}
