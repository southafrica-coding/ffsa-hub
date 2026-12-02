-- ============================================================
-- FFSA Hub — Migration 482: HULC follow-up and night RPCs
-- ============================================================
-- HULC phase 1, Data lane, part 4 of 5 (479–483). Needs 479–481.
-- Signed-in mutations that must hold in the database, not only
-- in the app. All are SECURITY DEFINER, search_path = '', check
-- the caller (auth.uid(), active Hub user, HULC role or FFSA
-- admin) and raise stable error codes:
--
--   42501  forbidden / not signed in
--   P0002  not found (also used when the caller may not see it,
--          so ids do not leak)
--   22023  invalid argument
--   HU001  owner_at_cap            (trigger, 481)
--   HU002  owner_not_eligible      (trigger, 481)
--   HU003  night_has_gaps          close refused, gaps unresolved
--   HU004  night_closed            counters / gaps locked
--   HU005  minor_field_not_allowed (trigger, 481)
--   HU006  guardian_only_for_minor (trigger, 481)
--   HU008  append_only             (trigger, 481)
--   HU009  person_not_contactable  opted out or merged
--
-- RPCs (EXECUTE: authenticated, service_role; never anon). They
-- need a user session: called with the service role (no
-- auth.uid()) they raise 42501.
--
--   hulc_assign_owner(person, owner)          → hulc_people
--   hulc_set_stage(person, stage, side_state) → hulc_people
--                                  (NULL side_state keeps it; 'clear' clears;
--                                  opted-out people are locked: 22023)
--   hulc_set_next_step(person, text, at)      → hulc_people
--   hulc_log_contact(person, channel, note, mark_contacted) → uuid
--   hulc_log_access(person, action)           → void
--   hulc_owner_load(campus)                   → owner list + cap
--   hulc_set_count(night, kind, value)        → integer
--   hulc_explain_gap(night, kind, reason, quantity, note) → uuid
--   hulc_night_gap_status(night)              → per-kind gap rows
--   hulc_close_night(night)                   → summary row
--
-- NOT APPLIED. Applying anywhere is Jack's call.
-- Rollback: supabase/rollbacks/482_hulc_follow_up_rpcs.sql
-- ============================================================

BEGIN;

-- Internal: signed-in, active Hub user, or 42501.
CREATE OR REPLACE FUNCTION public.hulc_require_caller()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
BEGIN
  IF v_uid IS NULL OR NOT public.is_active_hub_user() THEN
    RAISE EXCEPTION 'forbidden: sign in first' USING ERRCODE = '42501';
  END IF;
  RETURN v_uid;
END;
$$;

-- ── Follow-up ────────────────────────────────────────────────

-- Captain / national admin / FFSA admin assign anyone eligible
-- (or NULL = back to the inbox). Core team may only take an
-- inbox person for themselves. Eligibility and the cap of 5 are
-- enforced by the hulc_people trigger (HU002 / HU001).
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

-- Owner, captain, national admin or FFSA admin move the stage and
-- optionally the side state.
--   p_side_state NULL     keep the current side state (not_now,
--                         meetup_needed, ... survive a stage move)
--   p_side_state 'clear'  clear the side state
--   p_side_state <value>  set it (including 'opted_out', which stamps
--                         opted_out_at by trigger)
-- An opted-out person is locked here: this RPC never leaves
-- opted_out (22023, message starts opt_out_locked). Reversing an
-- opt-out is hulc_reverse_opt_out (483), captain / national admin /
-- FFSA admin only, with a reason. Moving a person back to active can
-- raise HU001 (core team cap) via the trigger.
CREATE OR REPLACE FUNCTION public.hulc_set_stage(
  p_person_id  uuid,
  p_stage      text,
  p_side_state text DEFAULT NULL
)
RETURNS public.hulc_people
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid    uuid := public.hulc_require_caller();
  v_access text := public.hulc_person_access(p_person_id);
  v_person public.hulc_people;
  v_side   text;
