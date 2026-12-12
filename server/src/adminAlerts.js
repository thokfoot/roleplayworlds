/**
 * Admin alert email.
 *
 * Everything the owner should hear about lands in one inbox: a new signup, a
 * photo waiting for approval, a report or red flag, an appeal, an account
 * deletion request, a payout KYC. Delivery uses the same Resend account that
 * sends login codes, so no extra service is needed.
 *
 * A failed alert never breaks the request that caused it: `notifyAdmin` fires
 * the message and logs the failure.
 */
import { config } from './config.js';

const SUBJECT_PREFIX = '[Connecting Rooms]';

// ADMIN_ALERT_EMAIL takes a comma-separated list, so the owner can keep two
// inboxes (Yahoo and Gmail) in the loop.
export function adminAlertRecipients(cfg = config) {
  const raw = String(cfg.adminAlertEmail || cfg.adminLoginEmail || 'connectingrooms@yahoo.com');
  const list = raw.split(',').map((item) => item.trim().toLowerCase()).filter(Boolean);
  return list.length ? [...new Set(list)] : ['connectingrooms@yahoo.com'];
}

export function isAdminAlertConfigured(cfg = config) {
  return Boolean(cfg.resendApiKey && cfg.otpEmailFrom && adminAlertRecipients(cfg).length);
}

export function adminAlertText({ lines = [], panelPath = '' }) {
  const out = [...lines];
  const origin = String(config.clientOrigin || '').replace(/\/$/, '');
  if (origin && origin !== '*') {
    out.push('', `Open the admin panel: ${origin}${panelPath || ''}`);
  }
  out.push('', 'Connecting Rooms · automatic admin alert');
  return out.join('\n');
}

export async function sendAdminAlert({ subject, lines = [], panelPath = '', cfg = config }) {
  if (!isAdminAlertConfigured(cfg)) {
    console.warn('[admin-alert] skipped: RESEND_API_KEY / OTP_EMAIL_FROM / ADMIN_ALERT_EMAIL is not set');
    return { sent: false, reason: 'not_configured' };
  }

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${cfg.resendApiKey}`
    },
    body: JSON.stringify({
      from: cfg.otpEmailFrom,
      to: adminAlertRecipients(cfg),
      subject: `${SUBJECT_PREFIX} ${subject}`,
      text: adminAlertText({ lines, panelPath })
    }),
    signal: AbortSignal.timeout(8000)
  });

  if (!response.ok) {
    throw new Error(`admin alert delivery failed (${response.status})`);
  }
  return { sent: true };
}

/**
 * Fire-and-forget alert. Safe to call from any route: it never throws and never
 * holds up the response.
 */
export function notifyAdmin(subject, lines = [], { panelPath = '', cfg = config } = {}) {
  sendAdminAlert({ subject, lines, panelPath, cfg }).catch((err) => {
    console.error('[admin-alert]', subject, '->', err.message);
  });
}

export function alertTimeLabel(date = new Date()) {
  return new Date(date).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
}
