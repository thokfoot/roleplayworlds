// Loaded with `node --test --import ./tests/setup-env.mjs` before any test file.
//
// `server/.env` is developer/deployment configuration: it can hold real
// credentials and production switches (DEMO_OTP_MODE=false, a live Telegram
// token). Tests must not inherit those, so pin the values the suite relies on
// before src/config.js runs dotenv (dotenv never overrides existing env vars).
process.env.DEMO_OTP_MODE = 'true';
process.env.CLIENT_ORIGIN = '*';
process.env.AUTH_MODE = '';
process.env.OTP_WEBHOOK_URL = '';
process.env.OTP_WEBHOOK_TOKEN = '';
process.env.TELEGRAM_BOT_TOKEN = '';
process.env.TELEGRAM_BOT_USERNAME = '';
process.env.TELEGRAM_WEBHOOK_SECRET = '';
process.env.RESEND_API_KEY = '';
process.env.OTP_EMAIL_FROM = '';
process.env.EMAIL_CODE_RESEND_COOLDOWN_SECONDS = '0';
// Tests must never reach a real text provider: a developer .env can enable one,
// and AI calls would make the suite slow, flaky and quota-hungry.
process.env.AI_CHAT_PROVIDER = 'off';
process.env.AI_CHAT_API_KEY = '';
// A theme created through the API is auto-covered in production; tests must
// never reach an image provider for it.
process.env.THEME_AUTO_VISUALS = 'false';
// Tests must not inherit deployment switches from .env.
process.env.PAYMENT_MODE = 'disabled';
process.env.MEDIA_UPLOADS_ENABLED = 'false';
process.env.MEDIA_SCANNER_MODE = 'local_heuristic';
