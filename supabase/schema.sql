-- Roleplay Worlds — PostgreSQL / Supabase Migration Schema
-- Mirrors server/src/db.js for production deployment on Supabase Postgres

CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  phone TEXT UNIQUE NOT NULL,
  username TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  viewer_code TEXT UNIQUE NOT NULL,
  avatar_url TEXT NOT NULL,
  bio TEXT DEFAULT '',
  role TEXT NOT NULL DEFAULT 'participant' CHECK(role IN ('participant','master','admin')),
  dob_declared TEXT DEFAULT '',
  guidelines_accepted BOOLEAN NOT NULL DEFAULT FALSE,
  account_status TEXT NOT NULL DEFAULT 'active' CHECK(account_status IN ('active','muted','suspended','banned')),
  payout_kyc_status TEXT NOT NULL DEFAULT 'not_started' CHECK(payout_kyc_status IN ('not_started','pending','approved','rejected')),
  payout_bank_last4 TEXT DEFAULT '',
  payout_pan_masked TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS characters (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  avatar_url TEXT NOT NULL,
  bio TEXT DEFAULT '',
  personality TEXT DEFAULT '',
  badges_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  episodes_played INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS themes (
  id BIGSERIAL PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  backdrop_gradient TEXT NOT NULL,
  ambient_label TEXT NOT NULL,
  roles_json JSONB NOT NULL,
  opening_prompt TEXT NOT NULL,
  polls_json JSONB NOT NULL,
  created_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  is_curated BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS rooms (
  id BIGSERIAL PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  master_user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  theme_id BIGINT NOT NULL REFERENCES themes(id),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL CHECK(duration_minutes IN (20,30,40)),
  extension_minutes INTEGER NOT NULL DEFAULT 0,
  extension_used BOOLEAN NOT NULL DEFAULT FALSE,
  cast_price_inr INTEGER NOT NULL DEFAULT 49,
  spectator_price_inr INTEGER NOT NULL DEFAULT 19,
  spectator_access TEXT NOT NULL DEFAULT 'open_preview' CHECK(spectator_access IN ('open_preview','approval_only')),
  active_scene_mood TEXT NOT NULL DEFAULT 'Opening Scene',
  status TEXT NOT NULL DEFAULT 'live' CHECK(status IN ('live','ended','closed_by_admin')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ends_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ,
  recap_summary TEXT DEFAULT '',
  cliffhanger_text TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS room_seats (
  id BIGSERIAL PRIMARY KEY,
  room_id BIGINT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  seat_number INTEGER NOT NULL CHECK(seat_number BETWEEN 1 AND 6),
  role_name TEXT NOT NULL,
  role_avatar TEXT NOT NULL,
  occupant_type TEXT NOT NULL DEFAULT 'empty' CHECK(occupant_type IN ('empty','master','participant','ai_npc')),
  user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  character_id BIGINT REFERENCES characters(id) ON DELETE SET NULL,
  character_name_snapshot TEXT DEFAULT '',
  character_avatar_snapshot TEXT DEFAULT '',
  is_muted BOOLEAN NOT NULL DEFAULT FALSE,
  joined_at TIMESTAMPTZ,
  UNIQUE(room_id, seat_number),
  UNIQUE(room_id, role_name)
);

CREATE TABLE IF NOT EXISTS room_spectators (
  id BIGSERIAL PRIMARY KEY,
  room_id BIGINT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'preview' CHECK(status IN ('pending_approval','preview','paid','kicked')),
  preview_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paid_at TIMESTAMPTZ,
  UNIQUE(room_id, user_id)
);

CREATE TABLE IF NOT EXISTS room_messages (
  id BIGSERIAL PRIMARY KEY,
  room_id BIGINT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  sender_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  sender_character_id BIGINT REFERENCES characters(id) ON DELETE SET NULL,
  sender_type TEXT NOT NULL CHECK(sender_type IN ('master','participant','ai_npc','system')),
  character_name_snapshot TEXT NOT NULL,
  character_avatar_snapshot TEXT NOT NULL,
  role_name_snapshot TEXT NOT NULL,
  masked_content TEXT NOT NULL,
  original_content TEXT NOT NULL,
  mask_hit_count INTEGER NOT NULL DEFAULT 0,
  media_id BIGINT,
  is_hidden BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS media_items (
  id BIGSERIAL PRIMARY KEY,
  room_id BIGINT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  uploader_user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  media_type TEXT NOT NULL CHECK(media_type IN ('image','video')),
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  temp_filename TEXT NOT NULL,
  approved_filename TEXT DEFAULT '',
  moderation_status TEXT NOT NULL DEFAULT 'pending_review' CHECK(moderation_status IN ('pending_review','approved','rejected','hidden_by_report')),
  moderation_notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS payments (
  id BIGSERIAL PRIMARY KEY,
  order_ref TEXT UNIQUE NOT NULL,
  user_id BIGINT NOT NULL REFERENCES users(id),
  room_id BIGINT NOT NULL REFERENCES rooms(id),
  master_user_id BIGINT NOT NULL REFERENCES users(id),
  purchase_type TEXT NOT NULL CHECK(purchase_type IN ('cast_seat','spectator_pass')),
  seat_number INTEGER,
  character_id BIGINT,
  gross_inr NUMERIC(10,2) NOT NULL,
  gst_inr NUMERIC(10,2) NOT NULL,
  pg_fee_inr NUMERIC(10,2) NOT NULL,
  distributable_inr NUMERIC(10,2) NOT NULL,
  master_share_inr NUMERIC(10,2) NOT NULL,
  platform_share_inr NUMERIC(10,2) NOT NULL,
  provider TEXT NOT NULL DEFAULT 'sandbox',
  status TEXT NOT NULL DEFAULT 'paid' CHECK(status IN ('created','paid','refunded','chargeback')),
  disclosure_accepted BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS creator_ledger (
  id BIGSERIAL PRIMARY KEY,
  master_user_id BIGINT NOT NULL REFERENCES users(id),
  payment_id BIGINT REFERENCES payments(id),
  entry_type TEXT NOT NULL CHECK(entry_type IN ('earning','refund_reversal','payout')),
  amount_inr NUMERIC(10,2) NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','available','paid_out','reversed')),
  note TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_blocks (
  id BIGSERIAL PRIMARY KEY,
  blocker_user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(blocker_user_id, blocked_user_id)
);

CREATE TABLE IF NOT EXISTS word_dictionary (
  id BIGSERIAL PRIMARY KEY,
  word TEXT UNIQUE NOT NULL,
  language TEXT NOT NULL DEFAULT 'en' CHECK(language IN ('en','hi','hinglish')),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by_user_id BIGINT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS reports (
  id BIGSERIAL PRIMARY KEY,
  report_number TEXT UNIQUE NOT NULL,
  reporter_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  reported_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  reported_character_id BIGINT REFERENCES characters(id) ON DELETE SET NULL,
  character_name_snapshot TEXT DEFAULT '',
  reported_entity_type TEXT NOT NULL,
  reported_entity_id BIGINT NOT NULL,
  room_id BIGINT REFERENCES rooms(id) ON DELETE SET NULL,
  report_category TEXT NOT NULL,
  description TEXT DEFAULT '',
  priority TEXT NOT NULL DEFAULT 'medium' CHECK(priority IN ('low','medium','high','critical')),
  status TEXT NOT NULL DEFAULT 'received',
  assigned_moderator_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS moderation_audit_logs (
  id BIGSERIAL PRIMARY KEY,
  moderator_id BIGINT NOT NULL REFERENCES users(id),
  report_id BIGINT REFERENCES reports(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  old_value TEXT DEFAULT '',
  new_value TEXT DEFAULT '',
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
