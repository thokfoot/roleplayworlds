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
import { createAdminStatsRoutes } from './routes/adminStatsRoutes.js';
import { createCommunityRoutes } from './routes/communityRoutes.js';
import { createMeRoutes } from './routes/meRoutes.js';
import { createActivityRoutes } from './routes/activityRoutes.js';
import { createTelemetryRoutes } from './routes/telemetryRoutes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Public static serving rules. The client is a state-driven SPA (query params only),
// so only "/" and the known section prefixes may receive index.html. Anything that
// looks like a file, a dotfile, or an internal operational path is refused with 404
// and never falls through to the shell or to disk.
const SPA_SHELL_PREFIXES = [
  '/genres', '/rooms', '/worlds', '/stories', '/story', '/communities', '/community', '/games',
  '/how-it-works', '/safety', '/privacy', '/terms', '/my-space', '/explore', '/admin'
];

const BLOCKED_PATH_SEGMENTS = new Set([
  'server', 'data', 'logs', 'log', 'backups', 'backup', 'ops', 'scripts', 'tests',
  'node_modules', 'dist', 'storage'
]);

const BLOCKED_FILE_EXTENSIONS = new Set([
  '.sqlite', '.sqlite3', '.sqlite-wal', '.sqlite-shm', '.db', '.db-wal', '.db-shm',
  '.enc', '.log', '.bak', '.old', '.orig', '.env', '.ini', '.conf', '.cfg',
  '.pem', '.key', '.p12', '.pfx', '.map', '.sql', '.ps1', '.sh'
]);

export function isBlockedPublicPath(rawPath) {
  let decoded = rawPath;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return true;
  }
  if (!decoded.startsWith('/') || decoded.includes('\0') || decoded.includes('..')) return true;
  for (const segment of decoded.split('/').filter(Boolean)) {
    const lower = segment.toLowerCase();
    if (lower.startsWith('.')) return true;
    if (BLOCKED_PATH_SEGMENTS.has(lower)) return true;
    const dot = lower.lastIndexOf('.');
    if (dot > 0 && BLOCKED_FILE_EXTENSIONS.has(lower.slice(dot))) return true;
  }
  return false;
}

// A wrong public address is still a page a reader can use. A script or an app
// asks for JSON and keeps the short answer.
export function notFoundPage() {
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="robots" content="noindex">',
    '<title>Page not found — Connecting Rooms</title>',
    '<style>',
    '*{box-sizing:border-box}',
    'body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:#0b0712;color:#f4eef9;font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}',
    'main{max-width:34rem;width:100%;border:1px solid rgba(255,255,255,.12);border-radius:24px;background:linear-gradient(160deg,rgba(168,85,247,.18),rgba(11,7,18,.9));padding:32px}',
    'p.kicker{margin:0;font-size:11px;letter-spacing:.18em;text-transform:uppercase;color:#c4b5fd}',
    'h1{margin:8px 0;font-size:28px;line-height:1.2}',
    'p{margin:0 0 20px;color:#cbbfd8}',
    'a{display:inline-block;padding:12px 20px;border-radius:999px;text-decoration:none;font-weight:700;color:#fff;background:linear-gradient(90deg,#a855f7,#7c3aed)}',
    '</style>',
    '</head>',
    '<body>',
    '<main>',
    '<p class="kicker">Connecting Rooms</p>',
    '<h1>This page is not here.</h1>',
    '<p>The address may be typed wrong, or the page has moved. The stories and the rooms are still open.</p>',
    '<a href="/">Go to the home page</a>',
    '</main>',
    '</body>',
    '</html>'
  ].join('');
}

export function servesSpaShell(rawPath) {
  if (rawPath === '/') return true;
  const lastSegment = rawPath.slice(rawPath.lastIndexOf('/') + 1);
  // A path that names a file must be served by express.static or be a 404,
  // never the SPA shell (that would turn missing assets into soft 200s).
  if (lastSegment.includes('.')) return false;
  return SPA_SHELL_PREFIXES.some((prefix) => rawPath === prefix || rawPath.startsWith(`${prefix}/`));
}