BEGIN
  IF v_access IS NULL THEN
    RAISE EXCEPTION 'not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_access <> 'full' THEN
    RAISE EXCEPTION 'forbidden: only the owner or a captain can move this person' USING ERRCODE = '42501';
  END IF;
  IF p_stage IS NULL THEN
    RAISE EXCEPTION 'stage is required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_person FROM public.hulc_people WHERE id = p_person_id FOR UPDATE;
  IF v_person.side_state = 'opted_out' OR v_person.opted_out_at IS NOT NULL THEN
    RAISE EXCEPTION 'opt_out_locked: this person opted out; a captain reverses that with a reason'
      USING ERRCODE = '22023';
  END IF;

  v_side := CASE WHEN p_side_state IS NULL THEN v_person.side_state
                 WHEN p_side_state = 'clear' THEN NULL
                 ELSE p_side_state END;

  UPDATE public.hulc_people
     SET stage = p_stage,
         side_state = v_side,
         updated_by = v_uid
   WHERE id = p_person_id
  RETURNING * INTO v_person;
  RETURN v_person;
END;
$$;

CREATE OR REPLACE FUNCTION public.hulc_set_next_step(
  p_person_id uuid,
  p_next_step text,
  p_next_step_at timestamptz DEFAULT NULL
)
RETURNS public.hulc_people
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid    uuid := public.hulc_require_caller();
  v_access text := public.hulc_person_access(p_person_id);
  v_person public.hulc_people;
BEGIN
  IF v_access IS NULL THEN
    RAISE EXCEPTION 'not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_access <> 'full' THEN
    RAISE EXCEPTION 'forbidden: only the owner or a captain can set the next step' USING ERRCODE = '42501';
  END IF;

  UPDATE public.hulc_people
     SET next_step = NULLIF(btrim(p_next_step), ''),
         next_step_at = p_next_step_at,
         updated_by = v_uid
   WHERE id = p_person_id
  RETURNING * INTO v_person;
  RETURN v_person;
END;
$$;

