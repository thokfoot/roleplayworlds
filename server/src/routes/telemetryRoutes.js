import express from 'express';
import { createRateLimiter, getClientIp } from '../rateLimit.js';
import { hashVisitorIp, recordVisit } from '../usageTracking.js';

/**
 * Public visit heartbeat. The client sends a visitor key, the current path and
 * the seconds it was visible since the last ping; the server folds that into a
 * small visitor_sessions row used by the admin console.
 */
export function createTelemetryRoutes(db, { optionalAuth } = {}) {
  const router = express.Router();
  const visitLimiter = createRateLimiter({
    db,
    windowMs: 60_000,
    max: 30,
    message: 'Too many visits recorded.'
  });

  const maybeAuth = typeof optionalAuth === 'function' ? optionalAuth : (req, res, next) => next();

  router.post('/visit', maybeAuth, visitLimiter, (req, res) => {
    const body = req.body || {};
    const saved = recordVisit(db, {
      userId: req.user?.id || null,
      visitorKey: body.visitor_key,
      ipHash: hashVisitorIp(getClientIp(req)),
      path: body.path,
      seconds: body.seconds,
      userAgent: req.headers['user-agent'] || ''
    });
    return res.json({ ok: Boolean(saved) });
  });

  return router;
}
