-- Rollback for 483_hulc_capture_host_reads.sql
--
-- Drops the functions and the held-answers table 483 added, and
-- restores hulc_captures / hulc_timeline / the capture-timeline
-- trigger, hulc_night_gap_status, and close_night to their 482
-- state. Idempotent and safe on a second pass: when 481 has already
-- been rolled back the restore is a no-op (tables gone). Safe where
-- 483 was never applied. Run on prod only with Jack's explicit OK.
-- This rollback DELETES out-of-scope captures (person_id NULL, so
-- person_id can be NOT NULL again) and DROPS held answers
-- (hulc_held_answers). It also DROPS hulc_reconnect_requests and
-- the private hulc_capture_number_keys side table, and DROPS hulc_captures.number_key if a pre-side-table apply left that column.
-- It DELETES hulc_timeline rows of four kinds: out_of_scope_capture,
-- reconnect_requested, reconnect_confirmed, held_answers_attached.
-- Deleting out-of-scope captures CASCADES to hulc_person_responses
-- attached to those captures (ON DELETE CASCADE). Attached prayer
-- rows (hulc_person_private) survive with capture_id set to NULL
-- (ON DELETE SET NULL).

BEGIN;

DROP FUNCTION IF EXISTS public.hulc_confirm_reconnect(uuid, text);
DROP FUNCTION IF EXISTS public.hulc_attach_held_capture(uuid, text);
DROP FUNCTION IF EXISTS public.hulc_apply_held_answers(uuid, uuid, uuid);
DROP FUNCTION IF EXISTS public.hulc_file_reconnect(uuid, uuid, uuid, uuid);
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

-- held_answers.request_id references reconnect_requests, so drop
-- held answers first. This also deletes every held-answer row.
DROP TABLE IF EXISTS public.hulc_held_answers;
DROP TABLE IF EXISTS public.hulc_reconnect_requests;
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
-- If 483 was applied when number_key still lived on hulc_captures
-- (before the side table), drop that leftover column. IF EXISTS on
-- the table covers a later 481 rollback already having dropped it.
ALTER TABLE IF EXISTS public.hulc_captures DROP COLUMN IF EXISTS number_key;
DROP TABLE IF EXISTS public.hulc_capture_number_keys;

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

-- Restore the 482 gap formula (person_responses only).
CREATE OR REPLACE FUNCTION public.hulc_night_gap_status(p_night_id uuid)
RETURNS TABLE (kind text, counted integer, added integer, explained integer, missing integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
BEGIN
  PERFORM public.hulc_require_caller();
  IF NOT public.hulc_can_see_night(p_night_id) THEN
    RAISE EXCEPTION 'not found' USING ERRCODE = 'P0002';
  END IF;

  RETURN QUERY
  SELECT k.kind,
         COALESCE(c.value, 0),
         COALESCE(a.n, 0),
         COALESCE(g.n, 0),
         GREATEST(COALESCE(c.value, 0) - COALESCE(a.n, 0) - COALESCE(g.n, 0), 0)
  FROM unnest(ARRAY['gave_life', 'recommitted', 'healed', 'need_prayer']) WITH ORDINALITY AS k(kind, ord)
  LEFT JOIN public.hulc_night_counts c
         ON c.night_id = p_night_id AND c.kind = k.kind
  LEFT JOIN LATERAL (
         SELECT count(*)::integer AS n
         FROM public.hulc_person_responses r
         WHERE r.night_id = p_night_id AND r.response = k.kind
       ) a ON true
  LEFT JOIN LATERAL (
         SELECT COALESCE(sum(gp.quantity), 0)::integer AS n
         FROM public.hulc_night_gaps gp
         WHERE gp.night_id = p_night_id AND gp.kind = k.kind AND gp.reason <> 'counted_by_mistake'
       ) g ON true
  ORDER BY k.ord;
END;
$$;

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
