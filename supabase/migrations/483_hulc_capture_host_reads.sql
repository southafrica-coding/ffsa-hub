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
--                                    captured at their night, host-level
--                                    fields only (decision D2).
--   hulc_reverse_opt_out(person, reason)  captain / national admin /
--                                    FFSA admin only, reason required
--                                    (decision D1).
--
-- PROVISIONAL, PENDING JACK (Lead's defaults, 2 Dec 2026):
--   D1  Only a captain or national admin in scope, or an FFSA admin,
--       reverses an opt-out. hulc_set_stage cannot.
--   D2  Hosts see host-level fields only (no next_step, no full row).
--       Core inbox sees next_step but not prayer needs.
--   D3  A core member who is also a host sees other core members'
--       people only at host level, only for their own night.
--
-- hulc_capture input (jsonb object; unknown keys ignored):
--   idempotency_key  text, [A-Za-z0-9_-]{16,100}. Repeat → already_saved.
--   source           connect_card | host_added | after_the_night (required)
--   night_id         uuid. campus is taken from the night; a different
--                    campus_id is refused (22023). A CLOSED night refuses
--                    connect_card and host_added (HU004); after_the_night
--                    is still accepted. scheduled / open / ended accept.
--   campus_id, region_id, inbox_scope  routing when there is no night
--   first_name (required), last_name, is_minor, school_name,
--   year_of_study, residence, home_church, new_place, no_contact
--   whatsapp_e164, email, shared_phone       adults only
--   guardian_name, guardian_whatsapp_e164, guardian_relationship  minors only
--   consent_given, consent_text_id, consent_wording
--   captured_by      uuid of the signed-in host / helper, if any
--   contact_id       optional CRM contacts.id Backend already created
--   responses        text[] of faith responses  (adults only)
--   prayer_need      text                        (adults only)
--
-- hulc_capture returns one row:
--   person_id, outcome ('created' | 'matched' | 'already_saved'),
--   owner_user_id, capture_id, contact_id
-- (capture_id and contact_id are additive to the agreed three columns.)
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

-- ── hulc_capture ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.hulc_capture(p jsonb)
RETURNS TABLE (person_id uuid, outcome text, owner_user_id uuid, capture_id uuid, contact_id uuid)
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
  v_email        text;
  v_shared       boolean;
  v_g_name       text;
  v_g_whatsapp   text;
  v_g_rel        text;
  v_consent      boolean;
  v_consent_id   uuid;
  v_wording      text;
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
    v_key         := NULLIF(btrim(p->>'idempotency_key', v_ws), '');
    v_source      := p->>'source';
    v_night_id    := (p->>'night_id')::uuid;
    v_campus_id   := (p->>'campus_id')::uuid;
    v_region_id   := (p->>'region_id')::uuid;
    v_inbox_scope := p->>'inbox_scope';
    v_first       := NULLIF(btrim(p->>'first_name', v_ws), '');
    v_last        := NULLIF(btrim(p->>'last_name', v_ws), '');
    v_minor       := COALESCE((p->>'is_minor')::boolean, false);
    v_school      := NULLIF(btrim(p->>'school_name', v_ws), '');
    v_year        := (p->>'year_of_study')::smallint;
    v_residence   := NULLIF(btrim(p->>'residence', v_ws), '');
    v_home_church := NULLIF(btrim(p->>'home_church', v_ws), '');
    v_new_place   := NULLIF(btrim(p->>'new_place', v_ws), '');
    v_no_contact  := COALESCE((p->>'no_contact')::boolean, false);
    v_whatsapp    := NULLIF(btrim(p->>'whatsapp_e164', v_ws), '');
    v_email       := lower(NULLIF(btrim(p->>'email', v_ws), ''));
    v_shared      := COALESCE((p->>'shared_phone')::boolean, false);
    v_g_name      := NULLIF(btrim(p->>'guardian_name', v_ws), '');
    v_g_whatsapp  := NULLIF(btrim(p->>'guardian_whatsapp_e164', v_ws), '');
    v_g_rel       := NULLIF(btrim(p->>'guardian_relationship', v_ws), '');
    v_consent     := COALESCE((p->>'consent_given')::boolean, false);
    v_consent_id  := (p->>'consent_text_id')::uuid;
    v_wording     := NULLIF(btrim(p->>'consent_wording', v_ws), '');
    v_captured_by := (p->>'captured_by')::uuid;
    v_contact_in  := (p->>'contact_id')::uuid;
    v_prayer      := NULLIF(btrim(p->>'prayer_need', v_ws), '');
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

  -- Under-18 rules, up front so nothing is half-written.
  IF v_minor THEN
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

  -- Serialise calls that share a key or a number. The unique indexes
  -- stay the final word; the handler below retries into a match.
  IF v_key IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('hulc_capture_key'), hashtext(v_key));
  END IF;
  IF v_whatsapp IS NOT NULL AND NOT v_shared AND NOT v_minor THEN
    PERFORM pg_advisory_xact_lock(hashtext('hulc_capture_phone'), hashtext(v_whatsapp));
  END IF;

  LOOP
    v_attempt := v_attempt + 1;
    v_person := NULL; v_capture := NULL; v_outcome := NULL; v_owner := NULL; v_contact := NULL;

    BEGIN  -- one subtransaction per attempt: a unique violation undoes the attempt, orphan rows included
      -- 1. Repeat key: return what was saved.
      IF v_key IS NOT NULL THEN
        SELECT c.id, c.person_id INTO v_capture, v_person
        FROM public.hulc_captures c WHERE c.idempotency_key = v_key;
        IF FOUND THEN
          SELECT hp.owner_user_id, hp.contact_id INTO v_owner, v_contact FROM public.hulc_people hp WHERE hp.id = v_person;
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

      -- 3. WhatsApp dedupe: same number = same person (unless flagged as a shared phone).
      IF v_whatsapp IS NOT NULL AND NOT v_shared AND NOT v_minor THEN
        SELECT pc.person_id INTO v_person
        FROM public.hulc_person_contacts pc
        WHERE pc.whatsapp_e164 = v_whatsapp AND NOT pc.shared_phone;
        v_found := FOUND;
        IF v_found THEN
          v_hops := 0;
          LOOP
            SELECT hp.merged_into INTO v_next FROM public.hulc_people hp WHERE hp.id = v_person;
            EXIT WHEN v_next IS NULL OR v_hops >= 5;
            v_person := v_next;
            v_hops := v_hops + 1;
          END LOOP;
          v_outcome := 'matched';
        END IF;
      END IF;

      -- 4. New person, in the contract order: people, person_contacts, ...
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
      ELSE
        SELECT hp.opted_out_at INTO v_opted_out FROM public.hulc_people hp WHERE hp.id = v_person;
      END IF;

      -- 5. The capture itself (consent snapshot, idempotency key).
      INSERT INTO public.hulc_captures (
        person_id, night_id, campus_id, source, idempotency_key,
        consent_given, consent_text_id, consent_wording, captured_by
      ) VALUES (
        v_person, v_night_id, v_campus_id, v_source, v_key,
        v_consent, v_consent_id, v_wording, v_captured_by
      ) RETURNING id INTO v_capture;

      -- 6. Responses and prayer need. A matched person who opted out keeps
      --    the capture (attendance, consent) but gets no new answers.
      IF v_opted_out IS NULL THEN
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
      IF v_outcome = 'matched' AND v_contact_in IS NOT NULL THEN
        UPDATE public.hulc_people hp
           SET contact_id = v_contact_in, updated_by = COALESCE(v_captured_by, hp.updated_by)
         WHERE hp.id = v_person AND hp.contact_id IS NULL AND NOT hp.is_minor;
      END IF;

      SELECT hp.owner_user_id, hp.contact_id INTO v_owner, v_contact FROM public.hulc_people hp WHERE hp.id = v_person;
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

  RETURN QUERY SELECT v_person, v_outcome, v_owner, v_capture, v_contact;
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
BEGIN
  PERFORM public.hulc_require_caller();
  IF NOT public.hulc_can_see_night(p_night_id) THEN
    RAISE EXCEPTION 'not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN QUERY
  SELECT count(DISTINCT c.person_id)::integer,
         (count(*) FILTER (WHERE c.source = 'connect_card'))::integer,
         (count(*) FILTER (WHERE c.source = 'host_added'))::integer,
         (count(*) FILTER (WHERE c.source = 'after_the_night'))::integer
  FROM public.hulc_captures c
  WHERE c.night_id = p_night_id;
