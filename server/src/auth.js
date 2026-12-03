import jwt from 'jsonwebtoken';
import { config } from './config.js';
import { autoLiftExpiredStatus } from './db.js';

export function signToken(user) {
  return jwt.sign(
    {
      userId: user.id,
      role: user.role,
      username: user.username
    },
    config.jwtSecret,
    { expiresIn: '7d' }
  );
}

export function verifyToken(token) {
  return jwt.verify(token, config.jwtSecret);
}

export function sanitizeUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    username: user.username,
    display_name: user.display_name,
    viewer_code: user.viewer_code,
    avatar_url: user.avatar_url,
    bio: user.bio,
    role: user.role,
    guidelines_accepted: Boolean(user.guidelines_accepted),
    account_status: user.account_status,
    payout_kyc_status: user.payout_kyc_status,
    created_at: user.created_at
  };
}

export function createAuthMiddleware(db) {
  function requireAuth(req, res, next) {
    try {
      const header = req.headers.authorization || '';
      const token = header.startsWith('Bearer ') ? header.slice(7) : req.query.token;
      if (!token) {
        return res.status(401).json({ error: 'Authentication required' });
      }
      const payload = verifyToken(token);
      const found = db.prepare('SELECT * FROM users WHERE id = ?').get(payload.userId);
      if (!found) {
        return res.status(401).json({ error: 'Account not found' });
      }
      const user = autoLiftExpiredStatus(db, found);
      if (user.account_status === 'banned' || user.account_status === 'suspended') {
        return res.status(403).json({
          error: `Account is currently ${user.account_status}. Contact support for appeal.`
        });
      }
      req.user = user;
      next();
    } catch {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }
  }

  function optionalAuth(req, res, next) {
    try {
      const header = req.headers.authorization || '';
      const token = header.startsWith('Bearer ') ? header.slice(7) : null;
      if (token) {
        const payload = verifyToken(token);
        const found = db.prepare('SELECT * FROM users WHERE id = ?').get(payload.userId);
        const user = found ? autoLiftExpiredStatus(db, found) : null;
        if (user && user.account_status !== 'banned' && user.account_status !== 'suspended') {
          req.user = user;
        }
      }
    } catch {
      // Ignore invalid optional auth
    }
    next();
  }

  function requireRole(...roles) {
    return (req, res, next) => {
      if (!req.user) {
        return res.status(401).json({ error: 'Authentication required' });
      }
      if (!roles.includes(req.user.role)) {
        return res.status(403).json({ error: 'Forbidden: insufficient permissions' });
      }
      next();
    };
  }

  return { requireAuth, optionalAuth, requireRole };
}
