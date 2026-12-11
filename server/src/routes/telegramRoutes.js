import express from 'express';
import { config } from '../config.js';
import { createRateLimiter, getClientIp } from '../rateLimit.js';
import { sendTelegramMessage } from '../otpDelivery.js';

const LINK_TTL_MINUTES = 15;

function normalizePhone(raw) {
  return String(raw || '').replace(/\D/g, '').slice(-10);
}

const CONTACT_KEYBOARD = {
  keyboard: [[{ text: 'Share my phone', request_contact: true }]],
  resize_keyboard: true,
  one_time_keyboard: true
};

/**
 * Telegram Bot API webhook.
 *
 * Linking is deliberately two-step: the site issues a short-lived token, the
 * user opens `https://t.me/<bot>?start=<token>`, and the bot then asks for a
 * contact share (`request_contact`). The shared number must equal the number
 * the token was issued for, so knowing a token can never redirect another
 * person's OTP to the attacker's chat.
 */
export function createTelegramRoutes(db) {
  const router = express.Router();

  const webhookLimiter = createRateLimiter({
    db,
    windowMs: 60 * 1000,
    max: 120,
    keyGenerator: (req) => `tg:webhook:${getClientIp(req)}`,
    message: 'Too many Telegram webhook calls. Please retry shortly.'
  });

  async function reply(chatId, text, extra = {}) {
    if (!config.telegramBotToken) return;
    try {
      await sendTelegramMessage(chatId, text, config, extra);
    } catch (err) {
      console.error('Telegram reply failed:', err.message);
    }
  }

  async function handleMessage(message) {
    const chatId = String(message.chat?.id || '');
    if (!chatId) return;
    const text = String(message.text || '').trim();
    const telegramUserId = message.from?.id ? String(message.from.id) : null;

    if (message.contact) {
      const tokenRow = db.prepare(`
        SELECT * FROM telegram_link_tokens
        WHERE chat_id = ? AND used = 0 AND expires_at > ?
        ORDER BY rowid DESC LIMIT 1
      `).get(chatId, new Date().toISOString());

      if (!tokenRow) {
        await reply(chatId, 'This link expired. Open Connecting Rooms, choose "Get OTP on Telegram" again, and share your phone.');
        return;
      }

      const sharedPhone = normalizePhone(message.contact.phone_number);
      if (sharedPhone.length !== 10 || sharedPhone !== tokenRow.phone) {
        await reply(chatId, 'That phone number does not match the number you started the link with. Open Connecting Rooms and try again.');
        return;
      }

      db.prepare(`
        INSERT INTO telegram_links (phone, chat_id, telegram_user_id, linked_at)
        VALUES (?, ?, ?, datetime('now'))
        ON CONFLICT(phone) DO UPDATE SET
          chat_id = excluded.chat_id,
          telegram_user_id = excluded.telegram_user_id,
          linked_at = excluded.linked_at
      `).run(sharedPhone, chatId, telegramUserId);
      db.prepare('UPDATE telegram_link_tokens SET used = 1 WHERE token = ?').run(tokenRow.token);

      await reply(chatId, 'Linked ✅ Connecting Rooms login codes will now arrive in this chat. Send /unlink anytime to stop.');
      return;
    }

    if (/^\/unlink(?:@\w+)?\b/.test(text)) {
      db.prepare('DELETE FROM telegram_links WHERE chat_id = ?').run(chatId);
      await reply(chatId, 'Unlinked. You will no longer receive Connecting Rooms codes here.');
      return;
    }

    const startMatch = text.match(/^\/start(?:@\w+)?\s+(\S+)/);
    if (startMatch) {
      const token = startMatch[1].trim();
      const row = db.prepare(`
        SELECT * FROM telegram_link_tokens
        WHERE token = ? AND used = 0 AND expires_at > ?
      `).get(token, new Date().toISOString());
      if (!row) {
        await reply(chatId, 'This link expired. Open Connecting Rooms and choose "Get OTP on Telegram" again.');
        return;
      }
      db.prepare('UPDATE telegram_link_tokens SET chat_id = ? WHERE token = ?').run(chatId, token);
      await reply(
        chatId,
        'Tap "Share my phone" below so we can confirm this number belongs to you.',
        { reply_markup: CONTACT_KEYBOARD }
      );
      return;
    }

    if (/^\/start(?:@\w+)?$/.test(text)) {
      await reply(chatId, 'Open Connecting Rooms, choose "Get OTP on Telegram", then tap the link that is generated.');
    }
  }

  router.post('/webhook', webhookLimiter, async (req, res) => {
    if (config.telegramWebhookSecret) {
      const provided = String(req.get('x-telegram-bot-api-secret-token') || '');
      if (provided !== config.telegramWebhookSecret) {
        return res.status(401).json({ error: 'Invalid Telegram webhook secret.' });
      }
    }
    const message = req.body?.message || req.body?.edited_message;
    if (message) {
      try {
        await handleMessage(message);
      } catch (err) {
        console.error('Telegram webhook handler failed:', err.message);
      }
    }
    return res.json({ ok: true });
  });

  return router;
}

export { LINK_TTL_MINUTES };
