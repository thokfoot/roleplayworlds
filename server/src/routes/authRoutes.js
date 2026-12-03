import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { config } from '../config.js';
import { sanitizeUser, signToken } from '../auth.js';
import { autoLiftExpiredStatus, createUserWithStarterCharacter } from '../db.js';
import { deleteMediaFiles, ensureStorageDirs, inspectProfileImageFile } from '../mediaModeration.js';
import { createRateLimiter, getClientIp } from '../rateLimit.js';

export function createAuthRoutes(db, { requireAuth }) {
  const router = express.Router();
  ensureStorageDirs();

  const profileUpload = multer({
    dest: config.tempUploadDir,
    limits: { fileSize: 2 * 1024 * 1024 }
  });
  const profilePhotoLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 6,
    keyGenerator: (req) => (req.user?.id ? `profimg:user:${req.user.id}` : `profimg:ip:${getClientIp(req)}`),
    message: 'Too many profile image submissions. Please wait before uploading again.'
  });

  const normalizePhone = (req) => String(req.body?.phone || '').replace(/\D/g, '').slice(-10);
  const requestOtpIpLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 10,
    keyGenerator: (req) => `reqotp:ip:${getClientIp(req)}`,
    message: 'Too many OTP requests from this IP. Please wait before trying again.'
  });
  const requestOtpPhoneLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 4,
    keyGenerator: (req) => {
      const p = normalizePhone(req);
      return p.length === 10 ? `reqotp:phone:${p}` : null;
    },
    message: 'Too many OTP requests for this phone number. Please wait before trying again.'
  });
  const verifyOtpIpLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 15,
    keyGenerator: (req) => `verotp:ip:${getClientIp(req)}`,
    message: 'Too many OTP verification attempts from this IP. Please wait.'
  });
  const verifyOtpPhoneLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 6,
    keyGenerator: (req) => {
      const p = normalizePhone(req);
      return p.length === 10 ? `verotp:phone:${p}` : null;
    },
    message: 'Too many OTP verification attempts for this phone number. Please wait.'
  });
  const bypassIpLimiter = createRateLimiter({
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
    if (!config.demoOtpMode && !config.otpWebhookUrl) {
      return res.status(503).json({ error: 'Real SMS OTP delivery is not configured for this deployment.' });
    }
    const code = config.demoOtpMode ? '123456' : String(Math.floor(100000 + Math.random() * 900000));
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const info = db.prepare('INSERT INTO otp_codes (phone, code, expires_at) VALUES (?, ?, ?)').run(phone, code, expiresAt);

    if (!config.demoOtpMode) {
      try {
        const headers = { 'content-type': 'application/json' };
        if (config.otpWebhookToken) {
          headers.authorization = `Bearer ${config.otpWebhookToken}`;
        }
        const response = await fetch(config.otpWebhookUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            phone,
            code,
            message: `Your Roleplay Worlds OTP is ${code}. It expires in 10 minutes.`
          }),
          signal: AbortSignal.timeout(5000)
        });
        if (!response.ok) {
          throw new Error(`webhook status ${response.status}`);
        }
      } catch (err) {
        db.prepare('DELETE FROM otp_codes WHERE id = ?').run(info.lastInsertRowid);
        console.error('OTP webhook delivery failed:', err.message);
        return res.status(502).json({ error: 'Could not send OTP. Please try again.' });
      }
    }

    return res.json({
      ok: true,
      message: config.demoOtpMode ? 'Demo OTP generated (use 123456).' : 'OTP sent to mobile number.',
      demo_otp: config.demoOtpMode ? code : undefined
    });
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
    }

    user = autoLiftExpiredStatus(db, user);
    if (user.account_status === 'banned' || user.account_status === 'suspended') {
      return res.status(403).json({ error: `Account is ${user.account_status}. Contact support for appeal.` });
    }

    const token = signToken(user);
    return res.json({ token, user: sanitizeUser(user) });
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

  // Admin-issued Bypass Login redemption (works in all environments for authorized invite tokens)
  router.post('/bypass-login', bypassIpLimiter, (req, res) => {
    const rawToken = String(req.body.bypass_token || req.body.token || '').trim();
    if (!rawToken || rawToken.length < 12) {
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
    return res.json({ token, user: sanitizeUser(user), bypass_label: row.label });
  });

  router.get('/me', requireAuth, (req, res) => {
    const unreadNotifications = db.prepare('SELECT COUNT(*) AS count FROM notifications WHERE user_id = ? AND is_read = 0').get(req.user.id).count;
    return res.json({ user: sanitizeUser(req.user), unread_notifications: unreadNotifications });
  });

  router.patch('/profile', requireAuth, (req, res) => {
    const displayName = String(req.body.display_name || req.user.display_name).trim().slice(0, 40);
    const bio = String(req.body.bio ?? req.user.bio).trim().slice(0, 220);
    // Profile avatar updates strictly require Admin approval via POST /api/auth/profile-image
    db.prepare('UPDATE users SET display_name = ?, bio = ? WHERE id = ?').run(displayName, bio, req.user.id);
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
