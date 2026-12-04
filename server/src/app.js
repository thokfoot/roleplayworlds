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
import { createCharacterRoutes } from './routes/characterRoutes.js';
import { createThemeRoutes } from './routes/themeRoutes.js';
import { createRoomRoutes } from './routes/roomRoutes.js';
import { createPaymentRoutes } from './routes/paymentRoutes.js';
import { createSafetyRoutes } from './routes/safetyRoutes.js';
import { createAdminRoutes } from './routes/adminRoutes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function createApp({ db: customDb = null, broadcastToRoom = () => {}, disconnectUser = () => {} } = {}) {
  const db = customDb || getDb();
  const app = express();
  app.set('trust proxy', config.trustProxy);

  app.use(cors({ origin: config.clientOrigin === '*' ? true : config.clientOrigin }));
  app.use(express.json({ limit: '2mb' }));

  const { requireAuth, optionalAuth, requireRole } = createAuthMiddleware(db);

  app.get('/api/health', (req, res) => {
    res.json({
      ok: true,
      service: 'roleplay-worlds-api',
      environment: config.isProduction ? 'production' : 'development',
      auth_mode: config.authMode,
      invite_only: config.authMode === 'invite_only',
      demo_otp_mode: config.demoOtpMode,
      otp_delivery: config.authMode === 'invite_only' ? 'invite_only' : (config.demoOtpMode ? 'demo' : (config.otpWebhookUrl ? 'webhook' : 'unconfigured')),
      payment_mode: config.paymentMode,
      media_uploads_enabled: config.mediaUploadsEnabled,
      offsite_backup_configured: isOffsiteBackupConfigured(config),
      time: new Date().toISOString()
    });
  });

  app.use('/api/auth', createAuthRoutes(db, { requireAuth }));
  app.use('/api/characters', createCharacterRoutes(db, { requireAuth }));
  app.use('/api/themes', createThemeRoutes(db, { requireAuth, requireRole }));
  app.use('/api/rooms', createRoomRoutes(db, { requireAuth, optionalAuth, requireRole, broadcastToRoom }));
  app.use('/api/payments', createPaymentRoutes(db, { requireAuth, requireRole, broadcastToRoom }));
  app.use('/api', createSafetyRoutes(db, { requireAuth, optionalAuth, broadcastToRoom }));
  app.use('/api/admin', createAdminRoutes(db, { requireAuth, requireRole, broadcastToRoom, disconnectUser }));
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
