-- ============================================================
-- FFSA Hub — Migration 478: Missio Sunday feedback, open link is append-only
-- ============================================================
-- 475 added a partial UNIQUE index so the open link kept one row per
-- org + Sunday + team + person name and a repeat entry updated it.
-- The decision is now the opposite: every submission is kept and nothing
-- overwrites an earlier one (the app only inserts). So:
--
--   * DROP the unique index missio_sunday_feedback_open_link_key. Until it is
--     dropped, a second note from the same person for the same team and
--     Sunday fails with a unique violation (the app reports it as "try again
--     later"; it never updates the earlier note).
--   * ADD a plain (non-unique) partial index the read path uses: newest open
--     notes first, per org + Sunday + team.
--   * Correct the submitter_key column comment (it is no longer a dedupe key).
--
-- No rows are changed or deleted. No data moves. RLS, grants, CHECKs and the
-- 472 / 475 columns are untouched.
--
-- Needs 475 (it uses source and team_kind). Apply 475, then 478. Apply 478
-- BEFORE the open link is switched on, or a returning submitter gets an error.
--
-- NOT APPLIED. Vercel previews share the production database, so applying
-- this is Jack's call (Hub Data to confirm the index change first).
--
-- Rollback: supabase/rollbacks/478_missio_sunday_feedback_open_link_append_only.sql
-- Idempotent. One transaction. No DO blocks.
-- ============================================================

BEGIN;

SET LOCAL search_path = '';
SET LOCAL lock_timeout = '5s';  -- as 473: DROP/CREATE INDEX lock missio_sunday_feedback

DROP INDEX IF EXISTS public.missio_sunday_feedback_open_link_key;

CREATE INDEX IF NOT EXISTS missio_sunday_feedback_open_link_read_idx
  ON public.missio_sunday_feedback (org_id, service_date, team_kind, submitted_at DESC)
  WHERE source = 'open_link';

COMMENT ON COLUMN public.missio_sunday_feedback.submitter_key IS
  'Open-link rows only: lower-cased submitter_name. Not unique: every submission is kept as its own row.';

COMMIT;

-- ============================================================
-- Validation (run after applying; read-only)
-- ------------------------------------------------------------
--   SELECT indexname FROM pg_indexes
--     WHERE tablename = 'missio_sunday_feedback' AND indexname LIKE 'missio_sunday_feedback_open_link%';
--   -- expect only missio_sunday_feedback_open_link_read_idx
-- ============================================================
