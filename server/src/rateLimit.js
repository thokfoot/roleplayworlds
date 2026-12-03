/**
 * Lightweight fixed-window in-memory rate limiter for Express endpoints.
 * Relies on Express `trust proxy` configuration (`req.ip`) so spoofed X-Forwarded-For
 * headers cannot bypass IP limits unless explicitly behind trusted proxy hops.
 */
export function getClientIp(req) {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

export function createRateLimiter({ windowMs, max, keyGenerator, message = 'Too many requests. Please try again later.' }) {
  const hits = new Map();

  const timer = setInterval(() => {
    const now = Date.now();
    for (const [k, entry] of hits.entries()) {
      if (entry.resetAt <= now) {
        hits.delete(k);
      }
    }
  }, Math.max(30_000, Math.min(windowMs, 300_000)));
  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  return function rateLimitMiddleware(req, res, next) {
    const rawKey = keyGenerator ? keyGenerator(req) : getClientIp(req);
    if (!rawKey) return next();

    const key = String(rawKey);
    const now = Date.now();
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }

    entry.count += 1;
    const remaining = Math.max(0, max - entry.count);
    const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));

    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(remaining));
    res.setHeader('RateLimit-Reset', String(retryAfterSec));

    if (entry.count > max) {
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({ error: message, retry_after_seconds: retryAfterSec });
    }

    return next();
  };
}
