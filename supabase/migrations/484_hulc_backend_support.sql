-- ============================================================
-- FFSA Hub — Migration 484: HULC backend support (provisional)
-- ============================================================
-- Backend delta-3 for #843. PROVISIONAL, PENDING JACK.
-- NOT APPLIED. Applying anywhere is Jack's call.
--
-- Does not edit 479–483 (under review at 0867389f). Overrides
-- hulc_assign_owner with CREATE OR REPLACE (same signature).
--
-- 1. hulc_add_count: idempotent counter bump, same rights / lock
--    / floor / cap as hulc_bump_count, keyed in hulc_count_changes.
-- 2. hulc_confidentiality_acceptances + hulc_accept_agreement
--    (current version only: hulc_current_agreement_version()).
--    SELECT: the user themselves, FFSA admin / super_admin
--    (is_admin), and live national admins. Captains do not read
--    other users' rows (Lead default). No direct writes.
-- 3. hulc_assign_owner(..., NULL) allowed when the caller is the
--    person's current owner (or a captain / admin). Releasing keeps
--    next_step and clears next_step_at, so an unowned person does
--    not show as overdue. Timeline rows come from the 481 trigger
--    (owner_changed, and next_step_changed when a date was set).
--    A NULL owner can no longer slip through as a no-op write for
--    an inbox member. Other callers keep the 482 rules.
-- 4. hulc_display_names: display_name only, and only for users
--    the caller has a HULC reason to see. FFSA admins see all.
--    Never returns email, phone, or other user columns; never
--    selects a whole users row. Column: public.users.display_name
--    (the name column the repo has used since 001).
-- 5. An owner with a live covering core_team or follow_up_helper
--    grant can already SELECT their hulc_people row through the
--    session (481 policy + hulc_person_access = 'full'). Tested
--    in hulc_phase1_rls.sql; not a schema change.
-- 6. hulc_ensure_night_link: create or rotate the live per-night
--    connect-link token. Callers: live host, captain in scope,
--    national admin, FFSA admin (hulc_can_run_night). Rotating
--    (p_rotate = true) needs a captain / national admin covering
--    the night's campus or an FFSA admin (42501 for a host).
--    Closed night: HU004. The night row is locked, so concurrent
--    first calls return the same link. Never exposes another
--    night's token. pgcrypto lives in schema extensions on prod.
-- 7. hulc_invite_grant + hulc_invite_rollback (R5 N3 / #845 R11):
--    service-role only. One transaction takes the per-email advisory
--    lock, creates the public.users row if missing (recorded in
--    hulc_invite_users so rollback only ever deletes a row the invite
--    made), inserts the hulc_roles grant (and hulc_night_hosts for a
--    host night), and is idempotent on a live grant. hulc_lock_invite
--    is DROPPED: a transaction-scoped lock cannot be held across
--    separate supabase-js RPC calls, so it was unusable.
-- 8. hulc_find_auth_user_by_email: service-role lookup on
--    auth.users by lower(email) = lower(p_email). Returns only
--    id and the app_metadata marker #845 checks (hulc_invite),
--    not the rest of app_metadata. Requested via Lead after
--    Review's #845 round 3 (MF4: the marker belongs in
--    app_metadata, which only the service role can set).
-- 9. hulc_lookup_whatsapp and the no-op capture fields
--    (match_other_campus, self_consent_reopen) stay in 483.
--    Note them for the next 483 fix round; do not drop them here.
--
-- F1b (uniform host list, one row per capture, person_id and
-- stage always NULL) is the accepted default; it already lives
-- in 483 and is not changed here.
--
-- Rollback: supabase/rollbacks/484_hulc_backend_support.sql
-- ============================================================

BEGIN;

-- ── hulc_count_changes ───────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.hulc_count_changes (
  night_id         uuid NOT NULL REFERENCES public.hulc_nights (id) ON DELETE CASCADE,
  kind             text NOT NULL
                   CONSTRAINT hulc_count_changes_kind
                   CHECK (kind IN ('in_room', 'gave_life', 'recommitted', 'healed', 'need_prayer')),
  idempotency_key  text NOT NULL
                   CONSTRAINT hulc_count_changes_key_format
                   CHECK (idempotency_key ~ '^[A-Za-z0-9_-]{16,100}$'),
  delta            integer NOT NULL
                   CONSTRAINT hulc_count_changes_delta
                   CHECK (delta <> 0 AND abs(delta) <= 1000),
  result           integer NOT NULL
                   CONSTRAINT hulc_count_changes_result
                   CHECK (result BETWEEN 0 AND 100000),
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (night_id, kind, idempotency_key)
);

