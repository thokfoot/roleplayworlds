// Versioned schema migrations.
//
// The baseline schema in db.js is idempotent DDL for fresh and existing
// databases. Everything added after that baseline ships as a numbered,
// single-shot migration recorded in schema_migrations, so an existing database
// upgrades exactly once and a failed migration rolls back atomically.
import { ageFromDob, bandForAge, bandMinAge, normalizeAgeBand } from './ageBands.js';
import { applyCatalogue } from './catalogueSeeding.js';
import { ROLEPLAY_THEMES } from './roleplayThemes.js';
import { correctNameForRole, roleGenderFromText } from './genderNames.js';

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
    version: 9,
    name: 'permanent-communities-channels-events',
    up: (db) => {
      // A community is the durable record. Sessions stay in community_sessions
      // and are never the parent of a community, so ending one can never remove
      // the other. These columns only add lifecycle and access detail.
      db.exec(`
        ALTER TABLE communities ADD COLUMN join_policy TEXT NOT NULL DEFAULT 'open'
          CHECK(join_policy IN ('open','approval','invite'));
      `);
      db.exec("ALTER TABLE communities ADD COLUMN cover_key TEXT NOT NULL DEFAULT ''");
      db.exec('ALTER TABLE communities ADD COLUMN archived_at TEXT DEFAULT NULL');
      // SQLite only accepts a constant default on ADD COLUMN, so backfill from
      // the creation time rather than inventing a new activity timestamp.
      db.exec("ALTER TABLE communities ADD COLUMN last_activity_at TEXT NOT NULL DEFAULT ''");
      db.exec("UPDATE communities SET last_activity_at = COALESCE(NULLIF(last_activity_at, ''), created_at) WHERE last_activity_at = ''");
      // Existing private communities were approval-only before join policies
      // existed. Backfill that behaviour instead of silently opening them.
      db.exec("UPDATE communities SET join_policy = 'approval' WHERE visibility = 'private' AND join_policy = 'open'");

      db.exec("ALTER TABLE community_channels ADD COLUMN description TEXT NOT NULL DEFAULT ''");
      db.exec('ALTER TABLE community_channels ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1');
      db.exec('ALTER TABLE community_channels ADD COLUMN is_read_only INTEGER NOT NULL DEFAULT 0');
      db.exec('ALTER TABLE community_channels ADD COLUMN is_default INTEGER NOT NULL DEFAULT 0');
      db.exec("UPDATE community_channels SET is_default = 1 WHERE kind = 'general'");

      db.exec(`
        CREATE TABLE IF NOT EXISTS community_message_reactions (
          message_id INTEGER NOT NULL REFERENCES community_messages(id) ON DELETE CASCADE,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          emoji TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          PRIMARY KEY (message_id, user_id, emoji)
        );

        CREATE TABLE IF NOT EXISTS community_channel_reads (
          channel_id INTEGER NOT NULL REFERENCES community_channels(id) ON DELETE CASCADE,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          last_read_message_id INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          PRIMARY KEY (channel_id, user_id)
        );

        CREATE TABLE IF NOT EXISTS community_mutes (
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          community_id INTEGER NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
          channel_id INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          PRIMARY KEY (user_id, community_id, channel_id)
        );

        -- Events are scheduled objects with their own lifecycle. Starting one
        -- may create a live session; ending that session never ends the event's
        -- parent community.
        CREATE TABLE IF NOT EXISTS community_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          community_id INTEGER NOT NULL REFERENCES communities(id) ON DELETE CASCADE,
          created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          title TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          kind TEXT NOT NULL DEFAULT 'social' CHECK(kind IN ('social','discussion','game','story','other')),
          starts_at TEXT NOT NULL,
          ends_at TEXT,
          location TEXT NOT NULL DEFAULT '',
          session_id INTEGER REFERENCES community_sessions(id) ON DELETE SET NULL,
          status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN ('scheduled','live','completed','cancelled')),
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_community_events_community
          ON community_events(community_id, starts_at);
        CREATE INDEX IF NOT EXISTS idx_community_events_status
          ON community_events(status, starts_at);

        CREATE INDEX IF NOT EXISTS idx_community_messages_pinned
          ON community_messages(channel_id, pinned_at);
        CREATE INDEX IF NOT EXISTS idx_community_members_user
          ON community_members(user_id, status);

        -- Real activity only: a message insert moves the community's timestamp.
        CREATE TRIGGER IF NOT EXISTS trg_community_messages_activity
        AFTER INSERT ON community_messages
        BEGIN
          UPDATE communities SET last_activity_at = NEW.created_at WHERE id = NEW.community_id;
        END;
      `);
    }
  },
  {
    version: 10,
    name: 'theme-genres-and-visual-assets',
    up: (db) => {
      // A theme is catalogue content; a room is a temporary instance of it.
      // Genre and stored visual assets belong to the theme, never to a room or
      // a community. Existing rows keep their category and receive a sensible
      // genre mapping; nothing is deleted or renamed.
      db.exec("ALTER TABLE themes ADD COLUMN genre TEXT NOT NULL DEFAULT ''");
      db.exec("ALTER TABLE themes ADD COLUMN thumbnail_url TEXT NOT NULL DEFAULT ''");
      db.exec("ALTER TABLE themes ADD COLUMN background_url TEXT NOT NULL DEFAULT ''");
      db.exec("ALTER TABLE themes ADD COLUMN visual_status TEXT NOT NULL DEFAULT 'fallback'");
      db.exec("ALTER TABLE themes ADD COLUMN visual_provider TEXT NOT NULL DEFAULT ''");
      db.exec('ALTER TABLE themes ADD COLUMN visual_generated_at TEXT DEFAULT NULL');
      db.exec(`
        UPDATE themes SET genre = CASE
          WHEN lower(category) LIKE '%romance%' THEN 'romance'
          WHEN lower(category) LIKE '%thriller%' THEN 'thriller'
          WHEN lower(category) LIKE '%horror%' THEN 'horror'
          WHEN lower(category) LIKE '%mystery%' THEN 'mystery'
          WHEN lower(category) LIKE '%fantasy%' THEN 'fantasy'
          WHEN lower(category) LIKE '%drama%' THEN 'drama'
          WHEN lower(category) LIKE '%travel%' THEN 'travel'
          WHEN lower(category) LIKE '%comedy%' THEN 'comedy'
          ELSE 'general'
        END
        WHERE genre = '';
      `);
      db.exec('CREATE INDEX IF NOT EXISTS idx_themes_genre ON themes(genre)');
    }
  },
  {
    version: 11,
    name: 'ai-visuals-avatar-generation-and-room-setup',
    up: (db) => {
      // AI generation: a theme stores the prompt and seed family that produced
      // its world, and every generated file is recorded once so a page visit
      // never re-bills a generation.
      db.exec("ALTER TABLE themes ADD COLUMN visual_prompt TEXT NOT NULL DEFAULT ''");
      db.exec('ALTER TABLE themes ADD COLUMN visual_seed INTEGER NOT NULL DEFAULT 0');
      db.exec(`
        CREATE TABLE IF NOT EXISTS theme_assets (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          theme_id INTEGER NOT NULL REFERENCES themes(id) ON DELETE CASCADE,
          kind TEXT NOT NULL,
          asset_key TEXT NOT NULL DEFAULT '',
          url TEXT NOT NULL,
          provider TEXT NOT NULL DEFAULT '',
          model TEXT NOT NULL DEFAULT '',
          prompt TEXT NOT NULL DEFAULT '',
          seed INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE(theme_id, kind, asset_key)
        );
        CREATE INDEX IF NOT EXISTS idx_theme_assets_theme ON theme_assets(theme_id, kind);
      `);

      // Room setup: a room is still a temporary live instance with the same
      // one-host-plus-five-cast seat model. These columns describe how it opens.
      db.exec("ALTER TABLE rooms ADD COLUMN room_type TEXT NOT NULL DEFAULT 'live'");
      db.exec('ALTER TABLE rooms ADD COLUMN capacity INTEGER NOT NULL DEFAULT 6');
      db.exec('ALTER TABLE rooms ADD COLUMN scheduled_start_at TEXT DEFAULT NULL');
      db.exec("ALTER TABLE rooms ADD COLUMN topic TEXT NOT NULL DEFAULT ''");

      // Characters generated by AI are marked so the UI can distinguish them
      // from a real person's approved profile photograph.
      db.exec('ALTER TABLE characters ADD COLUMN avatar_ai_generated INTEGER NOT NULL DEFAULT 0');
    }
  },
  {
    version: 12,
    name: 'free-auth-identities-passkeys-and-access-passes',
    // Free sign-in (email OTP, Google, passkeys) must never store a phone
    // number, so `users.phone` has to become optional. SQLite cannot drop a
    // NOT NULL constraint in place, and the rebuild needs foreign keys off
    // outside a transaction, so this migration owns its own boundaries.
    standalone: true,
    up: (db) => {
      const columns = db.prepare('PRAGMA table_info(users)').all();
      const phoneColumn = columns.find((col) => col.name === 'phone');

      if (phoneColumn && Number(phoneColumn.notnull) === 1) {
        const existing = new Set(columns.map((col) => col.name));
        const carried = [
          'id', 'phone', 'username', 'display_name', 'viewer_code', 'avatar_url', 'bio',
          'role', 'dob_declared', 'guidelines_accepted', 'account_status',
          'account_status_until', 'payout_kyc_status', 'payout_bank_last4',
          'payout_pan_masked', 'created_at', 'age_band', 'adult_verified', 'deleted_at'
        ].filter((name) => existing.has(name));

        db.exec('PRAGMA foreign_keys = OFF');
        db.exec('BEGIN IMMEDIATE');
        try {
          db.exec(`
            CREATE TABLE users_rebuild (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              phone TEXT UNIQUE,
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
              created_at TEXT NOT NULL DEFAULT (datetime('now')),
              age_band TEXT NOT NULL DEFAULT '',
              adult_verified INTEGER NOT NULL DEFAULT 0,
              deleted_at TEXT DEFAULT NULL
            )
          `);
          db.exec(`INSERT INTO users_rebuild (${carried.join(', ')}) SELECT ${carried.join(', ')} FROM users`);
          db.exec('DROP TABLE users');
          db.exec('ALTER TABLE users_rebuild RENAME TO users');
          const violations = db.prepare('PRAGMA foreign_key_check').all();
          if (violations.length) {
            throw new Error(`users rebuild would orphan ${violations.length} referencing row(s)`);
          }
          db.exec('COMMIT');
        } catch (err) {
          try {
            db.exec('ROLLBACK');
          } catch {
            // The rebuild is atomic; a failed rollback is already fatal.
          }
          throw err;
        } finally {
          db.exec('PRAGMA foreign_keys = ON');
        }
      }

      const current = new Set(db.prepare('PRAGMA table_info(users)').all().map((col) => col.name));
      if (!current.has('email')) db.exec('ALTER TABLE users ADD COLUMN email TEXT DEFAULT NULL');
      if (!current.has('email_verified_at')) db.exec('ALTER TABLE users ADD COLUMN email_verified_at TEXT DEFAULT NULL');
      if (!current.has('session_version')) {
        db.exec('ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0');
      }
      if (!current.has('admin_tier')) {
        db.exec("ALTER TABLE users ADD COLUMN admin_tier TEXT NOT NULL DEFAULT ''");
      }
      if (!current.has('admin_permissions_json')) {
        db.exec("ALTER TABLE users ADD COLUMN admin_permissions_json TEXT NOT NULL DEFAULT '[]'");
      }
      if (!current.has('master_pass_granted_at')) {
        db.exec('ALTER TABLE users ADD COLUMN master_pass_granted_at TEXT DEFAULT NULL');
      }

      // Admins that already existed were provisioned out-of-band by the
      // operator (CLI invite or direct role grant), so they are Root Admins.
      // Pass-issued admins are created later as `delegated` with explicit
      // permissions and never inherit Root.
      db.exec("UPDATE users SET admin_tier = 'root', admin_permissions_json = '[]' WHERE role = 'admin' AND admin_tier = ''");
      db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower ON users(lower(email)) WHERE email IS NOT NULL');

      db.exec(`
        CREATE TABLE IF NOT EXISTS auth_identities (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          provider TEXT NOT NULL CHECK(provider IN ('email','google')),
          provider_subject TEXT NOT NULL,
          email TEXT NOT NULL DEFAULT '',
          linked_at TEXT NOT NULL DEFAULT (datetime('now')),
          last_used_at TEXT,
          UNIQUE(provider, provider_subject)
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_auth_identities_user_provider
          ON auth_identities(user_id, provider);
        CREATE INDEX IF NOT EXISTS idx_auth_identities_user ON auth_identities(user_id);

        -- One-time codes are stored as hashes: the plaintext code only ever
        -- travels in the email message. A set user_id means "link this address
        -- to the signed-in account" instead of "sign in as this address".
        CREATE TABLE IF NOT EXISTS email_login_codes (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          email TEXT NOT NULL,
          code_hash TEXT NOT NULL,
          purpose TEXT NOT NULL DEFAULT 'login' CHECK(purpose IN ('login','link')),
          user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
          attempts INTEGER NOT NULL DEFAULT 0,
          used INTEGER NOT NULL DEFAULT 0,
          expires_at TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_email_login_codes_lookup
          ON email_login_codes(email, used, expires_at);

        -- Public key only: no biometric data is ever received or stored.
        CREATE TABLE IF NOT EXISTS webauthn_credentials (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          credential_id TEXT UNIQUE NOT NULL,
          public_key_jwk TEXT NOT NULL,
          algorithm INTEGER NOT NULL DEFAULT -7,
          sign_count INTEGER NOT NULL DEFAULT 0,
          transports TEXT NOT NULL DEFAULT '',
          device_label TEXT NOT NULL DEFAULT 'Passkey',
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          last_used_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_webauthn_credentials_user ON webauthn_credentials(user_id);

        CREATE TABLE IF NOT EXISTS webauthn_challenges (
          challenge TEXT PRIMARY KEY,
          user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
          kind TEXT NOT NULL CHECK(kind IN ('registration','authentication')),
          email TEXT NOT NULL DEFAULT '',
          used INTEGER NOT NULL DEFAULT 0,
          expires_at TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        -- Special Access Passes. Only a SHA-256 hash of the 100-bit random code
        -- is stored; the plaintext is returned exactly once on creation.
        CREATE TABLE IF NOT EXISTS access_passes (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          pass_number TEXT UNIQUE NOT NULL,
          code_hash TEXT UNIQUE NOT NULL,
          code_prefix TEXT NOT NULL,
          pass_type TEXT NOT NULL CHECK(pass_type IN ('master','admin')),
          admin_permissions_json TEXT NOT NULL DEFAULT '[]',
          max_redemptions INTEGER NOT NULL DEFAULT 1,
          redeemed_count INTEGER NOT NULL DEFAULT 0,
          expires_at TEXT,
          revoked INTEGER NOT NULL DEFAULT 0,
          revoked_at TEXT,
          note TEXT NOT NULL DEFAULT '',
          created_by_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_access_passes_hash ON access_passes(code_hash);

        CREATE TABLE IF NOT EXISTS access_pass_redemptions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          pass_id INTEGER NOT NULL REFERENCES access_passes(id) ON DELETE CASCADE,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          pass_type TEXT NOT NULL,
          previous_role TEXT NOT NULL DEFAULT '',
          granted_role TEXT NOT NULL,
          ip_hash TEXT NOT NULL DEFAULT '',
          redeemed_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE(pass_id, user_id)
        );
        CREATE INDEX IF NOT EXISTS idx_access_pass_redemptions_pass
          ON access_pass_redemptions(pass_id, id);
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
  },
  {
    version: 13,
    name: 'two-primary-genres-discussion-and-curated-roleplay-catalogue',
    up: (db) => {
      // Two primary genres: Discussion (Master-defined topic) and Roleplay (the
      // curated catalogue). The old genre vocabulary stays as a subgenre tag.
      // Some legacy installs only carry a partial schema (the version rows can
      // be ahead of the tables), so each block is applied only when its table is
      // actually present.
      const hasTable = (name) => Boolean(
        db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
      );
      const hasThemes = hasTable('themes');
      const hasRooms = hasTable('rooms');
      const hasAssets = hasTable('theme_assets');
      const columnsOf = (table) => new Set(
        hasTable(table) ? db.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name) : []
      );
      const themeColumns = columnsOf('themes');
      const roomColumns = columnsOf('rooms');
      const assetColumns = columnsOf('theme_assets');
      const addColumn = (table, columns, name, definition) => {
        if (columns.has(name)) return;
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
        columns.add(name);
      };

      if (hasThemes) {
        addColumn('themes', themeColumns, 'primary_genre', "TEXT NOT NULL DEFAULT 'roleplay'");
        addColumn('themes', themeColumns, 'subgenre', "TEXT NOT NULL DEFAULT ''");
        addColumn('themes', themeColumns, 'is_listed', 'INTEGER NOT NULL DEFAULT 1');
        addColumn('themes', themeColumns, 'is_system', 'INTEGER NOT NULL DEFAULT 0');
        addColumn('themes', themeColumns, 'sort_order', 'INTEGER NOT NULL DEFAULT 0');
        addColumn('themes', themeColumns, 'merged_into_theme_id', 'INTEGER REFERENCES themes(id) ON DELETE SET NULL');

        if (themeColumns.has('genre')) {
          db.exec(`
            UPDATE themes SET subgenre = CASE
              WHEN genre IN ('romance','mystery','thriller','drama','horror','fantasy','sci-fi','historical','supernatural','adventure','crime','comedy','sports','travel') THEN genre
              ELSE ''
            END
            WHERE subgenre = '';
          `);
        }
      }

      // Rooms carry their primary genre so discovery never depends on a join and
      // a Discussion room is a first-class room, not a theme in disguise.
      if (hasRooms) {
        addColumn('rooms', roomColumns, 'primary_genre', "TEXT NOT NULL DEFAULT 'roleplay'");
      }

      // Curated artwork is recorded once and marked as not AI generated, so the
      // UI can never label a stored illustration as model output.
      if (hasAssets) {
        addColumn('theme_assets', assetColumns, 'is_ai_generated', 'INTEGER NOT NULL DEFAULT 0');
        addColumn('theme_assets', assetColumns, 'width', 'INTEGER NOT NULL DEFAULT 0');
        addColumn('theme_assets', assetColumns, 'height', 'INTEGER NOT NULL DEFAULT 0');
      }

      if (hasThemes && hasAssets && themeColumns.has('genre')) {
        const themeCount = db.prepare('SELECT COUNT(*) AS count FROM themes').get().count;
        if (themeCount > 0) {
          // Existing install: hide merged/one-off rows and load the curated twenty.
          // A fresh database is seeded by applyCatalogue in db.js instead.
          applyCatalogue(db);
        }
      }

      if (hasThemes) {
        db.exec('CREATE INDEX IF NOT EXISTS idx_themes_listing ON themes(is_listed, primary_genre, sort_order)');
      }
      if (hasRooms) {
        db.exec('CREATE INDEX IF NOT EXISTS idx_rooms_primary_genre ON rooms(primary_genre, status)');
      }
    }
  },
  {
    version: 15,
    name: 'room-seat-role-title',
    up: (db) => {
      const hasTable = (name) => Boolean(
        db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
      );
      if (!hasTable('room_seats')) return;

      const columns = db.prepare('PRAGMA table_info(room_seats)').all().map((column) => column.name);
      if (!columns.includes('role_title')) {
        db.exec("ALTER TABLE room_seats ADD COLUMN role_title TEXT NOT NULL DEFAULT ''");
      }

      // Curated characters have a separate role title ("Co-Passenger")
      // and persona name ("Aarav Menon"). Backfill existing seats from the
      // catalogue so older rooms also show the role instead of the persona.
      const titleByCharacter = new Map();
      for (const entry of ROLEPLAY_THEMES) {
        for (const role of entry.roles) titleByCharacter.set(role.name, role.role);
      }
      const update = db.prepare('UPDATE room_seats SET role_title = ? WHERE role_name = ?');
      for (const [characterName, roleTitle] of titleByCharacter) {
        update.run(roleTitle, characterName);
      }
      db.exec("UPDATE room_seats SET role_title = role_name WHERE role_title = ''");
    }
  },
  {
    version: 16,
    name: 'ai-message-role-title-backfill',
    up: (db) => {
      const hasTable = (name) => Boolean(
        db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
      );
      if (!hasTable('room_messages')) return;
      const titleByCharacter = new Map();
      for (const entry of ROLEPLAY_THEMES) {
        for (const role of entry.roles) titleByCharacter.set(role.name, role.role);
      }
      const update = db.prepare(
        "UPDATE room_messages SET role_name_snapshot = ? WHERE sender_type = 'ai_npc' AND character_name_snapshot = ?"
      );
      for (const [characterName, roleTitle] of titleByCharacter) {
        update.run(roleTitle, characterName);
      }
    }
  },
  {
    version: 17,
    name: 'ai-message-role-title-by-role-snapshot',
    up: (db) => {
      const hasTable = (name) => Boolean(
        db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
      );
      if (!hasTable('room_messages')) return;
      const titleByCharacter = new Map();
      for (const entry of ROLEPLAY_THEMES) {
        for (const role of entry.roles) titleByCharacter.set(role.name, role.role);
      }
      const update = db.prepare(
        "UPDATE room_messages SET role_name_snapshot = ? WHERE sender_type = 'ai_npc' AND role_name_snapshot = ?"
      );
      for (const [characterName, roleTitle] of titleByCharacter) {
        update.run(roleTitle, characterName);
      }
    }
  },
  {
    version: 18,
    name: 'sarpanch-devi-role-title',
    up: (db) => {
      const hasTable = (name) => Boolean(
        db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
      );
      if (hasTable('themes')) {
        const updateTheme = db.prepare('UPDATE themes SET roles_json = ? WHERE id = ?');
        for (const row of db.prepare("SELECT id, roles_json FROM themes WHERE roles_json LIKE '%Sarpanch Devi%'").all()) {
          try {
            const roles = JSON.parse(row.roles_json || '[]');
            let changed = false;
            for (const role of roles) {
              if (role?.name === 'Sarpanch Devi' && role.role === 'Village Head') {
                role.role = 'Sarpanch Devi';
                changed = true;
              }
            }
            if (changed) updateTheme.run(JSON.stringify(roles), row.id);
          } catch {
            // Leave malformed custom theme JSON untouched.
          }
        }
      }
      if (hasTable('room_seats')) {
        db.prepare("UPDATE room_seats SET role_title = 'Sarpanch Devi' WHERE role_name = 'Sarpanch Devi' AND role_title = 'Village Head'").run();
      }
      if (hasTable('room_messages')) {
        db.prepare("UPDATE room_messages SET role_name_snapshot = 'Sarpanch Devi' WHERE sender_type = 'ai_npc' AND role_name_snapshot = 'Village Head'").run();
      }
    }
  },
  {
    version: 14,
    name: 'profile-gender-and-role-gender',
    up: (db) => {
      const hasTable = (name) => Boolean(
        db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
      );
      const columnsOf = (table) => new Set(
        hasTable(table) ? db.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name) : []
      );
      const addColumn = (table, columns, name, definition) => {
        if (columns.has(name)) return;
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
        columns.add(name);
      };

      if (hasTable('users')) {
        addColumn('users', columnsOf('users'), 'gender', "TEXT NOT NULL DEFAULT ''");
      }
      if (hasTable('room_seats')) {
        addColumn('room_seats', columnsOf('room_seats'), 'role_gender', "TEXT NOT NULL DEFAULT 'any'");
      }
    }
  },
  {
    version: 19,
    name: 'story-choice-chat-mode-and-side-chat',
    up: (db) => {
      const hasTable = (name) => Boolean(
        db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
      );
      const columnsOf = (table) => new Set(
        hasTable(table) ? db.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name) : []
      );
      const addColumn = (table, columns, name, definition) => {
        if (columns.has(name)) return;
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
        columns.add(name);
      };

      if (hasTable('rooms')) {
        const columns = columnsOf('rooms');
        // Which story under this title is being played, and the plot text the AI
        // Characters must follow for the whole episode.
        addColumn('rooms', columns, 'story_key', "TEXT NOT NULL DEFAULT 'main'");
        addColumn('rooms', columns, 'story_title', "TEXT NOT NULL DEFAULT ''");
        addColumn('rooms', columns, 'story_premise', "TEXT NOT NULL DEFAULT ''");
        // 'story' or 'intimate'. Chosen by the Master before the story starts.
        addColumn('rooms', columns, 'chat_mode', "TEXT NOT NULL DEFAULT 'story'");
        // Story/mode stay switchable until the first cast message is sent.
        addColumn('rooms', columns, 'story_locked', 'INTEGER NOT NULL DEFAULT 0');

        if (hasTable('themes')) {
          db.prepare(`
            UPDATE rooms SET story_title = COALESCE((SELECT title FROM themes WHERE themes.id = rooms.theme_id), '')
            WHERE story_title = ''
          `).run();
          db.prepare(`
            UPDATE rooms SET story_premise = COALESCE((SELECT description FROM themes WHERE themes.id = rooms.theme_id), '')
            WHERE story_premise = ''
          `).run();
        }
        db.prepare("UPDATE rooms SET story_locked = 1 WHERE status != 'live'").run();
        db.exec('CREATE INDEX IF NOT EXISTS idx_rooms_story ON rooms(theme_id, story_key)');
      }

      // Side chat: private off-story threads inside one live room. One-to-one is
      // just a thread with two members; "add more" adds members to the same row.
      db.exec(`
        CREATE TABLE IF NOT EXISTS room_side_threads (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
          created_by_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          title TEXT NOT NULL DEFAULT '',
          is_group INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS room_side_thread_members (
          thread_id INTEGER NOT NULL REFERENCES room_side_threads(id) ON DELETE CASCADE,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          last_read_message_id INTEGER NOT NULL DEFAULT 0,
          added_at TEXT NOT NULL DEFAULT (datetime('now')),
          PRIMARY KEY (thread_id, user_id)
        );

        CREATE TABLE IF NOT EXISTS room_side_messages (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          thread_id INTEGER NOT NULL REFERENCES room_side_threads(id) ON DELETE CASCADE,
          sender_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          body TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_room_side_threads_room ON room_side_threads(room_id);
        CREATE INDEX IF NOT EXISTS idx_room_side_members_user ON room_side_thread_members(user_id);
        CREATE INDEX IF NOT EXISTS idx_room_side_messages_thread ON room_side_messages(thread_id, id);
      `);
    }
  },
  {
    version: 24,
    name: 'equal-character-seats',
    up: (db) => {
      const hasTable = (name) => Boolean(
        db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
      );
      if (!hasTable('rooms') || !hasTable('room_seats') || !hasTable('themes')) return;
      const MYSTERY_GUEST_AVATAR = '/generated/characters/mystery-guest.jpg?v=1';

      // A wildcard guest added to a five-name custom story has no portrait of
      // its own. The shipped portrait gives it a face in every cast list.
      const updateTheme = db.prepare('UPDATE themes SET roles_json = ? WHERE id = ?');
      for (const row of db.prepare('SELECT id, roles_json FROM themes').all()) {
        let roles;
        try { roles = JSON.parse(row.roles_json || '[]'); } catch { continue; }
        if (!Array.isArray(roles)) continue;
        let changed = false;
        const next = roles.map((role) => {
          if (!role || typeof role !== 'object') return role;
          if (String(role.name || '') !== 'Mystery Guest') return role;
          const avatar = String(role.avatar || '');
          if (avatar && !avatar.startsWith('/generated/themes/')) return role;
          changed = true;
          return { ...role, avatar: MYSTERY_GUEST_AVATAR };
        });
        if (changed) updateTheme.run(JSON.stringify(next), row.id);
      }

      const seatRows = db.prepare('SELECT * FROM room_seats WHERE room_id = ? ORDER BY seat_number ASC');
      const insertSeat = db.prepare(`
        INSERT INTO room_seats (room_id, seat_number, role_name, role_title, role_avatar, role_gender, occupant_type, character_name_snapshot, character_avatar_snapshot)
        VALUES (?, ?, ?, ?, ?, 'any', 'empty', '', '')
      `);
      const updateSeat = db.prepare('UPDATE room_seats SET role_name = ?, role_title = ?, role_avatar = ?, character_name_snapshot = ?, character_avatar_snapshot = ? WHERE id = ?');
      const renameSeat = db.prepare('UPDATE room_seats SET role_name = ?, role_title = ? WHERE id = ?');
      const updateMsgRole = db.prepare("UPDATE room_messages SET role_name_snapshot = ? WHERE room_id = ? AND role_name_snapshot = 'Story Master'");
      const updateMsgHost = db.prepare(`
        UPDATE room_messages SET character_name_snapshot = ?
        WHERE room_id = ? AND sender_type = 'master'
          AND (character_name_snapshot = 'Story Master' OR character_name_snapshot LIKE '%(Story Host)%' OR character_name_snapshot LIKE '%(Director)%')
      `);
      const hostMsgRole = db.prepare("UPDATE room_messages SET role_name_snapshot = 'Host' WHERE room_id = ? AND role_name_snapshot = 'Story Master'");

      // A talk room is hosted, never narrated: its top seat reads "Host".
      for (const seat of db.prepare(`
        SELECT s.id, s.room_id FROM room_seats s
        JOIN rooms r ON r.id = s.room_id
        WHERE r.primary_genre = 'discussion' AND s.seat_number = 1
          AND (s.role_name = 'Story Master' OR s.role_title = 'Story Master')
      `).all()) {
        renameSeat.run('Host', 'Host', seat.id);
        hostMsgRole.run(seat.room_id);
      }

      // Rooms started under the old narrator model still show a "Story Master"
      // seat. That seat becomes the story character its owner now plays, and a
      // room with five seats gains the sixth character.
      // Migration 11 adds rooms.capacity. A restored or partial database can
      // reach this point without that column, and startup must not fail then;
      // fall back to the six-seat default.
      const hasCapacityColumn = db.prepare('PRAGMA table_info(rooms)').all()
        .some((column) => column.name === 'capacity');
      const rooms = db.prepare(`
        SELECT r.id, ${hasCapacityColumn ? 'r.capacity' : '6 AS capacity'}, t.roles_json FROM rooms r
        JOIN themes t ON t.id = r.theme_id
        WHERE COALESCE(r.primary_genre, 'roleplay') = 'roleplay'
      `).all();

      for (const room of rooms) {
        let roles;
        try { roles = JSON.parse(room.roles_json || '[]'); } catch { continue; }
        if (!Array.isArray(roles) || roles.length < 6) continue;
        let seats = seatRows.all(room.id);
        if (!seats.length) continue;

        // An old seat may store the role label ("Charming Driver") where the
        // character's own name belongs. The story cast supplies the name.
        const nameSet = new Set(roles.map((role) => String(role.name || '').toLowerCase()));
        for (const seat of seats) {
          const roleName = String(seat.role_name || '');
          if (nameSet.has(roleName.toLowerCase())) continue;
          const match = roles.find((role) => String(role.role || '').toLowerCase() === roleName.toLowerCase());
          if (!match || nameSet.has(String(match.name || '').toLowerCase())) continue;
          renameSeat.run(match.name, match.role || match.name, seat.id);
          nameSet.add(String(match.name).toLowerCase());
          seat.role_name = match.name;
          seat.role_title = match.role || match.name;
        }

        const used = new Set(
          seats.filter((seat) => Number(seat.seat_number) !== 1)
            .map((seat) => String(seat.role_name || '').toLowerCase())
        );
        const spareRole = () => roles.find((role) => role && !used.has(String(role.name || '').toLowerCase()));

        const hostSeat = seats.find((seat) => Number(seat.seat_number) === 1);
        if (hostSeat) used.add(String(hostSeat.role_name || '').toLowerCase());
        if (hostSeat && (hostSeat.role_name === 'Story Master' || hostSeat.role_title === 'Story Master')) {
          const hostRole = spareRole();
          if (hostRole) {
            const oldName = String(hostSeat.character_name_snapshot || '').trim();
            const keepOldName = oldName && oldName !== 'Story Master' && !/host|director|narrator/i.test(oldName);
            const hostName = keepOldName ? oldName : hostRole.name;
            updateSeat.run(
              hostRole.name,
              hostRole.role || hostRole.name,
              hostRole.avatar || hostSeat.role_avatar,
              hostName,
              hostSeat.character_avatar_snapshot || hostRole.avatar || '',
              hostSeat.id
            );
            used.add(String(hostRole.name).toLowerCase());
            updateMsgRole.run(hostRole.role || hostRole.name, room.id);
            updateMsgHost.run(hostName, room.id);
          }
        }

        const capacity = Math.min(6, Math.max(2, Number(room.capacity || 6)));
        for (let seatNumber = 1; seatNumber <= capacity; seatNumber += 1) {
          if (seats.some((seat) => Number(seat.seat_number) === seatNumber)) continue;
          const role = spareRole();
          if (!role) break;
          insertSeat.run(room.id, seatNumber, role.name, role.role || role.name, role.avatar || '');
          used.add(String(role.name).toLowerCase());
        }
      }
    }
  },
  {
    version: 20,
    name: 'room-ai-cast-switch',
    up: (db) => {
      // Master's single switch for the AI cast: on by default, and also
      // toggled from inside the room while the episode runs.
      const columns = new Set(db.prepare('PRAGMA table_info(rooms)').all().map((column) => column.name));
      if (!columns.has('ai_cast_enabled')) {
        db.exec('ALTER TABLE rooms ADD COLUMN ai_cast_enabled INTEGER NOT NULL DEFAULT 1');
      }
    }
  },
  {
    version: 23,
    name: 'six-character-art-and-custom-casts',
    up: (db) => {
      const hasTable = (name) => Boolean(
        db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
      );
      if (hasTable('themes') && hasTable('theme_assets')) {
        const themeCount = db.prepare('SELECT COUNT(*) AS count FROM themes').get().count;
        // Refresh curated casts so the sixth character points at its own portrait.
        if (themeCount > 0) applyCatalogue(db);
      }
      if (!hasTable('themes')) return;
      // Custom stories written with five names gain a wildcard guest, so their
      // rooms seat six characters like every curated story.
      const update = db.prepare('UPDATE themes SET roles_json = ? WHERE id = ?');
      const rows = db.prepare("SELECT id, slug, roles_json FROM themes WHERE is_system = 0 AND primary_genre = 'roleplay'").all();
      for (const row of rows) {
        let roles;
        try { roles = JSON.parse(row.roles_json || '[]'); } catch { continue; }
        if (!Array.isArray(roles) || roles.length !== 5) continue;
        roles.push({
          name: 'Mystery Guest',
          role: 'Wildcard Guest',
          description: 'Arrives with no invitation and knows the story better than the room does.',
          avatar: `/generated/themes/${row.slug}/mystery-guest.jpg?v=1`
        });
        update.run(JSON.stringify(roles), row.id);
      }
    }
  },
  {
    version: 22,
    name: 'six-character-story-casts',
    up: (db) => {
      // Every curated story grows a sixth character. Re-applying the catalogue
      // rewrites each theme's cast, so an existing database matches the code.
      const hasTable = (name) => Boolean(
        db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
      );
      if (!hasTable('themes') || !hasTable('theme_assets')) return;
      // A fresh database is seeded by seedInitialData, which runs after the
      // migrations. Only an install that already has themes is refreshed here.
      const themeCount = db.prepare('SELECT COUNT(*) AS count FROM themes').get().count;
      if (themeCount > 0) applyCatalogue(db);
    }
  },
  {
    version: 21,
    name: 'usage-tracking',
    up: (db) => {
      // Admin traffic/usage analytics: visit heartbeats and measured AI time.
      db.exec(`
        CREATE TABLE IF NOT EXISTS visitor_sessions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          visitor_key TEXT NOT NULL,
          user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          ip_hash TEXT,
          started_at TEXT NOT NULL,
          last_seen_at TEXT NOT NULL,
          seconds INTEGER NOT NULL DEFAULT 0,
          page_views INTEGER NOT NULL DEFAULT 0,
          last_path TEXT,
          user_agent TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_visitor_sessions_seen ON visitor_sessions(last_seen_at);
        CREATE INDEX IF NOT EXISTS idx_visitor_sessions_user ON visitor_sessions(user_id);
        CREATE INDEX IF NOT EXISTS idx_visitor_sessions_key ON visitor_sessions(visitor_key);

        CREATE TABLE IF NOT EXISTS ai_usage (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          room_id INTEGER,
          kind TEXT NOT NULL DEFAULT 'npc',
          duration_ms INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_ai_usage_created ON ai_usage(created_at);
        CREATE INDEX IF NOT EXISTS idx_ai_usage_user ON ai_usage(user_id);
      `);
    }
  },
  {
    version: 25,
    name: 'auto-pilot-seats',
    up: (db) => {
      const hasTable = (name) => Boolean(
        db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
      );
      const columnsOf = (table) => new Set(
        hasTable(table) ? db.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name) : []
      );
      if (hasTable('room_seats') && !columnsOf('room_seats').has('auto_pilot')) {
        db.exec('ALTER TABLE room_seats ADD COLUMN auto_pilot INTEGER NOT NULL DEFAULT 0');
      }
      if (hasTable('room_messages') && !columnsOf('room_messages').has('is_auto_pilot')) {
        db.exec('ALTER TABLE room_messages ADD COLUMN is_auto_pilot INTEGER NOT NULL DEFAULT 0');
      }
    }
  },
  {
    version: 27,
    name: 'email-password-login',
    up: (db) => {
      // The email code proves the address once; the member then signs in with a
      // password. Only the scrypt hash is kept, never the password itself.
      const columns = new Set(
        db.prepare('PRAGMA table_info(users)').all().map((column) => column.name)
      );
      if (!columns.has('password_hash')) {
        db.exec('ALTER TABLE users ADD COLUMN password_hash TEXT DEFAULT NULL');
      }
      if (!columns.has('password_updated_at')) {
        db.exec('ALTER TABLE users ADD COLUMN password_updated_at TEXT DEFAULT NULL');
      }
    }
  },
  {
    version: 28,
    name: 'login-events',
    up: (db) => {
      // Who signed in, with which method and when. Written by loginEvents.js.
      db.exec(`
        CREATE TABLE IF NOT EXISTS login_events (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          email TEXT NOT NULL DEFAULT '',
          method TEXT NOT NULL DEFAULT 'unknown',
          ip_hash TEXT NOT NULL DEFAULT '',
          user_agent TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_login_events_user
          ON login_events(user_id, created_at);
        CREATE INDEX IF NOT EXISTS idx_login_events_created
          ON login_events(created_at);
      `);
      // Older sign-ins only survive in the audit log. Copy the successful ones
      // so the new report is not empty on the first day.
      try {
        db.exec(`
          INSERT INTO login_events (user_id, email, method, created_at)
          SELECT a.actor_user_id,
                 COALESCE(u.email, ''),
                 a.action,
                 a.created_at
          FROM security_audit_logs a
          LEFT JOIN users u ON u.id = a.actor_user_id
          WHERE a.actor_user_id IS NOT NULL
            AND a.action LIKE '%login%'
            AND a.action NOT LIKE '%failed%'
            AND NOT EXISTS (
              SELECT 1 FROM login_events e
              WHERE e.user_id = a.actor_user_id AND e.created_at = a.created_at
            )
        `);
      } catch {
        // An empty table is fine; the report falls back to visitor activity.
      }
    }
  },
  {
    version: 26,
    name: 'role-gender-name-correction',
    up: (db) => {
      const hasTable = (name) => Boolean(
        db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
      );
      if (!hasTable('room_seats')) return;
      const updateSeat = db.prepare('UPDATE room_seats SET character_name_snapshot = ? WHERE id = ?');
      const updateMessages = hasTable('room_messages')
        ? db.prepare("UPDATE room_messages SET character_name_snapshot = ? WHERE room_id = ? AND sender_user_id = ? AND sender_type IN ('master','participant')")
        : null;
      const seats = db.prepare(`
        SELECT id, room_id, user_id, role_name, role_title, role_gender, character_name_snapshot
        FROM room_seats
        WHERE role_gender IN ('male', 'female')
      `).all();
      for (const seat of seats) {
        const titleFits = seat.role_title
          && seat.role_title !== seat.role_name
          && roleGenderFromText(seat.role_title) === seat.role_gender;
        const fallback = titleFits ? seat.role_title : seat.role_name;
        const fixed = correctNameForRole(seat.character_name_snapshot, seat.role_gender, fallback);
        if (!fixed || fixed === seat.character_name_snapshot) continue;
        updateSeat.run(fixed, seat.id);
        if (updateMessages && seat.user_id) updateMessages.run(fixed, seat.room_id, seat.user_id);
      }
    }
  },
  {
    version: 29,
    name: 'room-chat-mood',
    up: (db) => {
      // The mood of the live chat: normal, horror, romantic, nasty, serious,
      // quarrel, religious or poetic. The Master or a seated player can change
      // it at any time, so it is separate from the fixed story chat mode.
      const columns = db.prepare('PRAGMA table_info(rooms)').all();
      const addColumn = (table, cols, name, definition) => {
        if (cols.some((column) => column.name === name)) return;
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
      };
      addColumn('rooms', columns, 'chat_mood', "TEXT NOT NULL DEFAULT 'normal'");
    }
  },
  {
    version: 30,
    name: 'hindi-word-dictionary',
    up: (db) => {
      // The first dictionary only listed Latin-script words, so Hindi messages
      // went out unmasked. Add the Devanagari terms once for existing rooms.
      const words = [
        'सेक्स', 'पोर्न', 'न्यूड', 'नूड्स', 'पेनिस', 'वेजाइना', 'बूब्स', 'निप्पल्स',
        'चूत', 'लंड', 'लोडा', 'गांड', 'गांडू', 'चूची', 'चूचियां', 'चोद', 'चुदाई',
        'रंडी', 'भोसड़ी', 'भोसड़', 'मादरचोद', 'बहनचोद'
      ];
      const insert = db.prepare("INSERT OR IGNORE INTO word_dictionary (word, language, enabled, updated_by_user_id) VALUES (?, 'hi', 1, NULL)");
      for (const word of words) insert.run(word);
    }
  },
  {
    version: 31,
    name: 'multilingual-word-dictionary',
    up: (db) => {
      // Explicit words for every language the app offers: English extra terms,
      // Hinglish and Hindi extras, Bengali, Tamil, Urdu, Arabic, Spanish,
      // French, German, Indonesian, Japanese, Korean and Portuguese (Brazil).
      // The language column only allows en/hi/hinglish, so other languages use 'en'.
      const words = [
        'fuck', 'fucking', 'fucked', 'motherfucker', 'shit', 'bitch', 'bitches',
        'slut', 'sluts', 'whore', 'whores', 'asshole', 'bastard', 'dildo', 'orgasm',
        'masturbate', 'masturbation', 'horny', 'erection', 'cum', 'sperm',
        'chutiya', 'chutiye', 'chutya', 'madarchod', 'behenchod', 'bhenchod',
        'bhosdi', 'bhosdike', 'bhosdika', 'bhosada', 'gandu', 'gaandu', 'lauda',
        'lawda', 'lavda', 'chud', 'chodo', 'chodna', 'chuchiyan',
        'चूतिया', 'चूतिये', 'लौड़ा', 'लवड़ा', 'लंडू', 'चोदना', 'चोदू', 'भोसड़ीके',
        'भोसड़ीका', 'भड़वा', 'कुतिया', 'छिनाल', 'रंड',
        'সেক্স', 'পর্ন', 'লেংটা', 'চোদ', 'চোদা', 'চুদ', 'চুদা', 'ভোদা', 'গুদ',
        'রান্ডি', 'খানকি', 'মাদারচোদ', 'মাগী',
        'செக்ஸ்', 'போர்ன்', 'கூதி', 'சுன்னி', 'ஓத்தா', 'புண்டை', 'நிர்வாணம்', 'லவடா',
        'سیکس', 'پورن', 'عریاں', 'لنڈ', 'لوڈا', 'چوت', 'گانڈ', 'چدائی', 'رنڈی',
        'بھوسڑی', 'مادرچود', 'بہنچود',
        'سكس', 'اباحية', 'إباحية', 'عاري', 'عارية', 'زب', 'زبر', 'كس', 'نيك',
        'شرموط', 'شرموطة', 'قحبة', 'خول', 'متناك', 'منيوك',
        'sexo', 'porno', 'desnudo', 'desnuda', 'desnudos', 'pene', 'vagina', 'coño',
        'polla', 'verga', 'pija', 'tetas', 'follar', 'joder', 'puta', 'puto', 'mierda',
        'cabrón', 'mamada', 'orgasmo', 'eyacular',
        'sexe', 'pénis', 'vagin', 'chatte', 'couilles', 'seins', 'niquer', 'putain',
        'pute', 'salope', 'merde', 'branler', 'orgasme',
        'nackt', 'titten', 'arsch', 'fotze', 'schwanz', 'ficken', 'fick', 'hurensohn',
        'hure', 'nutte', 'scheiße', 'scheisse', 'wichser', 'wichsen', 'orgasmus',
        'seks', 'bokep', 'telanjang', 'kontol', 'memek', 'ngentot', 'entot', 'ngewe',
        'pepek', 'titit', 'lonte', 'puki', 'colmek', 'putang', 'bangsat',
        'セックス', 'エロ', 'ポルノ', 'ヌード', 'ちんこ', 'ちんぽ', 'ちんぽこ', 'まんこ',
        'おっぱい', 'アナル', '性交', '変態', 'フェラ', 'オナニー', '中出し',
        '섹스', '야동', '포르노', '알몸', '좆', '씨발', '시발', '개새끼', '창녀',
        '변태', '자위', '오르가즘',
        'pornô', 'pelado', 'pelada', 'nudes', 'pênis', 'caralho', 'porra', 'buceta',
        'boceta', 'tesão', 'transar', 'bosta', 'foder', 'fodido', 'cacete', 'piroca',
        'xoxota', 'siririca', 'punheta'
      ];
      const insert = db.prepare("INSERT OR IGNORE INTO word_dictionary (word, language, enabled, updated_by_user_id) VALUES (?, 'en', 1, NULL)");
      for (const word of words) insert.run(word);
    }
  },
  {
    version: 32,
    name: 'chat-attachments-and-side-polls',
    // Chat images and voice notes need an audio media type, and side chats get
    // image, voice and poll messages. The media_items CHECK constraint cannot be
    // changed in place, so this migration owns its own transaction and rebuild.
    standalone: true,
    up: (db) => {
      db.exec('PRAGMA foreign_keys = OFF');
      db.exec('BEGIN IMMEDIATE');
      try {
        const mediaSql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'media_items'").get()?.sql || '';
        if (mediaSql && !mediaSql.includes("'audio'")) {
          db.exec(`
            CREATE TABLE media_items_rebuild (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
              uploader_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
              media_type TEXT NOT NULL CHECK(media_type IN ('image','video','audio')),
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
            INSERT INTO media_items_rebuild (
              id, room_id, uploader_user_id, media_type, original_filename, mime_type,
              size_bytes, temp_filename, approved_filename, moderation_status,
              moderation_notes, created_at, reviewed_at
            )
            SELECT id, room_id, uploader_user_id, media_type, original_filename, mime_type,
              size_bytes, temp_filename, approved_filename, moderation_status,
              moderation_notes, created_at, reviewed_at
            FROM media_items;
            DROP TABLE media_items;
            ALTER TABLE media_items_rebuild RENAME TO media_items;
          `);
        }

        const sideColumns = new Set(
          db.prepare('PRAGMA table_info(room_side_messages)').all().map((col) => col.name)
        );
        if (!sideColumns.has('media_id')) {
          db.exec('ALTER TABLE room_side_messages ADD COLUMN media_id INTEGER');
        }
        if (!sideColumns.has('poll_id')) {
          db.exec('ALTER TABLE room_side_messages ADD COLUMN poll_id INTEGER');
        }

        db.exec(`
          CREATE TABLE IF NOT EXISTS room_side_polls (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            thread_id INTEGER NOT NULL REFERENCES room_side_threads(id) ON DELETE CASCADE,
            created_by_user_id INTEGER NOT NULL REFERENCES users(id),
            question TEXT NOT NULL,
            options_json TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
          );
          CREATE TABLE IF NOT EXISTS room_side_poll_votes (
            poll_id INTEGER NOT NULL REFERENCES room_side_polls(id) ON DELETE CASCADE,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            option_index INTEGER NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            PRIMARY KEY (poll_id, user_id)
          );
        `);

        const violations = db.prepare('PRAGMA foreign_key_check').all();
        if (violations.length) {
          throw new Error(`chat attachments migration would orphan ${violations.length} row(s)`);
        }
        db.exec('COMMIT');
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // The migration is atomic; a failed rollback is already fatal.
        }
        throw err;
      } finally {
        db.exec('PRAGMA foreign_keys = ON');
      }
    }
  },
  {
    version: 33,
    name: 'seat-reply-control',
    up: (db) => {
      // The Master can switch any character's replies on or off, AI or human.
      const columns = new Set(db.prepare('PRAGMA table_info(room_seats)').all().map((col) => col.name));
      if (!columns.has('reply_enabled')) {
        db.exec('ALTER TABLE room_seats ADD COLUMN reply_enabled INTEGER NOT NULL DEFAULT 1');
      }
    }
  },
  {
    version: 34,
    name: 'wallets-and-payouts',
    up: (db) => {
      // Every user has a rupee wallet: add money, pay a Master, receive
      // earnings. A Master payout request is made automatically at ₹100.
      db.exec(`
        CREATE TABLE IF NOT EXISTS wallets (
          user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          balance_inr REAL NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE TABLE IF NOT EXISTS wallet_transactions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          kind TEXT NOT NULL CHECK(kind IN ('topup','payment','earning','payout')),
          amount_inr REAL NOT NULL,
          balance_after_inr REAL NOT NULL,
          status TEXT NOT NULL DEFAULT 'completed',
          note TEXT DEFAULT '',
          ref TEXT DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_wallet_transactions_user
          ON wallet_transactions(user_id, id);
        CREATE TABLE IF NOT EXISTS payout_requests (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          master_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          amount_inr REAL NOT NULL,
          status TEXT NOT NULL DEFAULT 'requested' CHECK(status IN ('requested','paid','rejected')),
          note TEXT DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          paid_at TEXT
        );
      `);
    }
  },
  {
    version: 35,
    name: 'cast-join-approval-and-clean-persona-names',
    up: (db) => {
      // A player who wants to enter the story as a character asks the Master
      // first. The request waits here until the Master allows or denies it.
      db.exec(`
        CREATE TABLE IF NOT EXISTS room_cast_requests (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          seat_number INTEGER NOT NULL,
          character_id INTEGER REFERENCES characters(id) ON DELETE SET NULL,
          character_name TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','denied','cancelled')),
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          decided_at TEXT
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_room_cast_requests_pending_user
          ON room_cast_requests(room_id, user_id) WHERE status = 'pending';
        CREATE UNIQUE INDEX IF NOT EXISTS idx_room_cast_requests_pending_seat
          ON room_cast_requests(room_id, seat_number) WHERE status = 'pending';
      `);
      // Old auto-created Character Passports carried a "(Persona 1)" suffix.
      // The story names a player from the seat's own pre-decided character.
      db.prepare(`
        UPDATE characters
        SET name = TRIM(SUBSTR(name, 1, INSTR(name, ' (Persona ') - 1))
        WHERE name LIKE '% (Persona %)' AND INSTR(name, ' (Persona ') > 1
      `).run();
    }
  },
  {
    version: 36,
    name: 'side-chat-ai-characters',
    up: (db) => {
      // Side chat can include AI characters from the room cast. An AI message
      // has no user account, so the sender user id can be NULL and the AI seat
      // number says which character wrote it.
      db.exec(`
        CREATE TABLE IF NOT EXISTS room_side_thread_seats (
          thread_id INTEGER NOT NULL REFERENCES room_side_threads(id) ON DELETE CASCADE,
          seat_number INTEGER NOT NULL,
          added_at TEXT NOT NULL DEFAULT (datetime('now')),
          PRIMARY KEY (thread_id, seat_number)
        );
        CREATE TABLE IF NOT EXISTS room_side_messages_next (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          thread_id INTEGER NOT NULL REFERENCES room_side_threads(id) ON DELETE CASCADE,
          sender_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
          sender_seat_number INTEGER,
          body TEXT NOT NULL,
          media_id INTEGER,
          poll_id INTEGER,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO room_side_messages_next (id, thread_id, sender_user_id, body, media_id, poll_id, created_at)
          SELECT id, thread_id, sender_user_id, body, media_id, poll_id, created_at FROM room_side_messages;
        DROP TABLE room_side_messages;
        ALTER TABLE room_side_messages_next RENAME TO room_side_messages;
      `);
    }
  },
  {
    version: 37,
    name: 'always-on-room-and-admin-multi-live',
    up: (db) => {
      // One room stays live forever (the Open Lounge). The owner admin can
      // also run or join several live rooms at once, so the database-level
      // one-live-room-per-master index is removed; the API still enforces it
      // for every non-admin Master.
      const columns = new Set(db.prepare('PRAGMA table_info(rooms)').all().map((col) => col.name));
      if (!columns.has('is_always_on')) {
        db.exec('ALTER TABLE rooms ADD COLUMN is_always_on INTEGER NOT NULL DEFAULT 0');
      }
      db.exec('DROP INDEX IF EXISTS idx_rooms_one_live_per_master');
    }
  },
  {
    version: 38,
    name: 'room-spectators-enabled',
    up: (db) => {
      // Masters can switch spectators fully off for a room. Default stays on.
      const columns = new Set(db.prepare('PRAGMA table_info(rooms)').all().map((col) => col.name));
      if (!columns.has('spectators_enabled')) {
        db.exec('ALTER TABLE rooms ADD COLUMN spectators_enabled INTEGER NOT NULL DEFAULT 1');
      }
    }
  },
  {
    version: 39,
    name: 'trial-wallet',
    up: (db) => {
      // Virtual trial balance. Separate tables from the real wallet, payments
      // and creator ledger, so real money can be added later without migration.
      db.exec(`
        CREATE TABLE IF NOT EXISTS trial_wallets (
          user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          balance_inr REAL NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE TABLE IF NOT EXISTS trial_transactions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          kind TEXT NOT NULL CHECK(kind IN ('grant','spend','earning')),
          amount_inr REAL NOT NULL,
          balance_after_inr REAL NOT NULL DEFAULT 0,
          note TEXT NOT NULL DEFAULT '',
          ref TEXT NOT NULL DEFAULT '',
          counterparty_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_trial_transactions_user
          ON trial_transactions(user_id, id);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_trial_tx_one_grant
          ON trial_transactions(user_id) WHERE kind = 'grant';
        CREATE UNIQUE INDEX IF NOT EXISTS idx_trial_tx_ref
          ON trial_transactions(user_id, kind, ref) WHERE ref <> '';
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
    if (migration.standalone) {
      // A standalone migration manages its own transaction and PRAGMA state
      // (table rebuilds need foreign keys off outside a transaction).
      migration.up(db);
      db.prepare('INSERT OR REPLACE INTO schema_migrations (version, name) VALUES (?, ?)')
        .run(migration.version, migration.name);
      appliedCount += 1;
      continue;
    }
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
