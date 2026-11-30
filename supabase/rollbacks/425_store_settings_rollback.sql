-- Undo migration 425 (store_settings). Drops the single-row settings
-- table (and its set_updated_at trigger with it). Does not drop
-- public.handle_updated_at(), which other tables use. Run on prod only
-- with Jack's explicit OK.
--
-- Guarded: refuses (55000) while any store_settings row exists, so a fee
-- (including 0, meaning free delivery) is not lost by accident. Export
-- or DELETE the row first. An empty table can be dropped. Safe to run
-- twice.

BEGIN;

DO $$
DECLARE
  n bigint := 0;
BEGIN
  IF to_regclass('public.store_settings') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public.store_settings' INTO n;
  END IF;
  IF n > 0 THEN
    RAISE EXCEPTION '425 rollback refused: store_settings still has a row. Export or DELETE it first (a fee of 0 is a real setting, not an empty table).'
      USING ERRCODE = '55000';
  END IF;
END $$;

DROP TABLE IF EXISTS public.store_settings;

COMMIT;
