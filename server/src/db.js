import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';
import { ACTIVITY_TEMPLATES, COMMUNITY_CATEGORIES, FEATURE_FLAGS } from './taxonomy.js';
import { applyMigrations } from './schemaMigrations.js';
import { ageFromDob, bandForAge } from './ageBands.js';

let dbInstance = null;

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

export function getDb(customDbPath = null) {
  if (dbInstance && !customDbPath) return dbInstance;
  const targetPath = customDbPath || config.dbPath;
  if (targetPath !== ':memory:') {
    ensureDir(path.dirname(targetPath));
  }
  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  initSchema(db);
  seedInitialData(db);
  ensureRootAdminTiers(db);
  refreshCuratedStoryDescriptions(db);
  if (!customDbPath) {
    dbInstance = db;
  }
  return db;
}

export function resetDbForTests() {
  dbInstance = null;
}

export function autoLiftExpiredStatus(db, user) {
  if (!user) return user;
  if ((user.account_status === 'muted' || user.account_status === 'suspended') && user.account_status_until) {
    const result = db.prepare(
      "UPDATE users SET account_status = 'active', account_status_until = NULL WHERE id = ? AND account_status_until IS NOT NULL AND datetime(account_status_until) <= datetime('now')"
    ).run(user.id);
    if (result.changes > 0) {
      return db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    }
  }
  return user;
}

export function getActiveRoomPass(db, userId, roomId) {
  if (!userId) return null;
  return db.prepare(`
    SELECT *
    FROM admin_room_passes
    WHERE user_id = ?
      AND revoked = 0
      AND (room_id = ? OR room_id IS NULL)
      AND (expires_at IS NULL OR datetime(expires_at) > datetime('now'))
    ORDER BY
      CASE pass_type WHEN 'all_access' THEN 1 WHEN 'cast_seat' THEN 2 ELSE 3 END,
      CASE WHEN room_id IS NOT NULL THEN 0 ELSE 1 END,
      id DESC
    LIMIT 1
  `).get(userId, roomId ?? null);
}

