-- Rollback for 478_missio_sunday_feedback_open_link_append_only.sql
--
-- Drops the read index and restores 475's partial UNIQUE index (one open-link
-- row per org + Sunday + team + name) and the submitter_key comment.
-- Nothing is deleted. If append-only submissions have already created
-- duplicates, CREATE UNIQUE INDEX fails and this whole transaction rolls back,
-- leaving everything as it was. Resolve the duplicates by hand first (keep the
-- newest row of each org + Sunday + team + submitter_key), then re-run.
-- Run this BEFORE 475's rollback (it needs the source and team_kind columns).
-- Idempotent. Run on prod only with Jack's explicit OK.

BEGIN;

SET LOCAL search_path = '';
SET LOCAL lock_timeout = '5s';  -- as 473

DROP INDEX IF EXISTS public.missio_sunday_feedback_open_link_read_idx;

CREATE UNIQUE INDEX IF NOT EXISTS missio_sunday_feedback_open_link_key
  ON public.missio_sunday_feedback (org_id, service_date, team_kind, submitter_key)
  WHERE source = 'open_link';

COMMENT ON COLUMN public.missio_sunday_feedback.submitter_key IS
  'Open-link rows only: lower-cased submitter_name. One row per org + Sunday + team + this key; a repeat entry updates it.';

COMMIT;
