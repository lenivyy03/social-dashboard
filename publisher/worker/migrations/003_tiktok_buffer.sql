-- Migración 003: publicación automática en TikTok mediante Buffer.
-- Ejecutar en bases D1 existentes antes de desplegar el Worker:
--   npx wrangler d1 execute social-dashboard-publisher --remote --file=migrations/003_tiktok_buffer.sql

ALTER TABLE accounts ADD COLUMN tt_provider TEXT;
ALTER TABLE accounts ADD COLUMN tt_channel_id TEXT;
ALTER TABLE accounts ADD COLUMN tt_organization_id TEXT;
ALTER TABLE accounts ADD COLUMN tt_username TEXT;

ALTER TABLE scheduled_posts ADD COLUMN tt_error TEXT;
ALTER TABLE scheduled_posts ADD COLUMN tt_asset_id TEXT;
ALTER TABLE scheduled_posts ADD COLUMN tt_remote_id TEXT;
ALTER TABLE scheduled_posts ADD COLUMN tt_started_at TEXT;
ALTER TABLE scheduled_posts ADD COLUMN tt_submitted_at TEXT;
