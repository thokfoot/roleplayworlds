// Versioned schema migrations.
//
// The baseline schema in db.js is idempotent DDL for fresh and existing
// databases. Everything added after that baseline ships as a numbered,
// single-shot migration recorded in schema_migrations, so an existing database
// upgrades exactly once and a failed migration rolls back atomically.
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