END;
$$;

-- The people captured at a night, host-level fields only, one row per
-- person (their earliest capture at this night):
-- person_id, capture_id, first_name, campus_id, night_id, stage,
-- source (how added: scan / host added / after the night), captured_at.
-- No last name, no next_step, no contact_id, no school, residence,
-- home church, phone, responses or owner. Under-18s, opted-out and
-- merged people are left out. Callable by whoever can run the night
-- (live host, captain / national admin in scope, FFSA admin).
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
BEGIN
  PERFORM public.hulc_require_caller();
  IF NOT public.hulc_can_see_night(p_night_id) THEN
    RAISE EXCEPTION 'not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT public.hulc_can_run_night(p_night_id) THEN
    RAISE EXCEPTION 'forbidden: only a host or captain can list this night''s people' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT x.pid, x.cid, x.fname, x.camp, x.nid, x.stg, x.src, x.at
  FROM (
    SELECT DISTINCT ON (hp.id)
           hp.id AS pid, c.id AS cid, hp.first_name AS fname, hp.campus_id AS camp,
           c.night_id AS nid, hp.stage AS stg, c.source AS src, c.created_at AS at
    FROM public.hulc_captures c
    JOIN public.hulc_people hp ON hp.id = c.person_id
    WHERE c.night_id = p_night_id
      AND NOT hp.is_minor
      AND hp.merged_into IS NULL
      AND hp.opted_out_at IS NULL
    ORDER BY hp.id, c.created_at, c.id
  ) x
  ORDER BY x.at, x.cid;
END;
$$;

-- ── Opt-out reversal (decision D1, provisional) ──────────────
-- Captain or national admin whose area covers the person, or an FFSA
-- admin. Reason required (22023 when blank or over 500 characters).
-- Clears side_state (opted_out_at follows by trigger), keeps owner and
-- stage, and writes an opt_out_reversed timeline row whose to_value is
-- the reason. The trigger's cap check can still raise HU001 if the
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

  INSERT INTO public.hulc_timeline (person_id, kind, from_value, to_value, actor_user_id)
  VALUES (p_person_id, 'opt_out_reversed', 'opted_out', v_reason, v_uid);
  RETURN v_person;
END;
$$;

REVOKE ALL ON FUNCTION public.hulc_capture(jsonb)                       FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hulc_bump_count(uuid, text, integer)      FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_night_capture_counts(uuid)           FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_host_night_people(uuid)              FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_reverse_opt_out(uuid, text)          FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.hulc_capture(jsonb)                    TO service_role;
GRANT EXECUTE ON FUNCTION public.hulc_bump_count(uuid, text, integer)   TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_night_capture_counts(uuid)        TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_host_night_people(uuid)           TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_reverse_opt_out(uuid, text)       TO authenticated, service_role;

COMMIT;
