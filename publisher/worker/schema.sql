-- Social Dashboard Publisher (Cloudflare D1)
-- Ejecutar con:
--   npx wrangler d1 execute social-dashboard-publisher --remote --file=schema.sql

CREATE TABLE IF NOT EXISTS accounts (
  page_id TEXT PRIMARY KEY,
  page_name TEXT NOT NULL,
  ig_user_id TEXT,
  ig_username TEXT,
  encrypted_token TEXT NOT NULL,
  token_iv TEXT NOT NULL,
  token_type TEXT NOT NULL DEFAULT 'page_long_lived',
  default_auto_publish INTEGER NOT NULL DEFAULT 1,
  tt_provider TEXT,
  tt_channel_id TEXT,
  tt_organization_id TEXT,
  tt_username TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS scheduled_posts (
  id TEXT PRIMARY KEY,
  page_id TEXT NOT NULL,
  platforms TEXT NOT NULL,
  media_type TEXT NOT NULL,
  caption TEXT NOT NULL DEFAULT '',
  media_urls TEXT NOT NULL DEFAULT '[]',
  r2_keys TEXT NOT NULL DEFAULT '[]',
  scheduled_at TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'America/Hermosillo',
  auto_publish INTEGER NOT NULL DEFAULT 1,
  approved INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'scheduled',
  fb_status TEXT NOT NULL DEFAULT 'skipped',
  fb_post_id TEXT,
  fb_error TEXT,
  ig_status TEXT NOT NULL DEFAULT 'skipped',
  ig_container_id TEXT,
  ig_child_ids TEXT,
  ig_media_id TEXT,
  ig_error TEXT,
  tt_status TEXT NOT NULL DEFAULT 'skipped',
  tt_post_url TEXT,
  tt_published_at TEXT,
  tt_error TEXT,
  tt_asset_id TEXT,
  tt_remote_id TEXT,
  tt_started_at TEXT,
  tt_submitted_at TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_attempt_at TEXT,
  published_at TEXT,
  created_by TEXT NOT NULL DEFAULT 'ai',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (page_id) REFERENCES accounts(page_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_scheduled_posts_due
  ON scheduled_posts(status, approved, scheduled_at);

CREATE INDEX IF NOT EXISTS idx_scheduled_posts_page
  ON scheduled_posts(page_id, scheduled_at);