CREATE INDEX IF NOT EXISTS hulc_count_changes_night_kind_idx
  ON public.hulc_count_changes (night_id, kind);

ALTER TABLE public.hulc_count_changes ENABLE ROW LEVEL SECURITY;
-- No policy: the RPC is SECURITY DEFINER. No direct client reads.
REVOKE ALL ON TABLE public.hulc_count_changes FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.hulc_count_changes TO service_role;

-- ── hulc_confidentiality_acceptances ─────────────────────────
CREATE TABLE IF NOT EXISTS public.hulc_confidentiality_acceptances (
  user_id     uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  version     text NOT NULL
              CONSTRAINT hulc_confidentiality_acceptances_version
              CHECK (char_length(btrim(version)) BETWEEN 1 AND 100),
  accepted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, version)
);

CREATE INDEX IF NOT EXISTS hulc_confidentiality_acceptances_version_idx
  ON public.hulc_confidentiality_acceptances (version);

ALTER TABLE public.hulc_confidentiality_acceptances ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Self, FFSA admins and national admins read acceptances"
  ON public.hulc_confidentiality_acceptances;
CREATE POLICY "Self, FFSA admins and national admins read acceptances"
  ON public.hulc_confidentiality_acceptances
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_active_hub_user())
    AND (
         user_id = (SELECT auth.uid())
      OR (SELECT public.is_admin())
      OR (SELECT public.hulc_caller_has_role(ARRAY['national_admin']::text[]))
    )
  );

REVOKE ALL ON TABLE public.hulc_confidentiality_acceptances FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.hulc_confidentiality_acceptances TO authenticated;
GRANT ALL ON TABLE public.hulc_confidentiality_acceptances TO service_role;