export function createApp({
  db: customDb = null,
  broadcastToRoom = () => {},
  broadcastToUsers = () => {},
  broadcastToSession = () => {},
  disconnectUser = () => {},
  // Injectable so tests can verify the Google path with a local JWKS.
  googleVerifier = null
} = {}) {
  const db = customDb || getDb();
  const app = express();
  app.set('trust proxy', config.trustProxy);

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Cross-site referrers keep only the origin (paths stay private) so Google
    // Sign-In can verify which site embeds its button iframe.
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=(), payment=()');
    res.setHeader('Content-Security-Policy', [
      "default-src 'self'",
      "script-src 'self' https://accounts.google.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com",
      "img-src 'self' data: blob: https:",
      "media-src 'self' blob:",
      "font-src 'self' data: https://fonts.gstatic.com",
      "connect-src 'self' https: wss:",
      "frame-src https://accounts.google.com",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'",
      "manifest-src 'self'"
    ].join('; '));
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    if (req.secure || forwardedProto === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
    }
    next();
  });

  // A visitor who opens the site with ?rwfresh=1 asks the browser to drop its
  // HTTP cache for this origin. It helps a phone that kept an old page from a
  // proxy or a long-lived cache. It does not touch cookies or sign-in.
  app.use((req, res, next) => {
    if (req.query && req.query.rwfresh) res.setHeader('Clear-Site-Data', '"cache"');
    next();
  });

  app.use(cors({ origin: config.clientOrigin === '*' ? true : config.clientOrigin }));
  app.use(express.json({ limit: '2mb' }));

  const { requireAuth, optionalAuth, requireRole, requireAdminPermission, requireRootAdmin } = createAuthMiddleware(db);

  app.get('/api/health', (req, res) => {
    res.json({
      ok: true,
      service: 'roleplay-worlds-api',
      environment: config.isProduction ? 'production' : 'development',
      auth_mode: config.authMode,
      auth_methods: ['email_otp', 'google'],
      google_sign_in_configured: Boolean(config.googleClientId),
      email_code_delivery: config.authDemoEmailCode ? 'development_log' : (config.resendApiKey && config.otpEmailFrom ? 'email' : 'unconfigured'),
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
  app.use('/api/themes', createThemeRoutes(db, { requireAuth, requireRole, optionalAuth }));
  app.use('/api/rooms', createRoomRoutes(db, { requireAuth, optionalAuth, requireRole, broadcastToRoom, broadcastToUsers, monetizationEnabled: false }));
  app.use('/api/payments', createPaymentRoutes(db, { requireAuth, requireRole, broadcastToRoom }));
  app.use('/api', createSafetyRoutes(db, { requireAuth, optionalAuth, broadcastToRoom }));
  app.use('/api/communities', createCommunityRoutes(db, { requireAuth, optionalAuth, broadcastToSession }));
  app.use('/api/me', createMeRoutes(db, { requireAuth }));
  app.use('/api/activities', createActivityRoutes(db, { requireAuth, optionalAuth }));
  app.use('/api/telemetry', createTelemetryRoutes(db, { optionalAuth }));
  app.use('/api/admin', createAdminStatsRoutes(db, { requireAuth, requireRole }));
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

  // Unknown API routes must not fall through to the SPA shell or Express's HTML page.
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

  // Serve built Vite PWA client when present (single-server deploy or local production preview)
  const clientDist = path.resolve(__dirname, '..', '..', 'client', 'dist');
  if (fs.existsSync(clientDist)) {
    // /worlds is both the story-library address and the folder that holds the
    // world artwork. express.static answers the folder with a 301 to /worlds/,
    // which costs a slow phone a full round trip before the page even starts.
    app.get('/worlds', (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      return res.sendFile(path.join(clientDist, 'index.html'));
    });

    // Small WebP copies of the artwork (scripts/build-image-variants.mjs).
    // A picture asked for with ?w=<width> is answered with the nearest stored
    // copy, so a phone gets a 6-30 KB file where the JPEG is 300 KB-1 MB.
    // No copy on disk means the request falls through to the original file.
    const VARIANT_WIDTHS = [160, 320, 480, 640, 720, 960];
    app.get(/\.(?:jpe?g|png)$/i, (req, res, next) => {
      const wanted = Number(req.query.w);
      if (!Number.isFinite(wanted) || wanted <= 0) return next();
      // Older browsers cannot decode WebP, so they get the original JPEG/PNG.
      const accept = String(req.headers.accept || '');
      if (!accept.includes('image/webp')) return next();
      let pathname;
      try { pathname = decodeURIComponent(req.path); } catch { return next(); }
      const original = path.join(clientDist, pathname);
      if (!original.startsWith(clientDist + path.sep)) return next();
      const ext = path.extname(original);
      const stem = original.slice(0, -ext.length);
      // The smallest copy that is still at least as wide as asked, then any
      // smaller copy, so a request never drops back to the huge original.
      const order = [
        ...VARIANT_WIDTHS.filter((w) => w >= wanted),
        ...VARIANT_WIDTHS.filter((w) => w < wanted).reverse()
      ];
      for (const width of order) {
        const variant = `${stem}.w${width}.webp`;
        if (fs.existsSync(variant)) {
          res.setHeader('Content-Type', 'image/webp');
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          return res.sendFile(variant);
        }
      }
      return next();
    });

    app.use(express.static(clientDist, {
      index: false,
      // The service worker decides which build a browser keeps, so a cached
      // copy of it held an old build alive for hours after a deploy.
      setHeaders: (res, filePath) => {
        const name = path.basename(filePath).toLowerCase();
        // The shell and the service worker must always be re-fetched, so a new
        // deploy is picked up at once. Files under /assets carry a content hash,
        // so they can be cached for good.
        if (name === 'sw.js' || name === 'index.html') {
          res.setHeader('Cache-Control', 'no-store');
          return;
        }
        if (filePath.split(path.sep).includes('assets')) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          return;
        }
        // Artwork keeps its file name across deploys, so it cannot use the
        // hashed asset rule. A week is long enough to stop re-downloading the
        // gallery on every visit, and short enough to pick up a replaced file.
        if (/.(?:jpe?g|png|webp|avif|gif|svg)$/i.test(name)) {
          res.setHeader('Cache-Control', 'public, max-age=604800, stale-while-revalidate=86400');
          return;
        }
        res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
      }
    }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws')) return next();
      if (isBlockedPublicPath(req.path)) {
        return res.status(404).type('text/plain; charset=utf-8').send('Not found');
      }
      if (!servesSpaShell(req.path)) {
        // A reader who mistypes an address, or follows a dead shared link, gets a
        // page they can read and leave. A script or an app still gets JSON.
        if (req.method === 'GET' && req.accepts(['html', 'json']) === 'html') {
          res.setHeader('Cache-Control', 'no-store');
          return res.status(404).type('text/html; charset=utf-8').send(notFoundPage());
        }
        return res.status(404).json({ error: 'Not found.' });
      }
      res.setHeader('Cache-Control', 'no-store');
      return res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  return { app, db };
}
