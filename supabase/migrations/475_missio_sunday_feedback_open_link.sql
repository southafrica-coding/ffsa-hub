-- ============================================================
-- FFSA Hub — Migration 475: Missio Sunday feedback, open link
-- ============================================================
-- Lets the open (shareable) Sunday link save into the existing
-- missio_sunday_feedback table (472) without an invite:
--
--   /missio/sunday-feedback/open?sunday=YYYY-MM-DD
--
-- 472 ties every note to an invite (invite_id + PCO plan/team/
-- person) and requires rating, went_well and improve. An open
-- note has no invite, no PCO person and an optional rating and
-- details, so this migration:
--
--   * adds source ('invite' default | 'open_link'), team_kind
--     (one of the 9 Missio teams), submitter_name and
--     submitter_key (lower-cased name, the dedupe key);
--   * drops NOT NULL on invite_id, pco_plan_id, pco_team_id,
--     pco_person_id, rating, went_well and improve;
--   * adds a shape CHECK so an 'invite' row keeps every 472
--     requirement and an 'open_link' row has none of the invite
--     columns and has team_kind + submitter_name + submitter_key;
--   * adds a partial UNIQUE index: one open-link row per org,
--     Sunday, team and person name. A repeat entry updates it.
--
-- Open-link answers are stored as team_answers {overall, details}
-- (the same keys the team questions use) and rating = overall
-- (null when skipped). No phone, email or PCO id is stored; the
-- name is whatever the person typed.
--
-- Existing rows are all source = 'invite' and already satisfy
-- the shape CHECK. 472's 16 KiB team_answers CHECK, RLS (pastors
-- and org admins SELECT, service_role writes) and grants are
-- unchanged, so 457 and 459 still hold.
--
-- Numbered 475: 474 is the latest on main. Prod has 460 and 472
-- applied. NOT APPLIED. Vercel previews share the production
-- database, so applying this is Jack's call.
--
-- Until this is applied, the open link's save returns 503
-- (the insert names columns that do not exist). Nothing else
-- reads the new columns, so the personal-link form, the cron
-- and the debrief keep working.
--
-- Rollback: supabase/rollbacks/475_missio_sunday_feedback_open_link.sql
-- Idempotent. One transaction. No DO blocks.
-- ============================================================

BEGIN;

SET LOCAL search_path = '';

ALTER TABLE public.missio_sunday_feedback
  ADD COLUMN IF NOT EXISTS source         text NOT NULL DEFAULT 'invite',
  ADD COLUMN IF NOT EXISTS team_kind      text NULL,
  ADD COLUMN IF NOT EXISTS submitter_name text NULL,
  ADD COLUMN IF NOT EXISTS submitter_key  text NULL;

ALTER TABLE public.missio_sunday_feedback
  ALTER COLUMN invite_id     DROP NOT NULL,
  ALTER COLUMN pco_plan_id   DROP NOT NULL,
  ALTER COLUMN pco_team_id   DROP NOT NULL,
  ALTER COLUMN pco_person_id DROP NOT NULL,
  ALTER COLUMN rating        DROP NOT NULL,
  ALTER COLUMN went_well     DROP NOT NULL,
  ALTER COLUMN improve       DROP NOT NULL;

ALTER TABLE public.missio_sunday_feedback
  DROP CONSTRAINT IF EXISTS missio_sunday_feedback_source_check,
  DROP CONSTRAINT IF EXISTS missio_sunday_feedback_team_kind_check,
  DROP CONSTRAINT IF EXISTS missio_sunday_feedback_submitter_name_len,
  DROP CONSTRAINT IF EXISTS missio_sunday_feedback_submitter_key_len,
  DROP CONSTRAINT IF EXISTS missio_sunday_feedback_source_shape_check;

ALTER TABLE public.missio_sunday_feedback
  ADD CONSTRAINT missio_sunday_feedback_source_check
    CHECK (source IN ('invite', 'open_link')),
  ADD CONSTRAINT missio_sunday_feedback_team_kind_check
    CHECK (team_kind IS NULL OR team_kind IN (
      'tech-team', 'setup-and-set-down', 'welcoming', 'kids-church', 'intercession',
      'hospitality', 'worship', 'service-leaders', 'host'
    )),
  ADD CONSTRAINT missio_sunday_feedback_submitter_name_len
    CHECK (submitter_name IS NULL OR char_length(submitter_name) BETWEEN 1 AND 120),
  ADD CONSTRAINT missio_sunday_feedback_submitter_key_len
    CHECK (submitter_key IS NULL OR char_length(submitter_key) BETWEEN 1 AND 240),
  ADD CONSTRAINT missio_sunday_feedback_source_shape_check
    CHECK (
      (source = 'invite'
        AND invite_id IS NOT NULL
        AND pco_plan_id IS NOT NULL AND pco_team_id IS NOT NULL AND pco_person_id IS NOT NULL
        AND rating IS NOT NULL AND went_well IS NOT NULL AND improve IS NOT NULL
        AND team_kind IS NULL AND submitter_name IS NULL AND submitter_key IS NULL)
      OR
      (source = 'open_link'
        AND invite_id IS NULL
        AND pco_plan_id IS NULL AND pco_team_id IS NULL AND pco_person_id IS NULL
        AND team_kind IS NOT NULL AND submitter_name IS NOT NULL AND submitter_key IS NOT NULL)
    );

CREATE UNIQUE INDEX IF NOT EXISTS missio_sunday_feedback_open_link_key
  ON public.missio_sunday_feedback (org_id, service_date, team_kind, submitter_key)
  WHERE source = 'open_link';

COMMENT ON COLUMN public.missio_sunday_feedback.source IS
  'invite = a personal WhatsApp link (472); open_link = the shareable /missio/sunday-feedback/open link (475).';
COMMENT ON COLUMN public.missio_sunday_feedback.team_kind IS
  'Open-link rows only: one of the 9 Missio team kinds (src/lib/missio/sunday-feedback/teams.ts).';
COMMENT ON COLUMN public.missio_sunday_feedback.submitter_name IS
  'Open-link rows only: the name the person typed. Not a contact record.';
COMMENT ON COLUMN public.missio_sunday_feedback.submitter_key IS
  'Open-link rows only: lower-cased submitter_name. One row per org + Sunday + team + this key; a repeat entry updates it.';

COMMIT;

-- ============================================================
-- Validation (run after applying; read-only)
-- ------------------------------------------------------------
--   SELECT source, count(*) FROM public.missio_sunday_feedback GROUP BY 1;
--   -- existing rows are all 'invite'
--   SELECT service_date, team_kind, submitter_name, rating, team_answers, submitted_at
--     FROM public.missio_sunday_feedback
--     WHERE source = 'open_link' ORDER BY service_date DESC, submitted_at DESC;
-- ============================================================
