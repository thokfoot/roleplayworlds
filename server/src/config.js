import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(__dirname, '..');
const isProduction = process.env.NODE_ENV === 'production';

function optionalBoolean(name, defaultValue) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return defaultValue;
  return raw === 'true';
}

function optionalNumber(name, defaultValue) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return defaultValue;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : defaultValue;
}

function parseTrustProxy(raw) {
  if (raw === undefined || raw === '' || raw === 'false') return false;
  if (raw === 'true') return true;
  if (/^\d+$/.test(raw)) return Number(raw);
  return raw;
}

function parseAuthMode(demoOtpMode, hasDeliveryChannel) {
  const raw = String(process.env.AUTH_MODE || '').trim().toLowerCase();
  if (raw) return raw;
  if (demoOtpMode) return 'demo';
  if (hasDeliveryChannel) return 'otp_webhook';
  return isProduction ? 'otp_webhook' : 'demo';
}

const demoOtpMode = optionalBoolean('DEMO_OTP_MODE', !isProduction);
const otpWebhookUrl = process.env.OTP_WEBHOOK_URL || '';
const telegramBotToken = process.env.TELEGRAM_BOT_TOKEN || '';
const telegramBotUsername = (process.env.TELEGRAM_BOT_USERNAME || '').replace(/^@/, '').trim();
const resendApiKey = process.env.RESEND_API_KEY || '';
const otpEmailFrom = process.env.OTP_EMAIL_FROM || '';
const hasOtpDeliveryChannel = Boolean(otpWebhookUrl || telegramBotToken || (resendApiKey && otpEmailFrom));

