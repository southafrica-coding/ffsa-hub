-- ============================================================
-- FFSA Hub — Migration 483: HULC capture, counters, host reads, opt-out reversal
-- ============================================================
-- HULC phase 1, Data lane, part 5 (479–483). Needs 479–482.
-- Additive: no existing function name or signature changes.
--
--   hulc_capture(p jsonb)            SERVICE ROLE ONLY. One call, one
--                                    transaction: idempotent capture,
--                                    WhatsApp dedupe, people +
--                                    contacts + capture + responses +
--                                    prayer need. Never writes
--                                    contacts / CRM.
--   hulc_bump_count(night, kind, n)  atomic counter increment, floor 0.
--   hulc_night_capture_counts(night) counts only: people added, by source.
--   hulc_host_night_people(night)    the ONLY way a host sees the people
--                                    captured at their night. One row
--                                    per capture (MF1 addendum); typed
--                                    name. Every self-submitted card
--                                    (connect_card / after_the_night)
--                                    is shown as 'Card guest' (Lead
--                                    default, provisional).
--   hulc_night_held_captures(night)  night-campus captain / national
--                                    admin in scope / FFSA admin: typed
--                                    name + held answers for out-of-
--                                    scope captures, no person link
--                                    (D4b, provisional).
--   hulc_reverse_opt_out(person, reason)  captain / national admin /
--                                    FFSA admin only, reason required
--                                    (decision D1). On a same-campus
--                                    person, also attaches that
--                                    person's in-scope held answers
--                                    in the same transaction.
--   hulc_confirm_reconnect(request, reason)  same callers; attaches
--                                    that request's held answers,
--                                    clears the opt-out, resolves the
--                                    request (provisional).
--   hulc_attach_held_capture(capture, reason)  captains / national /
--                                    FFSA admin only (not core-team
--                                    owners). Unauthorised callers
--                                    always get P0002, whatever the
--                                    row state. Attaches out-of-scope
--                                    held answers without revealing
--                                    the person to hosts (provisional).
--
--   hulc_lookup_whatsapp(...)      SERVICE ROLE ONLY. Same redaction
--                                    as hulc_capture for an
--                                    out-of-scope number match (D4).
--
-- PROVISIONAL, PENDING JACK (Lead's defaults, 2 Dec 2026):
--   D1  Only a captain or national admin in scope, or an FFSA admin,
--       reverses an opt-out. hulc_set_stage cannot.
--   D2  Hosts see host-level fields only (no next_step, no full row).
--       Core inbox sees next_step but not prayer needs.
--   D3  A core member who is also a host sees other core members'
--       people only at host level, only for their own night.
--   D4  Phone matching stays national. An out-of-scope match (the
--       person's campus is not the night's / payload campus) keeps
--       the capture on the night, returns no person_id and no
--       owner_user_id, and holds answers off the person row.
--       p.match_other_campus is a no-op (superseded). self_consent
--       reopen never applies out of scope.
--
-- hulc_capture input (jsonb object; unknown keys ignored):
--   idempotency_key  text, REQUIRED, [A-Za-z0-9_-]{16,100}. Missing or
--                    bad format → 22023. Repeat → already_saved.
--   source           connect_card | host_added | after_the_night (required)
--   night_id         uuid. campus is taken from the night; a different
--                    campus_id is refused (22023). A CLOSED night refuses
--                    connect_card and host_added (HU004); after_the_night
--                    is still accepted. scheduled / open / ended accept.
--   campus_id, region_id, inbox_scope  routing when there is no night
--   first_name (required), last_name, is_minor, school_name,
--                    On a match, a newly typed last_name or email is
--                    kept on the capture (submitted_*) and does not
--                    overwrite the person.
--   year_of_study, residence, home_church, new_place, no_contact
--   whatsapp_e164, email, shared_phone       adults only
--   guardian_name, guardian_whatsapp_e164, guardian_relationship  minors only
--   consent_given, consent_text_id, consent_wording
--                    consent_given is true only when the person ticks
--                    it themselves. Host attestation never sets it.
--   consent_attested_by_host, attested_by
--                    Host-attested consent (provisional, pending Jack).
--                    Allowed only for source=host_added (not
--                    after_the_night or connect_card), with a night.
--                    attested_by must be the caller or captured_by,
--                    and a live host or captain for that night
--                    (else 22023 / 42501). Attestation does not count
--                    as consent_given (answers, reconnect, minors).
--   captured_by      uuid of the signed-in host / helper, if any
--   contact_id       optional CRM contacts.id Backend already created
--   responses        text[] of faith responses  (adults only)
--   prayer_need      text                        (adults only)
--
-- hulc_capture returns one row (Backend reads columns by name; new
-- columns are appended):
--   person_id, outcome ('created' | 'matched' | 'already_saved'),
--   owner_user_id, capture_id, contact_id,
--   out_of_scope_match, reconnect_requested
-- person_id and owner_user_id are NULL when out_of_scope_match is true.
--
-- Extra input keys:
--   match_other_campus    accepted and ignored (D4 superseded 'no_night')
--   self_consent_reopen   accepted and ignored (a no-op). Lead withdrew
--                         automatic reopen: a public resubmit does not
--                         prove ownership. The key is kept so Backend
--                         may still send it without error.
--
-- Opted-out match with consent_given and source = connect_card
-- (in-scope or out-of-scope; provisional, pending Jack):
--   the person stays opted out; this card's answers are held
--   (hulc_held_answers); one open hulc_reconnect_requests row
--   per person (captains / national admins in scope, or FFSA
--   admin); a later consented card links its held answers to
--   that request and does not write another timeline row; a
--   reconnect_requested timeline row is written on the first
--   request; the call returns reconnect_requested = true.
--   hulc_confirm_reconnect attaches every linked held capture
--   and clears the opt-out. hulc_reverse_opt_out clears the
--   opt-out and resolves open reconnect requests without
--   attaching answers.
--
-- Gap "added" (MF2, provisional): hulc_night_gap_status counts
-- a response once per capture, from person_responses or from
-- unapplied held answers, so out-of-scope and opted-out guests
-- who ticked a response count and the night can close. Confirm
-- or attach does not double-count.
--
-- Error codes: 22023 bad input (also unparseable values); HU004 night
-- closed; HU005 / HU006 minor rules; 23514 CHECK (bad enum or format,
-- consent without wording); 23503 unknown FK (captured_by, contact_id,
-- consent_text_id); 42501 for any caller but the service role.
--
-- NOT APPLIED. Applying anywhere is Jack's call.
-- Rollback: supabase/rollbacks/483_hulc_capture_host_reads.sql
-- ============================================================

BEGIN;

-- D4 (PROVISIONAL, PENDING JACK): an out-of-scope match keeps the
-- capture on the night, with person_id NULL so the host list shows
-- only the name that was typed. The matched person is recorded in
-- matched_person_id (never returned to the host) and any answers are
-- held in hulc_held_answers, visible only with full access, plus a
-- timeline row on that person. Phone matching stays national.
-- p.match_other_campus is accepted and ignored (the earlier
-- 'no_night' placement was superseded by D4; there is no other mode).

ALTER TABLE public.hulc_captures
  ALTER COLUMN person_id DROP NOT NULL;

ALTER TABLE public.hulc_captures
  ADD COLUMN IF NOT EXISTS submitted_first_name text,
  ADD COLUMN IF NOT EXISTS matched_person_id uuid REFERENCES public.hulc_people (id) ON DELETE SET NULL;

ALTER TABLE public.hulc_captures
  DROP CONSTRAINT IF EXISTS hulc_captures_submitted_first_name_len;
ALTER TABLE public.hulc_captures
  ADD CONSTRAINT hulc_captures_submitted_first_name_len
  CHECK (
    submitted_first_name IS NULL
    OR (
      submitted_first_name = btrim(submitted_first_name, U&' \0009\000A\000D\00A0\200B\200C\200D\2060\FEFF')
      AND char_length(submitted_first_name) BETWEEN 1 AND 80
      AND translate(submitted_first_name, U&' \0009\000A\000D\00A0\200B\200C\200D\2060\FEFF', '') <> ''
    )
  );

ALTER TABLE public.hulc_captures
  DROP CONSTRAINT IF EXISTS hulc_captures_person_or_held;
ALTER TABLE public.hulc_captures
  ADD CONSTRAINT hulc_captures_person_or_held
  CHECK (
    (person_id IS NOT NULL AND matched_person_id IS NULL)
    OR (person_id IS NULL AND matched_person_id IS NOT NULL AND submitted_first_name IS NOT NULL)
  );

CREATE INDEX IF NOT EXISTS hulc_captures_matched_person_id_idx
  ON public.hulc_captures (matched_person_id) WHERE matched_person_id IS NOT NULL;

-- MF-3 (R5): host-level people_added counts distinct TYPED numbers,
-- not people, so merges can never show through. The grouping key
-- lives on a PRIVATE side table (not a column on hulc_captures),
-- so a SELECT * on captures can never return it. number_key is
-- md5(typed whatsapp_e164) set by hulc_capture; no row is written
-- for minors, shared phones or cards with no number (those count
-- once per capture). No RPC returns it, and the number itself is
-- not stored on the capture.
--
-- RLS on, no policy, no grants to PUBLIC / anon / authenticated /
-- service_role. Only SECURITY DEFINER RPCs (running as the table
-- owner) can read or write it.
-- TODO: replace md5(number) with HMAC using a server-side secret
-- (optional per-night salt). Do not put the secret in a migration
-- or in this repo.
CREATE TABLE IF NOT EXISTS public.hulc_capture_number_keys (
  capture_id uuid PRIMARY KEY REFERENCES public.hulc_captures (id) ON DELETE CASCADE,
  number_key text NOT NULL
);
ALTER TABLE public.hulc_capture_number_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.hulc_capture_number_keys FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public.hulc_captures
  ADD COLUMN IF NOT EXISTS submitted_last_name text,
  ADD COLUMN IF NOT EXISTS submitted_email text,
  ADD COLUMN IF NOT EXISTS consent_attested_by_host boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS attested_by uuid REFERENCES public.users (id) ON DELETE RESTRICT;

ALTER TABLE public.hulc_captures
  DROP CONSTRAINT IF EXISTS hulc_captures_submitted_last_name_len;
ALTER TABLE public.hulc_captures
  ADD CONSTRAINT hulc_captures_submitted_last_name_len
  CHECK (
    submitted_last_name IS NULL
    OR (
      submitted_last_name = btrim(submitted_last_name, U&' \0009\000A\000D\00A0\200B\200C\200D\2060\FEFF')
      AND char_length(submitted_last_name) BETWEEN 1 AND 80
      AND translate(submitted_last_name, U&' \0009\000A\000D\00A0\200B\200C\200D\2060\FEFF', '') <> ''
    )
  );

ALTER TABLE public.hulc_captures
  DROP CONSTRAINT IF EXISTS hulc_captures_submitted_email;
ALTER TABLE public.hulc_captures
  ADD CONSTRAINT hulc_captures_submitted_email
  CHECK (
    submitted_email IS NULL
    OR (
      char_length(submitted_email) BETWEEN 3 AND 254
      AND submitted_email = lower(submitted_email)
      AND submitted_email ~ '^[^@[:space:]]+@[^@[:space:]]+$'
    )
  );

ALTER TABLE public.hulc_captures
  DROP CONSTRAINT IF EXISTS hulc_captures_host_attestation;
ALTER TABLE public.hulc_captures
  ADD CONSTRAINT hulc_captures_host_attestation
  CHECK (
    (NOT consent_attested_by_host AND attested_by IS NULL)
    OR (consent_attested_by_host AND attested_by IS NOT NULL AND source = 'host_added')
  );

CREATE INDEX IF NOT EXISTS hulc_captures_attested_by_idx
  ON public.hulc_captures (attested_by) WHERE attested_by IS NOT NULL;

-- Captains / owners of the matched person (full access only) can read
-- the held capture row. Inbox and hosts cannot. is_admin() still passes.
DROP POLICY IF EXISTS "HULC roles in scope and admins read captures" ON public.hulc_captures;
CREATE POLICY "HULC roles in scope and admins read captures"
  ON public.hulc_captures
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_active_hub_user())
    AND (
      (SELECT public.is_admin())
      OR public.hulc_can_see_capture(person_id, night_id)
      OR (matched_person_id IS NOT NULL AND public.hulc_can_see_private(matched_person_id))
    )
  );

