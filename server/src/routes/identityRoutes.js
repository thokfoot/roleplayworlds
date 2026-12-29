/**
 * Free authentication: email OTP, Google Sign-In and passkeys, plus Special
 * Access Pass redemption.
 *
 * One account, many methods: every method resolves to a `users` row through
 * `auth_identities` (or the passkey table), so signing in with email after
 * signing up with Google never creates a second account. `ensureIdentity`
 * refuses to move a credential that already belongs to somebody else.
 *
 * Nothing here trusts a client-supplied role: pass redemption reads the role
 * from the database row loaded by `requireAuth`.
 */
import crypto from 'node:crypto';
import express from 'express';
import { alertTimeLabel, notifyAdmin } from '../adminAlerts.js';
import { config } from '../config.js';
import { sanitizeUser, signToken } from '../auth.js';
import { autoLiftExpiredStatus, createUserWithStarterCharacter, logSecurityAudit } from '../db.js';
import { createRateLimiter, getClientIp } from '../rateLimit.js';
import { inspectAccessPass, redeemAccessPass } from '../accessPasses.js';
import { grantTrialCreditOnce } from '../trialWallet.js';

// Give the one-time trial credit to any account that does not have it yet.
// Safe to call on every sign-in: the grant row is unique per user.
function grantTrialOnSignIn(db, userId) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = grantTrialCreditOnce(db, userId);
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    throw err;
  }
}
import {
  EMAIL_CODE_MAX_ATTEMPTS,
  EMAIL_CODE_TTL_MINUTES,
  emailCodeCooldownRemainingSeconds,
  generateEmailCode,
  hashEmailCode,
  isEmailCodeDeliveryAvailable,
  isValidEmail,
  normalizeEmail,
  sendLoginCodeEmail
} from '../emailCodes.js';
import { createGoogleVerifier } from '../googleAuth.js';
import { LOGIN_METHODS, recordLoginEvent } from '../loginEvents.js';
import { hashPassword, passwordProblem, verifyPassword } from '../passwords.js';
import {
  consumeChallenge,
  getWebAuthnConfig,
  startChallenge,
  verifyPasskeyAssertion,
  verifyPasskeyRegistration
} from '../webauthn.js';

const SIGNUP_STEPS = ['username', 'display_name', 'dob_declared', 'guidelines_accepted'];

function shortHash(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex').slice(0, 32);
}

function clientIpHash(req) {
  return shortHash(getClientIp(req));
}

function isAdult(dobDeclared) {
  const dob = new Date(dobDeclared);
  if (Number.isNaN(dob.getTime())) return false;
  const ageMs = Date.now() - dob.getTime();
  return ageMs / (365.25 * 24 * 60 * 60 * 1000) >= 18;
}

function isValidDisplayName(value) {
  const name = String(value || '').trim();
  return name.length >= 2 && name.length <= 40;
}

function listPasskeys(db, userId) {
  return db.prepare(`
    SELECT id, device_label, transports, created_at, last_used_at
    FROM webauthn_credentials
    WHERE user_id = ?
    ORDER BY id DESC
  `).all(userId);
}

function findUserByEmail(db, email) {
  const identity = db.prepare(
    "SELECT * FROM auth_identities WHERE provider = 'email' AND provider_subject = ?"
  ).get(email);
  if (identity) {
    return { user: db.prepare('SELECT * FROM users WHERE id = ?').get(identity.user_id), identity };
  }
  const user = db.prepare('SELECT * FROM users WHERE lower(email) = ?').get(email);
  return { user: user || null, identity: null };
}

function conflict(message, code = 'IDENTITY_CONFLICT') {
  return Object.assign(new Error(message), { statusCode: 409, code });
}

/**
 * Links (or refreshes) one authentication method for one account.
 * A credential already owned by a different user is never moved: that is what
 * prevents an accidental duplicate account from hijacking an existing one.
 */
function ensureIdentity(db, { userId, provider, subject, email }) {
  const existing = db.prepare(
    'SELECT * FROM auth_identities WHERE provider = ? AND provider_subject = ?'
  ).get(provider, subject);
  if (existing) {
    if (Number(existing.user_id) !== Number(userId)) {
      throw conflict('This sign-in method is already linked to another account. Sign in with it instead.');
    }
    db.prepare("UPDATE auth_identities SET last_used_at = datetime('now'), email = ? WHERE id = ?")
      .run(email || existing.email, existing.id);
    return existing;
  }
  const sameProvider = db.prepare(
    'SELECT * FROM auth_identities WHERE user_id = ? AND provider = ?'
  ).get(userId, provider);
  if (sameProvider) {
    throw conflict(`This account already has a different ${provider} sign-in method linked. Remove it first.`);
  }
  db.prepare(`
    INSERT INTO auth_identities (user_id, provider, provider_subject, email)
    VALUES (?, ?, ?, ?)
  `).run(userId, provider, subject, email || '');
  return db.prepare('SELECT * FROM auth_identities WHERE provider = ? AND provider_subject = ?')
    .get(provider, subject);
}

function accountPayload(db, user, { method = '', expiresIn = '7d', req = null } = {}) {
  if (method) {
    recordLoginEvent(db, {
      userId: user.id,
      email: user.email || '',
      method,
      ipHash: req ? clientIpHash(req) : '',
      userAgent: req ? req.headers['user-agent'] || '' : ''
    });
  }
  return {
    token: signToken(user, expiresIn),
    user: sanitizeUser(user),
    auth_methods: {
      email: user.email || '',
      google_linked: Boolean(db.prepare(
        "SELECT 1 FROM auth_identities WHERE user_id = ? AND provider = 'google'"
      ).get(user.id)),
      passkeys: listPasskeys(db, user.id)
    }
  };
}

