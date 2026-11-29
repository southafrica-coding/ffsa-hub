-- ============================================================
-- FFSA Hub — Migration 427: Missio serve “served before”
-- ============================================================
-- DRAFT. Not applied to any hosted database by the change that
-- adds this file. Previews share the production database, so do
-- not run this in the Supabase SQL editor until Jack OKs it.
--
-- Additive. Adds a nullable jsonb map on missio_serve_people:
-- team id → whether that person has served on that team before.
-- Missing keys (and a null column) mean the question was left
-- unanswered. No backfill. Does not seed rows.
--
-- The public form and API must still work if this column is
-- missing: they omit it on write and treat it as unanswered
-- on read.
-- ============================================================

ALTER TABLE public.missio_serve_people
  ADD COLUMN IF NOT EXISTS served_before jsonb;

ALTER TABLE public.missio_serve_people
  DROP CONSTRAINT IF EXISTS missio_serve_people_served_before_shape;

ALTER TABLE public.missio_serve_people
  ADD CONSTRAINT missio_serve_people_served_before_shape CHECK (
    served_before IS NULL OR jsonb_typeof(served_before) = 'object'
  );

COMMENT ON COLUMN public.missio_serve_people.served_before IS
  'Optional map of serve-team id to whether this person has served on that team before. Null or a missing key means unanswered.';