-- "Did you message her?" → log, and move New / Assigned to
-- Contacted when p_mark_contacted. Refused for opted-out or
-- merged people (HU009).
CREATE OR REPLACE FUNCTION public.hulc_log_contact(
  p_person_id      uuid,
  p_channel        text,
  p_note           text DEFAULT NULL,
  p_mark_contacted boolean DEFAULT true
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid    uuid := public.hulc_require_caller();
  v_access text := public.hulc_person_access(p_person_id);
  v_person public.hulc_people;
  v_id     uuid;
BEGIN
  IF v_access IS NULL THEN
    RAISE EXCEPTION 'not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_access <> 'full' THEN
    RAISE EXCEPTION 'forbidden: only the owner or a captain can log contact' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_person FROM public.hulc_people WHERE id = p_person_id FOR UPDATE;
  IF v_person.opted_out_at IS NOT NULL OR v_person.merged_into IS NOT NULL THEN
    RAISE EXCEPTION 'person_not_contactable: opted out or merged' USING ERRCODE = 'HU009';
  END IF;

  INSERT INTO public.hulc_contact_log (person_id, channel, note, actor_user_id)
  VALUES (p_person_id, p_channel, NULLIF(btrim(p_note), ''), v_uid)
  RETURNING id INTO v_id;

  IF p_mark_contacted AND v_person.stage IN ('new', 'assigned') THEN
    UPDATE public.hulc_people
       SET stage = 'contacted', updated_by = v_uid
     WHERE id = p_person_id;
  END IF;
  RETURN v_id;
END;
$$;

-- "This view is logged." view_private / view_contact need full
-- access; view_person needs any access; export needs national
-- admin or FFSA admin.
CREATE OR REPLACE FUNCTION public.hulc_log_access(p_person_id uuid, p_action text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid    uuid := public.hulc_require_caller();
  v_access text;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('view_person', 'view_private', 'view_contact', 'export') THEN
    RAISE EXCEPTION 'invalid action' USING ERRCODE = '22023';
  END IF;
  IF p_action = 'export' THEN
    IF NOT (public.is_admin() OR public.hulc_caller_has_role(ARRAY['national_admin'])) THEN
      RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
    END IF;
  ELSE
    v_access := public.hulc_person_access(p_person_id);
    IF v_access IS NULL THEN
      RAISE EXCEPTION 'not found' USING ERRCODE = 'P0002';
    END IF;
    IF p_action IN ('view_private', 'view_contact') AND v_access <> 'full' THEN
      RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
    END IF;
  END IF;

  INSERT INTO public.hulc_access_log (person_id, actor_user_id, action)
  VALUES (p_person_id, v_uid, p_action);
END;
$$;

-- Owner list for the "Choose an owner" sheet (mockup 05): live
-- campus-scoped captain / core_team / follow_up_helper grants at
-- the campus, with active counts. cap is NULL when the user has
-- no cap (captain, national admin). Readable by FFSA admins and
-- anyone whose national admin / captain / core team role covers
-- the campus. Names come from Backend (users), not from here.
CREATE OR REPLACE FUNCTION public.hulc_owner_load(p_campus_id uuid)
RETURNS TABLE (user_id uuid, roles text[], active_count integer, cap integer, at_cap boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_uid uuid := public.hulc_require_caller();
BEGIN
  IF NOT (public.is_admin()
          OR public.hulc_role_covers(p_campus_id, NULL, ARRAY['national_admin', 'captain', 'core_team'])) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH owners AS (
    SELECT r.user_id, array_agg(DISTINCT r.role ORDER BY r.role) AS roles
    FROM public.hulc_roles r
    WHERE r.campus_id = p_campus_id
      AND r.role IN ('captain', 'core_team', 'follow_up_helper')
      AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = r.user_id AND u.is_active IS NOT FALSE)
      AND r.revoked_at IS NULL
      AND (r.expires_at IS NULL OR r.expires_at > now())
    GROUP BY r.user_id
  ),
  loads AS (
    SELECT o.user_id, o.roles,
           (SELECT count(*)::integer FROM public.hulc_people p
             WHERE p.owner_user_id = o.user_id
               AND p.merged_into IS NULL
               AND p.opted_out_at IS NULL
               AND p.stage <> 'rooted'
               AND (p.side_state IS NULL OR p.side_state = 'meetup_needed')) AS active_count,
           CASE WHEN 'core_team' = ANY (o.roles)
                 AND NOT public.hulc_user_role_covers(o.user_id, p_campus_id, NULL, ARRAY['national_admin', 'captain'])
                THEN public.hulc_core_team_cap() END AS cap
    FROM owners o
  )
  SELECT l.user_id, l.roles, l.active_count, l.cap, COALESCE(l.active_count >= l.cap, false)
  FROM loads l
  ORDER BY l.active_count, l.user_id;
END;
$$;

-- ── Nights ───────────────────────────────────────────────────

-- Internal: lock the night, check run rights and that it is not
-- closed. Returns the night row.
CREATE OR REPLACE FUNCTION public.hulc_lock_open_night(p_night_id uuid)
RETURNS public.hulc_nights
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_night public.hulc_nights;
BEGIN
  PERFORM public.hulc_require_caller();
  IF NOT public.hulc_can_see_night(p_night_id) THEN
    RAISE EXCEPTION 'not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public.hulc_can_run_night(p_night_id) THEN
    RAISE EXCEPTION 'forbidden: only a host or captain can run this night' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_night FROM public.hulc_nights WHERE id = p_night_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_night.status = 'closed' THEN
    RAISE EXCEPTION 'night_closed: this night is closed' USING ERRCODE = 'HU004';
  END IF;
  RETURN v_night;
END;
$$;

-- Live counter. Absolute value, so an offline retry is safe.
CREATE OR REPLACE FUNCTION public.hulc_set_count(p_night_id uuid, p_kind text, p_value integer)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid   uuid := public.hulc_require_caller();
  v_night public.hulc_nights := public.hulc_lock_open_night(p_night_id);
BEGIN
  IF p_value IS NULL OR p_value < 0 THEN
    RAISE EXCEPTION 'count must be 0 or more' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.hulc_night_counts (night_id, kind, value, updated_by, updated_at)
  VALUES (v_night.id, p_kind, p_value, v_uid, now())
  ON CONFLICT (night_id, kind)
  DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  RETURN p_value;
END;
$$;

-- Per-kind gap maths for the close-night screen.
--   counted   = hulc_night_counts.value
--   added     = responses of that kind on captures at this night
--   explained = gap rows (not counted_by_mistake, which already
--               lowered the counter)
--   missing   = max(counted - added - explained, 0)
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

-- "Why isn't this person added?" (mockup 03). counted_by_mistake
-- lowers the counter by p_quantity. Other reasons may not explain
-- more than is missing (22023).
CREATE OR REPLACE FUNCTION public.hulc_explain_gap(
  p_night_id uuid,
  p_kind     text,
  p_reason   text,
  p_quantity integer DEFAULT 1,
  p_note     text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid     uuid := public.hulc_require_caller();
  v_night   public.hulc_nights := public.hulc_lock_open_night(p_night_id);
  v_missing integer;
  v_id      uuid;
BEGIN
  IF p_quantity IS NULL OR p_quantity < 1 THEN
    RAISE EXCEPTION 'quantity must be 1 or more' USING ERRCODE = '22023';
  END IF;

  SELECT s.missing INTO v_missing FROM public.hulc_night_gap_status(v_night.id) s WHERE s.kind = p_kind;
  IF v_missing IS NULL THEN
    RAISE EXCEPTION 'invalid kind' USING ERRCODE = '22023';
  END IF;
  IF p_quantity > v_missing THEN
    RAISE EXCEPTION 'that explains more than is missing (% missing)', v_missing USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.hulc_night_gaps (night_id, kind, reason, quantity, note, explained_by)
  VALUES (v_night.id, p_kind, p_reason, p_quantity, NULLIF(btrim(p_note), ''), v_uid)
  RETURNING id INTO v_id;

  IF p_reason = 'counted_by_mistake' THEN
    UPDATE public.hulc_night_counts
       SET value = GREATEST(value - p_quantity, 0), updated_by = v_uid, updated_at = now()
     WHERE night_id = v_night.id AND kind = p_kind;
  END IF;
  RETURN v_id;
END;
$$;

-- Close the night in one transaction. Refuses while any gap is
-- unresolved (HU003, detail lists the kinds). Closing an already
-- closed night returns its summary (offline retry safe).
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

REVOKE ALL ON FUNCTION public.hulc_require_caller()                                  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hulc_lock_open_night(uuid)                             FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hulc_assign_owner(uuid, uuid)                          FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_set_stage(uuid, text, text)                       FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_set_next_step(uuid, text, timestamptz)            FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_log_contact(uuid, text, text, boolean)            FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_log_access(uuid, text)                            FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_owner_load(uuid)                                  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_set_count(uuid, text, integer)                    FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_night_gap_status(uuid)                            FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_explain_gap(uuid, text, text, integer, text)      FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_close_night(uuid)                                 FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.hulc_require_caller()                             TO service_role;
GRANT EXECUTE ON FUNCTION public.hulc_lock_open_night(uuid)                        TO service_role;
GRANT EXECUTE ON FUNCTION public.hulc_assign_owner(uuid, uuid)                     TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_set_stage(uuid, text, text)                  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_set_next_step(uuid, text, timestamptz)       TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_log_contact(uuid, text, text, boolean)       TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_log_access(uuid, text)                       TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_owner_load(uuid)                             TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_set_count(uuid, text, integer)               TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_night_gap_status(uuid)                       TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_explain_gap(uuid, text, text, integer, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_close_night(uuid)                            TO authenticated, service_role;

COMMIT;
