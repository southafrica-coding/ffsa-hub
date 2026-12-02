-- Rollback for 484_hulc_backend_support.sql
--
-- Drops the tables and functions 484 added, and restores
-- hulc_assign_owner to its 482 body (483 did not change it).
-- Idempotent and safe on a second pass: when 482 has already
-- been rolled back the assign_owner restore is a no-op.
-- Safe where 484 was never applied. Run on prod only with
-- Jack's explicit OK.
-- This rollback DELETES hulc_count_changes (idempotent count
-- history), hulc_confidentiality_acceptances and hulc_invite_users
-- (the invite ledger; no users or grants are deleted).

BEGIN;

DROP FUNCTION IF EXISTS public.hulc_add_count(uuid, text, integer, text);
DROP FUNCTION IF EXISTS public.hulc_accept_agreement(text);
DROP FUNCTION IF EXISTS public.hulc_current_agreement_version();
DROP FUNCTION IF EXISTS public.hulc_display_names(uuid[]);
DROP FUNCTION IF EXISTS public.hulc_ensure_night_link(uuid, boolean);
DROP FUNCTION IF EXISTS public.hulc_lock_invite(text);
DROP FUNCTION IF EXISTS public.hulc_invite_grant(text, uuid, text, uuid, uuid, uuid, timestamptz, uuid, text);
DROP FUNCTION IF EXISTS public.hulc_invite_rollback(uuid, text);
DROP FUNCTION IF EXISTS public.hulc_find_auth_user_by_email(text);

DROP TABLE IF EXISTS public.hulc_invite_users;
DROP TABLE IF EXISTS public.hulc_count_changes;
DROP TABLE IF EXISTS public.hulc_confidentiality_acceptances;

-- Restore the 482 assign_owner body only if 482 is still applied.
SELECT to_regprocedure('public.hulc_require_caller()') IS NOT NULL
   AND to_regclass('public.hulc_people') IS NOT NULL AS hulc_484_restore_assign
\gset

\if :hulc_484_restore_assign

CREATE OR REPLACE FUNCTION public.hulc_assign_owner(p_person_id uuid, p_owner_user_id uuid)
RETURNS public.hulc_people
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid     uuid := public.hulc_require_caller();
  v_access  text := public.hulc_person_access(p_person_id);
  v_person  public.hulc_people;
  v_manager boolean;
BEGIN
  IF v_access IS NULL THEN
    RAISE EXCEPTION 'not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_person FROM public.hulc_people WHERE id = p_person_id FOR UPDATE;

  IF v_person.merged_into IS NOT NULL OR v_person.opted_out_at IS NOT NULL THEN
    RAISE EXCEPTION 'person_not_contactable: opted out or merged' USING ERRCODE = 'HU009';
  END IF;

  v_manager := public.is_admin()
            OR public.hulc_user_role_covers(v_uid, v_person.campus_id, v_person.region_id, ARRAY['national_admin', 'captain']);

  -- IS NOT DISTINCT FROM: a NULL owner must not make the test NULL
  -- (an inbox member could otherwise "release" an unowned person).
  IF NOT v_manager AND NOT (v_access = 'inbox' AND p_owner_user_id IS NOT DISTINCT FROM v_uid) THEN
    RAISE EXCEPTION 'forbidden: only a captain can assign someone else' USING ERRCODE = '42501';
  END IF;

  UPDATE public.hulc_people
     SET owner_user_id = p_owner_user_id,
         updated_by = v_uid
   WHERE id = p_person_id
  RETURNING * INTO v_person;
  RETURN v_person;
END;
$$;

\endif

COMMIT;
