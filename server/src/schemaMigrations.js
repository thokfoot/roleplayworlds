// Versioned schema migrations.
//
// The baseline schema in db.js is idempotent DDL for fresh and existing
// databases. Everything added after that baseline ships as a numbered,
// single-shot migration recorded in schema_migrations, so an existing database
// upgrades exactly once and a failed migration rolls back atomically.
import { ageFromDob, bandForAge, bandMinAge, normalizeAgeBand } from './ageBands.js';

export const SCHEMA_MIGRATIONS = [
  {
    version: 1,
    name: 'baseline-platform-schema',
    up: () => {
      // The baseline DDL in initSchema already created these tables.
    }
  },
  {
    version: 2,
    name: 'user-preferences-notification-json',
    up: (db) => {
      db.exec("ALTER TABLE user_preferences ADD COLUMN notification_prefs_json TEXT NOT NULL DEFAULT '{}'");
    }
  },
  {
    version: 3,
    name: 'community-host-follows',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS community_host_follows (
          follower_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          host_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          PRIMARY KEY (follower_user_id, host_user_id)
        );
        CREATE INDEX IF NOT EXISTS idx_community_host_follows_host
          ON community_host_follows(host_user_id);
      `);
    }
  },
  {
    version: 4,
    name: 'community-reports',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS community_reports (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          report_number TEXT UNIQUE NOT NULL,
          community_id INTEGER NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
          reporter_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          report_category TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          priority TEXT NOT NULL DEFAULT 'medium' CHECK(priority IN ('low','medium','high','critical')),
          status TEXT NOT NULL DEFAULT 'received' CHECK(status IN ('received','under_review','action_taken','no_violation','closed')),
          reviewed_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_community_reports_status
          ON community_reports(status, id);
      `);
    }
  },
  {
    version: 5,
    name: 'session-reminders',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS session_reminders (
          session_id INTEGER NOT NULL REFERENCES community_sessions(id) ON DELETE CASCADE,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          PRIMARY KEY (session_id, user_id)
        );
      `);
    }
  },
  {
    version: 6,
    name: 'account-appeals',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS account_appeals (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','under_review','approved','rejected')),
          message TEXT NOT NULL,
          decision_note TEXT NOT NULL DEFAULT '',
          reviewed_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_account_appeals_status
          ON account_appeals(status, id);
      `);
    }
  },
  {
    version: 8,
    name: 'age-bands-and-community-chat',
    up: (db) => {
      // Members: derive the stored band from the declared date of birth that
      // signup already collects (18+ only). No new personal data is stored.
      const updateBand = db.prepare('UPDATE users SET age_band = ? WHERE id = ?');
      for (const user of db.prepare('SELECT id, dob_declared, age_band FROM users').all()) {
        const band = bandForAge(ageFromDob(user.dob_declared)) || user.age_band || '';
        if (band) updateBand.run(band, user.id);
      }

      // Communities: `adults` becomes the explicit "any adult" band, and every
      // space gets a minimum age derived from its band.
      const updateCommunity = db.prepare('UPDATE communities SET age_group = ?, min_age = ? WHERE id = ?');
      for (const row of db.prepare('SELECT id, age_group, min_age FROM communities').all()) {
        const band = normalizeAgeBand(row.age_group);
        updateCommunity.run(band, bandMinAge(band), row.id);
      }

      db.exec(`
        CREATE TABLE IF NOT EXISTS community_channels (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          community_id INTEGER NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
          kind TEXT NOT NULL DEFAULT 'general' CHECK(kind IN ('general','topic','announcement','events')),
          name TEXT NOT NULL DEFAULT 'General',
          position INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE(community_id, kind, name)
        );
        CREATE INDEX IF NOT EXISTS idx_community_channels_community
          ON community_channels(community_id, position, id);

        CREATE TABLE IF NOT EXISTS community_messages (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          channel_id INTEGER NOT NULL REFERENCES community_channels(id) ON DELETE CASCADE,
          community_id INTEGER NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
          sender_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          sender_name_snapshot TEXT NOT NULL DEFAULT '',
          sender_avatar_snapshot TEXT NOT NULL DEFAULT '',
          content TEXT NOT NULL,
          masked_content TEXT NOT NULL,
          reply_to_id INTEGER REFERENCES community_messages(id) ON DELETE SET NULL,
          pinned_at TEXT DEFAULT NULL,
          edited_at TEXT DEFAULT NULL,
          deleted_at TEXT DEFAULT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_community_messages_channel
          ON community_messages(channel_id, id);
        CREATE INDEX IF NOT EXISTS idx_community_messages_community
          ON community_messages(community_id, id);

        CREATE TABLE IF NOT EXISTS community_message_reports (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          report_number TEXT UNIQUE NOT NULL,
          community_id INTEGER NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
          message_id INTEGER NOT NULL REFERENCES community_messages(id) ON DELETE CASCADE,
          reporter_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          report_category TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'received' CHECK(status IN ('received','under_review','action_taken','no_violation','closed')),
          reviewed_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_community_message_reports_community
          ON community_message_reports(community_id, status, id);
      `);

      // Every existing community keeps a readable default channel.
      db.exec(`
        INSERT OR IGNORE INTO community_channels (community_id, kind, name, position)
        SELECT id, 'general', 'General', 0 FROM communities;
      `);
    }
  },
  {
    version: 7,
    name: 'telegram-otp-links',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS telegram_links (
          phone TEXT PRIMARY KEY,
          chat_id TEXT NOT NULL,
          telegram_user_id TEXT,
          linked_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE TABLE IF NOT EXISTS telegram_link_tokens (
          token TEXT PRIMARY KEY,
          phone TEXT NOT NULL,
          chat_id TEXT,
          expires_at TEXT NOT NULL,
          used INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_telegram_link_tokens_chat
          ON telegram_link_tokens(chat_id);
      `);
    }
  }
];

export function applyMigrations(db) {
  const applied = new Set(
    db.prepare('SELECT version FROM schema_migrations').all().map((row) => Number(row.version))
  );
  let appliedCount = 0;
  for (const migration of [...SCHEMA_MIGRATIONS].sort((a, b) => a.version - b.version)) {
    if (applied.has(migration.version)) continue;
    db.exec('BEGIN IMMEDIATE');
    try {
      migration.up(db);
      db.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)')
        .run(migration.version, migration.name);
      db.exec('COMMIT');
      appliedCount += 1;
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback failure
      }
      throw new Error(`Migration ${migration.version} (${migration.name}) failed: ${err.message}`);
    }
  }
  return appliedCount;
}
