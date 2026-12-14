/**
 * Fixed-window rate limiter shared through SQLite so every API process using the
 * same database enforces identical counters (restart/multi-instance safe).
 *
 * Bucket keys are SHA-256 hashed before storage: phone numbers and client IPs are
 * never persisted in plaintext. If the counter store is temporarily unavailable
 * the limiter fails open so availability is not coupled to rate-limit bookkeeping.
 */
import crypto from 'node:crypto';

export function getClientIp(req) {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

export function createRateLimiter({ db, windowMs, max, keyGenerator, message = 'Too many requests. Please try again later.' }) {
  if (!db) throw new Error('createRateLimiter requires a database instance');

  let hitStmt = null;
  let pruneStmt = null;
  try {
    hitStmt = db.prepare(`
      INSERT INTO rate_limit_counters (bucket, window_start, count)
      VALUES (?, ?, 1)
      ON CONFLICT(bucket) DO UPDATE SET
        count = CASE
          WHEN rate_limit_counters.window_start = excluded.window_start
          THEN rate_limit_counters.count + 1
          ELSE 1
        END,
        window_start = excluded.window_start
      RETURNING count
    `);
    pruneStmt = db.prepare('DELETE FROM rate_limit_counters WHERE window_start < ?');
  } catch {
    // Missing counter table (older database): serve traffic without limiting.
  }
  let lastPruneAt = 0;

  const timer = pruneStmt ? setInterval(() => {
    try {
      pruneStmt.run(Date.now() - 24 * 60 * 60 * 1000);
    } catch {
      // Best-effort cleanup; a missed prune only retains a few counters.
    }
  }, Math.max(30_000, Math.min(windowMs, 300_000))) : null;
  if (timer && typeof timer.unref === 'function') {
    timer.unref();
  }

  return function rateLimitMiddleware(req, res, next) {
    const rawKey = keyGenerator ? keyGenerator(req) : getClientIp(req);
    if (!rawKey) return next();

    const now = Date.now();
    const windowStart = Math.floor(now / windowMs) * windowMs;
    const bucket = crypto.createHash('sha256').update(String(rawKey)).digest('hex');

    let count;
    try {
      count = Number(hitStmt.get(bucket, windowStart)?.count ?? 1);
    } catch {
      return next();
    }

    if (now - lastPruneAt > 10 * 60 * 1000) {
      lastPruneAt = now;
      try {
        pruneStmt.run(now - 24 * 60 * 60 * 1000);
      } catch {
        // Best-effort cleanup only.
      }
    }

    const resetAt = windowStart + windowMs;
    const remaining = Math.max(0, max - count);
    const retryAfterSec = Math.max(1, Math.ceil((resetAt - now) / 1000));

    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(remaining));
    res.setHeader('RateLimit-Reset', String(retryAfterSec));

    if (count > max) {
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({ error: message, retry_after_seconds: retryAfterSec });
    }

    return next();
  };
}
