-- Migración 002: soporte para TikTok semi-automático (entrega asistida) en scheduled_posts.
-- Ejecutar en bases D1 existentes:
--   npx wrangler d1 execute social-dashboard-publisher --remote --file=migrations/002_tiktok_assisted.sql

ALTER TABLE scheduled_posts ADD COLUMN tt_status TEXT NOT NULL DEFAULT 'skipped';
ALTER TABLE scheduled_posts ADD COLUMN tt_post_url TEXT;
ALTER TABLE scheduled_posts ADD COLUMN tt_published_at TEXT;
