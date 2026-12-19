import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { config } from '../config.js';
import { sanitizeUser, signToken } from '../auth.js';
import { autoLiftExpiredStatus, createUserWithStarterCharacter, logSecurityAudit } from '../db.js';
import { deleteMediaFiles, ensureStorageDirs, inspectProfileImageFile } from '../mediaModeration.js';
import { createRateLimiter, getClientIp } from '../rateLimit.js';
import { deliverOtp, hasOtpDeliveryChannel, isTelegramConfigured } from '../otpDelivery.js';
import { alertTimeLabel, notifyAdmin } from '../adminAlerts.js';
import { LOGIN_METHODS, recordLoginEvent } from '../loginEvents.js';
import { LINK_TTL_MINUTES } from './telegramRoutes.js';
import {
  hashPassCode, inspectAccessPass, normalizePassCode, redeemAccessPass
} from '../accessPasses.js';

export function createAuthRoutes(db, { requireAuth }) {
  const router = express.Router();
  ensureStorageDirs();

  // The sign-in history keeps a short hash of the address, never the address.
  function ipHash(req) {
    return crypto.createHash('sha256').update(String(getClientIp(req) || '')).digest('hex').slice(0, 32);
  }

  function logSignIn(req, user, method) {
    recordLoginEvent(db, {
      userId: user.id,
      email: user.email || '',
      method,
      ipHash: ipHash(req),
      userAgent: req.headers['user-agent'] || ''
    });
  }

  const profileUpload = multer({
    dest: config.tempUploadDir,
    limits: { fileSize: 2 * 1024 * 1024 }
  });
  const profilePhotoLimiter = createRateLimiter({
    db,
    windowMs: 15 * 60 * 1000,
    max: 6,
    keyGenerator: (req) => (req.user?.id ? `profimg:user:${req.user.id}` : `profimg:ip:${getClientIp(req)}`),
    message: 'Too many profile image submissions. Please wait before uploading again.'
  });

  const normalizePhone = (req) => String(req.body?.phone || '').replace(/\D/g, '').slice(-10);
  const requestOtpIpLimiter = createRateLimiter({
    db,
    windowMs: 15 * 60 * 1000,
    max: 10,
    keyGenerator: (req) => `reqotp:ip:${getClientIp(req)}`,
    message: 'Too many OTP requests from this IP. Please wait before trying again.'
  });
  const requestOtpPhoneLimiter = createRateLimiter({
    db,
    windowMs: 15 * 60 * 1000,
    max: 4,
    keyGenerator: (req) => {
      const p = normalizePhone(req);
      return p.length === 10 ? `reqotp:phone:${p}` : null;
    },
    message: 'Too many OTP requests for this phone number. Please wait before trying again.'
  });
  const verifyOtpIpLimiter = createRateLimiter({
    db,
    windowMs: 15 * 60 * 1000,
    max: 15,
    keyGenerator: (req) => `verotp:ip:${getClientIp(req)}`,
    message: 'Too many OTP verification attempts from this IP. Please wait.'
  });
  const verifyOtpPhoneLimiter = createRateLimiter({
    db,
    windowMs: 15 * 60 * 1000,
    max: 6,
    keyGenerator: (req) => {
      const p = normalizePhone(req);
      return p.length === 10 ? `verotp:phone:${p}` : null;
    },
    message: 'Too many OTP verification attempts for this phone number. Please wait.'
  });
  const appealLimiter = createRateLimiter({
    db,
    windowMs: 24 * 60 * 60 * 1000,
    max: 3,
    keyGenerator: (req) => {
      const p = normalizePhone(req);
      return p.length === 10 ? `appeal:phone:${p}` : null;
    },
    message: 'Too many appeals for this number. Please wait before submitting again.'
  });
  const telegramLinkLimiter = createRateLimiter({
    db,
    windowMs: 15 * 60 * 1000,
    max: 6,
    keyGenerator: (req) => {
      const p = normalizePhone(req);
      return p.length === 10 ? `tglink:phone:${p}` : null;
    },
    message: 'Too many Telegram link requests for this number. Please wait before trying again.'
  });
  const adminLoginLimiter = createRateLimiter({
    db,
    windowMs: 15 * 60 * 1000,
    max: 10,
    keyGenerator: (req) => `adminlogin:ip:${getClientIp(req)}`,
    message: 'Too many admin sign-in attempts. Wait 15 minutes and try again.'
  });
  const bypassIpLimiter = createRateLimiter({
    db,
    windowMs: 15 * 60 * 1000,
    max: 15,
    keyGenerator: (req) => `bypass:ip:${getClientIp(req)}`,
    message: 'Too many bypass login attempts from this IP. Please wait.'
  });

  router.post('/request-otp', requestOtpIpLimiter, requestOtpPhoneLimiter, async (req, res) => {
    if (config.authMode === 'invite_only') {
      return res.status(403).json({
        error: 'Closed beta is invite-only. Public OTP login is disabled — use an Admin bypass code or invite link.'
      });
    }
    const phone = String(req.body.phone || '').replace(/\D/g, '').slice(-10);
    if (phone.length !== 10) {
      return res.status(400).json({ error: 'Enter a valid 10-digit Indian mobile number.' });
    }
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!config.demoOtpMode && !hasOtpDeliveryChannel()) {
      return res.status(503).json({ error: 'OTP delivery is not configured for this deployment.' });
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Enter a valid email address for email OTP delivery.' });
    }
    const code = config.demoOtpMode ? '123456' : String(Math.floor(100000 + Math.random() * 900000));
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const info = db.prepare('INSERT INTO otp_codes (phone, code, expires_at) VALUES (?, ?, ?)').run(phone, code, expiresAt);

    let delivery = { channel: 'demo' };
    if (!config.demoOtpMode) {
      try {
        delivery = await deliverOtp(db, { phone, code, email });
      } catch (err) {
        db.prepare('DELETE FROM otp_codes WHERE id = ?').run(info.lastInsertRowid);
        console.error('OTP delivery failed:', err.message);
        return res.status(502).json({ error: 'Could not send OTP. Please try again.' });
      }
    }

    return res.json({
      ok: true,
      message: config.demoOtpMode ? 'Demo OTP generated (use 123456).' : `OTP sent via ${delivery.channel}.`,
      channel: delivery.channel,
      demo_otp: config.demoOtpMode ? code : undefined
    });
  });

  // Telegram OTP linking: the site issues a short-lived deep-link token. The bot
  // only binds phone -> chat after the user shares that same number as a
  // Telegram contact, so a leaked token cannot hijack someone else's OTP.
  router.post('/telegram/link', requestOtpIpLimiter, telegramLinkLimiter, (req, res) => {
    if (config.authMode === 'invite_only') {
      return res.status(403).json({ error: 'Closed beta is invite-only. OTP login is disabled.' });
    }
    if (!isTelegramConfigured() || !config.telegramBotUsername) {
      return res.status(503).json({ error: 'Telegram OTP is not configured for this deployment.' });
    }
    const phone = normalizePhone(req);
    if (phone.length !== 10) {
      return res.status(400).json({ error: 'Enter a valid 10-digit Indian mobile number.' });
    }

    const token = crypto.randomBytes(18).toString('hex');
    const expiresAt = new Date(Date.now() + LINK_TTL_MINUTES * 60 * 1000).toISOString();
    db.prepare('DELETE FROM telegram_link_tokens WHERE phone = ? AND used = 0').run(phone);
    db.prepare('INSERT INTO telegram_link_tokens (token, phone, expires_at) VALUES (?, ?, ?)')
      .run(token, phone, expiresAt);

    return res.json({
      ok: true,
      url: `https://t.me/${config.telegramBotUsername}?start=${token}`,
      expires_in_seconds: LINK_TTL_MINUTES * 60
    });
  });

  router.get('/telegram/link-status', requestOtpIpLimiter, (req, res) => {
    const phone = String(req.query.phone || '').replace(/\D/g, '').slice(-10);
    if (phone.length !== 10) {
      return res.status(400).json({ error: 'Enter a valid 10-digit Indian mobile number.' });
    }
    const row = db.prepare('SELECT linked_at FROM telegram_links WHERE phone = ?').get(phone);
    return res.json({ linked: Boolean(row), linked_at: row?.linked_at || null });
  });

  router.post('/verify-otp', verifyOtpIpLimiter, verifyOtpPhoneLimiter, (req, res) => {
    if (config.authMode === 'invite_only') {
      return res.status(403).json({
        error: 'Closed beta is invite-only. Public OTP signup and login are disabled — use an Admin bypass code or invite link.'
      });
    }
    const phone = String(req.body.phone || '').replace(/\D/g, '').slice(-10);
    const code = String(req.body.code || '').trim();
    const { username, display_name, dob_declared, guidelines_accepted, role } = req.body;

    if (String(role || '').trim().toLowerCase() === 'admin') {
      return res.status(403).json({
        error: 'Admin accounts cannot be created or signed in through public phone OTP. Use an Admin access code.'
      });
    }

    if (phone.length !== 10 || !code) {
      return res.status(400).json({ error: 'Phone and OTP code are required.' });
    }

    const otpRow = db.prepare(`
      SELECT * FROM otp_codes
      WHERE phone = ? AND code = ? AND used = 0 AND expires_at > ?
      ORDER BY id DESC LIMIT 1
    `).get(phone, code, new Date().toISOString());

    if (!otpRow) {
      return res.status(400).json({ error: 'Invalid or expired OTP.' });
    }

    db.prepare('UPDATE otp_codes SET used = 1 WHERE id = ?').run(otpRow.id);

    let user = db.prepare('SELECT * FROM users WHERE phone = ?').get(phone);
    if (!user) {
      if (!guidelines_accepted) {
        return res.status(400).json({ error: 'You must accept the Community Guidelines (18+ Non-Explicit Rules).' });
      }
      if (!dob_declared) {
        return res.status(400).json({ error: 'Date of birth self-declaration is required.' });
      }
      // Basic self-declared DOB check (must indicate 18+ years old; still NOT a verified ID check)
      const dobDate = new Date(dob_declared);
      const ageMs = Date.now() - dobDate.getTime();
      const ageYears = ageMs / (365.25 * 24 * 60 * 60 * 1000);
      if (Number.isNaN(dobDate.getTime()) || ageYears < 18) {
        return res.status(403).json({ error: 'Access restricted: declared age must be 18 or above.' });
      }

      const requestedRole = role === 'master' ? 'master' : 'participant';
      user = createUserWithStarterCharacter(db, {
        phone,
        username,
        displayName: display_name,
        role: requestedRole,
        dobDeclared: dob_declared
      });
      notifyAdmin('New signup (phone OTP)', [
        `Username: ${user.username}`,
        `Display name: ${user.display_name || '-'}`,
        `Phone: ${phone}`,
        `Role: ${user.role}`,
        `Time: ${alertTimeLabel()}`
      ], { panelPath: '/admin', tag: 'Signup' });
    }

    user = autoLiftExpiredStatus(db, user);
    if (user.account_status === 'banned' || user.account_status === 'suspended') {
      return res.status(403).json({ error: `Account is ${user.account_status}. Contact support for appeal.` });
    }

    const token = signToken(user);
    logSignIn(req, user, LOGIN_METHODS.PHONE_OTP);
    return res.json({ token, user: sanitizeUser(user) });
  });

  // Restricted accounts can appeal without signing in. The OTP proves control
  // of the phone number; the appeal itself never grants a session token.
  router.post('/appeal', appealLimiter, verifyOtpIpLimiter, verifyOtpPhoneLimiter, (req, res) => {
    const phone = normalizePhone(req);
    const code = String(req.body.code || '').trim();
    const message = String(req.body.message || '').trim().slice(0, 1000);
    if (phone.length !== 10 || !code) {
      return res.status(400).json({ error: 'Phone and OTP code are required.' });
    }
    if (message.length < 20) {
      return res.status(400).json({ error: 'Describe the situation in at least 20 characters.' });
    }

    const otpRow = db.prepare(`
      SELECT * FROM otp_codes
      WHERE phone = ? AND code = ? AND used = 0 AND expires_at > ?
      ORDER BY id DESC LIMIT 1
    `).get(phone, code, new Date().toISOString());
    if (!otpRow) return res.status(400).json({ error: 'Invalid or expired OTP.' });

    const user = db.prepare('SELECT * FROM users WHERE phone = ?').get(phone);
    if (!user) return res.status(404).json({ error: 'No account is linked to this number.' });
    if (user.account_status === 'active') {
      return res.status(409).json({ error: 'This account is active; no appeal is needed.' });
    }
    const openAppeal = db.prepare(`
      SELECT id FROM account_appeals
      WHERE user_id = ? AND status IN ('pending','under_review')
    `).get(user.id);
    if (openAppeal) {
      return res.status(409).json({ error: 'You already have an appeal under review.' });
    }

    db.prepare('UPDATE otp_codes SET used = 1 WHERE id = ?').run(otpRow.id);
    const info = db.prepare('INSERT INTO account_appeals (user_id, message) VALUES (?, ?)')
      .run(user.id, message);
    const appealId = Number(info.lastInsertRowid);

    const admins = db.prepare("SELECT id FROM users WHERE role = 'admin' AND account_status = 'active'").all();
    for (const admin of admins) {
      db.prepare(`
        INSERT INTO notifications (user_id, kind, title, body)
        VALUES (?, 'appeal_received', 'Account appeal received', ?)
      `).run(admin.id, `${user.username} appealed a ${user.account_status} restriction (#APL-${appealId}).`);
    }

    logSecurityAudit(db, {
      actorUserId: user.id,
      scope: 'account',
      action: 'appeal_submitted',
      target: `user#${user.id}`,
      reason: `Appeal #${appealId}`
    });

    notifyAdmin(`Account appeal #APL-${appealId}`, [
      `Username: ${user.username}`,
      `Account status: ${user.account_status}`,
      `Message: ${message}`,
      `Time: ${alertTimeLabel()}`
    ], { panelPath: '/admin', tag: 'Appeal' });

    return res.status(201).json({
      ok: true,
      appeal: {
        id: appealId,
        status: 'pending',
        created_at: new Date().toISOString()
      }
    });
  });

  // Demo quick-login for local testing / evaluation (strictly disabled in production & invite-only mode)
  router.post('/demo-login', (req, res) => {
    if (config.isProduction || config.authMode !== 'demo' || !config.demoOtpMode) {
      return res.status(404).json({ error: 'Not available in production or invite-only mode' });
    }
    const { username } = req.body;
    const found = db.prepare('SELECT * FROM users WHERE username = ?').get(String(username || ''));
    if (!found) {
      return res.status(404).json({ error: 'Demo user not found' });
    }
    const user = autoLiftExpiredStatus(db, found);
    if (user.account_status === 'banned' || user.account_status === 'suspended') {
      return res.status(403).json({ error: `Account is ${user.account_status}.` });
    }
    const token = signToken(user);
    return res.json({ token, user: sanitizeUser(user) });
  });

  // Operator (Root Admin) email + password sign-in. The address and password
  // live in ADMIN_LOGIN_EMAIL / ADMIN_LOGIN_PASSWORD, so the owner can sign in
  // without an email code. A first sign-in creates the account as a Root Admin.
  router.post('/admin-login', adminLoginLimiter, (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const expectedEmail = String(config.adminLoginEmail || '').trim().toLowerCase();
    const expectedPassword = String(config.adminLoginPassword || '');
    if (!expectedEmail || !expectedPassword) {
      return res.status(404).json({ error: 'Admin password sign-in is not configured on this deployment.' });
    }
    const matches = (given, expected) => crypto.timingSafeEqual(
      crypto.createHash('sha256').update(String(given)).digest(),
      crypto.createHash('sha256').update(String(expected)).digest()
    );
    const emailOk = matches(email, expectedEmail);
    const passwordOk = matches(password, expectedPassword);
    if (!emailOk || !passwordOk) {
      logSecurityAudit(db, {
        scope: 'auth',
        action: 'admin_password_login_failed',
        target: email.slice(0, 120),
        reason: `Wrong admin credentials from ${getClientIp(req)}`
      });
      return res.status(401).json({ error: 'Wrong admin email or password.' });
    }

    let found = db.prepare('SELECT * FROM users WHERE lower(email) = ?').get(expectedEmail);
    if (!found) {
      found = createUserWithStarterCharacter(db, {
        email: expectedEmail,
        username: 'connectingrooms',
        displayName: 'Platform Owner',
        role: 'admin'
      });
    } else if (found.role !== 'admin') {
      db.prepare("UPDATE users SET role = 'admin', admin_tier = 'root', account_status = 'active' WHERE id = ?").run(found.id);
      found = db.prepare('SELECT * FROM users WHERE id = ?').get(found.id);
    }

    const user = autoLiftExpiredStatus(db, found);
    if (user.account_status === 'banned' || user.account_status === 'suspended') {
      return res.status(403).json({ error: `Account is ${user.account_status}.` });
    }
    const token = signToken(user);
    logSignIn(req, user, LOGIN_METHODS.ADMIN_PASSWORD);
    return res.json({ token, user: sanitizeUser(user) });
  });

  // Admin-issued Bypass Login redemption (works in all environments for authorized invite tokens)
  router.post('/bypass-login', bypassIpLimiter, (req, res) => {
    const rawToken = String(req.body.bypass_token || req.body.token || '').trim();
    if (!rawToken) {
      return res.status(400).json({ error: 'Valid bypass access token is required.' });
    }

    // A 6-digit Special Access Pass key (made in the account settings or the
    // Admin console) works here as a one-time login key. It opens a new account
    // and the pass gives that account its role. The redemption is recorded, so
    // the admin sees the key as used and can revoke it.
    const normalizedCode = normalizePassCode(rawToken);
    if (/^\d{6}$/.test(normalizedCode)) {
      const info = inspectAccessPass(db, normalizedCode);
      if (!info.valid) {
        return res.status(info.code === 'PASS_INVALID' ? 400 : 401)
          .json({ error: info.message, code: info.code });
      }
      const passRow = db.prepare('SELECT * FROM access_passes WHERE code_hash = ?')
        .get(hashPassCode(normalizedCode));
      if (!passRow) {
        return res.status(400).json({ error: 'This pass code is not valid.', code: 'PASS_INVALID' });
      }
      const isAdminPass = passRow.pass_type === 'admin';
      const fresh = createUserWithStarterCharacter(db, {
        username: `${isAdminPass ? 'admin' : 'master'}_${crypto.randomBytes(3).toString('hex')}`,
        displayName: isAdminPass ? 'Admin' : 'Story Master'
      });
      const redeemed = redeemAccessPass(db, {
        rawCode: normalizedCode,
        user: fresh,
        ipHash: ipHash(req),
        source: 'login_code'
      });
      if (redeemed.status !== 200) {
        try {
          db.prepare('DELETE FROM characters WHERE user_id = ?').run(fresh.id);
          db.prepare('DELETE FROM users WHERE id = ?').run(fresh.id);
        } catch {
          // The unused account is harmless if cleanup fails.
        }
        return res.status(redeemed.status).json({ error: redeemed.message, code: redeemed.code });
      }
      const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(fresh.id);
      logSecurityAudit(db, {
        actorUserId: updated.id,
        scope: 'access_pass',
        action: 'pass_redeemed',
        target: `pass#${passRow.id}`,
        reason: `${passRow.pass_type} pass redeemed from the login screen`
      });
      const token = signToken(updated);
      logSignIn(req, updated, LOGIN_METHODS.ACCESS_CODE);
      return res.json({
        token,
        user: sanitizeUser(updated),
        bypass_label: isAdminPass ? 'Admin Pass' : 'Master Pass'
      });
    }

    if (rawToken.length < 12) {
      return res.status(400).json({ error: 'Valid bypass access token is required.' });
    }
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const row = db.prepare(`
      SELECT *
      FROM admin_bypass_tokens
      WHERE token_hash = ?
        AND revoked = 0
        AND datetime(expires_at) > datetime('now')
        AND use_count < max_uses
    `).get(tokenHash);

    if (!row) {
      return res.status(401).json({ error: 'Invalid, expired, used, or revoked bypass access token.' });
    }

    const found = db.prepare('SELECT * FROM users WHERE id = ?').get(row.target_user_id);
    if (!found) {
      return res.status(404).json({ error: 'Target account no longer exists.' });
    }

    if (String(req.body.as_role || '').trim().toLowerCase() === 'admin' && found.role !== 'admin') {
      return res.status(403).json({ error: 'This access code is not authorized for Admin sign-in.' });
    }

    const user = autoLiftExpiredStatus(db, found);
    if (user.account_status === 'banned' || user.account_status === 'suspended') {
      return res.status(403).json({ error: `Account is ${user.account_status}. Contact support for appeal.` });
    }

    const consume = db.prepare(`
      UPDATE admin_bypass_tokens
      SET use_count = use_count + 1, last_used_at = datetime('now')
      WHERE id = ? AND revoked = 0 AND use_count < max_uses
    `).run(row.id);

    if (consume.changes === 0) {
      return res.status(401).json({ error: 'Bypass access token has already been used.' });
    }

    const token = signToken(user);
    logSignIn(req, user, LOGIN_METHODS.ACCESS_CODE);
    return res.json({ token, user: sanitizeUser(user), bypass_label: row.label });
  });

  router.get('/me', requireAuth, (req, res) => {
    const unreadNotifications = db.prepare('SELECT COUNT(*) AS count FROM notifications WHERE user_id = ? AND is_read = 0').get(req.user.id).count;
    return res.json({ user: sanitizeUser(req.user), unread_notifications: unreadNotifications });
  });

  router.patch('/profile', requireAuth, (req, res) => {
    const displayName = String(req.body.display_name || req.user.display_name).trim().slice(0, 40);
    const bio = String(req.body.bio ?? req.user.bio).trim().slice(0, 220);
    let gender = String(req.user.gender || '').toLowerCase();
    if (req.body.gender !== undefined) {
      const requestedGender = String(req.body.gender || '').trim().toLowerCase();
      gender = ['male', 'female'].includes(requestedGender) ? requestedGender : '';
    }
    // Profile avatar updates strictly require Admin approval via POST /api/auth/profile-image
    db.prepare('UPDATE users SET display_name = ?, bio = ?, gender = ? WHERE id = ?').run(displayName, bio, gender, req.user.id);
    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    return res.json({ user: sanitizeUser(updated) });
  });

  // Upload a custom profile photo (User or Master) -> Admin approval queue -> Profile ONLY (never group chat)
  router.post('/profile-image', requireAuth, profilePhotoLimiter, (req, res) => {
    profileUpload.single('file')(req, res, (uploadErr) => {
      if (uploadErr) {
        return res.status(400).json({ error: uploadErr.message || 'Image upload failed (max 2 MB).' });
      }
      if (!req.file) {
        return res.status(400).json({ error: 'Please select a PNG, JPEG, or WebP image file.' });
      }

      const check = inspectProfileImageFile(req.file.path, req.file.originalname);
      if (!check.valid) {
        try {
          fs.unlinkSync(req.file.path);
        } catch {
          // ignore
        }
        return res.status(400).json({ error: check.error });
      }

      // Supersede any previous pending request by this user cleanly
      const oldPending = db.prepare("SELECT id, temp_filename FROM profile_avatar_requests WHERE user_id = ? AND status = 'pending'").all(req.user.id);
      for (const oldReq of oldPending) {
        deleteMediaFiles(oldReq.temp_filename, '');
        db.prepare("UPDATE profile_avatar_requests SET status = 'rejected', moderation_notes = 'Superseded by newer submission', reviewed_at = datetime('now') WHERE id = ?")
          .run(oldReq.id);
      }

      const safeName = String(req.file.originalname || `profile${check.ext}`).slice(0, 120);
      const info = db.prepare(`
        INSERT INTO profile_avatar_requests (user_id, original_filename, mime_type, size_bytes, temp_filename, status, moderation_notes)
        VALUES (?, ?, ?, ?, ?, 'pending', 'Waiting for Admin approval (profile only, not shown in group chat).')
      `).run(req.user.id, safeName, check.mimeType, req.file.size, req.file.filename);

      const requestRow = db.prepare(`
        SELECT id, original_filename, mime_type, size_bytes, status, moderation_notes, created_at, reviewed_at
        FROM profile_avatar_requests
        WHERE id = ?
      `).get(info.lastInsertRowid);

      notifyAdmin('Profile photo waiting for approval', [
        `Username: ${req.user.username}`,
        `File: ${safeName} (${Math.round(Number(req.file.size || 0) / 1024)} KB, ${check.mimeType})`,
        `Request: #${requestRow.id}`,
        `Time: ${alertTimeLabel()}`
      ], { panelPath: '/admin', tag: 'Approval' });

      return res.status(201).json({
        request: requestRow,
        message: 'Image submitted for Admin approval. Once approved, it will appear on your profile only (never in group chat).'
      });
    });
  });

  router.get('/profile-image/status', requireAuth, (req, res) => {
    const latest = db.prepare(`
      SELECT id, original_filename, mime_type, size_bytes, status, moderation_notes, created_at, reviewed_at
      FROM profile_avatar_requests
      WHERE user_id = ?
      ORDER BY id DESC LIMIT 1
    `).get(req.user.id);
    return res.json({ latest_request: latest || null });
  });

  // Publicly serve ONLY Admin-approved profile avatar files (fail-closed for pending/rejected)
  router.get('/profile-image/:id/file', (req, res) => {
    const reqId = Number(req.params.id);
    const row = db.prepare('SELECT * FROM profile_avatar_requests WHERE id = ?').get(reqId);
    if (!row || row.status !== 'approved' || !row.approved_filename) {
      return res.status(403).json({ error: 'Profile image is not approved or unavailable.' });
    }
    const filePath = path.join(config.approvedMediaDir, path.basename(row.approved_filename));
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Approved profile image file missing.' });
    }
    res.setHeader('Content-Type', row.mime_type || 'image/jpeg');
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.sendFile(filePath);
  });

  router.post('/become-master', requireAuth, (req, res) => {
    if (req.user.role === 'admin') {
      return res.status(400).json({ error: 'Admin account cannot downgrade to master.' });
    }
    // Deployments that require passes for Story Master Studio close the
    // self-serve upgrade; a Master Pass (or a Root Admin) is the only way in.
    if (config.masterPassRequired && !req.user.master_pass_granted_at) {
      return res.status(403).json({
        error: 'Story Master Studio requires a Master Pass. Redeem one in Account → Sign-in & security.',
        code: 'MASTER_PASS_REQUIRED'
      });
    }
    db.prepare("UPDATE users SET role = 'master' WHERE id = ?").run(req.user.id);
    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    return res.json({ user: sanitizeUser(updated) });
  });

  router.post('/master-kyc', requireAuth, (req, res) => {
    if (req.user.role !== 'master' && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Switch to Master role before submitting payout KYC.' });
    }
    const pan = String(req.body.pan || '').trim().toUpperCase();
    const bankAccount = String(req.body.bank_account || '').replace(/\D/g, '');
    const ifsc = String(req.body.ifsc || '').trim().toUpperCase();
    if (pan.length < 10 || bankAccount.length < 6 || ifsc.length < 8) {
      return res.status(400).json({ error: 'Provide valid PAN, Bank Account number, and IFSC.' });
    }
    const maskedPan = `${pan.slice(0, 5)}****${pan.slice(-1)}`;
    const bankLast4 = bankAccount.slice(-4);
    db.prepare(`
      UPDATE users
      SET payout_kyc_status = 'pending', payout_pan_masked = ?, payout_bank_last4 = ?
      WHERE id = ?
    `).run(maskedPan, bankLast4, req.user.id);

    notifyAdmin('Payout KYC waiting for approval', [
      `Username: ${req.user.username}`,
      `PAN: ${maskedPan}`,
      `Bank account: ****${bankLast4}`,
      `IFSC: ${ifsc}`,
      `Time: ${alertTimeLabel()}`
    ], { panelPath: '/admin', tag: 'Approval' });

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    return res.json({
      ok: true,
      message: 'Payout KYC submitted for provider verification. Admin/Provider approval unlocks payouts.',
      user: sanitizeUser(updated)
    });
  });

  router.get('/notifications', requireAuth, (req, res) => {
    const items = db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 40').all(req.user.id);
    return res.json({ notifications: items });
  });

  router.post('/notifications/read-all', requireAuth, (req, res) => {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user.id);
    return res.json({ ok: true });
  });

  return router;
}
