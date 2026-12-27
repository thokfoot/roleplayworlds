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
 *
 * Each alert carries a tag in its subject, `[Connecting Rooms] [Signup] ...`,
 * so the Yahoo inbox can sort it with a filter on that one word. Six tags, six
 * folders: Signup, Safety, Community, Approval, Appeal, Account.
 */
import { config } from './config.js';

const SUBJECT_PREFIX = '[Connecting Rooms]';

// The subject line a filter reads. Keep a tag short and single-word: Yahoo
// filters match on "subject contains".
export function adminAlertSubject(subject, tag = '') {
  const cleanTag = String(tag || '').replace(/[^A-Za-z]/g, '');
  return `${SUBJECT_PREFIX}${cleanTag ? ` [${cleanTag}]` : ''} ${subject}`;
}

// ADMIN_ALERT_EMAIL takes a comma-separated list. The owner uses one inbox:
// connectingrooms@yahoo.com.
export function adminAlertRecipients(cfg = config) {
  const raw = String(cfg.adminAlertEmail || cfg.adminLoginEmail || 'connectingrooms@yahoo.com');
  const list = raw.split(',').map((item) => item.trim().toLowerCase()).filter(Boolean);
  return list.length ? [...new Set(list)] : ['connectingrooms@yahoo.com'];
}

export function isAdminAlertConfigured(cfg = config) {
  return Boolean(cfg.resendApiKey && cfg.otpEmailFrom && adminAlertRecipients(cfg).length);
}

export function adminAlertText({ lines = [], panelPath = '', linkLabel = 'Open the admin panel' }) {
  const out = [...lines];
  const origin = String(config.clientOrigin || '').replace(/\/$/, '');
  if (origin && origin !== '*') {
    out.push('', `${linkLabel}: ${origin}${panelPath || ''}`);
  }
  out.push('', 'Connecting Rooms · automatic admin alert');
  return out.join('\n');
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

// A plain-text-only mail from a young domain reads like bulk mail to Yahoo and
// Gmail. A small HTML part with the same words keeps it in the inbox.
export function adminAlertHtml({ subject = '', lines = [], panelPath = '', linkLabel = 'Open the admin panel' }) {
  const origin = String(config.clientOrigin || '').replace(/\/$/, '');
  const link = origin && origin !== '*' ? `${origin}${panelPath || ''}` : '';
  const rows = lines.map((line) => {
    const at = String(line).indexOf(': ');
    const label = at > 0 ? String(line).slice(0, at) : '';
    const value = at > 0 ? String(line).slice(at + 2) : String(line);
    if (!label) return `<p style="margin:0 0 6px;color:#334155">${escapeHtml(value)}</p>`;
    return `<p style="margin:0 0 6px"><span style="color:#64748b">${escapeHtml(label)}:</span> <strong style="color:#0f172a">${escapeHtml(value)}</strong></p>`;
  }).join('');
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#f1f5f9;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;padding:22px 24px">
<p style="margin:0 0 4px;font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#0f766e;font-weight:700">Connecting Rooms</p>
<h1 style="margin:0 0 16px;font-size:19px;line-height:1.3;color:#0f172a">${escapeHtml(subject)}</h1>
${rows}
${link ? `<p style="margin:18px 0 0"><a href="${escapeHtml(link)}" style="display:inline-block;background:#0f766e;color:#ffffff;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:999px;font-size:14px">${escapeHtml(linkLabel)}</a></p>` : ''}
<p style="margin:20px 0 0;border-top:1px solid #e2e8f0;padding-top:12px;font-size:11px;color:#94a3b8">Automatic alert from connecting-rooms.online</p>
</div></body></html>`;
}

export async function sendAdminAlert({ subject, lines = [], panelPath = '', linkLabel = 'Open the admin panel', tag = '', cfg = config }) {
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
      reply_to: adminAlertRecipients(cfg)[0],
      subject: adminAlertSubject(subject, tag),
      text: adminAlertText({ lines, panelPath, linkLabel }),
      html: adminAlertHtml({ subject, lines, panelPath, linkLabel })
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
export function notifyAdmin(subject, lines = [], { panelPath = '', linkLabel = 'Open the admin panel', tag = '', cfg = config } = {}) {
  sendAdminAlert({ subject, lines, panelPath, linkLabel, tag, cfg }).catch((err) => {
    console.error('[admin-alert]', subject, '->', err.message);
  });
}

export function alertTimeLabel(date = new Date()) {
  return new Date(date).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
}
