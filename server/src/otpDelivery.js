/**
 * Real OTP delivery.
 *
 * Channel order is Telegram (only if this phone has linked a chat) -> email
 * (only if an address was supplied and Resend is configured) -> the legacy
 * `OTP_WEBHOOK_URL` SMS adapter. The first channel that accepts the message
 * wins; when every attempt fails the caller deletes the stored code and
 * responds 502, so a code is never left valid but undelivered.
 */
import { config } from './config.js';

export const OTP_TTL_MINUTES = 10;

export function isTelegramConfigured(cfg = config) {
  return Boolean(cfg.telegramBotToken);
}

export function isEmailOtpConfigured(cfg = config) {
  return Boolean(cfg.resendApiKey && cfg.otpEmailFrom);
}

export function hasOtpDeliveryChannel(cfg = config) {
  return Boolean(cfg.otpWebhookUrl) || isTelegramConfigured(cfg) || isEmailOtpConfigured(cfg);
}

export function otpDeliveryKind(cfg = config) {
  if (isTelegramConfigured(cfg)) return 'telegram';
  if (isEmailOtpConfigured(cfg)) return 'email';
  if (cfg.otpWebhookUrl) return 'webhook';
  return 'unconfigured';
}

export function otpMessage(code) {
  return `Your Connecting Rooms OTP is ${code}. It expires in ${OTP_TTL_MINUTES} minutes. Never share it with anyone.`;
}

export async function sendTelegramMessage(chatId, text, cfg = config, extra = {}) {
  if (!isTelegramConfigured(cfg)) {
    throw new Error('Telegram is not configured.');
  }
  const response = await fetch(`https://api.telegram.org/bot${cfg.telegramBotToken}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      disable_web_page_preview: true,
      ...extra
    }),
    signal: AbortSignal.timeout(5000)
  });
  if (!response.ok) {
    throw new Error(`telegram status ${response.status}`);
  }
  return response;
}

async function sendTelegramOtp(chatId, code, cfg) {
  await sendTelegramMessage(chatId, otpMessage(code), cfg);
  return { channel: 'telegram' };
}

async function sendEmailOtp({ email, code, cfg }) {
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${cfg.resendApiKey}`
    },
    body: JSON.stringify({
      from: cfg.otpEmailFrom,
      to: [email],
      subject: 'Your Connecting Rooms login code',
      text: otpMessage(code)
    }),
    signal: AbortSignal.timeout(5000)
  });
  if (!response.ok) {
    throw new Error(`email status ${response.status}`);
  }
  return { channel: 'email' };
}

async function sendWebhookOtp({ phone, code, cfg }) {
  const headers = { 'content-type': 'application/json' };
  if (cfg.otpWebhookToken) {
    headers.authorization = `Bearer ${cfg.otpWebhookToken}`;
  }
  const response = await fetch(cfg.otpWebhookUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({ phone, code, message: otpMessage(code) }),
    signal: AbortSignal.timeout(5000)
  });
  if (!response.ok) {
    throw new Error(`webhook status ${response.status}`);
  }
  return { channel: 'webhook' };
}

/**
 * Deliver one OTP code. Throws when no channel is configured or every
 * configured channel rejects the message.
 */
export async function deliverOtp(db, { phone, code, email = '', cfg = config }) {
  const attempts = [];

  if (isTelegramConfigured(cfg)) {
    const link = db.prepare('SELECT chat_id FROM telegram_links WHERE phone = ?').get(phone);
    if (link?.chat_id) {
      attempts.push({ channel: 'telegram', run: () => sendTelegramOtp(link.chat_id, code, cfg) });
    }
  }
  if (email && isEmailOtpConfigured(cfg)) {
    attempts.push({ channel: 'email', run: () => sendEmailOtp({ email, code, cfg }) });
  }
  if (cfg.otpWebhookUrl) {
    attempts.push({ channel: 'webhook', run: () => sendWebhookOtp({ phone, code, cfg }) });
  }

  if (!attempts.length) {
    throw new Error('No OTP delivery channel is configured.');
  }

  let lastError = null;
  for (const attempt of attempts) {
    try {
      return await attempt.run();
    } catch (err) {
      lastError = err;
      console.error(`OTP ${attempt.channel} delivery failed:`, err.message);
    }
  }
  throw lastError;
}
