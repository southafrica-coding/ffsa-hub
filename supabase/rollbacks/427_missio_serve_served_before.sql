-- ============================================================
-- Rollback for 427_missio_serve_served_before.sql
-- ============================================================
-- DRAFT. Not applied to any hosted database by the change that
-- adds this file. Drops only the column and check that
-- migration 427 added. Does not touch 426 tables or earlier
-- Missio migrations.
-- ============================================================

ALTER TABLE public.missio_serve_people
  DROP CONSTRAINT IF EXISTS missio_serve_people_served_before_shape;

ALTER TABLE public.missio_serve_people
  DROP COLUMN IF EXISTS served_before;