ALTER TABLE public.hulc_timeline DROP CONSTRAINT IF EXISTS hulc_timeline_kind;
ALTER TABLE public.hulc_timeline
  ADD CONSTRAINT hulc_timeline_kind
  CHECK (kind IN (
    'captured', 'stage_changed', 'side_state_changed', 'owner_changed',
    'next_step_changed', 'contact_logged', 'opt_out_reversed',
    'out_of_scope_capture', 'reconnect_requested',
    'reconnect_confirmed', 'held_answers_attached'
  ));

-- Out-of-scope captures have person_id NULL: write the D4 timeline
-- row on the matched person instead of a 'captured' row (person_id
-- is required on the timeline).
CREATE OR REPLACE FUNCTION public.hulc_captures_timeline()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.person_id IS NOT NULL THEN
    INSERT INTO public.hulc_timeline (person_id, kind, to_value, night_id, actor_user_id)
    VALUES (NEW.person_id, 'captured', NEW.source, NEW.night_id, COALESCE((SELECT auth.uid()), NEW.captured_by));
  ELSIF NEW.matched_person_id IS NOT NULL THEN
    INSERT INTO public.hulc_timeline (person_id, kind, from_value, to_value, night_id, actor_user_id)
    VALUES (
      NEW.matched_person_id,
      'out_of_scope_capture',
      NEW.id::text,
      'held_answers',
      NEW.night_id,
      COALESCE((SELECT auth.uid()), NEW.captured_by)
    );
  END IF;
  RETURN NULL;
END;
$$;

CREATE TABLE IF NOT EXISTS public.hulc_held_answers (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  capture_id             uuid NOT NULL REFERENCES public.hulc_captures (id) ON DELETE CASCADE,
  person_id              uuid NOT NULL REFERENCES public.hulc_people (id) ON DELETE CASCADE,
  responses              text[] NOT NULL DEFAULT '{}',
  prayer_need            text,
  submitted_first_name   text NOT NULL,
  created_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hulc_held_answers_capture_key UNIQUE (capture_id),
  CONSTRAINT hulc_held_answers_prayer_len
    CHECK (prayer_need IS NULL OR char_length(prayer_need) BETWEEN 1 AND 2000),
  CONSTRAINT hulc_held_answers_name_len
    CHECK (
      submitted_first_name = btrim(submitted_first_name, U&' \0009\000A\000D\00A0\200B\200C\200D\2060\FEFF')
      AND char_length(submitted_first_name) BETWEEN 1 AND 80
    ),
  CONSTRAINT hulc_held_answers_responses
    CHECK (responses <@ ARRAY['gave_life', 'recommitted', 'healed', 'wants_to_join', 'need_prayer', 'just_visiting']::text[])
);

CREATE INDEX IF NOT EXISTS hulc_held_answers_person_id_idx ON public.hulc_held_answers (person_id);

ALTER TABLE public.hulc_held_answers
  ADD COLUMN IF NOT EXISTS applied_at timestamptz,
  ADD COLUMN IF NOT EXISTS applied_by uuid REFERENCES public.users (id) ON DELETE SET NULL;
ALTER TABLE public.hulc_held_answers
  DROP CONSTRAINT IF EXISTS hulc_held_answers_applied_shape;
ALTER TABLE public.hulc_held_answers
  ADD CONSTRAINT hulc_held_answers_applied_shape
  CHECK ((applied_at IS NULL) = (applied_by IS NULL));
CREATE INDEX IF NOT EXISTS hulc_held_answers_applied_by_idx
  ON public.hulc_held_answers (applied_by) WHERE applied_by IS NOT NULL;

ALTER TABLE public.hulc_held_answers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Full access only reads held answers" ON public.hulc_held_answers;
CREATE POLICY "Full access only reads held answers"
  ON public.hulc_held_answers
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_active_hub_user())
    AND ((SELECT public.is_admin()) OR public.hulc_can_see_private(person_id))
  );

REVOKE ALL ON TABLE public.hulc_held_answers FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.hulc_held_answers TO authenticated;
GRANT ALL ON TABLE public.hulc_held_answers TO service_role;

-- Held "wants to reconnect" record (provisional, pending Jack).
-- Created when an opted-out person is matched from a consented
-- connect card. Only a captain or national admin in scope, or an
-- FFSA admin, can read it; hosts and core-team owners cannot.
-- hulc_reverse_opt_out resolves open rows for the person.
CREATE TABLE IF NOT EXISTS public.hulc_reconnect_requests (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id    uuid NOT NULL REFERENCES public.hulc_people (id) ON DELETE CASCADE,
  capture_id   uuid NOT NULL REFERENCES public.hulc_captures (id) ON DELETE CASCADE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  resolved_at  timestamptz,
  resolved_by  uuid REFERENCES public.users (id) ON DELETE SET NULL,
  CONSTRAINT hulc_reconnect_requests_capture_key UNIQUE (capture_id),
  CONSTRAINT hulc_reconnect_requests_resolved_shape
    CHECK ((resolved_at IS NULL) = (resolved_by IS NULL))
);

DROP INDEX IF EXISTS public.hulc_reconnect_requests_person_open_idx;
-- Nit 2: one open reconnect request per person. Resubmits link to it
-- (hulc_held_answers.request_id) and do not write another timeline row.
CREATE UNIQUE INDEX IF NOT EXISTS hulc_reconnect_requests_one_open_person
  ON public.hulc_reconnect_requests (person_id) WHERE resolved_at IS NULL;
CREATE INDEX IF NOT EXISTS hulc_reconnect_requests_person_id_idx
  ON public.hulc_reconnect_requests (person_id);

ALTER TABLE public.hulc_held_answers
  ADD COLUMN IF NOT EXISTS request_id uuid REFERENCES public.hulc_reconnect_requests (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS hulc_held_answers_request_id_idx
  ON public.hulc_held_answers (request_id) WHERE request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS hulc_reconnect_requests_resolved_by_idx
  ON public.hulc_reconnect_requests (resolved_by) WHERE resolved_by IS NOT NULL;

CREATE OR REPLACE FUNCTION public.hulc_can_see_reconnect(p_person_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.is_admin()
      OR public.hulc_user_role_covers(
           (SELECT auth.uid()),
           (SELECT p.campus_id FROM public.hulc_people p WHERE p.id = p_person_id),
           (SELECT p.region_id FROM public.hulc_people p WHERE p.id = p_person_id),
           ARRAY['national_admin', 'captain']
         );
$$;

ALTER TABLE public.hulc_reconnect_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Captains and national admins read reconnect requests" ON public.hulc_reconnect_requests;
CREATE POLICY "Captains and national admins read reconnect requests"
  ON public.hulc_reconnect_requests
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_active_hub_user())
    AND ((SELECT public.is_admin()) OR public.hulc_can_see_reconnect(person_id))
  );

