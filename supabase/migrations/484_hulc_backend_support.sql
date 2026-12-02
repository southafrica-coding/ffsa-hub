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
-- 2. hulc_confidentiality_acceptances + hulc_accept_agreement.
--    SELECT: the user themselves, FFSA admin / super_admin
--    (is_admin), and live national admins. Captains do not read
--    other users' rows (Lead default). No direct writes.
-- 3. hulc_assign_owner(..., NULL) allowed when the caller is the
--    person's current owner. Timeline comes from the 481 trigger.
--    Other callers keep the 482 rules.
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
--    national admin, FFSA admin (hulc_can_run_night). Never
--    exposes another night's token.
-- 7. hulc_lock_invite: service-role advisory lock, same
--    transaction as the invite insert. hulc_roles_live_uidx
--    already prevents two unrevoked grants for the same user +
--    role + area; it does not by itself serialize two invites
--    for the same email before a user row exists.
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

  v_self_unassign := p_owner_user_id IS NULL AND v_person.owner_user_id = v_uid;

  IF NOT v_manager
     AND NOT (v_access = 'inbox' AND p_owner_user_id = v_uid)
     AND NOT v_self_unassign THEN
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

-- ── hulc_display_names ───────────────────────────────────────
-- Returns users.display_name only, and only for requested ids the
-- caller has a HULC reason to see: HULC role-holders / grantees
-- in an area the caller covers, owners of people the caller can
-- see, timeline actors on those people, and the caller themselves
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
             AND public.hulc_can_see_person(t.person_id)
         )
    );
END;
$$;

-- ── hulc_ensure_night_link ───────────────────────────────────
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

  SELECT * INTO v_link
  FROM public.hulc_connect_links
  WHERE night_id = v_night.id AND revoked_at IS NULL;

  IF FOUND AND NOT COALESCE(p_rotate, false) THEN
    RETURN v_link;
  END IF;

  IF FOUND AND COALESCE(p_rotate, false) THEN
    UPDATE public.hulc_connect_links
       SET revoked_at = now()
     WHERE id = v_link.id;
  END IF;

  v_token := rtrim(translate(encode(public.gen_random_bytes(24), 'base64'), '+/', '-_'), '=');

  INSERT INTO public.hulc_connect_links (token, campus_id, night_id, created_by)
  VALUES (v_token, v_night.campus_id, v_night.id, v_uid)
  RETURNING * INTO v_link;

  RETURN v_link;
END;
$$;

-- ── hulc_lock_invite ─────────────────────────────────────────
-- Take a transaction-scoped advisory lock for this email so
-- concurrent invite attempts serialize. MUST be called in the
-- same transaction as the invite / grant insert. The unique
-- index public.hulc_roles_live_uidx already prevents two
-- unrevoked grants for the same user + role + area (23505).
-- It does not lock two in-flight invites that have not yet
-- created a user or grant row; this lock covers that window.
CREATE OR REPLACE FUNCTION public.hulc_lock_invite(p_email text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_email text := lower(btrim(COALESCE(p_email, '')));
BEGIN
  -- EXECUTE is granted to service_role only. Call this in the same
  -- transaction as the invite / grant insert.
  IF v_email IS NULL OR v_email = '' THEN
    RAISE EXCEPTION 'invalid_input: email is required' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('hulc_invite:' || v_email));
END;
$$;


-- ── hulc_find_auth_user_by_email ─────────────────────────────
-- Service role only. Exact case-insensitive email match on
-- auth.users. Returns id and the app_metadata.hulc_invite
-- marker (#845 HULC_INVITE_MARK) as a boolean: true only when
-- the JSON value is the boolean true (the check #845 uses).
-- Does not return email or the rest of app_metadata.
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
  WHERE lower(u.email) = v_email;
END;
$$;

REVOKE ALL ON FUNCTION public.hulc_add_count(uuid, text, integer, text)              FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_accept_agreement(text)                           FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_display_names(uuid[])                            FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_ensure_night_link(uuid, boolean)                 FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_lock_invite(text)                                FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hulc_find_auth_user_by_email(text)                    FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.hulc_add_count(uuid, text, integer, text)           TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_accept_agreement(text)                         TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_display_names(uuid[])                          TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_ensure_night_link(uuid, boolean)               TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_lock_invite(text)                              TO service_role;
GRANT EXECUTE ON FUNCTION public.hulc_find_auth_user_by_email(text)                  TO service_role;

COMMIT;
