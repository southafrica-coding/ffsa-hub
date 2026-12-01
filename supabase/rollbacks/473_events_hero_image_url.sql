-- Rollback for 473_events_hero_image_url.sql
--
-- Drops the CHECK and column 473 added. Idempotent: safe
-- to run more than once, and safe on a database where 473
-- was never applied. The hero URL stored in the column is
-- lost; export it first if it matters. Does not touch
-- logo_url, events policies, or grants.
--
-- Run on prod only with Jack's explicit OK.
--
-- SET LOCAL lock_timeout is inside the explicit
-- BEGIN/COMMIT, same as the migration: DROP CONSTRAINT
-- and DROP COLUMN also take ACCESS EXCLUSIVE.

BEGIN;

SET LOCAL search_path = '';
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.events
  DROP CONSTRAINT IF EXISTS events_hero_image_url_check;

ALTER TABLE public.events
  DROP COLUMN IF EXISTS hero_image_url;

COMMIT;