REVOKE ALL ON TABLE public.hulc_reconnect_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.hulc_reconnect_requests TO authenticated;
GRANT ALL ON TABLE public.hulc_reconnect_requests TO service_role;

-- Same scope rule as hulc_capture / hulc_lookup_whatsapp: a match is
-- in scope iff the person's campus_id is not distinct from the
-- capture's target campus (the night's campus, or campus_id when
-- there is no night).
CREATE OR REPLACE FUNCTION public.hulc_person_in_capture_scope(p_person_id uuid, p_target_campus_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.campus_id IS NOT DISTINCT FROM p_target_campus_id
  FROM public.hulc_people p
  WHERE p.id = p_person_id;
$$;

-- Walk merged_into to the live person. Raises 22023 rather than
-- stopping silently after 5 hops (a too-long chain or a loop).
CREATE OR REPLACE FUNCTION public.hulc_follow_merged(p_person_id uuid)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_person uuid := p_person_id;
  v_next   uuid;
  v_seen   uuid[];
  v_hops   integer := 0;
BEGIN
  IF p_person_id IS NULL THEN
    RETURN NULL;
  END IF;
  v_seen := ARRAY[p_person_id];
  LOOP
    SELECT hp.merged_into INTO v_next FROM public.hulc_people hp WHERE hp.id = v_person;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'merge_chain_invalid: person not found' USING ERRCODE = '22023';
    END IF;
    EXIT WHEN v_next IS NULL;
    IF v_next = ANY (v_seen) THEN
      RAISE EXCEPTION 'merge_chain_loop: merged_into walk cycled' USING ERRCODE = '22023';
    END IF;
    IF v_hops >= 5 THEN
      RAISE EXCEPTION 'merge_chain_too_long: merged_into walk exceeded 5 hops' USING ERRCODE = '22023';
    END IF;
    v_hops := v_hops + 1;
    v_seen := v_seen || v_next;
    v_person := v_next;
  END LOOP;
  RETURN v_person;
END;
$$;

-- FFSA admin / super_admin for a given user (same role names and
-- unscoped user_roles rule as public.is_admin()). Used when
-- hulc_capture runs as the service role and attested_by is not auth.uid().
CREATE OR REPLACE FUNCTION public.hulc_user_is_ffsa_admin(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_user_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user_id AND u.is_active IS NOT FALSE)
    AND EXISTS (
      SELECT 1
      FROM public.user_roles ur
      JOIN public.roles r ON r.id = ur.role_id
      WHERE ur.user_id = p_user_id
        AND r.name IN ('admin', 'super_admin')
        AND ur.scope_type IS NULL
    );
$$;

-- Who may set consent_attested_by_host on a host_added capture:
-- a live host of the night, a captain covering the campus, a
-- national admin covering the campus, or an FFSA admin / super_admin.
-- attested_by must still be the caller or captured_by (checked in
-- hulc_capture). Provisional, pending Jack.
CREATE OR REPLACE FUNCTION public.hulc_user_can_attest_night(p_user_id uuid, p_night_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.hulc_nights n
    WHERE n.id = p_night_id
      AND p_user_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user_id AND u.is_active IS NOT FALSE)
      AND (
        EXISTS (
          SELECT 1
          FROM public.hulc_night_hosts h
          WHERE h.night_id = p_night_id
            AND h.user_id = p_user_id
            AND public.hulc_user_role_covers(p_user_id, n.campus_id, NULL, ARRAY['host'])
        )
        OR public.hulc_user_role_covers(p_user_id, n.campus_id, NULL, ARRAY['national_admin', 'captain'])
        OR public.hulc_user_is_ffsa_admin(p_user_id)
      )
  );
$$;


