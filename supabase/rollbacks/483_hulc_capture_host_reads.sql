-- Rollback for 483_hulc_capture_host_reads.sql
--
-- Drops the functions and the held-answers table 483 added, and
-- restores hulc_captures / hulc_timeline / the capture-timeline
-- trigger and the captures policy to their 482 state. Idempotent;
-- safe where 483 was never applied. Run on prod only with Jack's
-- explicit OK. Any out-of-scope capture rows (person_id NULL) are
-- removed so person_id can be NOT NULL again.

BEGIN;

DROP FUNCTION IF EXISTS public.hulc_confirm_reconnect(uuid, text);
DROP FUNCTION IF EXISTS public.hulc_attach_held_capture(uuid, text);
DROP FUNCTION IF EXISTS public.hulc_apply_held_answers(uuid, uuid, uuid);
DROP FUNCTION IF EXISTS public.hulc_reverse_opt_out(uuid, text);
DROP FUNCTION IF EXISTS public.hulc_night_held_captures(uuid);
DROP FUNCTION IF EXISTS public.hulc_host_night_people(uuid);
DROP FUNCTION IF EXISTS public.hulc_night_capture_counts(uuid);
DROP FUNCTION IF EXISTS public.hulc_bump_count(uuid, text, integer);
DROP FUNCTION IF EXISTS public.hulc_lookup_whatsapp(text, uuid, uuid);
DROP FUNCTION IF EXISTS public.hulc_person_in_capture_scope(uuid, uuid);
DROP FUNCTION IF EXISTS public.hulc_capture(jsonb);
DROP FUNCTION IF EXISTS public.hulc_follow_merged(uuid);
DROP FUNCTION IF EXISTS public.hulc_user_can_attest_night(uuid, uuid);
DROP FUNCTION IF EXISTS public.hulc_user_is_ffsa_admin(uuid);

DROP TABLE IF EXISTS public.hulc_reconnect_requests;
DROP TABLE IF EXISTS public.hulc_held_answers;
DROP FUNCTION IF EXISTS public.hulc_can_see_reconnect(uuid);

-- The rest restores 482-era captures / timeline / close_night. Skip
-- when 481+ have already been rolled back (tables gone).
SELECT to_regclass('public.hulc_timeline') IS NOT NULL
   AND to_regclass('public.hulc_captures') IS NOT NULL AS hulc_483_restore
\gset

\if :hulc_483_restore

-- The timeline is append-only; the guard trigger must be paused
-- to remove D4 rows so the kind CHECK can shrink again.
ALTER TABLE public.hulc_timeline DISABLE TRIGGER hulc_timeline_append_only;
DELETE FROM public.hulc_timeline WHERE kind IN (
  'out_of_scope_capture', 'reconnect_requested',
  'reconnect_confirmed', 'held_answers_attached'
);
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

-- Restore the 481 responses trigger (483 allowed attaching held
-- answers from an out-of-scope capture) and the 482 close_night
-- people_added formula (attached people only).
CREATE OR REPLACE FUNCTION public.hulc_person_responses_before_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_person uuid;
  v_night  uuid;
BEGIN
  SELECT c.person_id, c.night_id INTO v_person, v_night FROM public.hulc_captures c WHERE c.id = NEW.capture_id;
  IF v_person IS NULL THEN
    RAISE EXCEPTION 'capture not found' USING ERRCODE = '23503';
  END IF;
  NEW.person_id := v_person;
  NEW.night_id  := v_night;
  IF EXISTS (SELECT 1 FROM public.hulc_people p WHERE p.id = v_person AND p.is_minor) THEN
    RAISE EXCEPTION 'minor_field_not_allowed: no faith responses are kept for under-18s'
      USING ERRCODE = 'HU005';
  END IF;
  RETURN NEW;
END;
$$;

-- close_night lives in 482; only restore it if 482 is still applied.
SELECT to_regprocedure('public.hulc_require_caller()') IS NOT NULL
   AND to_regclass('public.hulc_nights') IS NOT NULL AS hulc_483_restore_close
\gset

\if :hulc_483_restore_close

CREATE OR REPLACE FUNCTION public.hulc_close_night(p_night_id uuid)
RETURNS TABLE (night_id uuid, closed_at timestamptz, people_added integer, with_owner integer, waiting_for_owner integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_uid   uuid := public.hulc_require_caller();
  v_night public.hulc_nights;
  v_gaps  text;
BEGIN
  IF NOT public.hulc_can_see_night(p_night_id) THEN
    RAISE EXCEPTION 'not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public.hulc_can_run_night(p_night_id) THEN
    RAISE EXCEPTION 'forbidden: only a host or captain can close this night' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_night FROM public.hulc_nights n WHERE n.id = p_night_id FOR UPDATE;

  IF v_night.status <> 'closed' THEN
    SELECT string_agg(s.kind || '=' || s.missing, ',' ORDER BY s.kind) INTO v_gaps
    FROM public.hulc_night_gap_status(p_night_id) s
    WHERE s.missing > 0;
    IF v_gaps IS NOT NULL THEN
      RAISE EXCEPTION 'night_has_gaps: add or explain every gap before closing'
        USING ERRCODE = 'HU003', DETAIL = v_gaps;
    END IF;

    UPDATE public.hulc_nights n
       SET status = 'closed',
           closed_at = now(),
           closed_by = v_uid,
           ended_at = COALESCE(n.ended_at, now())
     WHERE n.id = p_night_id
    RETURNING * INTO v_night;
  END IF;

  RETURN QUERY
  WITH people AS (
    SELECT DISTINCT p.id, p.owner_user_id
    FROM public.hulc_captures c
    JOIN public.hulc_people p ON p.id = c.person_id
    WHERE c.night_id = p_night_id
      AND p.merged_into IS NULL
  )
  SELECT v_night.id,
         v_night.closed_at,
         (SELECT count(*)::integer FROM people),
         (SELECT count(*)::integer FROM people WHERE owner_user_id IS NOT NULL),
         (SELECT count(*)::integer FROM people WHERE owner_user_id IS NULL);
END;
$$;

\endif

\endif

COMMIT;