export function createIdentityRoutes(db, {
  requireAuth,
  optionalAuth,
  googleVerifier = createGoogleVerifier({ clientId: config.googleClientId })
}) {
  const router = express.Router();

  const emailRequestIpLimiter = createRateLimiter({
    db,
    windowMs: 15 * 60 * 1000,
    max: 12,
    keyGenerator: (req) => `emailreq:ip:${getClientIp(req)}`,
    message: 'Too many sign-in code requests from this network. Please wait.'
  });
  const emailRequestAddressLimiter = createRateLimiter({
    db,
    windowMs: 15 * 60 * 1000,
    max: 5,
    keyGenerator: (req) => {
      const email = normalizeEmail(req.body?.email);
      return isValidEmail(email) ? `emailreq:addr:${shortHash(email)}` : null;
    },
    message: 'Too many sign-in codes for this email address. Please wait.'
  });
  const emailVerifyLimiter = createRateLimiter({
    db,
    windowMs: 15 * 60 * 1000,
    max: 20,
    keyGenerator: (req) => `emailverify:ip:${getClientIp(req)}`,
    message: 'Too many code attempts. Please wait before trying again.'
  });
  const passwordLoginIpLimiter = createRateLimiter({
    db,
    windowMs: 15 * 60 * 1000,
    max: 20,
    keyGenerator: (req) => `pwlogin:ip:${getClientIp(req)}`,
    message: 'Too many sign-in attempts from this network. Please wait.'
  });
  const passwordLoginAddressLimiter = createRateLimiter({
    db,
    windowMs: 15 * 60 * 1000,
    max: 10,
    keyGenerator: (req) => {
      const email = normalizeEmail(req.body?.email);
      return isValidEmail(email) ? `pwlogin:addr:${shortHash(email)}` : null;
    },
    message: 'Too many sign-in attempts for this email address. Please wait.'
  });
  const googleLimiter = createRateLimiter({
    db,
    windowMs: 15 * 60 * 1000,
    max: 30,
    keyGenerator: (req) => `google:ip:${getClientIp(req)}`,
    message: 'Too many Google sign-in attempts. Please wait.'
  });
  const passkeyLimiter = createRateLimiter({
    db,
    windowMs: 15 * 60 * 1000,
    max: 30,
    keyGenerator: (req) => `passkey:ip:${getClientIp(req)}`,
    message: 'Too many passkey attempts. Please wait.'
  });
  const passValidateLimiter = createRateLimiter({
    db,
    windowMs: 15 * 60 * 1000,
    max: 10,
    keyGenerator: (req) => `passvalidate:ip:${getClientIp(req)}`,
    message: 'Too many pass code checks. Please wait.'
  });
  const passRedeemIpLimiter = createRateLimiter({
    db,
    windowMs: 15 * 60 * 1000,
    max: 8,
    keyGenerator: (req) => `passredeem:ip:${getClientIp(req)}`,
    message: 'Too many pass redemption attempts. Please wait.'
  });
  const passRedeemUserLimiter = createRateLimiter({
    db,
    windowMs: 60 * 60 * 1000,
    max: 5,
    keyGenerator: (req) => (req.user ? `passredeem:user:${req.user.id}` : null),
    message: 'Too many pass redemption attempts on this account. Please wait.'
  });

  // ---------- Email OTP ----------

  router.post('/email/request-code', optionalAuth, emailRequestIpLimiter, emailRequestAddressLimiter, async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Enter a valid email address.' });
    }
    if (!isEmailCodeDeliveryAvailable()) {
      return res.status(503).json({
        error: 'Email sign-in is not configured for this deployment.',
        code: 'EMAIL_NOT_CONFIGURED'
      });
    }

    const linking = Boolean(req.user) && String(req.body?.purpose || '') === 'link';
    if (String(req.body?.purpose || '') === 'link' && !req.user) {
      return res.status(401).json({ error: 'Sign in before linking another email address.' });
    }

    if (linking) {
      const owner = db.prepare(
        "SELECT * FROM auth_identities WHERE provider = 'email' AND provider_subject = ?"
      ).get(email);
      if (owner && Number(owner.user_id) !== Number(req.user.id)) {
        return res.status(409).json({
          error: 'That email is already linked to another Connecting Rooms account.',
          code: 'IDENTITY_CONFLICT'
        });
      }
      if (owner && Number(owner.user_id) === Number(req.user.id)) {
        return res.status(409).json({ error: 'That email is already linked to this account.' });
      }
    }

    const cooldown = emailCodeCooldownRemainingSeconds(db, {
      email,
      purpose: linking ? 'link' : 'login',
      cooldownSeconds: config.emailCodeResendCooldownSeconds
    });
    if (cooldown > 0) {
      res.setHeader('Retry-After', String(cooldown));
      return res.status(429).json({
        error: `Please wait ${cooldown} seconds before requesting another code.`,
        code: 'EMAIL_CODE_COOLDOWN',
        retry_after_seconds: cooldown
      });
    }

    const code = generateEmailCode();
    const expiresAt = new Date(Date.now() + EMAIL_CODE_TTL_MINUTES * 60 * 1000).toISOString();

    db.prepare("UPDATE email_login_codes SET used = 1 WHERE email = ? AND purpose = ? AND used = 0")
      .run(email, linking ? 'link' : 'login');
    const info = db.prepare(`
      INSERT INTO email_login_codes (email, code_hash, purpose, user_id, expires_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(email, hashEmailCode(code), linking ? 'link' : 'login', linking ? req.user.id : null, expiresAt);

    let delivery;
    try {
      delivery = await sendLoginCodeEmail({ email, code });
    } catch (err) {
      db.prepare('DELETE FROM email_login_codes WHERE id = ?').run(info.lastInsertRowid);
      // Keep the reason in the host log (the code is already deleted, so this is
      // never a valid secret): without it a provider rejection is invisible.
      console.error('Email login code delivery failed:', err.message, '| recipient:', email.replace(/^(.).*(@.*)$/, '$1***$2'));
      return res.status(502).json({
        error: 'Could not send the sign-in email. Please try again.',
        code: err.code === 'EMAIL_NOT_CONFIGURED' ? 'EMAIL_NOT_CONFIGURED' : 'EMAIL_DELIVERY_FAILED'
      });
    }

    return res.json({
      ok: true,
      purpose: linking ? 'link' : 'login',
      channel: delivery.channel,
      expires_in_minutes: EMAIL_CODE_TTL_MINUTES,
      // Development convenience only: AUTH_DEMO_EMAIL_CODE is rejected in production.
      dev_code: config.authDemoEmailCode ? code : undefined
    });
  });

  // The everyday sign-in: email plus the password set once after verification.
  // No code is sent, so a returning member signs in like on any other site.
  router.post('/email/login', optionalAuth, passwordLoginIpLimiter, passwordLoginAddressLimiter, (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const password = String(req.body?.password || '');
    if (!isValidEmail(email) || !password) {
      return res.status(400).json({
        error: 'Enter your email address and password.',
        code: 'CREDENTIALS_REQUIRED'
      });
    }

    const found = findUserByEmail(db, email);
    const user = found.user;

    // A known address with no password is not a wrong password: the member must
    // verify the email once and choose one. An unknown address gets the same
    // answer as a wrong password, so this never lists accounts.
    if (user && !user.password_hash) {
      return res.status(401).json({
        error: 'This email has no password yet. Verify your email once to create one.',
        code: 'PASSWORD_NOT_SET'
      });
    }
    if (!user || !verifyPassword(password, user.password_hash)) {
      logSecurityAudit(db, {
        actorUserId: user ? user.id : null,
        scope: 'auth',
        action: 'password_login_failed',
        target: user ? `user#${user.id}` : '',
        reason: 'Wrong email or password'
      });
      return res.status(401).json({
        error: 'Email or password is not correct.',
        code: 'PASSWORD_INVALID'
      });
    }
    if (user.account_status === 'banned' || user.account_status === 'suspended') {
      return res.status(403).json({ error: `Account is ${user.account_status}. Contact support for appeal.` });
    }

    let signedIn = user;
    if (!user.email_verified_at) {
      // The password was set through the email code, so the address is proven.
      // Older rows may lack the timestamp; fill it only through the code flow.
      return res.status(403).json({
        error: 'Verify your email before signing in with a password.',
        code: 'EMAIL_NOT_VERIFIED'
      });
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      ensureIdentity(db, { userId: user.id, provider: 'email', subject: email, email });
      db.prepare("UPDATE users SET email = COALESCE(NULLIF(email, ''), ?) WHERE id = ?").run(email, user.id);
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      return res.status(err.statusCode || 400).json({ error: err.message, code: err.code });
    }

    signedIn = autoLiftExpiredStatus(db, db.prepare('SELECT * FROM users WHERE id = ?').get(user.id));
    // One-time virtual trial balance for any account that has none yet.
    const trialGrant = grantTrialOnSignIn(db, signedIn.id);
    logSecurityAudit(db, {
      actorUserId: signedIn.id,
      scope: 'auth',
      action: 'password_login',
      target: `user#${signedIn.id}`,
      reason: 'Signed in with email and password'
    });
    // A sign-in stays valid on this device for a year, so a later visit on the
    // same device opens signed in without asking for details again.
    const remember = req.body?.remember === undefined ? true : Boolean(req.body.remember);
    return res.json({
      ...accountPayload(db, signedIn, {
        method: LOGIN_METHODS.PASSWORD,
        expiresIn: '365d',
        req
      }),
      created: false,
      trial_credit: trialGrant,
      pass: null,
      remember
    });
  });

  router.post('/email/verify', optionalAuth, emailVerifyLimiter, (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const code = String(req.body?.code || '').trim();
    if (!isValidEmail(email) || !/^\d{6}$/.test(code)) {
      return res.status(400).json({ error: 'Enter the 6-digit code from your email.' });
    }

    const row = db.prepare(`
      SELECT * FROM email_login_codes
      WHERE email = ? AND used = 0 AND datetime(expires_at) > datetime('now')
      ORDER BY id DESC LIMIT 1
    `).get(email);

    if (!row) {
      // A consumed code is not an expired one; saying so stops users from
      // reading a retry after a form error as a timeout.
      const spent = db.prepare(`
        SELECT id FROM email_login_codes
        WHERE email = ? AND used = 1 AND datetime(expires_at) > datetime('now')
        ORDER BY id DESC LIMIT 1
      `).get(email);
      if (spent) {
        return res.status(409).json({ error: 'That code was already used. Request a new one.', code: 'EMAIL_CODE_ALREADY_USED' });
      }
      return res.status(400).json({ error: 'That code has expired. Request a new one.', code: 'EMAIL_CODE_EXPIRED' });
    }
    if (Number(row.attempts) >= EMAIL_CODE_MAX_ATTEMPTS) {
      db.prepare('UPDATE email_login_codes SET used = 1 WHERE id = ?').run(row.id);
      return res.status(429).json({ error: 'Too many attempts for this code. Request a new one.' });
    }
    if (hashEmailCode(code) !== row.code_hash) {
      db.prepare('UPDATE email_login_codes SET attempts = attempts + 1 WHERE id = ?').run(row.id);
      return res.status(400).json({ error: 'That code is not correct.', code: 'EMAIL_CODE_INVALID' });
    }

    // A supplied password becomes the everyday sign-in secret. It is checked
    // before the code is spent, so a short password does not burn the code.
    const newPassword = req.body?.password === undefined || req.body?.password === null
      ? ''
      : String(req.body.password);
    if (newPassword) {
      const issue = passwordProblem(newPassword);
      if (issue) {
        return res.status(400).json({ error: issue, code: 'PASSWORD_TOO_SHORT' });
      }
    }

    // Everything a *new* account needs is checked before the one-time code is
    // spent. Otherwise a fixable form error (missing guidelines, taken username,
    // under-18 declaration) burned the code and the retry said "expired".
    if (row.purpose === 'link') {
      if (!req.user || Number(req.user.id) !== Number(row.user_id)) {
        return res.status(401).json({ error: 'Sign in again before linking this email.' });
      }
    } else if (!findUserByEmail(db, email).user) {
      if (!newPassword) {
        return res.status(400).json({
          error: 'Create a password (at least 8 characters) for future sign-ins.',
          code: 'PASSWORD_REQUIRED'
        });
      }
      if (!isValidDisplayName(req.body?.display_name)) {
        return res.status(400).json({
          error: 'Enter your name (at least 2 characters) to create an account.',
          code: 'NAME_REQUIRED'
        });
      }
      if (!String(req.body?.dob_declared || '').trim()) {
        return res.status(400).json({
          error: 'Date of birth is required (18 or older).',
          code: 'DOB_REQUIRED'
        });
      }
      if (!isAdult(req.body?.dob_declared)) {
        return res.status(403).json({
          error: 'Access restricted: declared age must be 18 or above.',
          code: 'AGE_RESTRICTED'
        });
      }
      const desiredUsername = String(req.body?.username || '').trim();
      if (desiredUsername && db.prepare('SELECT 1 FROM users WHERE lower(username) = lower(?)').get(desiredUsername)) {
        return res.status(409).json({ error: 'That username is already taken. Choose another.', code: 'USERNAME_TAKEN' });
      }
    }

    const consumed = db.prepare('UPDATE email_login_codes SET used = 1 WHERE id = ? AND used = 0').run(row.id);
    if (consumed.changes !== 1) {
      return res.status(409).json({ error: 'That code was already used. Request a new one.' });
    }

    // Any rejection after the code was spent hands it back, so a retry works.
    const fail = (status, body) => {
      try {
        db.prepare('UPDATE email_login_codes SET used = 0 WHERE id = ?').run(row.id);
      } catch {
        // never mask the original failure
      }
      return res.status(status).json(body);
    };

    let user;
    let created = false;
    try {
      if (row.purpose === 'link') {
        if (!req.user || Number(req.user.id) !== Number(row.user_id)) {
          return fail(401, { error: 'Sign in again before linking this email.' });
        }
        db.exec('BEGIN IMMEDIATE');
        try {
          ensureIdentity(db, { userId: req.user.id, provider: 'email', subject: email, email });
          db.prepare("UPDATE users SET email = COALESCE(NULLIF(email, ''), ?), email_verified_at = datetime('now') WHERE id = ?")
            .run(email, req.user.id);
          db.exec('COMMIT');
        } catch (err) {
          try {
            db.exec('ROLLBACK');
          } catch {
            // ignore
          }
          throw err;
        }
        if (newPassword) {
          db.prepare("UPDATE users SET password_hash = ?, password_updated_at = datetime('now') WHERE id = ?")
            .run(hashPassword(newPassword), req.user.id);
        }
        const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
        logSecurityAudit(db, {
          actorUserId: updated.id,
          scope: 'auth',
          action: 'email_linked',
          target: `user#${updated.id}`,
          reason: `Email identity linked (${email})`
        });
        return res.json({ ok: true, linked: true, ...accountPayload(db, updated) });
      }

      const found = findUserByEmail(db, email);
      if (found.user) {
        user = found.user;
        if (user.account_status === 'banned' || user.account_status === 'suspended') {
          return fail(403, { error: `Account is ${user.account_status}. Contact support for appeal.` });
        }
        db.exec('BEGIN IMMEDIATE');
        try {
          ensureIdentity(db, { userId: user.id, provider: 'email', subject: email, email });
          db.prepare("UPDATE users SET email = COALESCE(NULLIF(email, ''), ?), email_verified_at = datetime('now') WHERE id = ?")
            .run(email, user.id);
          db.exec('COMMIT');
        } catch (err) {
          try {
            db.exec('ROLLBACK');
          } catch {
            // ignore
          }
          throw err;
        }
        user = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
      } else {
        if (!newPassword) {
          return fail(400, {
            error: 'Create a password (at least 8 characters) for future sign-ins.',
            code: 'PASSWORD_REQUIRED'
          });
        }
        if (!isValidDisplayName(req.body?.display_name)) {
          return fail(400, {
            error: 'Enter your name (at least 2 characters) to create an account.',
            code: 'NAME_REQUIRED'
          });
        }
        if (!String(req.body?.dob_declared || '').trim()) {
          return fail(400, {
            error: 'Date of birth is required (18 or older).',
            code: 'DOB_REQUIRED'
          });
        }
        if (!isAdult(req.body?.dob_declared)) {
          return fail(403, {
            error: 'Access restricted: declared age must be 18 or above.',
            code: 'AGE_RESTRICTED'
          });
        }

        db.exec('BEGIN IMMEDIATE');
        try {
          user = createUserWithStarterCharacter(db, {
            email,
            username: req.body?.username,
            displayName: String(req.body?.display_name).trim(),
            dobDeclared: req.body?.dob_declared,
            role: 'participant'
          });
          db.prepare("UPDATE users SET email_verified_at = datetime('now') WHERE id = ?").run(user.id);
          ensureIdentity(db, { userId: user.id, provider: 'email', subject: email, email });
          db.exec('COMMIT');
          notifyAdmin('New signup (email)', [
            `Username: ${user.username}`,
            `Display name: ${user.display_name || '-'}`,
            `Email: ${email}`,
            `Time: ${alertTimeLabel()}`
          ], { panelPath: '/admin', tag: 'Signup' });
        } catch (err) {
          try {
            db.exec('ROLLBACK');
          } catch {
            // ignore
          }
          if (String(err.message || '').includes('UNIQUE')) {
            return fail(409, { error: 'That username is already taken. Choose another.', code: 'USERNAME_TAKEN' });
          }
          throw err;
        }
        created = true;
        user = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
        logSecurityAudit(db, {
          actorUserId: user.id,
          scope: 'auth',
          action: 'account_created',
          target: `user#${user.id}`,
          reason: 'Created with email OTP'
        });
      }

      // The code proved the address; the password is what future sign-ins use.
      if (newPassword) {
        db.prepare("UPDATE users SET password_hash = ?, password_updated_at = datetime('now') WHERE id = ?")
          .run(hashPassword(newPassword), user.id);
        user = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
      }

      user = autoLiftExpiredStatus(db, user);
      // New signup or first login after launch: one-time virtual trial balance.
      const trialGrant = grantTrialOnSignIn(db, user.id);
      const payload = accountPayload(db, user);
      let passResult = null;
      if (req.body?.pass_code) {
        passResult = redeemAccessPass(db, {
          rawCode: req.body.pass_code,
          user,
          ipHash: clientIpHash(req),
          source: 'signup'
        });
      }
      const finalUser = passResult?.status === 200
        ? db.prepare('SELECT * FROM users WHERE id = ?').get(user.id)
        : user;
      if (passResult?.status === 200) {
        logSecurityAudit(db, {
          actorUserId: finalUser.id,
          scope: 'access_pass',
          action: 'pass_redeemed',
          target: `pass#${passResult.pass?.id || ''}`,
          reason: `${passResult.pass_type} pass redeemed during signup`
        });
      }
      return res.json({
        ...accountPayload(db, finalUser, {
          method: LOGIN_METHODS.EMAIL_CODE,
          expiresIn: '365d',
          req
        }),
        created,
        trial_credit: trialGrant,
        pass: passResult
          ? { ok: passResult.status === 200, code: passResult.code, message: passResult.message, pass_type: passResult.pass_type }
          : null
      });
    } catch (err) {
      const status = err.statusCode || 400;
      return fail(status, { error: err.message, code: err.code });
    }
  });

  // ---------- Google Sign-In ----------

  router.post('/google', googleLimiter, async (req, res) => {
    let profile;
    try {
      profile = await googleVerifier(String(req.body?.credential || ''));
    } catch (err) {
      return res.status(err.statusCode || 401).json({
        error: err.message || 'Google sign-in failed.',
        code: err.code || 'GOOGLE_FAILED'
      });
    }

    try {
      const googleIdentity = db.prepare(
        "SELECT * FROM auth_identities WHERE provider = 'google' AND provider_subject = ?"
      ).get(profile.subject);
      let user = googleIdentity
        ? db.prepare('SELECT * FROM users WHERE id = ?').get(googleIdentity.user_id)
        : null;
      let created = false;
      let trialGrant = null;

      if (!user) {
        const byEmail = findUserByEmail(db, profile.email);
        if (byEmail.user) {
          // Same verified address: link instead of creating a second account.
          if (byEmail.user.account_status === 'banned' || byEmail.user.account_status === 'suspended') {
            return res.status(403).json({ error: `Account is ${byEmail.user.account_status}. Contact support for appeal.` });
          }
          if (db.prepare("SELECT 1 FROM auth_identities WHERE user_id = ? AND provider = 'google'").get(byEmail.user.id)) {
            return res.status(409).json({
              error: 'This account already has a different Google account linked.',
              code: 'IDENTITY_CONFLICT'
            });
          }
          db.exec('BEGIN IMMEDIATE');
          try {
            ensureIdentity(db, {
              userId: byEmail.user.id,
              provider: 'google',
              subject: profile.subject,
              email: profile.email
            });
            db.prepare("UPDATE users SET email = COALESCE(NULLIF(email, ''), ?), email_verified_at = datetime('now') WHERE id = ?")
              .run(profile.email, byEmail.user.id);
            db.exec('COMMIT');
          } catch (err) {
            try {
              db.exec('ROLLBACK');
            } catch {
              // ignore
            }
            throw err;
          }
          user = db.prepare('SELECT * FROM users WHERE id = ?').get(byEmail.user.id);
          logSecurityAudit(db, {
            actorUserId: user.id,
            scope: 'auth',
            action: 'google_linked',
            target: `user#${user.id}`,
            reason: 'Google identity linked to existing email account'
          });
        } else {
          if (!isAdult(req.body?.dob_declared)) {
            return res.status(403).json({
              error: 'Access restricted: declared age must be 18 or above.',
              code: 'AGE_RESTRICTED'
            });
          }
          db.exec('BEGIN IMMEDIATE');
          try {
            user = createUserWithStarterCharacter(db, {
              email: profile.email,
              username: req.body?.username || profile.email.split('@')[0],
              displayName: req.body?.display_name || profile.name || '',
              dobDeclared: req.body?.dob_declared,
              role: 'participant'
            });
            db.prepare("UPDATE users SET email_verified_at = datetime('now') WHERE id = ?").run(user.id);
            ensureIdentity(db, {
              userId: user.id,
              provider: 'google',
              subject: profile.subject,
              email: profile.email
            });
            db.exec('COMMIT');
            notifyAdmin('New signup (Google)', [
              `Username: ${user.username}`,
              `Display name: ${user.display_name || '-'}`,
              `Email: ${profile.email}`,
              `Time: ${alertTimeLabel()}`
            ], { panelPath: '/admin', tag: 'Signup' });
          } catch (err) {
            try {
              db.exec('ROLLBACK');
            } catch {
              // ignore
            }
            if (String(err.message || '').includes('UNIQUE')) {
              return res.status(409).json({ error: 'That username is already taken. Choose another.' });
            }
            throw err;
          }
          created = true;
          user = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
          logSecurityAudit(db, {
            actorUserId: user.id,
            scope: 'auth',
            action: 'account_created',
            target: `user#${user.id}`,
            reason: 'Created with Google Sign-In'
          });
        }
      } else {
        db.prepare("UPDATE auth_identities SET last_used_at = datetime('now') WHERE provider = 'google' AND provider_subject = ?")
          .run(profile.subject);
      }

      user = autoLiftExpiredStatus(db, user);
      // New signup or first login after launch: one-time virtual trial balance.
      trialGrant = grantTrialOnSignIn(db, user.id);
      let passResult = null;
      if (req.body?.pass_code) {
        passResult = redeemAccessPass(db, {
          rawCode: req.body.pass_code,
          user,
          ipHash: clientIpHash(req),
          source: 'signup'
        });
      }
      const finalUser = passResult?.status === 200
        ? db.prepare('SELECT * FROM users WHERE id = ?').get(user.id)
        : user;
      return res.json({
        ...accountPayload(db, finalUser, { method: LOGIN_METHODS.GOOGLE, req }),
        created,
        trial_credit: trialGrant,
        pass: passResult
          ? { ok: passResult.status === 200, code: passResult.code, message: passResult.message, pass_type: passResult.pass_type }
          : null
      });
    } catch (err) {
      return res.status(err.statusCode || 400).json({ error: err.message, code: err.code });
    }
  });

  // Links a Google account to the already signed-in account (settings page).
  // Never creates an account here: a link must attach, not duplicate.
  router.post('/google/link', requireAuth, googleLimiter, async (req, res) => {
    let profile;
    try {
      profile = await googleVerifier(String(req.body?.credential || ''));
    } catch (err) {
      return res.status(err.statusCode || 401).json({
        error: err.message || 'Google sign-in failed.',
        code: err.code || 'GOOGLE_FAILED'
      });
    }
    const owner = db.prepare(
      "SELECT * FROM auth_identities WHERE provider = 'google' AND provider_subject = ?"
    ).get(profile.subject);
    if (owner && Number(owner.user_id) !== Number(req.user.id)) {
      return res.status(409).json({
        error: 'That Google account is already linked to another Connecting Rooms account.',
        code: 'IDENTITY_CONFLICT'
      });
    }
    const existing = db.prepare(
      "SELECT * FROM auth_identities WHERE user_id = ? AND provider = 'google'"
    ).get(req.user.id);
    if (existing && existing.provider_subject !== profile.subject) {
      return res.status(409).json({
        error: 'This account already has a different Google account linked.',
        code: 'IDENTITY_CONFLICT'
      });
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      ensureIdentity(db, {
        userId: req.user.id,
        provider: 'google',
        subject: profile.subject,
        email: profile.email
      });
      db.prepare("UPDATE users SET email = COALESCE(NULLIF(email, ''), ?), email_verified_at = COALESCE(email_verified_at, datetime('now')) WHERE id = ?")
        .run(profile.email, req.user.id);
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      return res.status(err.statusCode || 400).json({ error: err.message, code: err.code });
    }

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    logSecurityAudit(db, {
      actorUserId: updated.id,
      scope: 'auth',
      action: 'google_linked',
      target: `user#${updated.id}`,
      reason: `Google account linked (${profile.email})`
    });
    return res.json({ ok: true, linked: true, ...accountPayload(db, updated) });
  });

  // ---------- Passkeys (WebAuthn) ----------

  router.post('/passkey/register/options', requireAuth, passkeyLimiter, (req, res) => {
    const webauthn = getWebAuthnConfig();
    const { challenge, expiresAt } = startChallenge(db, { kind: 'registration', userId: req.user.id });
    const excludeCredentials = db.prepare(
      'SELECT credential_id, transports FROM webauthn_credentials WHERE user_id = ?'
    ).all(req.user.id).map((row) => ({
      id: row.credential_id,
      type: 'public-key',
      ...(row.transports ? { transports: String(row.transports).split(',').filter(Boolean) } : {})
    }));

    return res.json({
      options: {
        challenge,
        rp: { id: webauthn.rpId, name: webauthn.rpName },
        user: {
          id: Buffer.from(`rw-user-${req.user.id}`).toString('base64url'),
          name: req.user.email || req.user.username,
          displayName: req.user.display_name || req.user.username
        },
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 }
        ],
        timeout: 60000,
        attestation: 'none',
        authenticatorSelection: {
          residentKey: 'preferred',
          requireResidentKey: false,
          userVerification: 'preferred'
        },
        excludeCredentials
      },
      expires_at: expiresAt
    });
  });

  router.post('/passkey/register/verify', requireAuth, passkeyLimiter, (req, res) => {
    const challenge = String(req.body?.challenge || '');
    const stored = consumeChallenge(db, { challenge, kind: 'registration' });
    if (!stored || Number(stored.user_id) !== Number(req.user.id)) {
      return res.status(400).json({ error: 'This passkey request expired. Try again.', code: 'PASSKEY_CHALLENGE_INVALID' });
    }
    const webauthn = getWebAuthnConfig();
    let result;
    try {
      result = verifyPasskeyRegistration({
        credential: req.body?.credential,
        expectedChallenge: challenge,
        origins: webauthn.origins,
        rpId: webauthn.rpId
      });
    } catch (err) {
      return res.status(400).json({ error: err.message, code: err.code || 'PASSKEY_REGISTRATION_FAILED' });
    }

    const duplicate = db.prepare('SELECT id FROM webauthn_credentials WHERE credential_id = ?')
      .get(result.credentialId);
    if (duplicate) {
      return res.status(409).json({ error: 'That passkey is already registered.', code: 'PASSKEY_DUPLICATE' });
    }

    const label = String(req.body?.device_label || 'Passkey').trim().slice(0, 40) || 'Passkey';
    const info = db.prepare(`
      INSERT INTO webauthn_credentials
        (user_id, credential_id, public_key_jwk, algorithm, sign_count, transports, device_label)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      req.user.id,
      result.credentialId,
      JSON.stringify(result.publicKeyJwk),
      result.algorithm,
      result.signCount,
      result.transports,
      label
    );

    logSecurityAudit(db, {
      actorUserId: req.user.id,
      scope: 'auth',
      action: 'passkey_registered',
      target: `passkey#${info.lastInsertRowid}`,
      reason: `Passkey "${label}" registered on the user's own device`
    });

    return res.status(201).json({
      ok: true,
      passkey: db.prepare('SELECT id, device_label, created_at FROM webauthn_credentials WHERE id = ?')
        .get(info.lastInsertRowid),
      passkeys: listPasskeys(db, req.user.id)
    });
  });

  router.post('/passkey/login/options', passkeyLimiter, (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const webauthn = getWebAuthnConfig();
    let allowCredentials = [];
    if (email) {
      const found = findUserByEmail(db, email);
      if (found.user) {
        allowCredentials = db.prepare(
          'SELECT credential_id, transports FROM webauthn_credentials WHERE user_id = ?'
        ).all(found.user.id).map((row) => ({
          id: row.credential_id,
          type: 'public-key',
          ...(row.transports ? { transports: String(row.transports).split(',').filter(Boolean) } : {})
        }));
      }
    }
    const { challenge, expiresAt } = startChallenge(db, { kind: 'authentication', email });
    return res.json({
      options: {
        challenge,
        rpId: webauthn.rpId,
        allowCredentials,
        timeout: 60000,
        userVerification: 'preferred'
      },
      expires_at: expiresAt
    });
  });

  router.post('/passkey/login/verify', passkeyLimiter, (req, res) => {
    const challenge = String(req.body?.challenge || '');
    const storedChallenge = consumeChallenge(db, { challenge, kind: 'authentication' });
    if (!storedChallenge) {
      return res.status(400).json({ error: 'This passkey request expired. Try again.', code: 'PASSKEY_CHALLENGE_INVALID' });
    }
    const credentialId = String(req.body?.credential?.id || req.body?.credential?.rawId || '');
    const stored = db.prepare('SELECT * FROM webauthn_credentials WHERE credential_id = ?').get(credentialId);
    if (!stored) {
      logSecurityAudit(db, {
        actorUserId: null,
        scope: 'auth',
        action: 'passkey_login_unknown_credential',
        target: '',
        reason: 'Unknown passkey credential presented'
      });
      return res.status(401).json({ error: 'That passkey is not registered here.', code: 'PASSKEY_UNKNOWN' });
    }

    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(stored.user_id);
    if (!user) {
      return res.status(401).json({ error: 'Account not found.', code: 'PASSKEY_UNKNOWN' });
    }
    if (user.account_status === 'banned' || user.account_status === 'suspended') {
      return res.status(403).json({ error: `Account is ${user.account_status}. Contact support for appeal.` });
    }

    const webauthn = getWebAuthnConfig();
    let assertion;
    try {
      assertion = verifyPasskeyAssertion({
        credential: req.body?.credential,
        storedCredential: stored,
        expectedChallenge: challenge,
        origins: webauthn.origins,
        rpId: webauthn.rpId
      });
    } catch (err) {
      logSecurityAudit(db, {
        actorUserId: user.id,
        scope: 'auth',
        action: 'passkey_login_failed',
        target: `passkey#${stored.id}`,
        reason: String(err.code || err.message).slice(0, 120)
      });
      return res.status(401).json({ error: err.message, code: err.code || 'PASSKEY_LOGIN_FAILED' });
    }

    db.prepare(`
      UPDATE webauthn_credentials
      SET sign_count = ?, last_used_at = datetime('now')
      WHERE id = ?
    `).run(assertion.newSignCount, stored.id);

    const refreshed = autoLiftExpiredStatus(db, user);
    logSecurityAudit(db, {
      actorUserId: refreshed.id,
      scope: 'auth',
      action: 'passkey_login',
      target: `passkey#${stored.id}`,
      reason: 'Signed in with a passkey'
    });

    return res.json({
      ...accountPayload(db, refreshed, { method: LOGIN_METHODS.PASSKEY, req }),
      created: false,
      pass: null
    });
  });

  router.delete('/passkey/:id', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const passkey = db.prepare('SELECT * FROM webauthn_credentials WHERE id = ? AND user_id = ?')
      .get(id, req.user.id);
    if (!passkey) return res.status(404).json({ error: 'Passkey not found.' });

    const remainingPasskeys = db.prepare('SELECT COUNT(*) AS cnt FROM webauthn_credentials WHERE user_id = ? AND id != ?')
      .get(req.user.id, id).cnt;
    const hasEmail = Boolean(req.user.email || db.prepare(
      "SELECT 1 FROM auth_identities WHERE user_id = ? AND provider = 'email'"
    ).get(req.user.id));
    const hasGoogle = Boolean(db.prepare(
      "SELECT 1 FROM auth_identities WHERE user_id = ? AND provider = 'google'"
    ).get(req.user.id));
    const hasPhone = Boolean(req.user.phone);

    if (!remainingPasskeys && !hasEmail && !hasGoogle && !hasPhone) {
      return res.status(409).json({
        error: 'Add another sign-in method before removing your last passkey, or you could lose access.',
        code: 'LAST_AUTH_METHOD'
      });
    }

    db.prepare('DELETE FROM webauthn_credentials WHERE id = ?').run(id);
    logSecurityAudit(db, {
      actorUserId: req.user.id,
      scope: 'auth',
      action: 'passkey_removed',
      target: `passkey#${id}`,
      reason: `Passkey "${passkey.device_label}" removed`
    });
    return res.json({ ok: true, passkeys: listPasskeys(db, req.user.id) });
  });

  // ---------- Account overview ----------

  router.get('/methods', requireAuth, (req, res) => {
    const identities = db.prepare('SELECT provider, email, linked_at, last_used_at FROM auth_identities WHERE user_id = ?')
      .all(req.user.id);
    return res.json({
      email: req.user.email || '',
      email_verified: Boolean(req.user.email_verified_at),
      email_linked: identities.some((row) => row.provider === 'email'),
      password_set: Boolean(req.user.password_hash),
      google_linked: identities.some((row) => row.provider === 'google'),
      google_account: identities.find((row) => row.provider === 'google')?.email || '',
      legacy_phone_linked: Boolean(req.user.phone),
      passkeys: listPasskeys(db, req.user.id),
      identities
    });
  });

  router.get('/access', requireAuth, (req, res) => {
    return res.json({
      role: req.user.role,
      admin_tier: req.user.role === 'admin' ? (req.user.admin_tier || 'delegated') : '',
      is_root_admin: req.user.role === 'admin' && req.user.admin_tier === 'root',
      admin_permissions: JSON.parse(req.user.admin_permissions_json || '[]'),
      master_pass_granted_at: req.user.master_pass_granted_at || null,
      can_enter_studio: Boolean(
        req.user.role === 'admin'
        || req.user.role === 'master'
        || (req.user.master_pass_granted_at && !config.masterPassRequired)
      ),
      master_pass_required: config.masterPassRequired,
      google_configured: Boolean(config.googleClientId),
      google_client_id: config.googleClientId,
      email_delivery: config.authDemoEmailCode
        ? 'development_log'
        : (isEmailCodeDeliveryAvailable() ? 'configured' : 'unconfigured')
    });
  });

  // ---------- Special Access Pass ----------

  router.post('/passes/validate', passValidateLimiter, (req, res) => {
    const result = inspectAccessPass(db, req.body?.code);
    if (!result.valid) {
      return res.status(400).json({ valid: false, error: result.message, code: result.code });
    }
    return res.json(result);
  });

  router.post('/passes/redeem', requireAuth, passRedeemIpLimiter, passRedeemUserLimiter, (req, res) => {
    const result = redeemAccessPass(db, {
      rawCode: req.body?.code,
      user: req.user,
      ipHash: clientIpHash(req),
      source: 'settings'
    });
    if (result.status !== 200) {
      // A refused redemption is a privileged-action attempt: record it so a
      // burst of guessed or replayed codes is visible in the audit trail.
      logSecurityAudit(db, {
        actorUserId: req.user.id,
        scope: 'access_pass',
        action: 'pass_redeem_failed',
        target: '',
        reason: `${result.code}: ${result.message}`.slice(0, 180)
      });
      return res.status(result.status).json({ error: result.message, code: result.code });
    }
    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    logSecurityAudit(db, {
      actorUserId: updated.id,
      scope: 'access_pass',
      action: 'pass_redeemed',
      target: `pass#${result.pass?.id || ''}`,
      reason: `${result.pass_type} pass redeemed from account settings`
    });
    return res.json({
      ok: true,
      message: result.message,
      pass_type: result.pass_type,
      user: sanitizeUser(updated),
      token: signToken(updated)
    });
  });

  // Signup fields the new account needs; exposed so the client never guesses.
  router.get('/signup-requirements', (req, res) => {
    return res.json({
      fields: SIGNUP_STEPS,
      pass_types: ['master', 'admin'],
      google_configured: Boolean(config.googleClientId),
      // A browser client id is public (it is sent in every request); the secret
      // is never used by this server because verification is signature-based.
      google_client_id: config.googleClientId,
      email_delivery: isEmailCodeDeliveryAvailable() ? 'configured' : 'unconfigured',
      passkey_supported: true,
      passkey_rp_id: getWebAuthnConfig().rpId
    });
  });

  return router;
}
