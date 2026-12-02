-- Rollback for 477_missio_sunday_feedback_reminders.sql
-- Drops the reminders table (audit rows are lost; export first if they matter).
-- Idempotent. Run on prod only with Jack's explicit OK.

BEGIN;

DROP TABLE IF EXISTS public.missio_sunday_feedback_reminders;

COMMIT;
