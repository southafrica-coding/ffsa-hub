-- ============================================================
-- FFSA Hub — Migration 429: Missio WhatsApp serve → Volunteers
-- ============================================================
-- DRAFT. Not applied to any hosted database by the change that
-- adds this file. Previews share the production database, so do
-- not run this in the Supabase SQL editor until Jack OKs it.
--
-- Additive and idempotent. Lets a finished WhatsApp serve
-- conversation write into the same Volunteers tables as the
-- public form (missio_serve_submissions / missio_serve_people):
--   • source='whatsapp' may omit email, time slots and house
--   • thread_id and session_id link back to the chat
--   • session_id is unique so a session is written once
--   • contact_id is set only when the person already matches
--   • team_other may stand alone when a typed team has no form id
-- Does not seed rows or change Form settings.
-- ============================================================

ALTER TABLE public.missio_serve_submissions
  ALTER COLUMN submitter_email DROP NOT NULL;

ALTER TABLE public.missio_serve_submissions
  ALTER COLUMN in_house_church DROP NOT NULL;

ALTER TABLE public.missio_serve_submissions
  ADD COLUMN IF NOT EXISTS thread_id uuid REFERENCES public.missio_whatsapp_threads (id) ON DELETE SET NULL;

ALTER TABLE public.missio_serve_submissions
  ADD COLUMN IF NOT EXISTS session_id uuid REFERENCES public.missio_whatsapp_bot_sessions (id) ON DELETE SET NULL;

ALTER TABLE public.missio_serve_submissions
  ADD COLUMN IF NOT EXISTS contact_id uuid REFERENCES public.contacts (id) ON DELETE SET NULL;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'missio_serve_submissions'
      AND c.contype = 'c'
      AND c.conname <> 'missio_serve_submissions_consent_shape'
      AND pg_get_constraintdef(c.oid) ~ 'submitter_email|time_ids|in_house_church|house_id'
  LOOP
    EXECUTE format('ALTER TABLE public.missio_serve_submissions DROP CONSTRAINT IF EXISTS %I', r.conname);
  END LOOP;

  FOR r IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'missio_serve_people'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ~ 'team_ids'
      AND c.conname <> 'missio_serve_people_age_shape'
  LOOP
    EXECUTE format('ALTER TABLE public.missio_serve_people DROP CONSTRAINT IF EXISTS %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE public.missio_serve_submissions
  DROP CONSTRAINT IF EXISTS missio_serve_submissions_email_shape;
ALTER TABLE public.missio_serve_submissions
  ADD CONSTRAINT missio_serve_submissions_email_shape CHECK (
    (submitter_email IS NULL AND source = 'whatsapp')
    OR (submitter_email IS NOT NULL AND length(submitter_email) BETWEEN 3 AND 200)
  );

ALTER TABLE public.missio_serve_submissions
  DROP CONSTRAINT IF EXISTS missio_serve_submissions_time_ids_shape;
ALTER TABLE public.missio_serve_submissions
  ADD CONSTRAINT missio_serve_submissions_time_ids_shape CHECK (
    (source = 'whatsapp' AND pg_catalog.cardinality(time_ids) BETWEEN 0 AND 8)
    OR (source <> 'whatsapp' AND pg_catalog.cardinality(time_ids) BETWEEN 1 AND 8)
  );

ALTER TABLE public.missio_serve_submissions
  DROP CONSTRAINT IF EXISTS missio_serve_submissions_house_shape;
ALTER TABLE public.missio_serve_submissions
  ADD CONSTRAINT missio_serve_submissions_house_shape CHECK (
    (source = 'whatsapp' AND in_house_church IS NULL AND house_id IS NULL)
    OR (in_house_church = true AND house_id IS NOT NULL)
    OR (in_house_church = false AND house_id IS NULL)
  );

ALTER TABLE public.missio_serve_people
  DROP CONSTRAINT IF EXISTS missio_serve_people_teams_shape;
ALTER TABLE public.missio_serve_people
  ADD CONSTRAINT missio_serve_people_teams_shape CHECK (
    pg_catalog.cardinality(team_ids) BETWEEN 0 AND 12
    AND (
      pg_catalog.cardinality(team_ids) >= 1
      OR (team_other IS NOT NULL AND length(team_other) BETWEEN 1 AND 200)
    )
  );

CREATE UNIQUE INDEX IF NOT EXISTS missio_serve_submissions_session_key
  ON public.missio_serve_submissions (session_id)
  WHERE session_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS missio_serve_submissions_thread_idx
  ON public.missio_serve_submissions (thread_id)
  WHERE thread_id IS NOT NULL;

COMMENT ON COLUMN public.missio_serve_submissions.thread_id IS
  'WhatsApp thread this sign-up came from, when source is whatsapp or a personal link.';
COMMENT ON COLUMN public.missio_serve_submissions.session_id IS
  'Bot session that wrote this sign-up. Unique so a completed flow is stored once.';
COMMENT ON COLUMN public.missio_serve_submissions.contact_id IS
  'Existing Missio person, only when the phone uniquely matches. Never created here.';
