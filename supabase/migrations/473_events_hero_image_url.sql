-- ============================================================
-- FFSA Hub — Migration 473: events.hero_image_url (FL-70)
-- ============================================================
-- Adds a nullable https-only hero image URL on public.events
-- so event link-preview cards can lead with a camp / gathering
-- photo instead of only the typographic card and logo_url
-- (logo_url stays the brand mark; 055). Hub UI reads this
-- column for branded Open Graph cards (audit:
-- /workspace/hub-link-previews/audit.md).
--
-- CHECK events_hero_image_url_check (NULL allowed):
--   * char_length <= 2048
--   * scheme is the exact lowercase 'https://' (HTTPS:// and
--     http:// are rejected; the app should lowercase the
--     scheme before write)
--   * at least one host character after 'https://' that is
--     not whitespace, '/', '?' or '#' — so 'https://' with
--     no host is rejected
--   * no whitespace or control characters anywhere
-- javascript:, data:, and http: URLs fail the scheme check.
--
-- No RLS, policy, or grant changes. public.events has no
-- column-level GRANTs on origin/main (privileges are
-- table-level; a new column inherits them). 457 already
-- revoked anon from events; public event pages use the
-- service-role client, which this does not affect.
--
-- Numbered 473. Next free after 472 (472 exists only on
-- local unpushed feat/missio-sunday-feedback-data branches;
-- origin/main is at 471_missio_connect_join_fields). 463–469
-- are reserved for Gideon's renumber. No 473 file on
-- origin/main, any origin branch, or any open PR head
-- (54 open PRs fetched 1 Dec 2026).
--
-- NOT APPLIED. Vercel previews share the production
-- database, so applying this anywhere is Jack's call.
--
-- Rollback: supabase/rollbacks/473_events_hero_image_url.sql
-- Idempotent. Safe to run twice. One transaction. No DO
-- blocks.
--
-- lock_timeout: ADD COLUMN and DROP/ADD CONSTRAINT take
-- ACCESS EXCLUSIVE and would otherwise queue every events
-- read behind a long-running transaction. SET LOCAL is
-- inside the explicit BEGIN/COMMIT so it applies to every
-- ALTER in this file and does not leak after COMMIT.
-- This repo applies migrations by hand in the Supabase SQL
-- Editor (not supabase db push); 471/473 wrap the file
-- themselves. SET LOCAL before BEGIN would be a no-op
-- there. 309 used session-level SET lock_timeout because
-- that file has no transaction wrapper; do not copy that
-- here.
-- ============================================================

BEGIN;

SET LOCAL search_path = '';
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS hero_image_url text NULL;

-- DROP/ADD so a re-apply replaces an older expression in
-- place. Fresh ADD COLUMN does not add this CHECK.
ALTER TABLE public.events
  DROP CONSTRAINT IF EXISTS events_hero_image_url_check;
ALTER TABLE public.events
  ADD CONSTRAINT events_hero_image_url_check
  CHECK (
    hero_image_url IS NULL
    OR (
      char_length(hero_image_url) <= 2048
      AND hero_image_url ~ '^https://[^[:space:]/?#]+'
      AND hero_image_url !~ '[[:space:][:cntrl:]]'
    )
  );

COMMENT ON COLUMN public.events.hero_image_url IS
  'Optional HTTPS URL of a camp / gathering photo for branded event link-preview cards. Distinct from logo_url (the brand mark). NULL means no hero photo (typographic card). Must start with lowercase https://, include a host, be at most 2048 characters, and contain no whitespace or control characters.';

COMMIT;
