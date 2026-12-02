-- Rollback for 483_hulc_capture_host_reads.sql
--
-- Drops the functions and the held-answers table 483 added, and
-- restores hulc_captures / hulc_timeline / the capture-timeline
-- trigger and the captures policy to their 482 state. Idempotent;
-- safe where 483 was never applied. Run on prod only with Jack's
-- explicit OK. Any out-of-scope capture rows (person_id NULL) are
-- removed so person_id can be NOT NULL again.

BEGIN;

DROP FUNCTION IF EXISTS public.hulc_reverse_opt_out(uuid, text);
DROP FUNCTION IF EXISTS public.hulc_host_night_people(uuid);
DROP FUNCTION IF EXISTS public.hulc_night_capture_counts(uuid);
DROP FUNCTION IF EXISTS public.hulc_bump_count(uuid, text, integer);
DROP FUNCTION IF EXISTS public.hulc_lookup_whatsapp(text, uuid, uuid);
DROP FUNCTION IF EXISTS public.hulc_person_in_capture_scope(uuid, uuid);
DROP FUNCTION IF EXISTS public.hulc_capture(jsonb);
DROP FUNCTION IF EXISTS public.hulc_follow_merged(uuid);
DROP FUNCTION IF EXISTS public.hulc_user_can_attest_night(uuid, uuid);

DROP TABLE IF EXISTS public.hulc_reconnect_requests;
DROP TABLE IF EXISTS public.hulc_held_answers;
DROP FUNCTION IF EXISTS public.hulc_can_see_reconnect(uuid);

-- The timeline is append-only; the guard trigger must be paused
-- to remove D4 rows so the kind CHECK can shrink again.
ALTER TABLE public.hulc_timeline DISABLE TRIGGER hulc_timeline_append_only;
DELETE FROM public.hulc_timeline WHERE kind IN ('out_of_scope_capture', 'reconnect_requested');
ALTER TABLE public.hulc_timeline ENABLE TRIGGER hulc_timeline_append_only;
DELETE FROM public.hulc_captures WHERE person_id IS NULL;

DROP POLICY IF EXISTS "HULC roles in scope and admins read captures" ON public.hulc_captures;
ALTER TABLE public.hulc_captures DROP CONSTRAINT IF EXISTS hulc_captures_person_or_held;
ALTER TABLE public.hulc_captures DROP CONSTRAINT IF EXISTS hulc_captures_submitted_first_name_len;
ALTER TABLE public.hulc_captures DROP CONSTRAINT IF EXISTS hulc_captures_submitted_last_name_len;
ALTER TABLE public.hulc_captures DROP CONSTRAINT IF EXISTS hulc_captures_submitted_email;
ALTER TABLE public.hulc_captures DROP CONSTRAINT IF EXISTS hulc_captures_host_attestation;
DROP INDEX IF EXISTS public.hulc_captures_matched_person_id_idx;
DROP INDEX IF EXISTS public.hulc_captures_attested_by_idx;
ALTER TABLE public.hulc_captures DROP COLUMN IF EXISTS matched_person_id;
ALTER TABLE public.hulc_captures DROP COLUMN IF EXISTS submitted_first_name;
ALTER TABLE public.hulc_captures DROP COLUMN IF EXISTS submitted_last_name;
ALTER TABLE public.hulc_captures DROP COLUMN IF EXISTS submitted_email;
ALTER TABLE public.hulc_captures DROP COLUMN IF EXISTS consent_attested_by_host;
ALTER TABLE public.hulc_captures DROP COLUMN IF EXISTS attested_by;

-- person_id may already be NOT NULL if 483 was never applied.
DO $$
BEGIN
  ALTER TABLE public.hulc_captures ALTER COLUMN person_id SET NOT NULL;
EXCEPTION
  WHEN undefined_table OR undefined_column OR not_null_violation THEN NULL;
END;
$$;

ALTER TABLE public.hulc_timeline DROP CONSTRAINT IF EXISTS hulc_timeline_kind;
ALTER TABLE public.hulc_timeline
  ADD CONSTRAINT hulc_timeline_kind
  CHECK (kind IN (
    'captured', 'stage_changed', 'side_state_changed', 'owner_changed',
    'next_step_changed', 'contact_logged', 'opt_out_reversed'
  ));

-- Restore the 481 capture-timeline function and the 481 captures policy
-- (harmless if 481 was also rolled back and the table is gone).
CREATE OR REPLACE FUNCTION public.hulc_captures_timeline()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.hulc_timeline (person_id, kind, to_value, night_id, actor_user_id)
  VALUES (NEW.person_id, 'captured', NEW.source, NEW.night_id, COALESCE((SELECT auth.uid()), NEW.captured_by));
  RETURN NULL;
END;
$$;

DROP POLICY IF EXISTS "HULC roles in scope and admins read captures" ON public.hulc_captures;
CREATE POLICY "HULC roles in scope and admins read captures"
  ON public.hulc_captures
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_active_hub_user())
    AND ((SELECT public.is_admin()) OR public.hulc_can_see_capture(person_id, night_id))
  );

COMMIT;
