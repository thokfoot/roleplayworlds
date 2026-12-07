#!/usr/bin/env node
/**
 * Register (or inspect) the Telegram OTP webhook for this deployment.
 *
 *   npm --prefix server run telegram:webhook
 *
 * Requires TELEGRAM_BOT_TOKEN and CLIENT_ORIGIN. TELEGRAM_WEBHOOK_SECRET is
 * sent as Telegram's secret_token so the API can reject forged updates.
 */
import { config } from '../src/config.js';

async function telegram(method, payload) {
  const response = await fetch(`https://api.telegram.org/bot${config.telegramBotToken}/${method}`, {
    method: payload ? 'POST' : 'GET',
    headers: payload ? { 'content-type': 'application/json' } : undefined,
    body: payload ? JSON.stringify(payload) : undefined,
    signal: AbortSignal.timeout(10_000)
  });
  return response.json();
}

function fail(message) {
  console.error(`✖ ${message}`);
  process.exit(1);
}

if (!config.telegramBotToken) fail('TELEGRAM_BOT_TOKEN is not set.');
if (!config.clientOrigin || config.clientOrigin === '*') {
  fail('CLIENT_ORIGIN must be an explicit public origin (for example https://yourdomain.com).');
}

const base = config.clientOrigin.replace(/\/+$/, '');
const webhookUrl = `${base}/api/telegram/webhook`;

const me = await telegram('getMe');
if (!me.ok) fail(`Bot token rejected by Telegram: ${me.description || 'unknown error'}`);
console.log(`Bot: @${me.result.username}`);

const set = await telegram('setWebhook', {
  url: webhookUrl,
  ...(config.telegramWebhookSecret ? { secret_token: config.telegramWebhookSecret } : {}),
  allowed_updates: ['message', 'edited_message'],
  drop_pending_updates: true
});
if (!set.ok) fail(`setWebhook failed: ${set.description || 'unknown error'}`);

const info = await telegram('getWebhookInfo');
const result = info.result || {};
console.log(`Webhook: ${result.url}`);
console.log(`Pending updates: ${result.pending_update_count ?? 0}`);
if (result.last_error_message) {
  console.log(`Last Telegram delivery error: ${result.last_error_message}`);
}
if (config.telegramBotUsername && !me.result.username) {
  console.log('Hint: set TELEGRAM_BOT_USERNAME to the username above for deep links.');
}
console.log('Done. Link flow: app → "Get OTP on Telegram" → bot → "Share my phone".');