export const config = {
  isProduction,
  allowTestHooks: !isProduction,
  port: Number(process.env.PORT || 4000),
  host: (process.env.HOST || '127.0.0.1').trim() || '127.0.0.1',
  jwtSecret: process.env.JWT_SECRET || 'dev-roleplay-worlds-secret-change-in-prod',
  dbPath: process.env.DB_PATH || path.join(serverRoot, 'data', 'roleplay.sqlite'),
  tempUploadDir: process.env.TEMP_UPLOAD_DIR || path.join(serverRoot, 'storage', 'temp'),
  approvedMediaDir: process.env.APPROVED_MEDIA_DIR || path.join(serverRoot, 'storage', 'approved'),
  clientOrigin: process.env.CLIENT_ORIGIN || '*',
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  authMode: parseAuthMode(demoOtpMode, hasOtpDeliveryChannel),
  demoOtpMode,
  otpWebhookUrl,
  otpWebhookToken: process.env.OTP_WEBHOOK_TOKEN || '',
  telegramBotToken,
  telegramBotUsername,
  telegramWebhookSecret: process.env.TELEGRAM_WEBHOOK_SECRET || '',
  resendApiKey,
  otpEmailFrom,
  paymentMode: process.env.PAYMENT_MODE || 'disabled',
  mediaUploadsEnabled: optionalBoolean('MEDIA_UPLOADS_ENABLED', false),
  maskAlertThreshold: Number(process.env.MASK_ALERT_THRESHOLD || 5),
  maskAlertWindowSeconds: Number(process.env.MASK_ALERT_WINDOW_SECONDS || 300),
  mediaScannerMode: process.env.MEDIA_SCANNER_MODE || 'local_heuristic',
  roomExpiryCheckMs: Number(process.env.ROOM_EXPIRY_CHECK_MS || 30_000),
  aiTypingMinMs: Number(process.env.AI_TYPING_MIN_MS || 3000),
  aiTypingMaxMs: Number(process.env.AI_TYPING_MAX_MS || 6500),
  aiSendPauseMs: Number(process.env.AI_SEND_PAUSE_MS || 450),
  // Gap between two AI seats in the same turn, so replies do not land together.
  aiReplyStaggerMs: Number(process.env.AI_REPLY_STAGGER_MS || 4000),
  // Chat-aware AI Characters. Pollinations' text endpoint is free and keyless,
  // so a self-hosted install needs no paid key; other OpenAI-compatible
  // endpoints work through AI_CHAT_ENDPOINT. Outside production the provider
  // stays off so tests and local runs never make network calls unless asked.
  aiChatProvider: (process.env.AI_CHAT_PROVIDER || (isProduction ? 'pollinations' : 'off')).trim().toLowerCase(),
  aiChatEndpoint: process.env.AI_CHAT_ENDPOINT || 'https://text.pollinations.ai/openai',
  aiChatModel: process.env.AI_CHAT_MODEL || 'openai',
  aiChatApiKey: process.env.AI_CHAT_API_KEY || '',
  aiChatContextMessages: optionalNumber('AI_CHAT_CONTEXT_MESSAGES', 40),
  aiChatTimeoutMs: optionalNumber('AI_CHAT_TIMEOUT_MS', 25_000),
  aiIdleNudgeSeconds: optionalNumber('AI_IDLE_NUDGE_SECONDS', 75),
  backupDir: process.env.BACKUP_DIR || '',
  backupKeep: Number(process.env.BACKUP_KEEP || 14),
  backupIntervalMs: Number(process.env.BACKUP_INTERVAL_MS || 6 * 60 * 60 * 1000),
  backupS3Endpoint: process.env.BACKUP_S3_ENDPOINT || '',
  backupS3Bucket: process.env.BACKUP_S3_BUCKET || '',
  backupS3AccessKeyId: process.env.BACKUP_S3_ACCESS_KEY_ID || '',
  backupS3SecretAccessKey: process.env.BACKUP_S3_SECRET_ACCESS_KEY || '',
  backupS3Region: process.env.BACKUP_S3_REGION || 'auto',
  backupEncryptionKey: process.env.BACKUP_ENCRYPTION_KEY || '',
  googleTranslateApiKey: process.env.GOOGLE_TRANSLATE_API_KEY || '',

  // ---- Free authentication (email OTP, Google Sign-In, passkeys) ----
  // Google OAuth/OpenID Connect sign-in is free; this is only the public
  // client id from a Google Cloud OAuth consent screen, never a paid API.
  googleClientId: process.env.GOOGLE_CLIENT_ID || '',
  // Seconds a client must wait before a new code is mailed to the same
  // address for the same purpose. Tests pin it to 0; production uses 60.
  emailCodeResendCooldownSeconds: optionalNumber('EMAIL_CODE_RESEND_COOLDOWN_SECONDS', 60),
  // Development/testing only: log email login codes instead of sending mail.
  // Never enabled in production (assertProductionConfig rejects it).
  authDemoEmailCode: optionalBoolean('AUTH_DEMO_EMAIL_CODE', !isProduction),
  // Passkeys are bound to this RP ID (a registrable domain, not a URL).
  webauthnRpId: (process.env.WEBAUTHN_RP_ID || 'localhost').trim(),
  webauthnRpName: (process.env.WEBAUTHN_RP_NAME || 'Connecting Rooms').trim(),
  webauthnOrigins: String(process.env.WEBAUTHN_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  // When true, self-serve "become a Story Master" is closed and only a Master
  // Pass (or a Root Admin) can unlock Story Master Studio.
  masterPassRequired: optionalBoolean('MASTER_PASS_REQUIRED', false),

  // ---- Operator (Root Admin) email + password sign-in ----
  // A simple way back into the platform for the owner. Change both values with
  // ADMIN_LOGIN_EMAIL / ADMIN_LOGIN_PASSWORD in the deployment .env; the values
  // below are only the bootstrap default.
  adminLoginEmail: (process.env.ADMIN_LOGIN_EMAIL || 'connectingrooms@yahoo.com').trim().toLowerCase(),
  adminLoginPassword: process.env.ADMIN_LOGIN_PASSWORD || (isProduction ? '' : 'Abcdef$123'),

  // ---- Owner's alert inbox ----
  // New signups, approval requests, reports and appeals are mailed here. It
  // defaults to the operator sign-in address, so an existing deployment needs
  // no change.
  adminAlertEmail: (process.env.ADMIN_ALERT_EMAIL || process.env.ADMIN_LOGIN_EMAIL || 'connectingrooms@yahoo.com')
    .trim()
    .toLowerCase()
};

export function validateProductionConfig(cfg = config) {
  const errors = [];
  if (!cfg.isProduction) return errors;

  const effectiveAuthMode = cfg.authMode || (cfg.demoOtpMode ? 'demo' : 'otp_webhook');
  if (cfg.demoOtpMode || effectiveAuthMode === 'demo') {
    errors.push('DEMO_OTP_MODE must be false in production.');
  }
  if (!['invite_only', 'otp_webhook', 'demo'].includes(effectiveAuthMode)) {
    errors.push('AUTH_MODE must be invite_only or otp_webhook in production.');
  }
  const hasDeliveryChannel = Boolean(
    cfg.otpWebhookUrl || cfg.telegramBotToken || (cfg.resendApiKey && cfg.otpEmailFrom)
  );
  if (effectiveAuthMode === 'otp_webhook' && !cfg.demoOtpMode && !hasDeliveryChannel) {
    errors.push('OTP delivery is not configured: set TELEGRAM_BOT_TOKEN, OTP_WEBHOOK_URL, or RESEND_API_KEY + OTP_EMAIL_FROM when DEMO_OTP_MODE=false in production.');
  }
  if (cfg.telegramBotToken && !cfg.telegramBotUsername) {
    errors.push('TELEGRAM_BOT_USERNAME is required when TELEGRAM_BOT_TOKEN is set (deep links use it).');
  }
  if (!cfg.jwtSecret || cfg.jwtSecret === 'dev-roleplay-worlds-secret-change-in-prod' || cfg.jwtSecret.length < 32) {
    errors.push('JWT_SECRET must be a unique secret of at least 32 characters in production.');
  }
  if (!cfg.clientOrigin || cfg.clientOrigin === '*') {
    errors.push('CLIENT_ORIGIN must be an explicit origin in production.');
  }
  // The bootstrap owner login is written in the repository docs, so a
  // deployment that never set ADMIN_LOGIN_PASSWORD hands root access to
  // anyone who read them. Checked only when the value is present, so test
  // fixtures that build a partial config keep working.
  if (cfg.adminLoginPassword
      && (cfg.adminLoginPassword === 'Abcdef$123' || String(cfg.adminLoginPassword).length < 12)) {
    errors.push('ADMIN_LOGIN_PASSWORD must be a unique password of at least 12 characters in production.');
  }

  if (!cfg.backupEncryptionKey || !/^[0-9a-fA-F]{64}$/.test(String(cfg.backupEncryptionKey))) {
    errors.push('BACKUP_ENCRYPTION_KEY (64 hex chars) is required for encrypted local backups in production.');
  }
  if (cfg.authDemoEmailCode) {
    errors.push('AUTH_DEMO_EMAIL_CODE must be false in production.');
  }
  if (!cfg.webauthnRpId || cfg.webauthnRpId === 'localhost') {
    errors.push('WEBAUTHN_RP_ID must be the deployed domain (not localhost) in production.');
  }
  const webauthnOrigins = Array.isArray(cfg.webauthnOrigins) ? cfg.webauthnOrigins : [];
  if (webauthnOrigins.some((origin) => !/^https:\/\//.test(String(origin)))) {
    errors.push('WEBAUTHN_ORIGINS must list HTTPS origins only in production.');
  }
  const allowedPaymentModes = new Set(['disabled', 'sandbox']);
  if (!allowedPaymentModes.has(cfg.paymentMode)) {
    errors.push('PAYMENT_MODE must be disabled or sandbox until a verified payment provider is configured.');
  }
  if (cfg.mediaUploadsEnabled && cfg.mediaScannerMode === 'local_heuristic') {
    errors.push('MEDIA_SCANNER_MODE must be a real provider when MEDIA_UPLOADS_ENABLED=true in production.');
  }
  const hasAnyBackupS3 = Boolean(cfg.backupS3Endpoint || cfg.backupS3Bucket || cfg.backupS3AccessKeyId || cfg.backupS3SecretAccessKey);
  if (hasAnyBackupS3) {
    if (!cfg.backupS3Endpoint || !cfg.backupS3Bucket || !cfg.backupS3AccessKeyId || !cfg.backupS3SecretAccessKey) {
      errors.push('Complete BACKUP_S3_* credentials are required when configuring off-site backups.');
    }
    if (cfg.backupS3Endpoint) {
      try {
        if (new URL(cfg.backupS3Endpoint).protocol !== 'https:') {
          errors.push('BACKUP_S3_ENDPOINT must use HTTPS in production.');
        }
      } catch {
        errors.push('BACKUP_S3_ENDPOINT must be a valid HTTPS URL in production.');
      }
    }
  }

  return errors;
}

export function assertProductionConfig(cfg = config) {
  const errors = validateProductionConfig(cfg);
  if (errors.length) {
    throw new Error(`Unsafe production configuration:\n- ${errors.join('\n- ')}`);
  }
}
