import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { config } from './config.js';
import { getDb } from './db.js';
import { isOffsiteBackupConfigured } from './offsiteBackup.js';
import { createAuthMiddleware } from './auth.js';
import { createAuthRoutes } from './routes/authRoutes.js';
import { createIdentityRoutes } from './routes/identityRoutes.js';
import { createAccessPassAdminRoutes } from './routes/accessPassAdminRoutes.js';
import { createTelegramRoutes } from './routes/telegramRoutes.js';
import { otpDeliveryKind } from './otpDelivery.js';
import { createCharacterRoutes } from './routes/characterRoutes.js';
import { createThemeRoutes } from './routes/themeRoutes.js';
import { createRoomRoutes } from './routes/roomRoutes.js';
import { createPaymentRoutes } from './routes/paymentRoutes.js';
import { createSafetyRoutes } from './routes/safetyRoutes.js';
import { createAdminRoutes } from './routes/adminRoutes.js';
import { createCommunityRoutes } from './routes/communityRoutes.js';
import { createMeRoutes } from './routes/meRoutes.js';
import { createActivityRoutes } from './routes/activityRoutes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function createApp({
  db: customDb = null,
  broadcastToRoom = () => {},
  broadcastToSession = () => {},
  disconnectUser = () => {},
  // Injectable so tests can verify the Google path with a local JWKS.
  googleVerifier = null
} = {}) {
  const db = customDb || getDb();
  const app = express();
  app.set('trust proxy', config.trustProxy);

  app.use(cors({ origin: config.clientOrigin === '*' ? true : config.clientOrigin }));
  app.use(express.json({ limit: '2mb' }));

  const { requireAuth, optionalAuth, requireRole, requireAdminPermission, requireRootAdmin } = createAuthMiddleware(db);

  app.get('/api/health', (req, res) => {
    res.json({
      ok: true,
      service: 'roleplay-worlds-api',
      environment: config.isProduction ? 'production' : 'development',
      auth_mode: config.authMode,
      auth_methods: ['email_otp', 'google', 'passkey'],
      google_sign_in_configured: Boolean(config.googleClientId),
      email_code_delivery: config.authDemoEmailCode ? 'development_log' : (config.resendApiKey && config.otpEmailFrom ? 'email' : 'unconfigured'),
      passkeys: { rp_id: config.webauthnRpId },
      invite_only: config.authMode === 'invite_only',
      demo_otp_mode: config.demoOtpMode,
      otp_delivery: config.authMode === 'invite_only' ? 'invite_only' : (config.demoOtpMode ? 'demo' : otpDeliveryKind(config)),
      payment_mode: config.paymentMode,
      media_uploads_enabled: config.mediaUploadsEnabled,
      offsite_backup_configured: isOffsiteBackupConfigured(config),
      features: {
        communities: true,
        activities: true,
        scheduled_sessions: true,
        text_scaling: true,
        monetization: false,
        direct_messages: false,
        explicit_adult_roleplay: false
      },
      time: new Date().toISOString()
    });
  });

  app.use('/api/auth', createIdentityRoutes(db, {
    requireAuth,
    optionalAuth,
    ...(googleVerifier ? { googleVerifier } : {})
  }));
  app.use('/api/auth', createAuthRoutes(db, { requireAuth }));
  app.use('/api/telegram', createTelegramRoutes(db));
  app.use('/api/characters', createCharacterRoutes(db, { requireAuth }));
  app.use('/api/themes', createThemeRoutes(db, { requireAuth, requireRole }));
  app.use('/api/rooms', createRoomRoutes(db, { requireAuth, optionalAuth, requireRole, broadcastToRoom }));
  app.use('/api/payments', createPaymentRoutes(db, { requireAuth, requireRole, broadcastToRoom }));
  app.use('/api', createSafetyRoutes(db, { requireAuth, optionalAuth, broadcastToRoom }));
  app.use('/api/communities', createCommunityRoutes(db, { requireAuth, optionalAuth, broadcastToSession }));
  app.use('/api/me', createMeRoutes(db, { requireAuth }));
  app.use('/api/activities', createActivityRoutes(db, { requireAuth, optionalAuth }));
  app.use('/api/admin/passes', createAccessPassAdminRoutes(db, {
    requireAuth,
    requireRole,
    requireAdminPermission,
    requireRootAdmin
  }));
  app.use('/api/admin', createAdminRoutes(db, {
    requireAuth,
    requireRole,
    requireAdminPermission,
    broadcastToRoom,
    disconnectUser
  }));
  app.use((err, req, res, next) => {
    if (!req.path.startsWith('/api')) return next(err);
    if (res.headersSent) return next(err);
    const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : (err.statusCode || err.status || 400);
    const message = status >= 500 ? 'Request failed.' : (err.message || 'Request failed.');
    return res.status(status).json({ error: message });
  });

  // Serve built Vite PWA client when present (single-server deploy or local production preview)
  const clientDist = path.resolve(__dirname, '..', '..', 'client', 'dist');
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws')) return next();
      return res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  return { app, db };
}
