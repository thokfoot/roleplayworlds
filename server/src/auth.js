import jwt from 'jsonwebtoken';
import { config } from './config.js';
import { autoLiftExpiredStatus } from './db.js';
import { hasAdminPermission, isRootAdmin, resolveAdminPermissions } from './accessPasses.js';

export function signToken(user, expiresIn = '365d') {
  return jwt.sign(
    {
      userId: user.id,
      role: user.role,
      username: user.username,
      // Session generation: bumping `session_version` on the user row makes
      // every previously issued token invalid (used when a role is revoked).
      sv: Number(user.session_version || 0)
    },
    config.jwtSecret,
    { expiresIn }
  );
}

export function verifyToken(token) {
  return jwt.verify(token, config.jwtSecret);
}

export function sanitizeUser(user) {
  if (!user) return null;
  const adminPermissions = resolveAdminPermissions(user);
  return {
    id: user.id,
    username: user.username,
    display_name: user.display_name,
    viewer_code: user.viewer_code,
    avatar_url: user.avatar_url,
    bio: user.bio,
    email: user.email || '',
    role: user.role,
    gender: user.gender || '',
    admin_tier: user.role === 'admin' ? (user.admin_tier || 'delegated') : '',
    admin_permissions: user.role === 'admin' ? adminPermissions : [],
    is_root_admin: isRootAdmin(user),
    master_pass_granted_at: user.master_pass_granted_at || null,
    has_phone: Boolean(user.phone),
    guidelines_accepted: Boolean(user.guidelines_accepted),
    account_status: user.account_status,
    payout_kyc_status: user.payout_kyc_status,
    // Female account whose profile photo an Admin approved: pays half the
    // Master's cast entry fee.
    verified_girl: Boolean(user.verified_girl),
    onboarded_at: user.onboarded_at || null,
    created_at: user.created_at
  };
}

export function createAuthMiddleware(db) {
  function requireAuth(req, res, next) {
    try {
      const header = req.headers.authorization || '';
      // Only the Authorization header carries a token. A token in the URL
      // lands in proxy logs, browser history and Referer headers, so it is
      // not accepted there; WebSocket and media use one-time tickets.
      const token = header.startsWith('Bearer ') ? header.slice(7) : '';
      if (!token) {
        return res.status(401).json({ error: 'Authentication required' });
      }
      const payload = verifyToken(token);
      const found = db.prepare(`
        SELECT u.*, (
          lower(coalesce(u.gender, '')) = 'female' AND EXISTS (
            SELECT 1 FROM profile_avatar_requests p
            WHERE p.user_id = u.id AND p.status = 'approved'
          )
        ) AS verified_girl
        FROM users u WHERE u.id = ?
      `).get(payload.userId);
      if (!found) {
        return res.status(401).json({ error: 'Account not found' });
      }
      if (Number(payload.sv ?? 0) !== Number(found.session_version ?? 0)) {
        return res.status(401).json({
          error: 'Your session was signed out because your access changed. Please sign in again.',
          code: 'SESSION_REVOKED'
        });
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
        const found = db.prepare(`
          SELECT u.*, (
            lower(coalesce(u.gender, '')) = 'female' AND EXISTS (
              SELECT 1 FROM profile_avatar_requests p
              WHERE p.user_id = u.id AND p.status = 'approved'
            )
          ) AS verified_girl
          FROM users u WHERE u.id = ?
        `).get(payload.userId);
        const validSession = found && Number(payload.sv ?? 0) === Number(found.session_version ?? 0);
        const user = validSession ? autoLiftExpiredStatus(db, found) : null;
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

  /**
   * Admin capability gate. Authorization always reads the user row that this
   * request just loaded, never a role claim sent by the browser.
   */
  function requireAdminPermission(permission) {
    return (req, res, next) => {
      if (!req.user) {
        return res.status(401).json({ error: 'Authentication required' });
      }
      if (req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Forbidden: administrator access required' });
      }
      if (!hasAdminPermission(req.user, permission)) {
        return res.status(403).json({
          error: `Forbidden: this Admin Pass does not include the "${permission}" permission.`,
          code: 'ADMIN_PERMISSION_REQUIRED',
          required_permission: permission
        });
      }
      next();
    };
  }

  function requireRootAdmin(req, res, next) {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    if (!isRootAdmin(req.user)) {
      return res.status(403).json({
        error: 'Forbidden: only a Root Admin can perform this action.',
        code: 'ROOT_ADMIN_REQUIRED'
      });
    }
    next();
  }

  return { requireAuth, optionalAuth, requireRole, requireAdminPermission, requireRootAdmin };
}