-- ── hulc_add_count ───────────────────────────────────────────
-- Same rights, night lock, floor (0) and cap (100000) as
-- hulc_bump_count. A repeat (night, kind, key) returns the
-- stored result and changes nothing, even if the night has
-- since closed.
CREATE OR REPLACE FUNCTION public.hulc_add_count(
  p_night_id         uuid,
  p_kind             text,
  p_delta            integer,
  p_idempotency_key  text
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid   uuid := public.hulc_require_caller();
  v_key   text := NULLIF(btrim(p_idempotency_key), '');
  v_stored integer;
  v_night  public.hulc_nights;
  v_value  integer;
BEGIN
  IF v_key IS NULL OR v_key !~ '^[A-Za-z0-9_-]{16,100}$' THEN
    RAISE EXCEPTION 'invalid_input: idempotency_key is required and must be [A-Za-z0-9_-]{16,100}'
      USING ERRCODE = '22023';
  END IF;

  IF NOT public.hulc_can_see_night(p_night_id) THEN
    RAISE EXCEPTION 'not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public.hulc_can_run_night(p_night_id) THEN
    RAISE EXCEPTION 'forbidden: only a host or captain can run this night' USING ERRCODE = '42501';
  END IF;

  SELECT c.result INTO v_stored
  FROM public.hulc_count_changes c
  WHERE c.night_id = p_night_id AND c.kind = p_kind AND c.idempotency_key = v_key;
  IF FOUND THEN
    RETURN v_stored;
  END IF;

  IF p_delta IS NULL OR p_delta = 0 OR abs(p_delta) > 1000 THEN
    RAISE EXCEPTION 'delta must be between -1000 and 1000, not 0' USING ERRCODE = '22023';
  END IF;

  v_night := public.hulc_lock_open_night(p_night_id);

  -- Re-check after the night lock, in case a concurrent caller
  -- committed the same key first.
  SELECT c.result INTO v_stored
  FROM public.hulc_count_changes c
  WHERE c.night_id = v_night.id AND c.kind = p_kind AND c.idempotency_key = v_key;
  IF FOUND THEN
    RETURN v_stored;
  END IF;

  INSERT INTO public.hulc_night_counts AS c (night_id, kind, value, updated_by, updated_at)
  VALUES (v_night.id, p_kind, LEAST(GREATEST(p_delta, 0), 100000), v_uid, now())
  ON CONFLICT (night_id, kind)
  DO UPDATE SET value = LEAST(GREATEST(c.value + p_delta, 0), 100000),
                updated_by = EXCLUDED.updated_by,
                updated_at = EXCLUDED.updated_at
  RETURNING c.value INTO v_value;

  INSERT INTO public.hulc_count_changes (night_id, kind, idempotency_key, delta, result)
  VALUES (v_night.id, p_kind, v_key, p_delta, v_value)
  ON CONFLICT (night_id, kind, idempotency_key)
  DO UPDATE SET idempotency_key = EXCLUDED.idempotency_key
  RETURNING result INTO v_stored;

  -- If we lost the insert race, the stored result (not our bump)
  -- is what the first writer recorded. Roll the extra bump back.
  IF v_stored IS DISTINCT FROM v_value THEN
    UPDATE public.hulc_night_counts AS c
       SET value = LEAST(GREATEST(c.value - p_delta, 0), 100000),
           updated_by = v_uid,
           updated_at = now()
     WHERE c.night_id = v_night.id AND c.kind = p_kind;
    RETURN v_stored;
  END IF;

  RETURN v_value;
END;
$$;

-- ── hulc_accept_agreement ────────────────────────────────────
-- The ONE place the current agreement version lives. To bump it,
-- ship a new migration that CREATE OR REPLACEs this function with the
-- new string (and nothing else). Old acceptances stay (primary key is
-- user + version), so everyone has to accept the new version again.
-- '2026-12-draft-1' is the placeholder Backend pins today (wording
-- pending POPIA sign-off); the final wording ships by bumping it.
-- Readable by signed-in users and the service role so Backend can
-- show which version to accept.
CREATE OR REPLACE FUNCTION public.hulc_current_agreement_version()
RETURNS text
LANGUAGE sql
STABLE
SET search_path = ''
AS $$ SELECT '2026-12-draft-1'::text $$;

CREATE OR REPLACE FUNCTION public.hulc_accept_agreement(p_version text)
RETURNS public.hulc_confidentiality_acceptances
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid     uuid := public.hulc_require_caller();
  v_version text := NULLIF(btrim(p_version), '');
  v_row     public.hulc_confidentiality_acceptances;
BEGIN
  IF v_version IS NULL OR char_length(v_version) > 100 THEN
    RAISE EXCEPTION 'invalid_input: version is required (1–100 characters)' USING ERRCODE = '22023';
  END IF;
  IF NOT ((SELECT public.is_admin()) OR public.hulc_caller_has_role(ARRAY[
       'national_admin', 'captain', 'core_team', 'host', 'follow_up_helper', 'member'
     ]::text[])) THEN
    RAISE EXCEPTION 'forbidden: a live HULC role is required to accept the agreement'
      USING ERRCODE = '42501';
  END IF;
  -- Only the current version can be accepted (22023 for anything else).
  IF v_version <> public.hulc_current_agreement_version() THEN
    RAISE EXCEPTION 'invalid_input: not the current agreement version' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.hulc_confidentiality_acceptances (user_id, version)
  VALUES (v_uid, v_version)
  ON CONFLICT (user_id, version) DO NOTHING;

  SELECT * INTO v_row
  FROM public.hulc_confidentiality_acceptances
  WHERE user_id = v_uid AND version = v_version;
  RETURN v_row;
END;
$$;

-- ── hulc_assign_owner: current owner may pass NULL ───────────
-- Captain / national admin / FFSA admin assign anyone eligible
-- (or NULL = back to the inbox). Core team may only take an
-- inbox person for themselves. The current owner may pass NULL
-- to release the person back to the inbox. Eligibility and the
-- cap of 5 are enforced by the hulc_people trigger (HU002 / HU001).
-- The 481 people trigger writes the owner_changed timeline row.
CREATE OR REPLACE FUNCTION public.hulc_assign_owner(p_person_id uuid, p_owner_user_id uuid)
RETURNS public.hulc_people
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid           uuid := public.hulc_require_caller();
  v_access        text := public.hulc_person_access(p_person_id);
  v_person        public.hulc_people;
  v_manager       boolean;
  v_self_unassign boolean;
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

  -- Every term is a strict boolean (never NULL): with a NULL owner and
  -- an unowned person, "NULL = uid" would make the whole test NULL and
  -- the IF would silently let an inbox member "release" an unowned
  -- person. Only the current owner (or a captain / admin) can release.
  v_self_unassign := p_owner_user_id IS NULL
                 AND v_person.owner_user_id IS NOT DISTINCT FROM v_uid;

  IF NOT v_manager
     AND NOT (v_access = 'inbox' AND p_owner_user_id IS NOT DISTINCT FROM v_uid)
     AND NOT v_self_unassign THEN
    RAISE EXCEPTION 'forbidden: only a captain can assign someone else' USING ERRCODE = '42501';
  END IF;

  -- Releasing to the inbox (NULL) keeps next_step and clears
  -- next_step_at, so nobody is shown as overdue on an unowned person.
  UPDATE public.hulc_people
     SET owner_user_id = p_owner_user_id,
         next_step_at  = CASE WHEN p_owner_user_id IS NULL THEN NULL ELSE next_step_at END,
         updated_by = v_uid
   WHERE id = p_person_id
  RETURNING * INTO v_person;
  RETURN v_person;
END;
$$;

-- ── hulc_display_names ───────────────────────────────────────
-- Returns users.display_name only, and only for requested ids the
-- caller has a HULC reason to see: HULC role-holders / grantees
-- in an area the caller covers, owners of people the caller can
-- see, timeline actors on rows the caller can read (the hulc_timeline policy: full access to that person), and the caller themselves
-- when they hold a live HULC role. FFSA admins (is_admin) see all
-- requested ids. Unknown or unauthorised ids are omitted.
CREATE OR REPLACE FUNCTION public.hulc_display_names(p_user_ids uuid[])
RETURNS TABLE (user_id uuid, display_name text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_uid uuid := public.hulc_require_caller();
BEGIN
  IF p_user_ids IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT u.id, u.display_name
  FROM public.users u
  WHERE u.id = ANY (p_user_ids)
    AND (
         public.is_admin()
      OR u.id = v_uid
      OR EXISTS (
           SELECT 1
           FROM public.hulc_roles r
           WHERE r.user_id = u.id
             AND r.revoked_at IS NULL
             AND (r.expires_at IS NULL OR r.expires_at > now())
             AND public.hulc_user_role_covers(
                   v_uid,
                   r.campus_id,
                   r.region_id,
                   ARRAY['national_admin', 'captain', 'core_team', 'host', 'follow_up_helper']::text[]
                 )
         )
      OR EXISTS (
           SELECT 1
           FROM public.hulc_people p
           WHERE p.owner_user_id = u.id
             AND public.hulc_can_see_person(p.id)
         )
      OR EXISTS (
           SELECT 1
           FROM public.hulc_timeline t
           WHERE t.actor_user_id = u.id
             AND public.hulc_can_see_private(t.person_id)
         )
    );
END;
$$;

-- ── hulc_ensure_night_link ───────────────────────────────────
-- p_rotate = false: return the live link, creating it if none.
-- p_rotate = true: revoke the live link and issue a new token;
-- captain / national admin covering the night's campus or FFSA
-- admin only (a host gets 42501). Closed night: HU004. The night
-- row is locked (hulc_lock_open_night), so two concurrent first
-- calls return the same link instead of a 23505.
CREATE OR REPLACE FUNCTION public.hulc_ensure_night_link(
  p_night_id uuid,
  p_rotate   boolean DEFAULT false
)
RETURNS public.hulc_connect_links
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid   uuid := public.hulc_require_caller();
  v_night public.hulc_nights;
  v_link  public.hulc_connect_links;
  v_token text;
BEGIN
  IF NOT public.hulc_can_see_night(p_night_id) THEN
    RAISE EXCEPTION 'not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public.hulc_can_run_night(p_night_id) THEN
    RAISE EXCEPTION 'forbidden: only a host or captain can manage this night''s link' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_night FROM public.hulc_nights WHERE id = p_night_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not found' USING ERRCODE = 'P0002';
  END IF;

  IF COALESCE(p_rotate, false)
     AND NOT (public.is_admin()
              OR public.hulc_role_covers(v_night.campus_id, NULL, ARRAY['national_admin', 'captain']::text[])) THEN
    RAISE EXCEPTION 'forbidden: only a captain or admin can rotate this night''s link' USING ERRCODE = '42501';
  END IF;

  -- Locks the night row; HU004 when the night is closed.
  v_night := public.hulc_lock_open_night(p_night_id);

  SELECT * INTO v_link
  FROM public.hulc_connect_links
  WHERE night_id = v_night.id AND revoked_at IS NULL;

  IF FOUND AND NOT COALESCE(p_rotate, false) THEN
    RETURN v_link;
  END IF;

  IF FOUND THEN
    UPDATE public.hulc_connect_links
       SET revoked_at = now()
     WHERE id = v_link.id;
  END IF;

  v_token := rtrim(translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/', '-_'), '=');

  INSERT INTO public.hulc_connect_links (token, campus_id, night_id, created_by)
  VALUES (v_token, v_night.campus_id, v_night.id, v_uid)
  RETURNING * INTO v_link;

  RETURN v_link;
END;
$$;

-- ── hulc_invite_users (ledger) ───────────────────────────────
-- One row per public.users row that hulc_invite_grant created, so
-- hulc_invite_rollback can delete only a row the invite made and
-- never a pre-existing Hub account. Service role only.
CREATE TABLE IF NOT EXISTS public.hulc_invite_users (
  user_id    uuid PRIMARY KEY REFERENCES public.users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.hulc_invite_users ENABLE ROW LEVEL SECURITY;
-- No policy: only the SECURITY DEFINER RPCs touch it.
REVOKE ALL ON TABLE public.hulc_invite_users FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.hulc_invite_users TO service_role;

-- hulc_lock_invite was a transaction-scoped lock that supabase-js
-- could never hold across calls. Replaced by hulc_invite_grant.
DROP FUNCTION IF EXISTS public.hulc_lock_invite(text);

-- ── hulc_invite_grant ────────────────────────────────────────
-- Service role only. ONE transaction:
--   1. pg_advisory_xact_lock(hashtext('hulc_invite:' || lower(btrim(email))))
--   2. if a public.users row already exists for p_user_id and its
--      email is non-NULL and is not lower(trim(p_email)), raise
--      22023 (SELECT u.email only, never the whole row). Otherwise
--      insert public.users (id, email) when no row exists (every
--      other column has a default; id is the only NOT NULL column
--      without one), and note it in hulc_invite_users
--   3. a live grant (same user + role + area, not revoked, not
--      expired) is returned with created = false. If p_expires_at is
--      later than that grant's expiry, the expiry is extended (a
--      host invited to a later night). Otherwise insert hulc_roles.
--   4. role host with p_night_id: insert hulc_night_hosts (also on the
--      created = false path, so a later night is added).
-- Scope is derived: campus when p_campus_id, region when p_region_id,
-- national when neither (national_admin). Both set is 22023. The
-- hulc_roles CHECKs and the 479 triggers still apply (23514 for a
-- role / scope mismatch, HU001 core team cap, 23503 unknown
-- user / area / granted_by). Authorisation of the inviter is the
-- caller's job (service role); this does not check p_granted_by.
CREATE OR REPLACE FUNCTION public.hulc_invite_grant(
  p_email       text,
  p_user_id     uuid,
  p_role        text,
  p_campus_id   uuid,
  p_region_id   uuid,
  p_night_id    uuid,
  p_expires_at  timestamptz,
  p_granted_by  uuid,
  p_note        text
)
RETURNS TABLE (
  id uuid, user_id uuid, role text, scope_type text,
  region_id uuid, campus_id uuid, granted_by uuid, granted_at timestamptz,
  expires_at timestamptz, revoked_at timestamptz, revoked_by uuid, note text,
  created_at timestamptz, updated_at timestamptz, created boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_email   text := lower(btrim(COALESCE(p_email, '')));
  v_scope   text;
  v_row     public.hulc_roles;
  v_created        boolean := false;
  v_rows           integer;
  v_existing_email text;
  v_zero           constant uuid := '00000000-0000-0000-0000-000000000000';
BEGIN
  IF v_email = '' THEN
    RAISE EXCEPTION 'invalid_input: email is required' USING ERRCODE = '22023';
  END IF;
  IF p_user_id IS NULL OR p_role IS NULL THEN
    RAISE EXCEPTION 'invalid_input: user and role are required' USING ERRCODE = '22023';
  END IF;
  IF p_campus_id IS NOT NULL AND p_region_id IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_input: give a campus or a region, not both' USING ERRCODE = '22023';
  END IF;
  v_scope := CASE WHEN p_campus_id IS NOT NULL THEN 'campus'
                  WHEN p_region_id IS NOT NULL THEN 'region'
                  ELSE 'national' END;
  IF p_night_id IS NOT NULL THEN
    IF p_role <> 'host' THEN
      RAISE EXCEPTION 'invalid_input: a night is only for the host role' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (
         SELECT 1 FROM public.hulc_nights n
          WHERE n.id = p_night_id AND n.campus_id IS NOT DISTINCT FROM p_campus_id
       ) THEN
      RAISE EXCEPTION 'invalid_input: night not found at this campus' USING ERRCODE = '22023';
    END IF;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('hulc_invite:' || v_email));

  -- Rev 9: if a users row already exists, its non-NULL email must
  -- equal lower(trim(p_email)). Select only the email column (never
  -- the whole users row).
  SELECT u.email INTO v_existing_email
    FROM public.users u
   WHERE u.id = p_user_id;
  IF v_existing_email IS NOT NULL
     AND lower(btrim(v_existing_email)) IS DISTINCT FROM v_email THEN
    RAISE EXCEPTION 'invalid_input: email does not match the existing users row'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.users (id, email)
  VALUES (p_user_id, v_email)
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 1 THEN
    INSERT INTO public.hulc_invite_users (user_id) VALUES (p_user_id) ON CONFLICT DO NOTHING;
  END IF;

  SELECT * INTO v_row
  FROM public.hulc_roles r
  WHERE r.user_id = p_user_id
    AND r.role = p_role
    AND r.scope_type = v_scope
    AND COALESCE(r.campus_id, r.region_id, v_zero) = COALESCE(p_campus_id, p_region_id, v_zero)
    AND r.revoked_at IS NULL
    AND (r.expires_at IS NULL OR r.expires_at > now())
  FOR UPDATE;

  IF FOUND THEN
    IF p_expires_at IS NOT NULL AND v_row.expires_at IS NOT NULL AND p_expires_at > v_row.expires_at THEN
      UPDATE public.hulc_roles r SET expires_at = p_expires_at
       WHERE r.id = v_row.id
      RETURNING * INTO v_row;
    END IF;
  ELSE
    BEGIN
      INSERT INTO public.hulc_roles (user_id, role, scope_type, region_id, campus_id, granted_by, expires_at, note)
      VALUES (p_user_id, p_role, v_scope, p_region_id, p_campus_id, p_granted_by, p_expires_at, p_note)
      RETURNING * INTO v_row;
      v_created := true;
    EXCEPTION WHEN unique_violation THEN
      -- Lost a race to a writer that did not take the email lock.
      SELECT * INTO v_row
      FROM public.hulc_roles r
      WHERE r.user_id = p_user_id AND r.role = p_role AND r.scope_type = v_scope
        AND COALESCE(r.campus_id, r.region_id, v_zero) = COALESCE(p_campus_id, p_region_id, v_zero)
        AND r.revoked_at IS NULL;
      v_created := false;
    END;
  END IF;

  IF p_role = 'host' AND p_night_id IS NOT NULL THEN
    INSERT INTO public.hulc_night_hosts (night_id, user_id, added_by)
    VALUES (p_night_id, p_user_id, p_granted_by)
    ON CONFLICT DO NOTHING;
  END IF;

  RETURN QUERY SELECT v_row.id, v_row.user_id, v_row.role, v_row.scope_type,
                      v_row.region_id, v_row.campus_id, v_row.granted_by, v_row.granted_at,
                      v_row.expires_at, v_row.revoked_at, v_row.revoked_by, v_row.note,
                      v_row.created_at, v_row.updated_at, v_created;
END;
$$;

-- ── hulc_invite_rollback ─────────────────────────────────────
-- Service role only. Same per-email lock as hulc_invite_grant, so
-- the "has a grant?" check and the delete are one atomic step (#845
-- R11). Deletes the public.users row (and, by cascade, its
-- hulc_night_hosts) ONLY when
--   * the user holds NO hulc_roles row at all (revoked included),
--   * hulc_invite_users says hulc_invite_grant created that row, and
--   * the row's email still equals lower(btrim(p_email)).
-- It never touches auth.users: Backend deletes the auth user itself
-- only when status = 'deleted' or status = 'none'. If status is
-- 'kept_referenced', 'kept_not_invite' or 'has_roles', Backend MUST
-- keep the auth user.
-- Returns (users_row_deleted, has_roles, status) where status is one
-- of: deleted, none, kept_not_invite, kept_referenced, has_roles.
-- CREATE OR REPLACE cannot change the return type, so drop first.
DROP FUNCTION IF EXISTS public.hulc_invite_rollback(uuid, text);
CREATE OR REPLACE FUNCTION public.hulc_invite_rollback(p_user_id uuid, p_email text)
RETURNS TABLE (users_row_deleted boolean, has_roles boolean, status text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_email text := lower(btrim(COALESCE(p_email, '')));
  v_rows  integer;
BEGIN
  IF v_email = '' OR p_user_id IS NULL THEN
    RAISE EXCEPTION 'invalid_input: user and email are required' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('hulc_invite:' || v_email));

  IF EXISTS (SELECT 1 FROM public.hulc_roles r WHERE r.user_id = p_user_id) THEN
    RETURN QUERY SELECT false, true, 'has_roles'::text;
    RETURN;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user_id) THEN
    RETURN QUERY SELECT false, false, 'none'::text;
    RETURN;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.hulc_invite_users i WHERE i.user_id = p_user_id)
     OR NOT EXISTS (
          SELECT 1 FROM public.users u
           WHERE u.id = p_user_id
             AND lower(btrim(COALESCE(u.email, ''))) = v_email
        ) THEN
    RETURN QUERY SELECT false, false, 'kept_not_invite'::text;
    RETURN;
  END IF;

  BEGIN
    DELETE FROM public.users u
     WHERE u.id = p_user_id
       AND lower(btrim(COALESCE(u.email, ''))) = v_email;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
  EXCEPTION
    WHEN foreign_key_violation OR restrict_violation THEN
      RETURN QUERY SELECT false, false, 'kept_referenced'::text;
      RETURN;
  END;

  IF v_rows > 0 THEN
    RETURN QUERY SELECT true, false, 'deleted'::text;
  ELSE
    RETURN QUERY SELECT false, false, 'kept_not_invite'::text;
  END IF;
END;
$$;

-- ── hulc_find_auth_user_by_email ─────────────────────────────
-- Service role only. Exact case-insensitive email match on
-- auth.users. Returns id and the app_metadata.hulc_invite
-- marker (#845 HULC_INVITE_MARK) as a boolean: true only when
-- the JSON value is the boolean true (the check #845 uses).
-- Does not return email or the rest of app_metadata.
-- Ordered by created_at, id so a repeat email is deterministic
-- (GoTrue can leave more than one row). Return shape is unchanged.
CREATE OR REPLACE FUNCTION public.hulc_find_auth_user_by_email(p_email text)
RETURNS TABLE (id uuid, hulc_invite boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_email text := lower(btrim(COALESCE(p_email, '')));
BEGIN
  IF v_email = '' THEN
    RETURN;
  END IF;
  RETURN QUERY
  SELECT u.id,
         COALESCE((u.raw_app_meta_data -> 'hulc_invite') = 'true'::jsonb, false)
  FROM auth.users u
  WHERE lower(u.email) = v_email
  ORDER BY u.created_at, u.id;
END;
$$;

REVOKE ALL ON FUNCTION public.hulc_add_count(uuid, text, integer, text)              FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_current_agreement_version()                      FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_accept_agreement(text)                           FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_display_names(uuid[])                            FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_ensure_night_link(uuid, boolean)                 FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_invite_grant(text, uuid, text, uuid, uuid, uuid, timestamptz, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hulc_invite_rollback(uuid, text)                      FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hulc_find_auth_user_by_email(text)                    FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.hulc_add_count(uuid, text, integer, text)           TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_current_agreement_version()                    TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_accept_agreement(text)                         TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_display_names(uuid[])                          TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_ensure_night_link(uuid, boolean)               TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_invite_grant(text, uuid, text, uuid, uuid, uuid, timestamptz, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.hulc_invite_rollback(uuid, text)                    TO service_role;
GRANT EXECUTE ON FUNCTION public.hulc_find_auth_user_by_email(text)                  TO service_role;

COMMIT;