export function logAdminAudit(db, { moderatorId, eventType, oldValue = '', newValue = '', reason, reportId = null }) {
  db.prepare(`
    INSERT INTO moderation_audit_logs (moderator_id, report_id, event_type, old_value, new_value, reason)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(moderatorId, reportId, eventType, String(oldValue ?? ''), String(newValue ?? ''), String(reason || 'Admin action'));
}

export function logSecurityAudit(db, { actorUserId, scope, action, target = '', reason = '' }) {
  db.prepare(`
    INSERT INTO security_audit_logs (actor_user_id, scope, action, target, reason)
    VALUES (?, ?, ?, ?, ?)
  `).run(
    actorUserId ?? null,
    String(scope || 'platform'),
    String(action || 'event'),
    String(target || ''),
    String(reason || '').slice(0, 500)
  );
}

export function createUserWithStarterCharacter(db, {
  phone = '',
  email = '',
  username,
  displayName,
  role = 'participant',
  dobDeclared = '1998-06-15'
}) {
  const cleanPhone = String(phone || '').replace(/\D/g, '').slice(-10);
  const cleanEmail = String(email || '').trim().toLowerCase();
  const requestedRole = ['participant', 'master', 'admin'].includes(role) ? role : 'participant';
  // Email/Google/passkey accounts have no phone number. A random opaque handle
  // is used for the username fallback instead of inventing one.
  const anonymousSuffix = crypto.randomBytes(3).toString('hex');
  const fallbackUsername = cleanPhone ? `player_${cleanPhone.slice(-4)}` : `story_${anonymousSuffix}`;
  const cleanUsername = (String(username || fallbackUsername)
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, 20)) || fallbackUsername;

  const existingUname = db.prepare('SELECT id FROM users WHERE username = ?').get(cleanUsername);
  const collisionSuffix = cleanPhone ? cleanPhone.slice(-3) : crypto.randomBytes(2).toString('hex');
  const finalUsername = existingUname ? `${cleanUsername.slice(0, 15)}_${collisionSuffix}` : cleanUsername;
  const finalDisplayName = String(displayName || finalUsername).trim().slice(0, 40);
  const viewerCode = `VW-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const userAvatarPool = [
    '/avatars/user-rohan.jpg?v=1',
    '/avatars/role-lead-stranger.jpg?v=1',
    '/avatars/role-confidant.jpg?v=1',
    '/avatars/role-co-passenger.jpg?v=1',
  ];
  const avatarSeed = cleanPhone || cleanEmail || anonymousSuffix;
  const avatarUrl = userAvatarPool[avatarSeed.charCodeAt(avatarSeed.length - 1) % userAvatarPool.length];

  // The band is derived from the declared date of birth, never from the
  // client's word, and is what age-eligible communities check at join time.
  const ageBand = bandForAge(ageFromDob(dobDeclared)) || '';

  // An admin created directly by the operator (CLI provisioning, role change)
  // is a Root Admin. Pass-issued admins are created separately as `delegated`
  // with an explicit permission list.
  const adminTier = requestedRole === 'admin' ? 'root' : '';

  const info = db.prepare(`
    INSERT INTO users (phone, email, username, display_name, viewer_code, avatar_url, role, admin_tier, dob_declared, guidelines_accepted, age_band)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `).run(
    cleanPhone || null,
    cleanEmail || null,
    finalUsername,
    finalDisplayName,
    viewerCode,
    avatarUrl,
    requestedRole,
    adminTier,
    dobDeclared,
    ageBand
  );

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);

  db.prepare(`
    INSERT INTO characters (user_id, name, avatar_url, bio, personality, badges_json)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    user.id,
    `${finalDisplayName} (Persona 1)`,
    '/avatars/char-vikram.jpg?v=1',
    'Ready for a gripping story.',
    'Curious, expressive',
    '["Newcomer"]'
  );

  return user;
}

// An admin row with no explicit tier was created by the operator (seed, CLI
// provisioning, direct role grant) and is therefore a Root Admin. Admins issued
// through an ADMIN_PASS always carry tier 'delegated' and are never promoted.
export function ensureRootAdminTiers(db) {
  db.exec("UPDATE users SET admin_tier = 'root' WHERE role = 'admin' AND (admin_tier IS NULL OR admin_tier = '')");
}

export function initSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      phone TEXT UNIQUE NOT NULL,
      username TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL,
      viewer_code TEXT UNIQUE NOT NULL,
      avatar_url TEXT NOT NULL,
      bio TEXT DEFAULT '',
      role TEXT NOT NULL DEFAULT 'participant' CHECK(role IN ('participant','master','admin')),
      dob_declared TEXT DEFAULT '',
      guidelines_accepted INTEGER NOT NULL DEFAULT 0,
      account_status TEXT NOT NULL DEFAULT 'active' CHECK(account_status IN ('active','muted','suspended','banned')),
      account_status_until TEXT DEFAULT NULL,
      payout_kyc_status TEXT NOT NULL DEFAULT 'not_started' CHECK(payout_kyc_status IN ('not_started','pending','approved','rejected')),
      payout_bank_last4 TEXT DEFAULT '',
      payout_pan_masked TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS otp_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      phone TEXT NOT NULL,
      code TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS characters (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      avatar_url TEXT NOT NULL,
      bio TEXT DEFAULT '',
      personality TEXT DEFAULT '',
      badges_json TEXT NOT NULL DEFAULT '[]',
      episodes_played INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS themes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      backdrop_gradient TEXT NOT NULL,
      ambient_label TEXT NOT NULL,
      language_code TEXT DEFAULT NULL,
      roles_json TEXT NOT NULL,
      opening_prompt TEXT NOT NULL,
      polls_json TEXT NOT NULL,
      created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      is_curated INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS rooms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      master_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      theme_id INTEGER NOT NULL REFERENCES themes(id),
      language_code TEXT DEFAULT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL CHECK(duration_minutes IN (20,30,40)),
      extension_minutes INTEGER NOT NULL DEFAULT 0,
      extension_used INTEGER NOT NULL DEFAULT 0,
      cast_price_inr INTEGER NOT NULL DEFAULT 49,
      spectator_price_inr INTEGER NOT NULL DEFAULT 19,
      spectator_access TEXT NOT NULL DEFAULT 'open_preview' CHECK(spectator_access IN ('open_preview','approval_only')),
      active_scene_mood TEXT NOT NULL DEFAULT 'Opening Scene',
      status TEXT NOT NULL DEFAULT 'live' CHECK(status IN ('live','ended','closed_by_admin')),
      started_at TEXT NOT NULL DEFAULT (datetime('now')),
      ends_at TEXT NOT NULL,
      ended_at TEXT,
      recap_summary TEXT DEFAULT '',
      cliffhanger_text TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS room_seats (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      seat_number INTEGER NOT NULL CHECK(seat_number BETWEEN 1 AND 6),
      role_name TEXT NOT NULL,
      role_avatar TEXT NOT NULL,
      occupant_type TEXT NOT NULL DEFAULT 'empty' CHECK(occupant_type IN ('empty','master','participant','ai_npc')),
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      character_id INTEGER REFERENCES characters(id) ON DELETE SET NULL,
      character_name_snapshot TEXT DEFAULT '',
      character_avatar_snapshot TEXT DEFAULT '',
      is_muted INTEGER NOT NULL DEFAULT 0,
      joined_at TEXT,
      UNIQUE(room_id, seat_number),
      UNIQUE(room_id, role_name)
    );

    CREATE TABLE IF NOT EXISTS room_spectators (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'preview' CHECK(status IN ('pending_approval','preview','paid','kicked')),
      preview_started_at TEXT NOT NULL DEFAULT (datetime('now')),
      paid_at TEXT,
      UNIQUE(room_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS websocket_tickets (
      token_hash TEXT PRIMARY KEY,
      room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS room_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      sender_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      sender_character_id INTEGER REFERENCES characters(id) ON DELETE SET NULL,
      sender_type TEXT NOT NULL CHECK(sender_type IN ('master','participant','ai_npc','system')),
      character_name_snapshot TEXT NOT NULL,
      character_avatar_snapshot TEXT NOT NULL,
      role_name_snapshot TEXT NOT NULL,
      masked_content TEXT NOT NULL,
      original_content TEXT NOT NULL,
      mask_hit_count INTEGER NOT NULL DEFAULT 0,
      media_id INTEGER,
      is_hidden INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS room_polls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      created_by_user_id INTEGER NOT NULL REFERENCES users(id),
      question TEXT NOT NULL,
      options_json TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS room_poll_votes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      poll_id INTEGER NOT NULL REFERENCES room_polls(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      option_index INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(poll_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS media_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      uploader_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      media_type TEXT NOT NULL CHECK(media_type IN ('image','video')),
      original_filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      temp_filename TEXT NOT NULL,
      approved_filename TEXT DEFAULT '',
      moderation_status TEXT NOT NULL DEFAULT 'pending_review' CHECK(moderation_status IN ('pending_review','approved','rejected','hidden_by_report')),
      moderation_notes TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      reviewed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_ref TEXT UNIQUE NOT NULL,
      user_id INTEGER NOT NULL REFERENCES users(id),
      room_id INTEGER NOT NULL REFERENCES rooms(id),
      master_user_id INTEGER NOT NULL REFERENCES users(id),
      purchase_type TEXT NOT NULL CHECK(purchase_type IN ('cast_seat','spectator_pass')),
      seat_number INTEGER,
      character_id INTEGER,
      gross_inr REAL NOT NULL,
      gst_inr REAL NOT NULL,
      pg_fee_inr REAL NOT NULL,
      distributable_inr REAL NOT NULL,
      master_share_inr REAL NOT NULL,
      platform_share_inr REAL NOT NULL,
      provider TEXT NOT NULL DEFAULT 'sandbox',
      status TEXT NOT NULL DEFAULT 'paid' CHECK(status IN ('created','paid','refunded','chargeback')),
      disclosure_accepted INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS creator_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      master_user_id INTEGER NOT NULL REFERENCES users(id),
      payment_id INTEGER REFERENCES payments(id),
      entry_type TEXT NOT NULL CHECK(entry_type IN ('earning','refund_reversal','payout')),
      amount_inr REAL NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending','available','paid_out','reversed')),
      note TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS master_follows (
      follower_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      master_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (follower_user_id, master_user_id)
    );

    CREATE TABLE IF NOT EXISTS user_blocks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      blocker_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      blocked_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(blocker_user_id, blocked_user_id)
    );

    CREATE TABLE IF NOT EXISTS word_dictionary (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      word TEXT UNIQUE NOT NULL,
      language TEXT NOT NULL DEFAULT 'en' CHECK(language IN ('en','hi','hinglish')),
      enabled INTEGER NOT NULL DEFAULT 1,
      updated_by_user_id INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS word_dictionary_audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      admin_user_id INTEGER REFERENCES users(id),
      action TEXT NOT NULL,
      word TEXT NOT NULL,
      details TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS word_mask_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      message_id INTEGER NOT NULL REFERENCES room_messages(id) ON DELETE CASCADE,
      hit_count INTEGER NOT NULL,
      matched_terms_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      report_number TEXT UNIQUE NOT NULL,
      reporter_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      reported_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      reported_character_id INTEGER REFERENCES characters(id) ON DELETE SET NULL,
      character_name_snapshot TEXT DEFAULT '',
      reported_entity_type TEXT NOT NULL CHECK(reported_entity_type IN ('user','master','message','media','room','system_mask_alert')),
      reported_entity_id INTEGER NOT NULL,
      room_id INTEGER REFERENCES rooms(id) ON DELETE SET NULL,
      report_category TEXT NOT NULL,
      description TEXT DEFAULT '',
      priority TEXT NOT NULL DEFAULT 'medium' CHECK(priority IN ('low','medium','high','critical')),
      status TEXT NOT NULL DEFAULT 'received' CHECK(status IN ('received','under_review','action_taken','no_violation','need_more_info','closed')),
      assigned_moderator_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      closed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS report_evidence (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      report_id INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
      evidence_type TEXT NOT NULL,
      evidence_reference_id TEXT NOT NULL,
      snapshot_json TEXT NOT NULL,
      captured_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS moderation_actions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      report_id INTEGER REFERENCES reports(id) ON DELETE SET NULL,
      target_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      moderator_id INTEGER NOT NULL REFERENCES users(id),
      action_type TEXT NOT NULL,
      reason TEXT NOT NULL,
      duration_hours INTEGER DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS moderation_audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      moderator_id INTEGER NOT NULL REFERENCES users(id),
      report_id INTEGER REFERENCES reports(id) ON DELETE SET NULL,
      event_type TEXT NOT NULL,
      old_value TEXT DEFAULT '',
      new_value TEXT DEFAULT '',
      reason TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS admin_bypass_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token_hash TEXT UNIQUE NOT NULL,
      token_prefix TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      target_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      issued_by_admin_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      max_uses INTEGER NOT NULL DEFAULT 1,
      use_count INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      revoked INTEGER NOT NULL DEFAULT 0,
      last_used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- Shared fixed-window rate-limit counters so every API process using this
    -- database enforces the same limits across restarts and instances.
    CREATE TABLE IF NOT EXISTS rate_limit_counters (
      bucket TEXT PRIMARY KEY,
      window_start INTEGER NOT NULL,
      count INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_room_passes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      room_id INTEGER REFERENCES rooms(id) ON DELETE CASCADE,
      pass_type TEXT NOT NULL CHECK(pass_type IN ('spectator_pass','cast_seat','all_access')),
      granted_by_admin_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      note TEXT DEFAULT '',
      expires_at TEXT,
      revoked INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS profile_avatar_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      original_filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      temp_filename TEXT NOT NULL,
      approved_filename TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
      moderation_notes TEXT DEFAULT '',
      reviewed_by_admin_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      reviewed_at TEXT
    );
  `);

  // Platform expansion (Phase 1-2): communities, group sessions, interests and
  // activity metadata. Story Worlds tables above stay untouched so live episodes
  // and their seat/access rules keep working exactly as before.
  db.exec(`
    CREATE TABLE IF NOT EXISTS community_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT UNIQUE NOT NULL,
      label TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS communities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      category_slug TEXT NOT NULL,
      language_code TEXT NOT NULL DEFAULT '',
      audience TEXT NOT NULL DEFAULT 'adults' CHECK(audience IN ('adults')),
      age_group TEXT NOT NULL DEFAULT 'adults',
      min_age INTEGER NOT NULL DEFAULT 18,
      visibility TEXT NOT NULL DEFAULT 'public' CHECK(visibility IN ('public','private')),
      rules TEXT NOT NULL DEFAULT '',
      max_participants INTEGER NOT NULL DEFAULT 50,
      host_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended','archived')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS community_members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      community_id INTEGER NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('host','moderator','member')),
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('pending','active','invited','removed','left')),
      joined_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(community_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS community_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      community_id INTEGER NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
      host_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      format TEXT NOT NULL DEFAULT 'discussion' CHECK(format IN ('discussion','qa','hangout','activity')),
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      scheduled_for TEXT,
      duration_minutes INTEGER NOT NULL DEFAULT 60 CHECK(duration_minutes BETWEEN 5 AND 240),
      status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN ('scheduled','live','ended','cancelled')),
      started_at TEXT,
      ended_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS community_session_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL REFERENCES community_sessions(id) ON DELETE CASCADE,
      sender_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      sender_name_snapshot TEXT NOT NULL,
      sender_avatar_snapshot TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL,
      masked_content TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS community_session_tickets (
      token_hash TEXT PRIMARY KEY,
      session_id INTEGER NOT NULL REFERENCES community_sessions(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS user_interests (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      interest_key TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, interest_key)
    );

    CREATE TABLE IF NOT EXISTS user_preferences (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      interface_language TEXT NOT NULL DEFAULT '',
      primary_mode TEXT NOT NULL DEFAULT 'audience',
      community_language TEXT NOT NULL DEFAULT '',
      profile_visibility TEXT NOT NULL DEFAULT 'public' CHECK(profile_visibility IN ('public','members','private')),
      age_visibility TEXT NOT NULL DEFAULT 'hidden' CHECK(age_visibility IN ('hidden','band')),
      text_scale TEXT NOT NULL DEFAULT 'normal' CHECK(text_scale IN ('normal','large','xlarge')),
      dm_policy TEXT NOT NULL DEFAULT 'disabled',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS activity_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT UNIQUE NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('quiz','guess_song','word_game','trivia','prompt')),
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      config_json TEXT NOT NULL DEFAULT '{}',
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS activity_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      community_session_id INTEGER NOT NULL REFERENCES community_sessions(id) ON DELETE CASCADE,
      template_id INTEGER NOT NULL REFERENCES activity_templates(id),
      state_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','completed','cancelled')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS feature_flags (
      key TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL DEFAULT 1,
      note TEXT NOT NULL DEFAULT '',
      updated_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS account_deletion_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN ('scheduled','cancelled','completed')),
      requested_at TEXT NOT NULL DEFAULT (datetime('now')),
      scheduled_for TEXT NOT NULL,
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS security_audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      scope TEXT NOT NULL,
      action TEXT NOT NULL,
      target TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_community_members_user
      ON community_members(user_id, status);
    CREATE INDEX IF NOT EXISTS idx_communities_category
      ON communities(category_slug, visibility, status);
    CREATE INDEX IF NOT EXISTS idx_community_sessions_community
      ON community_sessions(community_id, status);
    CREATE INDEX IF NOT EXISTS idx_session_messages_session
      ON community_session_messages(session_id, id);
    CREATE INDEX IF NOT EXISTS idx_user_interests_user
      ON user_interests(user_id);
  `);

  // Migration: existing DBs created before account_status_until was added.
  const userColumns = db.prepare('PRAGMA table_info(users)').all();
  if (!userColumns.some((col) => col.name === 'account_status_until')) {
    db.exec('ALTER TABLE users ADD COLUMN account_status_until TEXT DEFAULT NULL');
  }
  if (!userColumns.some((col) => col.name === 'age_band')) {
    db.exec("ALTER TABLE users ADD COLUMN age_band TEXT DEFAULT ''");
  }
  if (!userColumns.some((col) => col.name === 'adult_verified')) {
    db.exec('ALTER TABLE users ADD COLUMN adult_verified INTEGER NOT NULL DEFAULT 0');
  }
  if (!userColumns.some((col) => col.name === 'deleted_at')) {
    db.exec('ALTER TABLE users ADD COLUMN deleted_at TEXT DEFAULT NULL');
  }

  // Migration: role choice and adult age-group foundation.
  const prefColumns = db.prepare('PRAGMA table_info(user_preferences)').all();
  if (!prefColumns.some((col) => col.name === 'primary_mode')) {
    db.exec("ALTER TABLE user_preferences ADD COLUMN primary_mode TEXT NOT NULL DEFAULT 'audience'");
  }
  const communityColumns = db.prepare('PRAGMA table_info(communities)').all();
  if (!communityColumns.some((col) => col.name === 'age_group')) {
    db.exec("ALTER TABLE communities ADD COLUMN age_group TEXT NOT NULL DEFAULT 'adults'");
  }
  if (!communityColumns.some((col) => col.name === 'min_age')) {
    db.exec('ALTER TABLE communities ADD COLUMN min_age INTEGER NOT NULL DEFAULT 18');
  }

  // Migration: per-story language (themes) and per-episode language (rooms).
  const themeColumns = db.prepare('PRAGMA table_info(themes)').all();
  if (!themeColumns.some((col) => col.name === 'language_code')) {
    db.exec('ALTER TABLE themes ADD COLUMN language_code TEXT DEFAULT NULL');
  }
  const roomColumns = db.prepare('PRAGMA table_info(rooms)').all();
  if (!roomColumns.some((col) => col.name === 'language_code')) {
    db.exec('ALTER TABLE rooms ADD COLUMN language_code TEXT DEFAULT NULL');
  }

  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_rooms_one_live_per_master
      ON rooms(master_user_id) WHERE status = 'live';
    CREATE UNIQUE INDEX IF NOT EXISTS idx_room_seats_one_seat_per_user
      ON room_seats(room_id, user_id) WHERE user_id IS NOT NULL;
  `);

  applyMigrations(db);
  migrateLegacyAvatars(db);
  seedPlatformMetadata(db);
}

// Platform metadata is seeded on every start (idempotent) so categories,
// activity templates and feature flags exist on both fresh and existing
// databases without ever creating demo accounts or fake communities.
function seedPlatformMetadata(db) {
  const insertCategory = db.prepare(
    'INSERT OR IGNORE INTO community_categories (slug, label, sort_order) VALUES (?, ?, ?)'
  );
  COMMUNITY_CATEGORIES.forEach((category, index) => {
    insertCategory.run(category.slug, category.label, index);
  });

  const insertTemplate = db.prepare(`
    INSERT OR IGNORE INTO activity_templates (slug, kind, title, description, config_json)
    VALUES (?, ?, ?, ?, ?)
  `);
  for (const template of ACTIVITY_TEMPLATES) {
    insertTemplate.run(
      template.slug,
      template.kind,
      template.title,
      template.description,
      JSON.stringify({ rounds: template.rounds })
    );
  }

  const insertFlag = db.prepare('INSERT OR IGNORE INTO feature_flags (key, enabled, note) VALUES (?, ?, ?)');
  for (const flag of FEATURE_FLAGS) {
    insertFlag.run(flag.key, flag.enabled, flag.note);
  }
}

const ROLE_AVATAR_MAP = {
  'Co-Passenger': '/avatars/role-co-passenger.jpg?v=1',
  'TTE Officer': '/avatars/role-tte-officer.jpg?v=1',
  Chaiwala: '/avatars/role-chaiwala.jpg?v=1',
  'Mystery Stranger': '/avatars/role-mystery-stranger.jpg?v=1',
  'Runaway Bride/Groom': '/avatars/role-runaway-bride.jpg?v=1',
  'Front Seat Co-Rider': '/avatars/role-cab-corider.jpg?v=1',
  'Charming Driver': '/avatars/role-cab-driver.jpg?v=1',
  'Ex-Flame': '/avatars/role-ex-flame.jpg?v=1',
  'Corporate Boss': '/avatars/role-corporate-boss.jpg?v=1',
  'Backseat Journalist': '/avatars/role-journalist.jpg?v=1',
  'Rival Lead': '/avatars/role-corporate-boss.jpg?v=1',
  'New Intern': '/avatars/role-co-passenger.jpg?v=1',
  'HR Whisperer': '/avatars/role-confidant.jpg?v=1',
  'Tech Genius': '/avatars/char-inspector-dev.jpg?v=1',
  'Night Security': '/avatars/role-night-guard.jpg?v=1',
  'Dulhe ka Bhai': '/avatars/role-dulha-bhai.jpg?v=1',
  'Dulhan ki Bestie': '/avatars/role-bride-bestie.jpg?v=1',
  'Uninvited Ex': '/avatars/role-ex-flame.jpg?v=1',
  'Wedding Planner': '/avatars/role-journalist.jpg?v=1',
  'NRI Cousin': '/avatars/role-wildcard-guest.jpg?v=1',
  'Barista Poet': '/avatars/role-barista.jpg?v=1',
  'Solo Traveller': '/avatars/char-vikram.jpg?v=1',
  'Heartbroken Artist': '/avatars/role-artist.jpg?v=1',
  'Blind Date': '/avatars/role-secret-admirer.jpg?v=1',
  'Old Flame': '/avatars/role-ex-flame.jpg?v=1',
  'Lead Stranger': '/avatars/role-lead-stranger.jpg?v=1',
  Confidant: '/avatars/role-confidant.jpg?v=1',
  Troublemaker: '/avatars/role-troublemaker.jpg?v=1',
  'Secret Admirer': '/avatars/role-secret-admirer.jpg?v=1',
  'Wildcard Guest': '/avatars/role-wildcard-guest.jpg?v=1',
};

const ROLE_FALLBACK_POOL = [
  '/avatars/role-lead-stranger.jpg?v=1',
  '/avatars/role-confidant.jpg?v=1',
  '/avatars/role-troublemaker.jpg?v=1',
  '/avatars/role-secret-admirer.jpg?v=1',
  '/avatars/role-wildcard-guest.jpg?v=1',
];

function resolveRoleAvatar(roleName, fallbackIdx = 0) {
  const clean = String(roleName || '').trim();
  if (ROLE_AVATAR_MAP[clean]) return ROLE_AVATAR_MAP[clean];
  return ROLE_FALLBACK_POOL[Math.abs(fallbackIdx) % ROLE_FALLBACK_POOL.length];
}

function migrateLegacyAvatars(db) {
  const userAvatarByUsername = {
    admin_arya: '/avatars/admin-arya.jpg?v=1',
    master_meera: '/avatars/master-meera.jpg?v=1',
    master_kabir: '/avatars/master-kabir.jpg?v=1',
    rohan_rp: '/avatars/user-rohan.jpg?v=1',
  };
  const charAvatarByName = {
    'Vikram Malhotra': '/avatars/char-vikram.jpg?v=1',
    'Inspector Dev': '/avatars/char-inspector-dev.jpg?v=1',
    'Meera (Story Host)': '/avatars/master-meera.jpg?v=1',
    'Kabir (Director)': '/avatars/master-kabir.jpg?v=1',
  };

  const legacyUsers = db.prepare("SELECT id, username FROM users WHERE avatar_url LIKE '%dicebear.com%'").all();
  const updUser = db.prepare('UPDATE users SET avatar_url = ? WHERE id = ?');
  for (const u of legacyUsers) {
    updUser.run(userAvatarByUsername[u.username] || '/avatars/user-rohan.jpg?v=1', u.id);
  }

  const legacyChars = db.prepare("SELECT id, name FROM characters WHERE avatar_url LIKE '%dicebear.com%'").all();
  const updChar = db.prepare('UPDATE characters SET avatar_url = ? WHERE id = ?');
  for (const c of legacyChars) {
    updChar.run(charAvatarByName[c.name] || '/avatars/char-vikram.jpg?v=1', c.id);
  }

  const themesRows = db.prepare("SELECT id, roles_json FROM themes WHERE roles_json LIKE '%dicebear.com%'").all();
  const updTheme = db.prepare('UPDATE themes SET roles_json = ? WHERE id = ?');
  for (const t of themesRows) {
    try {
      const roles = JSON.parse(t.roles_json || '[]');
      const nextRoles = roles.map((r, idx) => {
        if (typeof r === 'string') return { role: r, avatar: resolveRoleAvatar(r, idx) };
        const av = String(r.avatar || '');
        return {
          ...r,
          avatar: (!av || av.includes('dicebear.com')) ? resolveRoleAvatar(r.role, idx) : av,
        };
      });
      updTheme.run(JSON.stringify(nextRoles), t.id);
    } catch {
      // Leave malformed theme JSON untouched
    }
  }

  const legacySeats = db
    .prepare("SELECT id, seat_number, role_name, role_avatar, occupant_type, character_name_snapshot, character_avatar_snapshot FROM room_seats WHERE role_avatar LIKE '%dicebear.com%' OR character_avatar_snapshot LIKE '%dicebear.com%'")
    .all();
  const updSeat = db.prepare('UPDATE room_seats SET role_avatar = ?, character_avatar_snapshot = ? WHERE id = ?');
  for (const s of legacySeats) {
    const nextRoleAvatar = (!s.role_avatar || s.role_avatar.includes('dicebear.com'))
      ? (s.role_name === 'Story Master'
        ? (charAvatarByName[s.character_name_snapshot] || '/avatars/master-meera.jpg?v=1')
        : resolveRoleAvatar(s.role_name, s.seat_number))
      : s.role_avatar;
    let nextSnap = s.character_avatar_snapshot || '';
    if (nextSnap.includes('dicebear.com')) {
      nextSnap = charAvatarByName[s.character_name_snapshot] || nextRoleAvatar;
    }
    updSeat.run(nextRoleAvatar, nextSnap, s.id);
  }

  const legacyMsgs = db
    .prepare("SELECT id, sender_type, character_name_snapshot, role_name_snapshot FROM room_messages WHERE character_avatar_snapshot LIKE '%dicebear.com%'")
    .all();
  const updMsg = db.prepare('UPDATE room_messages SET character_avatar_snapshot = ? WHERE id = ?');
  for (const m of legacyMsgs) {
    let replacement = charAvatarByName[m.character_name_snapshot] || '';
    if (!replacement && m.character_name_snapshot === 'Platform Admin') replacement = '/avatars/admin-arya.jpg?v=1';
    if (!replacement && m.role_name_snapshot === 'Story Master') replacement = '/avatars/master-meera.jpg?v=1';
    if (!replacement) replacement = resolveRoleAvatar(m.role_name_snapshot, m.id);
    updMsg.run(replacement, m.id);
  }

  // Normalize AI cast names cleanly as real human persona names (e.g. "Sumit") while role is rendered below as "*<Role>"
  const roleDefaultPersona = (roleName, seatNum = 2) => {
    const r = String(roleName || '').toLowerCase();
    if (r.includes('tte')) return 'Sumit';
    if (r.includes('chai')) return 'Ramesh';
    if (r.includes('co-passenger') || r.includes('co-rider')) return 'Riya';
    if (r.includes('stranger') || r.includes('mystery')) return 'Aarav';
    if (r.includes('bride') || r.includes('runaway')) return 'Ananya';
    if (r.includes('driver')) return 'Karan';
    if (r.includes('flame')) return 'Dev';
    const pool = ['Sumit', 'Riya', 'Aarav', 'Kavita', 'Nikhil', 'Pooja'];
    return pool[Math.abs(Number(seatNum || 0)) % pool.length];
  };

  const aiSeats = db
    .prepare("SELECT id, seat_number, role_name, character_name_snapshot FROM room_seats WHERE occupant_type = 'ai_npc'")
    .all();
  const updAiSeat = db.prepare('UPDATE room_seats SET character_name_snapshot = ? WHERE id = ?');
  for (const s of aiSeats) {
    const stripped = String(s.character_name_snapshot || '')
      .replace(/^AI:\s*/i, '')
      .replace(/^\*\s*/, '')
      .replace(/\s*\*$/, '')
      .trim();
    const isRolePlaceholder = !stripped
      || stripped.toLowerCase() === String(s.role_name || '').toLowerCase()
      || stripped.toLowerCase().includes('inspector tte');
    const clean = isRolePlaceholder ? roleDefaultPersona(s.role_name, s.seat_number) : stripped;
    if (clean !== s.character_name_snapshot) updAiSeat.run(clean, s.id);
  }

  const aiMsgs = db
    .prepare("SELECT id, character_name_snapshot, role_name_snapshot, masked_content, original_content FROM room_messages WHERE sender_type = 'ai_npc'")
    .all();
  const updAiMsg = db.prepare('UPDATE room_messages SET character_name_snapshot = ?, masked_content = ?, original_content = ? WHERE id = ?');
  for (const m of aiMsgs) {
    const strippedName = String(m.character_name_snapshot || '')
      .replace(/^AI:\s*/i, '')
      .replace(/^\*\s*/, '')
      .replace(/\s*\*$/, '')
      .trim();
    const isRolePlaceholder = !strippedName
      || strippedName.toLowerCase() === String(m.role_name_snapshot || '').toLowerCase()
      || strippedName.toLowerCase().includes('inspector tte');
    const cleanName = isRolePlaceholder ? roleDefaultPersona(m.role_name_snapshot, 3) : strippedName;
    const cleanMasked = String(m.masked_content || '').replace(/^\[AI Character\]\s*/i, '');
    const cleanOrig = String(m.original_content || '').replace(/^\[AI Character\]\s*/i, '');
    if (cleanName !== m.character_name_snapshot || cleanMasked !== m.masked_content || cleanOrig !== m.original_content) {
      updAiMsg.run(cleanName, cleanMasked, cleanOrig, m.id);
    }
  }
}

const CURATED_CARD_DESCRIPTIONS = {
  'midnight-train': 'बारिश की रात, पाँच अजनबी और एक रहस्यमयी खत।',
  'late-night-cab': 'मुंबई-पुणे हाईवे का सफर, जहाँ बातचीत नया मोड़ लेती है।',
  'office-overtime': 'खाली ऑफिस, देर रात और लौटती पुरानी नज़दीकियाँ।',
  'wedding-guest': 'शादी की रात, छत पर छुपी मुलाक़ातें और पुराने राज़।',
  'monsoon-cafe': 'बांद्रा कैफ़े में पावर कट, मोमबत्ती और देर रात की बातें।',
  'haunted-haveli': 'रात 12 बजे दरवाज़े बंद हो जाते हैं - राजस्थान की पुरानी हवेली।',
  'hotel-reception': 'एक ही सुइट दो लोगों को, और बाहर तूफ़ान।',
  'college-reunion': 'पाँच साल बाद मिले हॉस्टल दोस्त और अधूरे क्रश।',
  'airport-encounter': 'कोहरे में रद्द फ्लाइट, रात भर लाउंज में फँसे पाँच मुसाफ़िर।',
  'mountain-resort': 'बर्फ़ में घिरा मनाली चैलेट, अंगीठी और छुपे इज़हार।',
  'rainy-bus-stop': 'एक छाता, दो अजनबी और छूटी हुई आख़िरी बस।',
  'rooftop-party': 'शहर की रोशनी के नीचे एक डेयर गेम जो सबके राज़ खोल देगा।',
  'film-set-backstage': 'कट के बाद भी चलती केमिस्ट्री और डायरेक्टर का ट्विस्ट।',
  'bookstore-crush': 'पुरानी किताबों के बीच छुपे लव लेटर्स का राज़।',
  'cruise-deck': 'समुद्र के बीच स्टारलाइट डिनर और एक मास्क्ड पार्टी।',
  'cozy-homestay': 'कॉफ़ी एस्टेट में अचानक आया एक रहस्यमयी मेहमान।'
};

function refreshCuratedStoryDescriptions(db) {
  // Homepage world cards show one short line per story. Curated seed copy is kept in
  // one place so a fresh database and an existing install render the same text.
  const update = db.prepare(
    'UPDATE themes SET description = ? WHERE slug = ? AND is_curated = 1 AND description <> ?'
  );
  for (const [slug, description] of Object.entries(CURATED_CARD_DESCRIPTIONS)) {
    update.run(description, slug, description);
  }
}

function seedInitialData(db) {
  const existingUsers = db.prepare('SELECT COUNT(*) AS count FROM users').get();
  // Production seeds curated themes but no demo accounts, so a users-only check
  // would re-run the seed on every restart and fail on themes.slug. Either
  // signal means this database is already initialised.
  const existingThemes = db.prepare('SELECT COUNT(*) AS count FROM themes').get();
  if (existingUsers.count > 0 || existingThemes.count > 0) return;

  // Demo logins and demo live rooms are for local evaluation only. A production
  // database starts with real curated story themes and the safety dictionary,
  // but never with seeded accounts (no default Admin phone).
  const seedDemoAccounts = !config.isProduction;

  // Seed 4 realistic accounts: 1 Admin, 2 Masters, 1 Participant
  const insertUser = db.prepare(`
    INSERT INTO users (phone, username, display_name, viewer_code, avatar_url, bio, role, dob_declared, guidelines_accepted, payout_kyc_status, payout_bank_last4, payout_pan_masked)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
  `);

  if (seedDemoAccounts) {
    insertUser.run('9999990001', 'admin_arya', 'Arya (Safety Lead)', 'VW-ADM1', '/avatars/admin-arya.jpg?v=1', 'Platform safety & moderation administrator.', 'admin', '1994-05-12', 'not_started', '', '');
    insertUser.run('9999990002', 'master_meera', 'Meera Kapoor', 'VW-M201', '/avatars/master-meera.jpg?v=1', 'Romantic & mystery storyteller. Midnight Train & Monsoon Cafe series.', 'master', '1997-08-19', 'approved', '4821', 'ABCDE****F');
    insertUser.run('9999990003', 'master_kabir', 'Kabir Verma', 'VW-M305', '/avatars/master-kabir.jpg?v=1', 'Drama, wedding chaos & late-night thriller host.', 'master', '1995-02-14', 'approved', '9104', 'PQRSX****K');
    insertUser.run('9999990004', 'rohan_rp', 'Rohan Sharma', 'VW-U409', '/avatars/user-rohan.jpg?v=1', 'Loves thriller & romantic drama episodes.', 'participant', '1999-11-03', 'not_started', '', '');
  }

  // Seed persistent characters for demo participant & masters
  const insertChar = db.prepare(`
    INSERT INTO characters (user_id, name, avatar_url, bio, personality, badges_json, episodes_played)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  if (seedDemoAccounts) {
    insertChar.run(4, 'Vikram Malhotra', '/avatars/char-vikram.jpg?v=1', 'Smooth-talking late-night traveller with a hidden secret.', 'Charming, witty, observant', '["Night Owl","Plot Starter"]', 4);
    insertChar.run(4, 'Inspector Dev', '/avatars/char-inspector-dev.jpg?v=1', 'Sharp detective who notices every lie in the room.', 'Calm, sharp, mysterious', '["Clue Hunter"]', 2);
    insertChar.run(2, 'Meera (Story Host)', '/avatars/master-meera.jpg?v=1', 'Lead narrator & mystery co-passenger.', 'Expressive, dramatic', '["Verified Creator"]', 18);
    insertChar.run(3, 'Kabir (Director)', '/avatars/master-kabir.jpg?v=1', 'Controls twists and romantic tension.', 'Witty, intense', '["Verified Creator"]', 12);
  }

  // Seed 16 curated Story Themes
  const themes = [
    {
      slug: 'midnight-train',
      title: 'Midnight Train: 2nd AC Coupe',
      category: 'Travel Romance',
      description: CURATED_CARD_DESCRIPTIONS['midnight-train'],
      backdrop_gradient: 'linear-gradient(135deg, #1a1033 0%, #3b1d5e 50%, #0f172a 100%)',
      ambient_label: 'Rain & Train Tracks',
      roles: [
        { role: 'Co-Passenger', avatar: '/avatars/role-co-passenger.jpg?v=1' },
        { role: 'TTE Officer', avatar: '/avatars/role-tte-officer.jpg?v=1' },
        { role: 'Chaiwala', avatar: '/avatars/role-chaiwala.jpg?v=1' },
        { role: 'Mystery Stranger', avatar: '/avatars/role-mystery-stranger.jpg?v=1' },
        { role: 'Runaway Bride/Groom', avatar: '/avatars/role-runaway-bride.jpg?v=1' }
      ],
      opening_prompt: 'Raat ke 11:45 baj rahe hain. Bahar tez baarish hai aur coupe ki light achanak flicker karti hai. Seat 4 ke neeche ek sealed lifafa mila hai...',
      polls: [
        { question: 'Lifafa abhi kholna chahiye ya TTE ka wait karein?', options: ['Abhi kholo!', 'TTE ko dikhao', 'Chhupa kar rakho'] },
        { question: 'Agla station aane par kaun utarne ki koshish karega?', options: ['Mystery Stranger', 'Runaway', 'Koi nahi'] },
        { question: 'Kiska secret sabse pehle reveal ho?', options: ['Co-Passenger', 'TTE Officer', 'Chaiwala'] }
      ]
    },
    {
      slug: 'late-night-cab',
      title: 'Late-Night Cab: Highway Shortcut',
      category: 'Flirty Thriller',
      description: CURATED_CARD_DESCRIPTIONS['late-night-cab'],
      backdrop_gradient: 'linear-gradient(135deg, #0f172a 0%, #1e293b 45%, #4c1d95 100%)',
      ambient_label: 'Night Rain & Lo-fi Radio',
      roles: [
        { role: 'Front Seat Co-Rider', avatar: '/avatars/role-cab-corider.jpg?v=1' },
        { role: 'Charming Driver', avatar: '/avatars/role-cab-driver.jpg?v=1' },
        { role: 'Ex-Flame', avatar: '/avatars/role-ex-flame.jpg?v=1' },
        { role: 'Corporate Boss', avatar: '/avatars/role-corporate-boss.jpg?v=1' },
        { role: 'Backseat Journalist', avatar: '/avatars/role-journalist.jpg?v=1' }
      ],
      opening_prompt: 'GPS signal gayab ho gaya hai. Driver ne shortcut liya hai aur car mein purana romantic gaana baj raha hai...',
      polls: [
        { question: 'Car dhaba par rokein ya seedha chalti rahe?', options: ['Chai Dhaba stop!', 'Chalti rahe'] },
        { question: 'Sabse pehle sach kaun bolega?', options: ['Ex-Flame', 'Front Seat Co-Rider', 'Driver'] },
        { question: 'Music ka mood kya rakhein?', options: ['90s Romantic', 'Suspense Beat', 'Silent Tension'] }
      ]
    },
    {
      slug: 'office-overtime',
      title: 'Office Overtime: 11 PM Floor 14',
      category: 'Bold Romance',
      description: CURATED_CARD_DESCRIPTIONS['office-overtime'],
      backdrop_gradient: 'linear-gradient(135deg, #1f122b 0%, #581c45 50%, #111827 100%)',
      ambient_label: 'City Skyline & Quiet AC',
      roles: [
        { role: 'Rival Lead', avatar: '/avatars/role-corporate-boss.jpg?v=1' },
        { role: 'New Intern', avatar: '/avatars/role-co-passenger.jpg?v=1' },
        { role: 'HR Whisperer', avatar: '/avatars/role-confidant.jpg?v=1' },
        { role: 'Tech Genius', avatar: '/avatars/char-inspector-dev.jpg?v=1' },
        { role: 'Night Security', avatar: '/avatars/role-night-guard.jpg?v=1' }
      ],
      opening_prompt: 'Lift lock ho chuki hai aur Floor 14 par sirf coffee machine aur tum log bache ho. Ek presentation file gayab hai...',
      polls: [
        { question: 'Coffee break mein truth-or-dare khelein?', options: ['Haan, bilkul!', 'Sirf kaam par focus'] },
        { question: 'File kisne chhupayi?', options: ['Rival Lead', 'Tech Genius', 'HR Whisperer'] },
        { question: 'Confession kaun karega?', options: ['Rival Lead', 'New Intern', 'Koi nahi'] }
      ]
    },
    {
      slug: 'wedding-guest',
      title: 'Big Fat Wedding: Terrace Afterparty',
      category: 'Social Drama',
      description: CURATED_CARD_DESCRIPTIONS['wedding-guest'],
      backdrop_gradient: 'linear-gradient(135deg, #3b0764 0%, #831843 55%, #451a03 100%)',
      ambient_label: 'Distant Dhol & Fairy Lights',
      roles: [
        { role: 'Dulhe ka Bhai', avatar: '/avatars/role-dulha-bhai.jpg?v=1' },
        { role: 'Dulhan ki Bestie', avatar: '/avatars/role-bride-bestie.jpg?v=1' },
        { role: 'Uninvited Ex', avatar: '/avatars/role-ex-flame.jpg?v=1' },
        { role: 'Wedding Planner', avatar: '/avatars/role-journalist.jpg?v=1' },
        { role: 'NRI Cousin', avatar: '/avatars/role-wildcard-guest.jpg?v=1' }
      ],
      opening_prompt: 'Neeche DJ chal raha hai, par terrace par achanak Uninvited Ex entry maarta hai aur haath mein ek purani photo hai...',
      polls: [
        { question: 'Ex ko neeche bhejein ya baat sunein?', options: ['Baat suno!', 'Bahar nikalo'] },
        { question: 'Terrace par sabse zyada flirting kaun kar raha?', options: ['Dulhe ka Bhai', 'Bride Bestie', 'NRI Cousin'] },
        { question: 'Shagun lifafa kisne badla?', options: ['Planner', 'Ex', 'Cousin'] }
      ]
    },
    {
      slug: 'monsoon-cafe',
      title: 'Monsoon Café: Last Table by Window',
      category: 'Romantic',
      description: CURATED_CARD_DESCRIPTIONS['monsoon-cafe'],
      backdrop_gradient: 'linear-gradient(135deg, #064e3b 0%, #1e293b 55%, #312e81 100%)',
      ambient_label: 'Coffee Machine & Heavy Rain',
      roles: [
        { role: 'Barista Poet', avatar: '/avatars/role-barista.jpg?v=1' },
        { role: 'Solo Traveller', avatar: '/avatars/char-vikram.jpg?v=1' },
        { role: 'Heartbroken Artist', avatar: '/avatars/role-artist.jpg?v=1' },
        { role: 'Blind Date', avatar: '/avatars/role-secret-admirer.jpg?v=1' },
        { role: 'Old Flame', avatar: '/avatars/role-ex-flame.jpg?v=1' }
      ],
      opening_prompt: 'Bahar baarish itni tez hai ki koi ghar nahi ja sakta. Barista ne sabke liye free hot chocolate rakhi hai aur ek game shuru kiya hai...',
      polls: [
        { question: 'Table par kaun apna diary page padhega?', options: ['Artist', 'Blind Date', 'Old Flame'] },
        { question: 'Next song request?', options: ['Soft Acoustic', '90s Bollywood', 'Jazz'] },
        { question: 'Baarish rukne par kaun saath jayega?', options: ['Blind Date + Traveller', 'Old Flame + Artist'] }
      ]
    }
  ];

  // Add 11 more themes quickly so we launch with 16 rich curated themes
  const extraThemes = [
    ['haunted-haveli', 'Haunted Haveli: Room 13', 'Mystery', 'linear-gradient(135deg, #18181b 0%, #450a0a 60%, #09090b 100%)', 'Wind & Creaking Doors'],
    ['hotel-reception', 'Hotel Reception: Midnight Check-In', 'Bold Romance', 'linear-gradient(135deg, #2e1065 0%, #701a75 55%, #111827 100%)', 'Lobby Piano'],
    ['college-reunion', 'College Reunion: 5 Years Later', 'Social Drama', 'linear-gradient(135deg, #172554 0%, #4338ca 50%, #1e1b4b 100%)', 'Acoustic Guitar'],
    ['airport-encounter', 'Airport Lounge: Flight Cancelled', 'Travel Romance', 'linear-gradient(135deg, #0c4a6e 0%, #1e293b 55%, #0f172a 100%)', 'Boarding Announcements'],
    ['mountain-resort', 'Manali Chalet: Snowed In', 'Romantic', 'linear-gradient(135deg, #1e293b 0%, #0f766e 55%, #312e81 100%)', 'Crackling Fireplace'],
    ['rainy-bus-stop', 'Last Bus Stop: 10:30 PM', 'Flirty Drama', 'linear-gradient(135deg, #0f172a 0%, #334155 55%, #581c87 100%)', 'Street Rain'],
    ['rooftop-party', 'Penthouse Rooftop: Truth Hour', 'Social Drama', 'linear-gradient(135deg, #31102f 0%, #9d174d 55%, #111827 100%)', 'Chill House Beat'],
    ['film-set-backstage', 'Film Set Vanity: Cut & Chemistry', 'Bold Romance', 'linear-gradient(135deg, #422006 0%, #7c2d12 50%, #1c1917 100%)', 'Studio Buzz'],
    ['bookstore-crush', 'Old Bookstore: Secret Notes', 'Romantic', 'linear-gradient(135deg, #27272a 0%, #78350f 55%, #18181b 100%)', 'Page Turns & Rain'],
    ['cruise-deck', 'Goa Cruise: Midnight Deck', 'Travel Romance', 'linear-gradient(135deg, #082f49 0%, #1d4ed8 50%, #1e1b4b 100%)', 'Ocean Waves'],
    ['cozy-homestay', 'Coorg Homestay: Power Cut', 'Mystery', 'linear-gradient(135deg, #14532d 0%, #1e293b 55%, #09090b 100%)', 'Forest Crickets']
  ];

  for (const [slug, title, category, grad, ambient] of extraThemes) {
    themes.push({
      slug,
      title,
      category,
      description: CURATED_CARD_DESCRIPTIONS[slug],
      backdrop_gradient: grad,
      ambient_label: ambient,
      roles: [
        { role: 'Lead Stranger', avatar: '/avatars/role-lead-stranger.jpg?v=1' },
        { role: 'Confidant', avatar: '/avatars/role-confidant.jpg?v=1' },
        { role: 'Troublemaker', avatar: '/avatars/role-troublemaker.jpg?v=1' },
        { role: 'Secret Admirer', avatar: '/avatars/role-secret-admirer.jpg?v=1' },
        { role: 'Wildcard Guest', avatar: '/avatars/role-wildcard-guest.jpg?v=1' }
      ],
      opening_prompt: `${title} shuru ho chuka hai. Mahol garam hai aur pehla twist bas aane hi wala hai...`,
      polls: [
        { question: 'Agla scene kis direction mein le chalein?', options: ['Romantic Tension', 'Mystery Twist', 'Funny Chaos'] },
        { question: 'Sabse pehle dare kaun lega?', options: ['Lead Stranger', 'Secret Admirer', 'Wildcard Guest'] },
        { question: 'Ending cliffhanger chahiye?', options: ['Haan, Part 2 chahiye!', 'Happy Ending'] }
      ]
    });
  }

  const genreForSeed = (category) => {
    const value = String(category || '').toLowerCase();
    if (value.includes('romance')) return 'romance';
    if (value.includes('thriller')) return 'thriller';
    if (value.includes('horror')) return 'horror';
    if (value.includes('mystery')) return 'mystery';
    if (value.includes('fantasy')) return 'fantasy';
    if (value.includes('drama')) return 'drama';
    return 'general';
  };
  const insertTheme = db.prepare(`
    INSERT INTO themes (slug, title, category, genre, description, backdrop_gradient, ambient_label, roles_json, opening_prompt, polls_json, created_by_user_id, is_curated, language_code)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `);
  // Curated seed stories are written in Hinglish (Hindi prose in Latin script), so
  // their confirmed primary language is Hindi. Nothing is defaulted to English:
  // a story whose language is not seeded stays NULL and shows no language badge.
  const SEED_STORY_LANGUAGE = 'hi';
  for (const t of themes) {
    insertTheme.run(t.slug, t.title, t.category, genreForSeed(t.category), t.description, t.backdrop_gradient, t.ambient_label, JSON.stringify(t.roles), t.opening_prompt, JSON.stringify(t.polls), seedDemoAccounts ? 2 : null, t.language_code ?? SEED_STORY_LANGUAGE);
  }

  // Seed initial Word Dictionary (English + Hindi/Hinglish)
  const dictWords = [
    ['penis', 'en'],
    ['vagina', 'en'],
    ['dick', 'en'],
    ['cock', 'en'],
    ['pussy', 'en'],
    ['boobs', 'en'],
    ['tits', 'en'],
    ['nipples', 'en'],
    ['sex', 'en'],
    ['porn', 'en'],
    ['nude', 'en'],
    ['nudes', 'en'],
    ['blowjob', 'en'],
    ['handjob', 'en'],
    ['chut', 'hinglish'],
    ['lund', 'hinglish'],
    ['loda', 'hinglish'],
    ['gand', 'hinglish'],
    ['gaand', 'hinglish'],
    ['chuchi', 'hinglish'],
    ['chod', 'hinglish'],
    ['chudai', 'hinglish'],
    ['randi', 'hinglish'],
    ['bsdk', 'hinglish'],
    ['mc', 'hinglish'],
    ['bc', 'hinglish']
  ];
  const seedAdminUserId = seedDemoAccounts ? 1 : null;
  const insertWord = db.prepare('INSERT INTO word_dictionary (word, language, enabled, updated_by_user_id) VALUES (?, ?, 1, ?)');
  const insertWordAudit = db.prepare("INSERT INTO word_dictionary_audit (admin_user_id, action, word, details) VALUES (?, 'seed', ?, 'Initial safety dictionary')");
  for (const [word, lang] of dictWords) {
    insertWord.run(word, lang, seedAdminUserId);
    if (seedDemoAccounts) insertWordAudit.run(seedAdminUserId, word);
  }

  if (seedDemoAccounts) {
    // Seed 2 Live Demo Rooms so app feels active immediately
    const endsIn30 = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    const endsIn40 = new Date(Date.now() + 40 * 60 * 1000).toISOString();

    const insertRoom = db.prepare(`
      INSERT INTO rooms (code, master_user_id, theme_id, language_code, title, description, duration_minutes, cast_price_inr, spectator_price_inr, spectator_access, active_scene_mood, status, ends_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'live', ?)
    `);
    insertRoom.run('RM-TRN01', 2, 1, SEED_STORY_LANGUAGE, 'Midnight Train: The Missing Letter', 'Tez baarish aur 2nd AC coupe mein chhupe raaz. Bold romantic mystery!', 30, 49, 19, 'open_preview', 'Rainy Coupe Tension', endsIn30);
    insertRoom.run('RM-CAB02', 3, 2, SEED_STORY_LANGUAGE, 'Late-Night Cab: Highway Secrets', 'Ek car, 5 log aur purani baatein jo dil ki dhadkan badha dein.', 40, 59, 25, 'open_preview', 'Midnight Highway Radio', endsIn40);

    // Seed seats for Room 1 (Seat 1 Master, Seat 2 AI NPC demo, Seats 3-6 Empty)
    const room1Roles = themes[0].roles;
    const insertSeat = db.prepare(`
      INSERT INTO room_seats (room_id, seat_number, role_name, role_avatar, occupant_type, user_id, character_id, character_name_snapshot, character_avatar_snapshot, joined_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertSeat.run(1, 1, 'Story Master', '/avatars/master-meera.jpg?v=1', 'master', 2, 3, 'Meera (Story Host)', '/avatars/master-meera.jpg?v=1', new Date().toISOString());
    insertSeat.run(1, 2, room1Roles[0].role, room1Roles[0].avatar, 'empty', null, null, '', '', null);
    insertSeat.run(1, 3, room1Roles[1].role, room1Roles[1].avatar, 'ai_npc', null, null, 'Sumit', room1Roles[1].avatar, new Date().toISOString());
    insertSeat.run(1, 4, room1Roles[2].role, room1Roles[2].avatar, 'empty', null, null, '', '', null);
    insertSeat.run(1, 5, room1Roles[3].role, room1Roles[3].avatar, 'empty', null, null, '', '', null);
    insertSeat.run(1, 6, room1Roles[4].role, room1Roles[4].avatar, 'empty', null, null, '', '', null);

    // Seed seats for Room 2
    const room2Roles = themes[1].roles;
    insertSeat.run(2, 1, 'Story Master', '/avatars/master-kabir.jpg?v=1', 'master', 3, 4, 'Kabir (Director)', '/avatars/master-kabir.jpg?v=1', new Date().toISOString());
    for (let i = 0; i < 5; i++) {
      insertSeat.run(2, i + 2, room2Roles[i].role, room2Roles[i].avatar, 'empty', null, null, '', '', null);
    }

    // Seed opening messages & 1 active poll in Room 1
    const insertMsg = db.prepare(`
      INSERT INTO room_messages (room_id, sender_user_id, sender_character_id, sender_type, character_name_snapshot, character_avatar_snapshot, role_name_snapshot, masked_content, original_content)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertMsg.run(1, 2, 3, 'master', 'Meera (Story Host)', '/avatars/master-meera.jpg?v=1', 'Story Master', themes[0].opening_prompt, themes[0].opening_prompt);
    insertMsg.run(1, null, null, 'ai_npc', 'Sumit', room1Roles[1].avatar, 'TTE Officer', 'Ticket check karne aaya hoon... par is coupe ka mahol kuch zyada hi mysterious lag raha hai!', 'Ticket check karne aaya hoon... par is coupe ka mahol kuch zyada hi mysterious lag raha hai!');

    db.prepare(`
      INSERT INTO room_polls (room_id, created_by_user_id, question, options_json, is_active)
      VALUES (1, 2, ?, ?, 1)
    `).run(themes[0].polls[0].question, JSON.stringify(themes[0].polls[0].options));
  }
}