-- File or link a reconnect request (nit 2). One open request per
-- person. A new request writes the timeline row; a resubmit only
-- points the capture's held answers at the existing request.
CREATE OR REPLACE FUNCTION public.hulc_file_reconnect(
  p_person_id uuid,
  p_capture_id uuid,
  p_night_id uuid,
  p_actor uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_req_id uuid;
BEGIN
  SELECT r.id INTO v_req_id
  FROM public.hulc_reconnect_requests r
  WHERE r.person_id = p_person_id AND r.resolved_at IS NULL
  FOR UPDATE;

  IF v_req_id IS NULL THEN
    BEGIN
      INSERT INTO public.hulc_reconnect_requests (person_id, capture_id)
      VALUES (p_person_id, p_capture_id)
      RETURNING id INTO v_req_id;
      INSERT INTO public.hulc_timeline (person_id, kind, from_value, to_value, night_id, actor_user_id)
      VALUES (p_person_id, 'reconnect_requested', p_capture_id::text, 'wants to reconnect', p_night_id, p_actor);
    EXCEPTION WHEN unique_violation THEN
      SELECT r.id INTO v_req_id
      FROM public.hulc_reconnect_requests r
      WHERE r.person_id = p_person_id AND r.resolved_at IS NULL
      FOR UPDATE;
    END;
  END IF;

  UPDATE public.hulc_held_answers
     SET request_id = v_req_id
   WHERE capture_id = p_capture_id;
END;
$$;

-- ── hulc_capture ─────────────────────────────────────────────
DROP FUNCTION IF EXISTS public.hulc_capture(jsonb);
CREATE OR REPLACE FUNCTION public.hulc_capture(p jsonb)
RETURNS TABLE (
  person_id uuid,
  outcome text,
  owner_user_id uuid,
  capture_id uuid,
  contact_id uuid,
  out_of_scope_match boolean,
  reconnect_requested boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_ws           constant text := U&' \0009\000A\000D\00A0\200B\200C\200D\2060\FEFF';
  v_key          text;
  v_source       text;
  v_night_id     uuid;
  v_campus_id    uuid;
  v_region_id    uuid;
  v_inbox_scope  text;
  v_first        text;
  v_last         text;
  v_minor        boolean;
  v_school       text;
  v_year         smallint;
  v_residence    text;
  v_home_church  text;
  v_new_place    text;
  v_no_contact   boolean;
  v_whatsapp     text;
  v_number_key   text;
  v_saved_campus uuid;
  v_email        text;
  v_shared       boolean;
  v_g_name       text;
  v_g_whatsapp   text;
  v_g_rel        text;
  v_consent      boolean;
  v_consent_id   uuid;
  v_wording      text;
  v_attest       boolean;
  v_attested_by  uuid;
  v_captured_by  uuid;
  v_contact_in   uuid;
  v_responses    text[];
  v_prayer       text;
  v_night_campus uuid;
  v_night_status text;
  v_person       uuid;
  v_capture      uuid;
  v_outcome      text;
  v_owner        uuid;
  v_contact      uuid;
  v_opted_out    timestamptz;
  v_person_campus uuid;
  v_person_minor boolean;
  v_out_of_scope boolean;
  v_reconnect    boolean;
  v_return_person uuid;
  v_next         uuid;
  v_hops         integer;
  v_found        boolean;
  v_attempt      integer := 0;
  v_constraint   text;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    RAISE EXCEPTION 'invalid_input: payload must be a JSON object' USING ERRCODE = '22023';
  END IF;

  BEGIN
    v_key          := NULLIF(btrim(p->>'idempotency_key', v_ws), '');
    v_source       := p->>'source';
    v_night_id     := (p->>'night_id')::uuid;
    v_campus_id    := (p->>'campus_id')::uuid;
    v_region_id    := (p->>'region_id')::uuid;
    v_inbox_scope  := p->>'inbox_scope';
    v_first        := NULLIF(btrim(p->>'first_name', v_ws), '');
    v_last         := NULLIF(btrim(p->>'last_name', v_ws), '');
    v_minor        := COALESCE((p->>'is_minor')::boolean, false);
    v_school       := NULLIF(btrim(p->>'school_name', v_ws), '');
    v_year         := (p->>'year_of_study')::smallint;
    v_residence    := NULLIF(btrim(p->>'residence', v_ws), '');
    v_home_church  := NULLIF(btrim(p->>'home_church', v_ws), '');
    v_new_place    := NULLIF(btrim(p->>'new_place', v_ws), '');
    v_no_contact   := COALESCE((p->>'no_contact')::boolean, false);
    v_whatsapp     := NULLIF(btrim(p->>'whatsapp_e164', v_ws), '');
    v_email        := lower(NULLIF(btrim(p->>'email', v_ws), ''));
    v_shared       := COALESCE((p->>'shared_phone')::boolean, false);
    v_g_name       := NULLIF(btrim(p->>'guardian_name', v_ws), '');
    v_g_whatsapp   := NULLIF(btrim(p->>'guardian_whatsapp_e164', v_ws), '');
    v_g_rel        := NULLIF(btrim(p->>'guardian_relationship', v_ws), '');
    v_consent      := COALESCE((p->>'consent_given')::boolean, false);
    v_consent_id   := (p->>'consent_text_id')::uuid;
    v_wording      := NULLIF(btrim(p->>'consent_wording', v_ws), '');
    v_attest       := COALESCE((p->>'consent_attested_by_host')::boolean, false);
    v_attested_by  := (p->>'attested_by')::uuid;
    v_captured_by  := (p->>'captured_by')::uuid;
    v_contact_in   := (p->>'contact_id')::uuid;
    v_prayer       := NULLIF(btrim(p->>'prayer_need', v_ws), '');
    -- p.self_consent_reopen and p.match_other_campus are accepted and ignored.
    IF jsonb_typeof(p->'responses') = 'array' THEN
      SELECT COALESCE(array_agg(DISTINCT x ORDER BY x), '{}') INTO v_responses
      FROM jsonb_array_elements_text(p->'responses') AS x;
    ELSIF jsonb_typeof(p->'responses') IS NULL OR jsonb_typeof(p->'responses') = 'null' THEN
      v_responses := '{}';
    ELSE
      RAISE EXCEPTION 'invalid_input: responses must be an array' USING ERRCODE = '22023';
    END IF;
  EXCEPTION
    WHEN invalid_text_representation OR datetime_field_overflow OR numeric_value_out_of_range
         OR invalid_parameter_value OR invalid_datetime_format THEN
      RAISE EXCEPTION 'invalid_input: a value has the wrong type or format' USING ERRCODE = '22023';
  END;

  IF v_source IS NULL OR v_first IS NULL THEN
    RAISE EXCEPTION 'invalid_input: source and first_name are required' USING ERRCODE = '22023';
  END IF;
  IF v_source NOT IN ('connect_card', 'host_added', 'after_the_night') THEN
    RAISE EXCEPTION 'invalid_input: unknown source' USING ERRCODE = '22023';
  END IF;
  IF v_key IS NULL OR v_key !~ '^[A-Za-z0-9_-]{16,100}$' THEN
    RAISE EXCEPTION 'invalid_input: idempotency_key is required' USING ERRCODE = '22023';
  END IF;

  -- Under-18 rules, up front so nothing is half-written.
  IF v_minor THEN
    -- D7 (provisional, pending Jack): a host cannot attest consent
    -- for an under-18. Same rule as the other minor-field refusals.
    IF v_attest THEN
      RAISE EXCEPTION 'minor_field_not_allowed: host attestation is not allowed for under-18s'
        USING ERRCODE = 'HU005';
    END IF;
    IF v_whatsapp IS NOT NULL OR v_email IS NOT NULL THEN
      RAISE EXCEPTION 'minor_field_not_allowed: under-18s have no own phone or email; use the guardian contact'
        USING ERRCODE = 'HU005';
    END IF;
    IF cardinality(v_responses) > 0 OR v_prayer IS NOT NULL THEN
      RAISE EXCEPTION 'minor_field_not_allowed: no faith responses or prayer needs are kept for under-18s'
        USING ERRCODE = 'HU005';
    END IF;
  ELSIF v_g_name IS NOT NULL OR v_g_whatsapp IS NOT NULL OR v_g_rel IS NOT NULL THEN
    RAISE EXCEPTION 'guardian_only_for_minor: guardian contact is only kept for under-18s'
      USING ERRCODE = 'HU006';
  END IF;

  IF v_consent AND v_wording IS NULL AND v_consent_id IS NOT NULL THEN
    SELECT t.body INTO v_wording FROM public.hulc_consent_texts t WHERE t.id = v_consent_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'invalid_input: unknown consent text' USING ERRCODE = '22023';
    END IF;
  END IF;

  -- Host attestation (provisional, pending Jack). Never sets
  -- consent_given. after_the_night is not allowed: it can be filed
  -- with no night, or on a closed night, so there is no live host.
  IF v_attest THEN
    IF v_source <> 'host_added' THEN
      RAISE EXCEPTION 'invalid_input: host attestation is only for host_added' USING ERRCODE = '22023';
    END IF;
    IF v_night_id IS NULL THEN
      RAISE EXCEPTION 'invalid_input: host attestation needs a night' USING ERRCODE = '22023';
    END IF;
    IF v_attested_by IS NULL THEN
      RAISE EXCEPTION 'invalid_input: attested_by is required when consent is host-attested' USING ERRCODE = '22023';
    END IF;
    IF v_attested_by IS DISTINCT FROM v_captured_by
       AND v_attested_by IS DISTINCT FROM (SELECT auth.uid()) THEN
      RAISE EXCEPTION 'invalid_input: attested_by must be the caller or captured_by' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.hulc_nights n WHERE n.id = v_night_id) THEN
      RAISE EXCEPTION 'invalid_input: night not found' USING ERRCODE = '22023';
    END IF;
    IF NOT public.hulc_user_can_attest_night(v_attested_by, v_night_id) THEN
      RAISE EXCEPTION 'permission denied: attested_by is not a live host or captain for this night'
        USING ERRCODE = '42501';
    END IF;
  ELSIF v_attested_by IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_input: attested_by is only set when consent is host-attested' USING ERRCODE = '22023';
  END IF;

  -- Serialise calls that share a key or a number. The unique indexes
  -- stay the final word; the handler below retries into a match.
  PERFORM pg_advisory_xact_lock(hashtext('hulc_capture_key'), hashtext(v_key));
  IF v_whatsapp IS NOT NULL AND NOT v_shared AND NOT v_minor THEN
    PERFORM pg_advisory_xact_lock(hashtext('hulc_capture_phone'), hashtext(v_whatsapp));
    v_number_key := md5(v_whatsapp);
  END IF;

  LOOP
    v_attempt := v_attempt + 1;
    v_person := NULL; v_capture := NULL; v_outcome := NULL; v_owner := NULL; v_contact := NULL;
    v_opted_out := NULL; v_person_campus := NULL; v_person_minor := NULL;
    v_out_of_scope := false; v_reconnect := false;
    v_return_person := NULL;

    BEGIN  -- one subtransaction per attempt: a unique violation undoes the attempt, orphan rows included
      -- 1. Repeat key: return what was saved (including D4 flags).
      IF v_key IS NOT NULL THEN
        SELECT c.id, c.person_id, c.matched_person_id, c.campus_id
          INTO v_capture, v_person, v_return_person, v_saved_campus
        FROM public.hulc_captures c WHERE c.idempotency_key = v_key;
        IF FOUND THEN
          v_campus_id := COALESCE(v_saved_campus, v_campus_id);
          IF v_person IS NULL THEN
            v_out_of_scope := true;
            v_return_person := NULL;
            v_owner := NULL;
            v_contact := NULL;
          ELSE
            SELECT hp.owner_user_id, hp.contact_id INTO v_owner, v_contact
            FROM public.hulc_people hp WHERE hp.id = v_person;
            v_return_person := v_person;
          END IF;
          SELECT EXISTS (
            SELECT 1 FROM public.hulc_reconnect_requests r WHERE r.capture_id = v_capture
          ) INTO v_reconnect;
          v_outcome := 'already_saved';
          EXIT;
        END IF;
      END IF;

      -- 2. Night: must exist; its campus wins; closed refuses cards and host adds.
      IF v_night_id IS NOT NULL THEN
        SELECT n.campus_id, n.status INTO v_night_campus, v_night_status
        FROM public.hulc_nights n WHERE n.id = v_night_id;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'invalid_input: night not found' USING ERRCODE = '22023';
        END IF;
        IF v_campus_id IS NOT NULL AND v_campus_id <> v_night_campus THEN
          RAISE EXCEPTION 'invalid_input: campus does not match the night' USING ERRCODE = '22023';
        END IF;
        v_campus_id := v_night_campus;
        IF v_night_status = 'closed' AND v_source IN ('connect_card', 'host_added') THEN
          RAISE EXCEPTION 'night_closed: this night is closed' USING ERRCODE = 'HU004';
        END IF;
      END IF;

      -- 3. WhatsApp dedupe: national. Same number = same person
      --    (unless flagged as a shared phone). Scope is applied after.
      IF v_whatsapp IS NOT NULL AND NOT v_shared AND NOT v_minor THEN
        SELECT pc.person_id INTO v_person
        FROM public.hulc_person_contacts pc
        WHERE pc.whatsapp_e164 = v_whatsapp AND NOT pc.shared_phone;
        v_found := FOUND;
        IF v_found THEN
          v_person := public.hulc_follow_merged(v_person);
          v_outcome := 'matched';
          SELECT hp.campus_id, hp.is_minor, hp.opted_out_at, hp.owner_user_id, hp.contact_id
            INTO v_person_campus, v_person_minor, v_opted_out, v_owner, v_contact
          FROM public.hulc_people hp WHERE hp.id = v_person;
          v_out_of_scope := NOT COALESCE(public.hulc_person_in_capture_scope(v_person, v_campus_id), false);
        END IF;
      END IF;

      -- 4a. Out-of-scope match (D4): capture stays on the night,
      --     person_id is left NULL, answers are held, no self-consent.
      IF v_outcome = 'matched' AND v_out_of_scope THEN
        INSERT INTO public.hulc_captures (
          person_id, matched_person_id, submitted_first_name, submitted_last_name, submitted_email,
          night_id, campus_id, source, idempotency_key,
          consent_given, consent_text_id, consent_wording, captured_by,
          consent_attested_by_host, attested_by
        ) VALUES (
          NULL, v_person, v_first, v_last, v_email,
          v_night_id, v_campus_id, v_source, v_key,
          v_consent, v_consent_id, v_wording, v_captured_by,
          v_attest, v_attested_by
        ) RETURNING id INTO v_capture;
        IF v_number_key IS NOT NULL THEN
          INSERT INTO public.hulc_capture_number_keys (capture_id, number_key)
          VALUES (v_capture, v_number_key);
        END IF;

        INSERT INTO public.hulc_held_answers (
          capture_id, person_id, responses, prayer_need, submitted_first_name
        ) VALUES (
          v_capture, v_person, v_responses, v_prayer, v_first
        );

        IF v_opted_out IS NOT NULL AND v_consent AND v_source = 'connect_card'
           AND NOT COALESCE(v_person_minor, false) THEN
          PERFORM public.hulc_file_reconnect(v_person, v_capture, v_night_id, v_captured_by);
          v_reconnect := true;
        END IF;

        v_return_person := NULL;
        v_owner := NULL;
        v_contact := NULL;
        EXIT;
      END IF;

      -- 4b. New person, in the contract order: people, person_contacts, ...
      IF v_outcome IS NULL THEN
        INSERT INTO public.hulc_people (
          campus_id, region_id, inbox_scope, first_name, last_name, is_minor, school_name,
          year_of_study, residence, home_church, new_place, no_contact, contact_id,
          first_source, created_by, updated_by
        ) VALUES (
          v_campus_id, v_region_id,
          COALESCE(v_inbox_scope, CASE WHEN v_campus_id IS NOT NULL THEN 'campus' ELSE 'national' END),
          v_first, v_last, v_minor, v_school,
          v_year, v_residence, v_home_church, v_new_place, v_no_contact, v_contact_in,
          v_source, v_captured_by, v_captured_by
        ) RETURNING id INTO v_person;

        IF v_whatsapp IS NOT NULL OR v_email IS NOT NULL
           OR v_g_name IS NOT NULL OR v_g_whatsapp IS NOT NULL OR v_g_rel IS NOT NULL THEN
          INSERT INTO public.hulc_person_contacts (
            person_id, whatsapp_e164, email, shared_phone,
            guardian_name, guardian_whatsapp_e164, guardian_relationship, updated_by
          ) VALUES (
            v_person, v_whatsapp, v_email, v_shared AND v_whatsapp IS NOT NULL,
            v_g_name, v_g_whatsapp, v_g_rel, v_captured_by
          );
        END IF;
        v_outcome := 'created';
        v_opted_out := NULL;
        v_person_minor := v_minor;
      END IF;

      -- 5. The capture itself (consent snapshot, idempotency key).
      INSERT INTO public.hulc_captures (
        person_id, night_id, campus_id, source, idempotency_key,
        consent_given, consent_text_id, consent_wording, captured_by,
        submitted_first_name, submitted_last_name, submitted_email,
        consent_attested_by_host, attested_by
      ) VALUES (
        v_person, v_night_id, v_campus_id, v_source, v_key,
        v_consent, v_consent_id, v_wording, v_captured_by,
        v_first, v_last, v_email,
        v_attest, v_attested_by
      ) RETURNING id INTO v_capture;
      IF v_number_key IS NOT NULL THEN
        INSERT INTO public.hulc_capture_number_keys (capture_id, number_key)
        VALUES (v_capture, v_number_key);
      END IF;

      -- 5b. Opted-out match (MF-B, provisional): always hold the
      -- answers so the gap can close, including host_added and a
      -- card without consent. Never write them onto the person or
      -- show them to the host. A consented connect_card also files
      -- a reconnect request. Minors get no held faith data.
      IF v_outcome = 'matched' AND v_opted_out IS NOT NULL
         AND NOT COALESCE(v_person_minor, false) THEN
        INSERT INTO public.hulc_held_answers (
          capture_id, person_id, responses, prayer_need, submitted_first_name
        ) VALUES (
          v_capture, v_person, v_responses, v_prayer, v_first
        );
        IF v_consent AND v_source = 'connect_card' THEN
          PERFORM public.hulc_file_reconnect(v_person, v_capture, v_night_id, v_captured_by);
          v_reconnect := true;
        END IF;
      END IF;

      -- 6. Responses and prayer need. A matched person who remains opted
      --    out, or who is a minor, keeps the capture but gets no new
      --    answers on the person (opted-out answers are held, above).
      IF v_opted_out IS NULL AND NOT COALESCE(v_person_minor, false) THEN
        IF cardinality(v_responses) > 0 THEN
          INSERT INTO public.hulc_person_responses (capture_id, person_id, response)
          SELECT v_capture, v_person, r FROM unnest(v_responses) AS r;
        END IF;
        IF v_prayer IS NOT NULL THEN
          INSERT INTO public.hulc_person_private (person_id, capture_id, body, created_by)
          VALUES (v_person, v_capture, v_prayer, v_captured_by);
        END IF;
      END IF;

      -- 7. CRM link supplied by Backend: fill it only where the person has none.
      IF v_outcome = 'matched' AND v_contact_in IS NOT NULL AND NOT COALESCE(v_person_minor, false) THEN
        UPDATE public.hulc_people hp
           SET contact_id = v_contact_in, updated_by = COALESCE(v_captured_by, hp.updated_by)
         WHERE hp.id = v_person AND hp.contact_id IS NULL;
      END IF;

      SELECT hp.owner_user_id, hp.contact_id INTO v_owner, v_contact FROM public.hulc_people hp WHERE hp.id = v_person;
      v_return_person := v_person;
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
      IF v_attempt >= 3
         OR v_constraint NOT IN ('hulc_person_contacts_whatsapp_uidx', 'hulc_captures_idempotency_key_key') THEN
        RAISE;
      END IF;
      -- else: someone else committed the same number or key first; loop and match / return it.
    END;
  END LOOP;

  -- D6 / MF-D (provisional): a host-level session gets a uniform
  -- return: no person, no owner, no contact, outcome 'created',
  -- flags false. "Host-level" is scoped (R5 MF-2): only an FFSA
  -- admin or a captain / national admin who covers THIS capture's
  -- campus (the night's campus) sees the full row. A captain of
  -- some other campus who happens to host this night is redacted.
  -- Service-role calls (no auth.uid) still return the full row for
  -- Backend, who must not relay outcome or owner on any host path.
  IF (SELECT auth.uid()) IS NOT NULL
     AND NOT (public.is_admin()
              OR public.hulc_role_covers(v_campus_id, v_region_id, ARRAY['national_admin', 'captain']::text[])) THEN
    v_return_person := NULL;
    v_outcome := 'created';
    v_owner := NULL;
    v_contact := NULL;
    v_out_of_scope := false;
    v_reconnect := false;
  END IF;

  RETURN QUERY SELECT v_return_person, v_outcome, v_owner, v_capture, v_contact,
                      COALESCE(v_out_of_scope, false), COALESCE(v_reconnect, false);
END;
$$;

-- ── Counters ─────────────────────────────────────────────────
-- Atomic +/- on a live counter, floored at 0 (and capped at 100000,
-- the CHECK limit). Same rights as hulc_set_count. The night row is
-- locked, so concurrent bumps add up. Not idempotent: an offline
-- retry would count twice; use hulc_set_count with an absolute value
-- when replaying.
CREATE OR REPLACE FUNCTION public.hulc_bump_count(p_night_id uuid, p_kind text, p_delta integer)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid   uuid := public.hulc_require_caller();
  v_night public.hulc_nights := public.hulc_lock_open_night(p_night_id);
  v_value integer;
BEGIN
  IF p_delta IS NULL OR p_delta = 0 OR abs(p_delta) > 1000 THEN
    RAISE EXCEPTION 'delta must be between -1000 and 1000, not 0' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.hulc_night_counts AS c (night_id, kind, value, updated_by, updated_at)
  VALUES (v_night.id, p_kind, LEAST(GREATEST(p_delta, 0), 100000), v_uid, now())
  ON CONFLICT (night_id, kind)
  DO UPDATE SET value = LEAST(GREATEST(c.value + p_delta, 0), 100000),
                updated_by = EXCLUDED.updated_by,
                updated_at = EXCLUDED.updated_at
  RETURNING c.value INTO v_value;
  RETURN v_value;
END;
$$;

-- ── Host-level reads (decision D2 / D3) ──────────────────────
-- Counts only: how many people were added at the night and how.
-- Everyone who can see the night may call it (no names).
CREATE OR REPLACE FUNCTION public.hulc_night_capture_counts(p_night_id uuid)
RETURNS TABLE (people_added integer, connect_card integer, host_added integer, after_the_night integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_leader boolean;
BEGIN
  PERFORM public.hulc_require_caller();
  IF NOT public.hulc_can_see_night(p_night_id) THEN
    RAISE EXCEPTION 'not found' USING ERRCODE = 'P0002';
  END IF;
  -- people_added (MF-C / MF-3):
  --   host-level caller: distinct TYPED numbers (number_key; a capture
  --     with no number counts once on its own). Never merged, so two
  --     different numbers always count 2, whatever they match.
  --   captain / national admin covering the night's campus, FFSA
  --     admin: distinct people, followed through merges, including
  --     the matched person on an out-of-scope capture.
  -- The same number twice counts as 1 in every match type.
  v_leader := public.is_admin()
           OR public.hulc_role_covers((SELECT n.campus_id FROM public.hulc_nights n WHERE n.id = p_night_id),
                                      NULL, ARRAY['national_admin', 'captain']::text[]);
  RETURN QUERY
  SELECT (CASE WHEN v_leader
               THEN count(DISTINCT public.hulc_follow_merged(COALESCE(c.person_id, c.matched_person_id)))
               ELSE count(DISTINCT COALESCE(k.number_key, 'capture:' || c.id::text))
          END)::integer,
         (count(*) FILTER (WHERE c.source = 'connect_card'))::integer,
         (count(*) FILTER (WHERE c.source = 'host_added'))::integer,
         (count(*) FILTER (WHERE c.source = 'after_the_night'))::integer
  FROM public.hulc_captures c
  LEFT JOIN public.hulc_capture_number_keys k ON k.capture_id = c.id
  WHERE c.night_id = p_night_id;
END;
$$;

-- The people captured at a night, host-level fields only. One row
-- per capture (MF1 addendum, provisional, pending Review and Jack):
-- the list length always equals the sum of the source counts from
-- hulc_night_capture_counts (every capture, including opted-out,
-- minor, merged and out-of-scope). Rows are keyed by capture_id;
-- person_id and stage are always NULL; campus is the night's campus.
-- first_name (Lead default, provisional, pending Jack): for a
-- host-level caller every self-submitted card (connect_card /
-- after_the_night) is shown as the placeholder 'Card guest', whatever
-- the age, so the host never sees a name they did not type and there
-- is no separate under-18 rule. A host_added person shows the name
-- the host typed. A captain / national admin covering the night's
-- campus (and an FFSA admin) sees the real stored name of an
-- in-scope person on a self-submitted card; an out-of-scope match
-- (person_id NULL on the capture) stays 'Card guest' for everyone.
-- No last name, next_step, contact_id, school, residence, home
-- church, phone, responses, owner, or held answers. Callable by
-- whoever can run the night (live host, captain / national admin
-- in scope, FFSA admin). D4b is the captain path for held answers.
CREATE OR REPLACE FUNCTION public.hulc_host_night_people(p_night_id uuid)
RETURNS TABLE (
  person_id uuid, capture_id uuid, first_name text, campus_id uuid,
  night_id uuid, stage text, source text, captured_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_leader boolean;
BEGIN
  PERFORM public.hulc_require_caller();
  IF NOT public.hulc_can_see_night(p_night_id) THEN
    RAISE EXCEPTION 'not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public.hulc_can_run_night(p_night_id) THEN
    RAISE EXCEPTION 'forbidden: only a host or captain can list this night''s people' USING ERRCODE = '42501';
  END IF;

  -- Same scoped test as MF-2: FFSA admin, or a captain / national
  -- admin whose role covers the night's campus.
  v_leader := public.is_admin()
           OR public.hulc_role_covers((SELECT n.campus_id FROM public.hulc_nights n WHERE n.id = p_night_id),
                                      NULL, ARRAY['national_admin', 'captain']::text[]);

  RETURN QUERY
  SELECT NULL::uuid,
         c.id,
         CASE
           WHEN c.source IN ('connect_card', 'after_the_night')
           THEN CASE WHEN v_leader AND p.id IS NOT NULL THEN p.first_name ELSE 'Card guest' END
           ELSE COALESCE(c.submitted_first_name, 'Card guest')
         END,
         c.campus_id,
         c.night_id,
         NULL::text,
         c.source,
         c.created_at
  FROM public.hulc_captures c
  LEFT JOIN public.hulc_people p ON p.id = c.person_id
  WHERE c.night_id = p_night_id
  ORDER BY c.created_at, c.id;
END;
$$;

-- D4b (provisional, pending Jack). The captain of the night's own
-- campus (plus a national admin covering that campus, or an FFSA
-- admin) can read held out-of-scope entries so they can follow up:
-- the typed name (and typed last name / email), the held answers
-- and prayer, no person_id, no matched_person_id, no home campus
-- or other person details. Hosts cannot call this (D5). The
-- matched person's campus captain keeps the timeline entry, the
-- held-answers row (full access, with the person link) and the
-- reconnect path — those are unchanged.
CREATE OR REPLACE FUNCTION public.hulc_night_held_captures(p_night_id uuid)
RETURNS TABLE (
  capture_id uuid,
  night_id uuid,
  source text,
  captured_at timestamptz,
  first_name text,
  last_name text,
  email text,
  responses text[],
  prayer_need text,
  applied_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := public.hulc_require_caller();
  v_campus uuid;
BEGIN
  IF NOT public.hulc_can_see_night(p_night_id) THEN
    RAISE EXCEPTION 'not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT n.campus_id INTO v_campus FROM public.hulc_nights n WHERE n.id = p_night_id;
  IF NOT (
       public.is_admin()
       OR public.hulc_user_role_covers(v_uid, v_campus, NULL, ARRAY['national_admin', 'captain'])
     ) THEN
    RAISE EXCEPTION 'forbidden: only a captain or national admin can read held out-of-scope captures'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT c.id,
         c.night_id,
         c.source,
         c.created_at,
         c.submitted_first_name,
         c.submitted_last_name,
         c.submitted_email,
         COALESCE(h.responses, '{}'::text[]),
         h.prayer_need,
         h.applied_at
  FROM public.hulc_captures c
  LEFT JOIN public.hulc_held_answers h ON h.capture_id = c.id
  WHERE c.night_id = p_night_id
    AND c.person_id IS NULL
  ORDER BY c.created_at, c.id;
END;
$$;

-- ── Opt-out reversal (decision D1, provisional) ──────────────
-- Captain or national admin whose area covers the person, or an FFSA
-- admin. Reason required (22023 when blank or over 500 characters).
-- Clears side_state (opted_out_at follows by trigger), keeps owner and
-- stage, resolves any open hulc_reconnect_requests for the person, and
-- writes an opt_out_reversed timeline row whose to_value is the reason.
-- The trigger's cap check can still raise HU001 if the
-- person's owner is a capped core team member at 5.
CREATE OR REPLACE FUNCTION public.hulc_reverse_opt_out(p_person_id uuid, p_reason text)
RETURNS public.hulc_people
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid    uuid := public.hulc_require_caller();
  v_person public.hulc_people;
  v_reason text := NULLIF(btrim(p_reason, U&' \0009\000A\000D\00A0\200B\200C\200D\2060\FEFF'), '');
  v_cap    uuid;
BEGIN
  IF public.hulc_person_access(p_person_id) IS NULL THEN
    RAISE EXCEPTION 'not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_person FROM public.hulc_people WHERE id = p_person_id FOR UPDATE;
  IF NOT (public.is_admin()
          OR public.hulc_user_role_covers(v_uid, v_person.campus_id, v_person.region_id, ARRAY['national_admin', 'captain'])) THEN
    RAISE EXCEPTION 'forbidden: only a captain or national admin can reverse an opt-out' USING ERRCODE = '42501';
  END IF;
  IF v_reason IS NULL OR char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'a reason (1 to 500 characters) is required' USING ERRCODE = '22023';
  END IF;
  IF v_person.side_state IS DISTINCT FROM 'opted_out' THEN
    RAISE EXCEPTION 'not_opted_out: this person has not opted out' USING ERRCODE = '22023';
  END IF;

  UPDATE public.hulc_people
     SET side_state = NULL, updated_by = v_uid
   WHERE id = p_person_id
  RETURNING * INTO v_person;

  UPDATE public.hulc_reconnect_requests
     SET resolved_at = now(), resolved_by = v_uid
   WHERE person_id = p_person_id AND resolved_at IS NULL;

  -- Same-campus (in-scope) held answers are attached in this
  -- transaction (Lead default, provisional). Out-of-scope held
  -- rows stay held for hulc_confirm_reconnect / hulc_attach_held_capture.
  FOR v_cap IN
    SELECT h.capture_id
    FROM public.hulc_held_answers h
    JOIN public.hulc_captures c ON c.id = h.capture_id
    WHERE h.applied_at IS NULL
      AND h.person_id = p_person_id
      AND c.person_id IS NOT NULL
  LOOP
    PERFORM public.hulc_apply_held_answers(v_cap, p_person_id, v_uid);
  END LOOP;

  INSERT INTO public.hulc_timeline (person_id, kind, from_value, to_value, actor_user_id)
  VALUES (p_person_id, 'opt_out_reversed', 'opted_out', v_reason, v_uid);
  SELECT * INTO v_person FROM public.hulc_people WHERE id = p_person_id;
  RETURN v_person;
END;
$$;


-- ── Number lookup (D4, same redaction as hulc_capture) ───────
-- SERVICE ROLE ONLY. Use this instead of a raw SELECT on
-- hulc_person_contacts: a host-facing 'already connected' path that
-- reads the person row by number would leak an out-of-scope match.
-- Zero rows = no match. A match outside the night's / payload campus
-- returns person_id and owner_user_id NULL, out_of_scope_match true.
CREATE OR REPLACE FUNCTION public.hulc_lookup_whatsapp(
  p_whatsapp_e164 text,
  p_night_id uuid DEFAULT NULL,
  p_campus_id uuid DEFAULT NULL
)
RETURNS TABLE (
  person_id uuid,
  owner_user_id uuid,
  campus_id uuid,
  out_of_scope_match boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ws     constant text := U&' \0009\000A\000D\00A0\200B\200C\200D\2060\FEFF';
  v_num    text := NULLIF(btrim(p_whatsapp_e164, v_ws), '');
  v_person uuid;
  v_next   uuid;
  v_hops   integer;
  v_target uuid := p_campus_id;
  v_night_campus uuid;
  v_owner  uuid;
  v_campus uuid;
  v_oos    boolean;
BEGIN
  IF v_num IS NULL OR v_num !~ '^\+[1-9][0-9]{6,14}$' THEN
    RAISE EXCEPTION 'invalid_input: a value has the wrong type or format' USING ERRCODE = '22023';
  END IF;
  IF p_night_id IS NOT NULL THEN
    SELECT n.campus_id INTO v_night_campus FROM public.hulc_nights n WHERE n.id = p_night_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'invalid_input: night not found' USING ERRCODE = '22023';
    END IF;
    IF p_campus_id IS NOT NULL AND p_campus_id <> v_night_campus THEN
      RAISE EXCEPTION 'invalid_input: campus does not match the night' USING ERRCODE = '22023';
    END IF;
    v_target := v_night_campus;
  END IF;

  SELECT pc.person_id INTO v_person
  FROM public.hulc_person_contacts pc
  WHERE pc.whatsapp_e164 = v_num AND NOT pc.shared_phone;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  v_person := public.hulc_follow_merged(v_person);

  SELECT hp.owner_user_id, hp.campus_id INTO v_owner, v_campus
  FROM public.hulc_people hp WHERE hp.id = v_person;
  v_oos := NOT COALESCE(public.hulc_person_in_capture_scope(v_person, v_target), false);
  IF v_oos THEN
    RETURN QUERY SELECT NULL::uuid, NULL::uuid, NULL::uuid, true;
  ELSE
    RETURN QUERY SELECT v_person, v_owner, v_campus, false;
  END IF;
END;
$$;

-- Responses on an out-of-scope capture: keep the capture redacted
-- (person_id stays NULL so hosts never see the matched person) but
-- allow a later attach to write responses for the matched person.
CREATE OR REPLACE FUNCTION public.hulc_person_responses_before_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_person  uuid;
  v_night   uuid;
  v_matched uuid;
BEGIN
  SELECT c.person_id, c.night_id, c.matched_person_id
    INTO v_person, v_night, v_matched
  FROM public.hulc_captures c WHERE c.id = NEW.capture_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'capture not found' USING ERRCODE = '23503';
  END IF;
  IF v_person IS NULL AND v_matched IS NOT NULL THEN
    v_person := public.hulc_follow_merged(v_matched);
  END IF;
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

-- Apply one held-answers row onto the live person. Does not clear
-- opt-out or resolve reconnect requests. Marks the row applied.
CREATE OR REPLACE FUNCTION public.hulc_apply_held_answers(
  p_capture_id uuid,
  p_person_id uuid,
  p_actor uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_held public.hulc_held_answers;
BEGIN
  SELECT * INTO v_held
  FROM public.hulc_held_answers
  WHERE capture_id = p_capture_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no_held_answers: there are no held answers on this capture' USING ERRCODE = '22023';
  END IF;
  IF v_held.applied_at IS NOT NULL THEN
    RAISE EXCEPTION 'already_applied: these held answers have already been attached' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.hulc_people p WHERE p.id = p_person_id AND p.is_minor) THEN
    RAISE EXCEPTION 'minor_field_not_allowed: no faith responses or prayer needs are kept for under-18s'
      USING ERRCODE = 'HU005';
  END IF;

  IF cardinality(v_held.responses) > 0 THEN
    INSERT INTO public.hulc_person_responses (capture_id, person_id, response)
    SELECT p_capture_id, p_person_id, r FROM unnest(v_held.responses) AS r
    ON CONFLICT (capture_id, response) DO NOTHING;
  END IF;
  IF v_held.prayer_need IS NOT NULL THEN
    INSERT INTO public.hulc_person_private (person_id, capture_id, body, created_by)
    VALUES (p_person_id, p_capture_id, v_held.prayer_need, p_actor);
  END IF;

  UPDATE public.hulc_held_answers
     SET applied_at = now(), applied_by = p_actor
   WHERE capture_id = p_capture_id;
END;
$$;

-- Confirm one reconnect request (provisional, pending Jack).
-- Takes the request id (not the person id): a person may have more
-- than one open request, and only that request's held answers are
-- attached. Same callers as hulc_reverse_opt_out. Reason required.
-- One transaction: if the live person is still opted out, clear it
-- (HU001 may fire, same as reverse_opt_out); attach this request's
-- held answers and prayer; resolve this request; write opt_out_reversed
-- (when an opt-out was cleared) and reconnect_confirmed with the reason.
-- Merged people are followed to the live person. Minors are refused.
CREATE OR REPLACE FUNCTION public.hulc_confirm_reconnect(p_request_id uuid, p_reason text)
RETURNS public.hulc_people
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid     uuid := public.hulc_require_caller();
  v_reason  text := NULLIF(btrim(p_reason, U&' \0009\000A\000D\00A0\200B\200C\200D\2060\FEFF'), '');
  v_req     public.hulc_reconnect_requests;
  v_live_id uuid;
  v_person  public.hulc_people;
  v_cleared boolean := false;
  v_cap     uuid;
  v_ok      boolean;
BEGIN
  -- MF-A / MF-2: one constant error for every unauthorised caller
  -- (hosts included, and a captain of an unrelated campus), before any
  -- per-request branch, so already_resolved cannot leak whether a
  -- request exists. Allowed: FFSA admin, or a live captain / national
  -- admin covering the request's night campus OR the (live) person's
  -- campus or region.
  v_ok := public.is_admin();
  IF NOT v_ok THEN
    SELECT (public.hulc_role_covers(c.campus_id, NULL, ARRAY['national_admin', 'captain']::text[])
            OR public.hulc_role_covers(pp.campus_id, pp.region_id, ARRAY['national_admin', 'captain']::text[]))
      INTO v_ok
    FROM public.hulc_reconnect_requests r
    LEFT JOIN public.hulc_captures c ON c.id = r.capture_id
    LEFT JOIN public.hulc_people pp ON pp.id = public.hulc_follow_merged(r.person_id)
    WHERE r.id = p_request_id;
  END IF;
  IF NOT COALESCE(v_ok, false) THEN
    RAISE EXCEPTION 'not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_req FROM public.hulc_reconnect_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not found' USING ERRCODE = 'P0002';
  END IF;

  v_live_id := public.hulc_follow_merged(v_req.person_id);

  IF public.hulc_person_access(v_live_id) IS NULL
     AND public.hulc_person_access(v_req.person_id) IS NULL THEN
    RAISE EXCEPTION 'not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_person FROM public.hulc_people WHERE id = v_live_id FOR UPDATE;
  IF NOT (public.is_admin()
          OR public.hulc_user_role_covers(v_uid, v_person.campus_id, v_person.region_id, ARRAY['national_admin', 'captain'])) THEN
    -- Same constant P0002 as the first gate and as attach (MF-A): a
    -- captain who covers the night but not the person must not get a
    -- different error for an empty reason vs a real one.
    RAISE EXCEPTION 'not found' USING ERRCODE = 'P0002';
  END IF;

  -- Rev 10: reason (22023) is the last check before state branches,
  -- after the full scope check (night-or-person gate, person_access,
  -- and the person-campus test). A C2 captain on a C2 night whose
  -- capture matches a C1 person gets P0002 for an empty or a real
  -- reason; a C1 captain with an empty reason still gets 22023.
  IF v_reason IS NULL OR char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'a reason (1 to 500 characters) is required' USING ERRCODE = '22023';
  END IF;

  IF v_req.resolved_at IS NOT NULL THEN
    RAISE EXCEPTION 'already_resolved: this reconnect request has already been resolved' USING ERRCODE = '22023';
  END IF;
  IF v_person.is_minor THEN
    RAISE EXCEPTION 'minor_field_not_allowed: reconnect is not confirmed for under-18s' USING ERRCODE = 'HU005';
  END IF;

  IF v_person.side_state = 'opted_out' THEN
    UPDATE public.hulc_people
       SET side_state = NULL, updated_by = v_uid
     WHERE id = v_live_id
    RETURNING * INTO v_person;
    INSERT INTO public.hulc_timeline (person_id, kind, from_value, to_value, actor_user_id)
    VALUES (v_live_id, 'opt_out_reversed', 'opted_out', v_reason, v_uid);
    v_cleared := true;
  END IF;

  -- Attach every held row linked to this request (resubmits share
  -- the request id), plus the request's own capture if it is still
  -- unapplied. Each capture is applied once.
  FOR v_cap IN
    SELECT h.capture_id
    FROM public.hulc_held_answers h
    WHERE h.applied_at IS NULL
      AND (h.request_id = p_request_id OR h.capture_id = v_req.capture_id)
  LOOP
    PERFORM public.hulc_apply_held_answers(v_cap, v_live_id, v_uid);
  END LOOP;

  UPDATE public.hulc_reconnect_requests
     SET resolved_at = now(), resolved_by = v_uid
   WHERE id = p_request_id;

  INSERT INTO public.hulc_timeline (person_id, kind, from_value, to_value, actor_user_id)
  VALUES (v_live_id, 'reconnect_confirmed', v_req.capture_id::text, v_reason, v_uid);

  SELECT * INTO v_person FROM public.hulc_people WHERE id = v_live_id;
  RETURN v_person;
END;
$$;

-- Attach held answers from an out-of-scope capture that is not a
-- reconnect request (provisional, pending Jack). Full-access users
-- only. Reason required. Does not bind capture.person_id (hosts still
-- see only the typed name). Open reconnect requests must go through
-- hulc_confirm_reconnect. Opted-out people must be reversed or
-- confirmed first. Same merge / minor rules.
CREATE OR REPLACE FUNCTION public.hulc_attach_held_capture(p_capture_id uuid, p_reason text)
RETURNS public.hulc_people
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid     uuid := public.hulc_require_caller();
  v_reason  text := NULLIF(btrim(p_reason, U&' \0009\000A\000D\00A0\200B\200C\200D\2060\FEFF'), '');
  v_capture public.hulc_captures;
  v_live_id uuid;
  v_person  public.hulc_people;
  v_ok      boolean;
BEGIN
  -- MF-A / MF-2 + Lead: only an FFSA admin, or a live captain /
  -- national admin covering the capture's night campus OR the matched
  -- (live) person's campus or region, may attach. Everyone else
  -- (hosts, core-team owners, a captain of an unrelated campus) gets
  -- P0002 before any per-capture branch.
  v_ok := public.is_admin();
  IF NOT v_ok THEN
    SELECT (public.hulc_role_covers(c.campus_id, NULL, ARRAY['national_admin', 'captain']::text[])
            OR public.hulc_role_covers(pp.campus_id, pp.region_id, ARRAY['national_admin', 'captain']::text[]))
      INTO v_ok
    FROM public.hulc_captures c
    LEFT JOIN public.hulc_people pp
           ON pp.id = public.hulc_follow_merged(COALESCE(c.person_id, c.matched_person_id))
    WHERE c.id = p_capture_id;
  END IF;
  IF NOT COALESCE(v_ok, false) THEN
    RAISE EXCEPTION 'not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_capture FROM public.hulc_captures WHERE id = p_capture_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not found' USING ERRCODE = 'P0002';
  END IF;

  -- Full scope, including the person-campus / person_access check,
  -- before any state branch and before the reason. Use person_id or
  -- matched_person_id so an already-attached row is still scoped.
  v_live_id := public.hulc_follow_merged(COALESCE(v_capture.person_id, v_capture.matched_person_id));
  SELECT * INTO v_person FROM public.hulc_people WHERE id = v_live_id FOR UPDATE;
  IF NOT FOUND
     OR (public.hulc_person_access(v_live_id) IS NULL
         AND public.hulc_person_access(COALESCE(v_capture.person_id, v_capture.matched_person_id)) IS NULL)
     OR NOT (public.is_admin()
             OR public.hulc_user_role_covers(v_uid, v_person.campus_id, v_person.region_id, ARRAY['national_admin', 'captain'])) THEN
    RAISE EXCEPTION 'not found' USING ERRCODE = 'P0002';
  END IF;

  -- Rev 10: reason (22023) is the last check before state branches.
  -- A C2 captain who covers a C2 night but not a C1 person gets P0002
  -- for an empty or a real reason; a C1 captain with an empty reason
  -- still gets 22023.
  IF v_reason IS NULL OR char_length(v_reason) > 500 THEN
    RAISE EXCEPTION 'a reason (1 to 500 characters) is required' USING ERRCODE = '22023';
  END IF;

  IF v_capture.person_id IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_input: this capture is already attached to a person' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
       SELECT 1 FROM public.hulc_reconnect_requests r
        WHERE r.capture_id = p_capture_id AND r.resolved_at IS NULL
     ) THEN
    RAISE EXCEPTION 'use_confirm_reconnect: this capture has an open reconnect request' USING ERRCODE = '22023';
  END IF;

  IF v_person.is_minor THEN
    RAISE EXCEPTION 'minor_field_not_allowed: no faith responses or prayer needs are kept for under-18s'
      USING ERRCODE = 'HU005';
  END IF;
  IF v_person.side_state = 'opted_out' THEN
    RAISE EXCEPTION 'opt_out_locked: reverse or confirm the opt-out before attaching held answers' USING ERRCODE = '22023';
  END IF;

  PERFORM public.hulc_apply_held_answers(p_capture_id, v_live_id, v_uid);

  INSERT INTO public.hulc_timeline (person_id, kind, from_value, to_value, night_id, actor_user_id)
  VALUES (v_live_id, 'held_answers_attached', p_capture_id::text, v_reason, v_capture.night_id, v_uid);

  SELECT * INTO v_person FROM public.hulc_people WHERE id = v_live_id;
  RETURN v_person;
END;
$$;

-- Gap "added" (MF2, provisional; R5 uniform): count a response once
-- per typed number for this night (a capture with no number counts
-- once on its own). Same figure for every caller and every match type,
-- so it matches host-level people_added (MF-3). Count a response
-- for this night, from hulc_person_responses or from unapplied
-- hulc_held_answers. Out-of-scope and opted-out guests who ticked a
-- response therefore count, the night can close, and attaching or
-- confirming later does not double-count (applied held rows are
-- skipped; the responses then live on hulc_person_responses).
-- Signature unchanged from 482.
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
         SELECT count(DISTINCT COALESCE(k.number_key, 'capture:' || cap.id::text))::integer AS n
         FROM (
           SELECT r.capture_id
           FROM public.hulc_person_responses r
           WHERE r.night_id = p_night_id AND r.response = k.kind
           UNION
           SELECT h.capture_id
           FROM public.hulc_held_answers h
           JOIN public.hulc_captures hc ON hc.id = h.capture_id
           WHERE hc.night_id = p_night_id
             AND h.applied_at IS NULL
             AND k.kind = ANY (h.responses)
         ) x
         JOIN public.hulc_captures cap ON cap.id = x.capture_id
         LEFT JOIN public.hulc_capture_number_keys k ON k.capture_id = cap.id
       ) a ON true
  LEFT JOIN LATERAL (
         SELECT COALESCE(sum(gp.quantity), 0)::integer AS n
         FROM public.hulc_night_gaps gp
         WHERE gp.night_id = p_night_id AND gp.kind = k.kind AND gp.reason <> 'counted_by_mistake'
       ) g ON true
  ORDER BY k.ord;
END;
$$;

-- close_night.people_added matches hulc_night_capture_counts: distinct
-- people including the matched person on an out-of-scope capture.
-- Host-level callers (not a captain / national / FFSA covering the
-- night) see with_owner = 0 and waiting_for_owner = people_added.
-- Captains and admins see the real split. Gap "added" is separate
-- (responses plus unapplied held answers). Same signature as 482.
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
  v_hide  boolean;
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

  -- Host-level = not an FFSA admin and not a captain / national admin
  -- covering the night's campus (same scoped test as MF-2).
  v_hide := NOT (public.is_admin()
                 OR public.hulc_user_role_covers(
                      v_uid, v_night.campus_id, NULL,
                      ARRAY['national_admin', 'captain']::text[]
                    ));

  RETURN QUERY
  WITH everyone AS (
    SELECT DISTINCT public.hulc_follow_merged(COALESCE(c.person_id, c.matched_person_id)) AS id
    FROM public.hulc_captures c
    WHERE c.night_id = p_night_id
      AND COALESCE(c.person_id, c.matched_person_id) IS NOT NULL
  ),
  counted AS (
    SELECT e.id, p.owner_user_id
    FROM everyone e
    JOIN public.hulc_people p ON p.id = e.id
  ),
  -- Host-level callers (live host, not a captain / national admin /
  -- FFSA admin covering the night) always see with_owner = 0 and
  -- waiting_for_owner = people_added, and people_added counts distinct
  -- TYPED numbers (number_key; one per capture when there is none),
  -- so the close triple cannot reveal a match, a merge or an existing
  -- owner (MF-C / MF-3). Captains and admins see distinct people.
  typed AS (
    SELECT count(DISTINCT COALESCE(k.number_key, 'capture:' || c.id::text))::integer AS n
    FROM public.hulc_captures c
    LEFT JOIN public.hulc_capture_number_keys k ON k.capture_id = c.id
    WHERE c.night_id = p_night_id
  )
  SELECT v_night.id,
         v_night.closed_at,
         CASE WHEN v_hide
              THEN (SELECT t.n FROM typed t)
              ELSE (SELECT count(*)::integer FROM counted)
         END,
         CASE WHEN v_hide
              THEN 0
              ELSE (SELECT count(*)::integer FROM counted WHERE owner_user_id IS NOT NULL)
         END,
         CASE WHEN v_hide
              THEN (SELECT t.n FROM typed t)
              ELSE (SELECT count(*)::integer FROM counted WHERE owner_user_id IS NULL)
         END;
END;
$$;

REVOKE ALL ON FUNCTION public.hulc_follow_merged(uuid)                  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hulc_user_is_ffsa_admin(uuid)             FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hulc_user_can_attest_night(uuid, uuid)    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hulc_apply_held_answers(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hulc_file_reconnect(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hulc_confirm_reconnect(uuid, text)        FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_attach_held_capture(uuid, text)      FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_capture(jsonb)                       FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hulc_lookup_whatsapp(text, uuid, uuid)    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hulc_person_in_capture_scope(uuid, uuid)  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hulc_can_see_reconnect(uuid)              FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_bump_count(uuid, text, integer)      FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_night_capture_counts(uuid)           FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_host_night_people(uuid)              FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_night_held_captures(uuid)            FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_reverse_opt_out(uuid, text)          FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.hulc_follow_merged(uuid)               TO service_role;
GRANT EXECUTE ON FUNCTION public.hulc_user_is_ffsa_admin(uuid)          TO service_role;
GRANT EXECUTE ON FUNCTION public.hulc_user_can_attest_night(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.hulc_apply_held_answers(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.hulc_file_reconnect(uuid, uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.hulc_confirm_reconnect(uuid, text)     TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_attach_held_capture(uuid, text)   TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_capture(jsonb)                    TO service_role;
GRANT EXECUTE ON FUNCTION public.hulc_lookup_whatsapp(text, uuid, uuid) TO service_role;
-- Authenticated EXECUTE is required: the reconnect_requests SELECT
-- policy calls this SECURITY DEFINER helper, and Postgres checks
-- EXECUTE as the current user. Not a client RPC. (Round-3 nit 6.)
GRANT EXECUTE ON FUNCTION public.hulc_can_see_reconnect(uuid)           TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_bump_count(uuid, text, integer)   TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_night_capture_counts(uuid)        TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_host_night_people(uuid)           TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_night_held_captures(uuid)         TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_reverse_opt_out(uuid, text)       TO authenticated, service_role;

COMMIT;
