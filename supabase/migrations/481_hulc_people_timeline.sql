-- ============================================================
-- FFSA Hub — Migration 481: HULC newcomers, private data, timeline
-- ============================================================
-- HULC phase 1, Data lane, part 3 of 5 (479–483). Plan §3.4
-- "People" and Phase 1 D2. Needs 479 and 480.
--
--   hulc_consent_texts     Versioned consent wording (en / af).
--                          No rows here: wording still needs the
--                          POPIA sign-off (plan D5).
--   hulc_people            One record per newcomer for life. Name,
--                          campus / region routing, stage, side
--                          state, owner, next step, opt-out, merge,
--                          contact_id (FFSA CRM row made at capture).
--                          NO phone, email, faith response or
--                          prayer need on this table.
--   hulc_person_contacts   WhatsApp (E.164, the duplicate key),
--                          email, shared-phone flag, and the parent
--                          or guardian contact for under-18s.
--   hulc_captures          One row per time the person was added
--                          (connect card, host added, after the
--                          night). Carries night, idempotency_key
--                          (offline retries) and the consent
--                          snapshot shown.
--   hulc_person_responses  Faith responses per capture (special
--                          personal information).
--   hulc_person_private    Prayer needs (special personal
--                          information).
--   hulc_timeline          Append-only story, written only by the
--                          triggers below.
--   hulc_contact_log       "Log contact" / WhatsApp sent.
--   hulc_access_log        Append-only "who viewed what".
--
-- Jack's decisions (2 Dec 2026) enforced here:
--   * CRM at capture: hulc_people.contact_id points at the
--     contacts row Backend creates with name + contact details
--     only (upsertContactWithDedup). Faith responses and prayer
--     needs live only in hulc_person_responses / _private. This
--     migration adds nothing to contacts, labels or activity.
--   * Under-18s: no own phone / email, no responses, no prayer
--     need (errcode HU005); a parent or guardian contact is
--     allowed on hulc_person_contacts (guardian_* columns are
--     refused for adults, errcode HU006). Minors have no CRM row
--     (CHECK hulc_people_minor_no_crm) and are visible only to
--     captains / national admins covering them, and FFSA admins.
--   * Cap of 5 active people applies to core team only. A user
--     who also holds a captain or national_admin role covering
--     the person has no cap. Enforced by trigger, errcode HU001.
--     Owner must hold a live owner role covering the person
--     (errcode HU002).
--   * Captains and core team both see the campus inbox: core
--     team covering the campus can read unowned, unmerged,
--     not-opted-out people routed to the campus inbox.
--
-- Read levels (public.hulc_person_access):
--   'full'   FFSA admin; national admin / captain covering the
--            person; or the owner while they hold a live
--            core_team / follow_up_helper role covering them.
--            Sees phone, email, guardian, prayer, timeline,
--            contact log, responses.
--   'inbox'  core team covering the campus, person unowned in
--            the campus inbox. Sees the person row, captures and
--            responses. No phone, no prayer, no timeline.
--   'host'   live host (host grant) of a night where the person
--            was captured. Reads NO table rows (people, captures,
--            responses). Sees host-level fields only, through
--            hulc_host_night_people() in 483: first name, campus,
--            night, stage, how added, when. A core team member who
--            is also a host gets this level for other core members'
--            people from their night, never more.
--   NULL     everyone else (department members and Leadership
--            Team without a HULC role included).
--
-- Writes: captures, people, contacts, responses and private rows
-- are written by the service role (Backend: connect card, host
-- add, paper list) after its own checks. Owner, stage, next step,
-- contact log and access log go through the RPCs in 482.
--
-- NOT APPLIED. Applying anywhere is Jack's call.
-- Rollback: supabase/rollbacks/481_hulc_people_timeline.sql
-- ============================================================

BEGIN;

-- ── hulc_consent_texts ───────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.hulc_consent_texts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version     integer NOT NULL CONSTRAINT hulc_consent_texts_version CHECK (version > 0),
  locale      text NOT NULL DEFAULT 'en' CONSTRAINT hulc_consent_texts_locale CHECK (locale IN ('en', 'af')),
  body        text NOT NULL CONSTRAINT hulc_consent_texts_body_len CHECK (char_length(body) BETWEEN 1 AND 4000),
  is_active   boolean NOT NULL DEFAULT false,
  created_by  uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hulc_consent_texts_version_locale_key UNIQUE (version, locale)
);

CREATE UNIQUE INDEX IF NOT EXISTS hulc_consent_texts_one_active_uidx
  ON public.hulc_consent_texts (locale) WHERE is_active;
CREATE INDEX IF NOT EXISTS hulc_consent_texts_created_by_idx
  ON public.hulc_consent_texts (created_by) WHERE created_by IS NOT NULL;

-- ── hulc_people ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.hulc_people (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campus_id          uuid REFERENCES public.hulc_campuses (id) ON DELETE RESTRICT,
  region_id          uuid REFERENCES public.hulc_regions (id) ON DELETE RESTRICT,
  inbox_scope        text NOT NULL DEFAULT 'campus'
                     CONSTRAINT hulc_people_inbox_scope
                     CHECK (inbox_scope IN ('campus', 'region', 'national')),
  first_name         text NOT NULL
                     CONSTRAINT hulc_people_first_name_len
                     CHECK (
                       first_name = btrim(first_name, U&' \0009\000A\000D\00A0\200B\200C\200D\2060\FEFF')
                       AND char_length(first_name) BETWEEN 1 AND 80
                       AND translate(first_name, U&' \0009\000A\000D\00A0\200B\200C\200D\2060\FEFF', '') <> ''
                     ),
  last_name          text
                     CONSTRAINT hulc_people_last_name_len
                     CHECK (
                       last_name IS NULL OR (
                         last_name = btrim(last_name, U&' \0009\000A\000D\00A0\200B\200C\200D\2060\FEFF')
                         AND char_length(last_name) BETWEEN 1 AND 80
                         AND translate(last_name, U&' \0009\000A\000D\00A0\200B\200C\200D\2060\FEFF', '') <> ''
                       )
                     ),
  is_minor           boolean NOT NULL DEFAULT false,
  school_name        text CONSTRAINT hulc_people_school_name_len CHECK (school_name IS NULL OR char_length(school_name) BETWEEN 1 AND 120),
  year_of_study      smallint CONSTRAINT hulc_people_year_of_study CHECK (year_of_study IS NULL OR year_of_study BETWEEN 1 AND 10),
  residence          text CONSTRAINT hulc_people_residence_len CHECK (residence IS NULL OR char_length(residence) BETWEEN 1 AND 120),
  home_church        text CONSTRAINT hulc_people_home_church_len CHECK (home_church IS NULL OR char_length(home_church) BETWEEN 1 AND 120),
  new_place          text CONSTRAINT hulc_people_new_place_len CHECK (new_place IS NULL OR char_length(new_place) BETWEEN 1 AND 120),
  stage              text NOT NULL DEFAULT 'new'
                     CONSTRAINT hulc_people_stage
                     CHECK (stage IN ('new', 'assigned', 'contacted', 'met_up', 'connected', 'rooted')),
  side_state         text
                     CONSTRAINT hulc_people_side_state
                     CHECK (side_state IS NULL OR side_state IN ('meetup_needed', 'unreachable', 'not_now', 'moved', 'already_rooted', 'opted_out')),
  owner_user_id      uuid REFERENCES public.users (id) ON DELETE SET NULL,
  owner_assigned_at  timestamptz,
  no_contact         boolean NOT NULL DEFAULT false,
  next_step          text CONSTRAINT hulc_people_next_step_len CHECK (next_step IS NULL OR char_length(next_step) BETWEEN 1 AND 200),
  next_step_at       timestamptz,
  opted_out_at       timestamptz,
  merged_into        uuid REFERENCES public.hulc_people (id) ON DELETE SET NULL,
  contact_id         uuid REFERENCES public.contacts (id) ON DELETE SET NULL,
  first_source       text NOT NULL
                     CONSTRAINT hulc_people_first_source
                     CHECK (first_source IN ('connect_card', 'host_added', 'after_the_night')),
  created_by         uuid REFERENCES public.users (id) ON DELETE SET NULL,
  updated_by         uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hulc_people_inbox_shape CHECK (
       (inbox_scope = 'campus'   AND campus_id IS NOT NULL)
    OR (inbox_scope = 'region'   AND region_id IS NOT NULL)
    OR  inbox_scope = 'national'
  ),
  CONSTRAINT hulc_people_opted_out_shape CHECK ((side_state = 'opted_out') = (opted_out_at IS NOT NULL)),
  CONSTRAINT hulc_people_not_merged_into_self CHECK (merged_into IS NULL OR merged_into <> id),
  CONSTRAINT hulc_people_minor_no_crm CHECK (NOT is_minor OR contact_id IS NULL)
);

CREATE INDEX IF NOT EXISTS hulc_people_campus_id_idx   ON public.hulc_people (campus_id)     WHERE campus_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS hulc_people_region_id_idx   ON public.hulc_people (region_id)     WHERE region_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS hulc_people_owner_idx       ON public.hulc_people (owner_user_id) WHERE owner_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS hulc_people_contact_id_idx  ON public.hulc_people (contact_id)    WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS hulc_people_merged_into_idx ON public.hulc_people (merged_into)   WHERE merged_into IS NOT NULL;
CREATE INDEX IF NOT EXISTS hulc_people_created_by_idx  ON public.hulc_people (created_by)    WHERE created_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS hulc_people_updated_by_idx  ON public.hulc_people (updated_by)    WHERE updated_by IS NOT NULL;
-- Campus inbox: unowned, live people, oldest first.
CREATE INDEX IF NOT EXISTS hulc_people_inbox_idx
  ON public.hulc_people (campus_id, created_at)
  WHERE owner_user_id IS NULL AND merged_into IS NULL AND opted_out_at IS NULL;

DROP TRIGGER IF EXISTS hulc_people_updated_at ON public.hulc_people;
CREATE TRIGGER hulc_people_updated_at
  BEFORE UPDATE ON public.hulc_people
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ── hulc_person_contacts ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.hulc_person_contacts (
  person_id               uuid PRIMARY KEY REFERENCES public.hulc_people (id) ON DELETE CASCADE,
  whatsapp_e164           text CONSTRAINT hulc_person_contacts_whatsapp_e164 CHECK (whatsapp_e164 IS NULL OR whatsapp_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  email                   text CONSTRAINT hulc_person_contacts_email CHECK (
                            email IS NULL OR (
                              char_length(email) BETWEEN 3 AND 254
                              AND email = lower(email)
                              AND email ~ '^[^@[:space:]]+@[^@[:space:]]+$'
                            )
                          ),
  shared_phone            boolean NOT NULL DEFAULT false,
  guardian_name           text CONSTRAINT hulc_person_contacts_guardian_name_len CHECK (guardian_name IS NULL OR char_length(guardian_name) BETWEEN 1 AND 120),
  guardian_whatsapp_e164  text CONSTRAINT hulc_person_contacts_guardian_whatsapp_e164 CHECK (guardian_whatsapp_e164 IS NULL OR guardian_whatsapp_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  guardian_relationship   text CONSTRAINT hulc_person_contacts_guardian_relationship CHECK (guardian_relationship IS NULL OR guardian_relationship IN ('parent', 'guardian', 'other')),
  updated_by              uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now()
);

-- Same WhatsApp number = same person, unless flagged as a shared
-- phone (brief: "two people, one phone").
CREATE UNIQUE INDEX IF NOT EXISTS hulc_person_contacts_whatsapp_uidx
  ON public.hulc_person_contacts (whatsapp_e164)
  WHERE whatsapp_e164 IS NOT NULL AND NOT shared_phone;
CREATE INDEX IF NOT EXISTS hulc_person_contacts_whatsapp_shared_idx
  ON public.hulc_person_contacts (whatsapp_e164)
  WHERE whatsapp_e164 IS NOT NULL AND shared_phone;
CREATE INDEX IF NOT EXISTS hulc_person_contacts_updated_by_idx
  ON public.hulc_person_contacts (updated_by) WHERE updated_by IS NOT NULL;

DROP TRIGGER IF EXISTS hulc_person_contacts_updated_at ON public.hulc_person_contacts;
CREATE TRIGGER hulc_person_contacts_updated_at
  BEFORE UPDATE ON public.hulc_person_contacts
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ── hulc_captures ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.hulc_captures (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id        uuid NOT NULL REFERENCES public.hulc_people (id) ON DELETE CASCADE,
  night_id         uuid REFERENCES public.hulc_nights (id) ON DELETE SET NULL,
  campus_id        uuid REFERENCES public.hulc_campuses (id) ON DELETE SET NULL,
  source           text NOT NULL
                   CONSTRAINT hulc_captures_source
                   CHECK (source IN ('connect_card', 'host_added', 'after_the_night')),
  idempotency_key  text UNIQUE
                   CONSTRAINT hulc_captures_idempotency_key_format
                   CHECK (idempotency_key IS NULL OR idempotency_key ~ '^[A-Za-z0-9_-]{16,100}$'),
  consent_given    boolean NOT NULL DEFAULT false,
  consent_text_id  uuid REFERENCES public.hulc_consent_texts (id) ON DELETE RESTRICT,
  consent_wording  text CONSTRAINT hulc_captures_consent_wording_len CHECK (consent_wording IS NULL OR char_length(consent_wording) BETWEEN 1 AND 4000),
  captured_by      uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hulc_captures_consent_snapshot CHECK (NOT consent_given OR consent_wording IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS hulc_captures_person_id_idx       ON public.hulc_captures (person_id);
CREATE INDEX IF NOT EXISTS hulc_captures_night_id_idx        ON public.hulc_captures (night_id)        WHERE night_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS hulc_captures_campus_id_idx       ON public.hulc_captures (campus_id)       WHERE campus_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS hulc_captures_consent_text_id_idx ON public.hulc_captures (consent_text_id) WHERE consent_text_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS hulc_captures_captured_by_idx     ON public.hulc_captures (captured_by)     WHERE captured_by IS NOT NULL;

-- ── hulc_person_responses ────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.hulc_person_responses (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  capture_id  uuid NOT NULL REFERENCES public.hulc_captures (id) ON DELETE CASCADE,
  person_id   uuid NOT NULL REFERENCES public.hulc_people (id) ON DELETE CASCADE,
  night_id    uuid REFERENCES public.hulc_nights (id) ON DELETE SET NULL,
  response    text NOT NULL
              CONSTRAINT hulc_person_responses_response
              CHECK (response IN ('gave_life', 'recommitted', 'healed', 'wants_to_join', 'need_prayer', 'just_visiting')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hulc_person_responses_capture_response_key UNIQUE (capture_id, response)
);

CREATE INDEX IF NOT EXISTS hulc_person_responses_person_id_idx      ON public.hulc_person_responses (person_id);
CREATE INDEX IF NOT EXISTS hulc_person_responses_night_response_idx ON public.hulc_person_responses (night_id, response) WHERE night_id IS NOT NULL;

-- ── hulc_person_private ──────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.hulc_person_private (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id   uuid NOT NULL REFERENCES public.hulc_people (id) ON DELETE CASCADE,
  capture_id  uuid REFERENCES public.hulc_captures (id) ON DELETE SET NULL,
  kind        text NOT NULL DEFAULT 'prayer_need' CONSTRAINT hulc_person_private_kind CHECK (kind IN ('prayer_need')),
  body        text NOT NULL CONSTRAINT hulc_person_private_body_len CHECK (char_length(body) BETWEEN 1 AND 2000),
  created_by  uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS hulc_person_private_person_id_idx  ON public.hulc_person_private (person_id);
CREATE INDEX IF NOT EXISTS hulc_person_private_capture_id_idx ON public.hulc_person_private (capture_id) WHERE capture_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS hulc_person_private_created_by_idx ON public.hulc_person_private (created_by) WHERE created_by IS NOT NULL;

-- ── hulc_timeline (append-only) ──────────────────────────────
-- actor_user_id and night_id are plain uuids (no FK) so the log
-- is never rewritten by ON DELETE SET NULL. Rows go when the
-- person is deleted (POPIA delete), via the person FK cascade.
CREATE TABLE IF NOT EXISTS public.hulc_timeline (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  person_id      uuid NOT NULL REFERENCES public.hulc_people (id) ON DELETE CASCADE,
  kind           text NOT NULL
                 CONSTRAINT hulc_timeline_kind
                 CHECK (kind IN ('captured', 'stage_changed', 'side_state_changed', 'owner_changed', 'next_step_changed', 'contact_logged', 'opt_out_reversed')),
  from_value     text,
  to_value       text,
  night_id       uuid,
  actor_user_id  uuid,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS hulc_timeline_person_created_idx ON public.hulc_timeline (person_id, created_at DESC);

-- ── hulc_contact_log ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.hulc_contact_log (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id      uuid NOT NULL REFERENCES public.hulc_people (id) ON DELETE CASCADE,
  channel        text NOT NULL
                 CONSTRAINT hulc_contact_log_channel
                 CHECK (channel IN ('whatsapp', 'call', 'sms', 'in_person', 'other')),
  note           text CONSTRAINT hulc_contact_log_note_len CHECK (note IS NULL OR char_length(note) <= 500),
  actor_user_id  uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS hulc_contact_log_person_created_idx ON public.hulc_contact_log (person_id, created_at DESC);
CREATE INDEX IF NOT EXISTS hulc_contact_log_actor_idx          ON public.hulc_contact_log (actor_user_id) WHERE actor_user_id IS NOT NULL;

-- ── hulc_access_log (append-only) ────────────────────────────
-- No FKs: the log outlives users and (by design) a POPIA delete
-- of the person; it holds ids only, no personal details.
CREATE TABLE IF NOT EXISTS public.hulc_access_log (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  person_id      uuid,
  actor_user_id  uuid,
  action         text NOT NULL
                 CONSTRAINT hulc_access_log_action
                 CHECK (action IN ('view_person', 'view_private', 'view_contact', 'export')),
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS hulc_access_log_person_idx  ON public.hulc_access_log (person_id, created_at DESC);
CREATE INDEX IF NOT EXISTS hulc_access_log_actor_idx   ON public.hulc_access_log (actor_user_id, created_at DESC);

-- ── Trigger functions ────────────────────────────────────────

-- Append-only guard. UPDATE is always refused. DELETE on the
-- timeline is refused unless the parent person row is already gone
-- (FK cascade from a POPIA delete of hulc_people). DELETE on the
-- access log is always refused (it has no FK, so no cascade needs
-- it); service_role also has no UPDATE / DELETE / TRUNCATE grant on
-- either table.
CREATE OR REPLACE FUNCTION public.hulc_append_only_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' OR TG_TABLE_NAME = 'hulc_access_log' THEN
    RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'HU008';
  END IF;
  IF TG_TABLE_NAME = 'hulc_timeline'
     AND EXISTS (SELECT 1 FROM public.hulc_people p WHERE p.id = OLD.person_id) THEN
    RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'HU008';
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS hulc_timeline_append_only ON public.hulc_timeline;
CREATE TRIGGER hulc_timeline_append_only
  BEFORE UPDATE OR DELETE ON public.hulc_timeline
  FOR EACH ROW EXECUTE FUNCTION public.hulc_append_only_guard();

DROP TRIGGER IF EXISTS hulc_access_log_append_only ON public.hulc_access_log;
CREATE TRIGGER hulc_access_log_append_only
  BEFORE UPDATE OR DELETE ON public.hulc_access_log
  FOR EACH ROW EXECUTE FUNCTION public.hulc_append_only_guard();

-- hulc_people BEFORE INSERT / UPDATE:
--   * region_id follows campus_id when a campus is set;
--   * owner_assigned_at follows owner_user_id; new <-> assigned;
--   * opted_out_at follows side_state = 'opted_out';
--   * owner eligibility (HU002): a live role covering the person,
--     held by an active user; under-18s only to captains / national
--     admins;
--   * the core-team cap (HU001) whenever a row BECOMES active for a
--     capped owner: owner set or changed, or the same owner's person
--     moving from inactive (rooted, merged, opted out, not_now,
--     unreachable, moved, already_rooted) back to active;
--   * a person cannot turn into a minor while they hold adult-only
--     data (HU005) or a non-captain owner (HU002: rejected, not
--     silently cleared, so nobody loses a person without a decision).
--

-- Dedicated cap-lock row: the grant itself is locked with SELECT
-- … FOR UPDATE so its updated_at is not bumped. A write on this
-- table is what makes REPEATABLE READ / SERIALIZABLE raise 40001
-- (SELECT FOR UPDATE alone does not, if the locked row was not
-- actually updated). Internal; no authenticated reads.
CREATE TABLE IF NOT EXISTS public.hulc_core_cap_locks (
  owner_user_id uuid PRIMARY KEY REFERENCES public.users (id) ON DELETE CASCADE
);
ALTER TABLE public.hulc_core_cap_locks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.hulc_core_cap_locks FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.hulc_core_cap_locks TO service_role;

-- The cap check first locks the owner's live core_team role rows
-- with SELECT … FOR UPDATE, in id order (updated_at is not bumped),
-- and upserts a hulc_core_cap_locks row (the write that serialises
-- REPEATABLE READ / SERIALIZABLE). Under READ COMMITTED the second
-- writer waits, then counts with a fresh snapshot; under REPEATABLE
-- READ / SERIALIZABLE it fails with 40001 (serialization_failure)
-- instead of counting a stale snapshot.
CREATE OR REPLACE FUNCTION public.hulc_people_before_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_owner_changed boolean;
  v_owner_roles   text[];
  v_active        integer;
  v_now_active    boolean;
  v_was_active    boolean;
BEGIN
  IF NEW.campus_id IS NOT NULL THEN
    SELECT c.region_id INTO NEW.region_id FROM public.hulc_campuses c WHERE c.id = NEW.campus_id;
  END IF;

  IF NEW.side_state = 'opted_out' THEN
    NEW.opted_out_at := COALESCE(NEW.opted_out_at, now());
  ELSE
    NEW.opted_out_at := NULL;
  END IF;

  v_owner_changed := (TG_OP = 'INSERT' AND NEW.owner_user_id IS NOT NULL)
                  OR (TG_OP = 'UPDATE' AND NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id);

  IF v_owner_changed THEN
    IF NEW.owner_user_id IS NULL THEN
      NEW.owner_assigned_at := NULL;
      IF NEW.stage = 'assigned' THEN NEW.stage := 'new'; END IF;
    ELSE
      NEW.owner_assigned_at := now();
      IF NEW.stage = 'new' THEN NEW.stage := 'assigned'; END IF;

      v_owner_roles := CASE WHEN NEW.is_minor
                            THEN ARRAY['national_admin', 'captain']
                            ELSE ARRAY['national_admin', 'captain', 'core_team', 'follow_up_helper'] END;
      IF NOT public.hulc_user_role_covers(NEW.owner_user_id, NEW.campus_id, NEW.region_id, v_owner_roles) THEN
        RAISE EXCEPTION 'owner_not_eligible: that person holds no HULC follow-up role covering this newcomer'
          USING ERRCODE = 'HU002';
      END IF;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    NEW.owner_assigned_at := OLD.owner_assigned_at;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.is_minor AND NOT OLD.is_minor THEN
    IF NEW.owner_user_id IS NOT NULL
       AND NOT public.hulc_user_role_covers(NEW.owner_user_id, NEW.campus_id, NEW.region_id, ARRAY['national_admin', 'captain']) THEN
      RAISE EXCEPTION 'owner_not_eligible: an under-18 can only be owned by a captain; reassign first'
        USING ERRCODE = 'HU002';
    END IF;
    IF EXISTS (SELECT 1 FROM public.hulc_person_contacts pc
                WHERE pc.person_id = NEW.id AND (pc.whatsapp_e164 IS NOT NULL OR pc.email IS NOT NULL))
       OR EXISTS (SELECT 1 FROM public.hulc_person_responses r WHERE r.person_id = NEW.id)
       OR EXISTS (SELECT 1 FROM public.hulc_person_private pp WHERE pp.person_id = NEW.id) THEN
      RAISE EXCEPTION 'minor_field_not_allowed: remove phone, email, responses and prayer needs first'
        USING ERRCODE = 'HU005';
    END IF;
  END IF;

  -- Cap: only when this row becomes active for its (unchanged or new) owner.
  v_now_active := NEW.owner_user_id IS NOT NULL
              AND NEW.merged_into IS NULL
              AND NEW.opted_out_at IS NULL
              AND NEW.stage <> 'rooted'
              AND (NEW.side_state IS NULL OR NEW.side_state = 'meetup_needed');
  v_was_active := TG_OP = 'UPDATE'
              AND OLD.owner_user_id IS NOT DISTINCT FROM NEW.owner_user_id
              AND OLD.owner_user_id IS NOT NULL
              AND OLD.merged_into IS NULL
              AND OLD.opted_out_at IS NULL
              AND OLD.stage <> 'rooted'
              AND (OLD.side_state IS NULL OR OLD.side_state = 'meetup_needed');

  IF v_now_active AND NOT v_was_active
     AND public.hulc_user_role_covers(NEW.owner_user_id, NEW.campus_id, NEW.region_id, ARRAY['core_team'])
     AND NOT public.hulc_user_role_covers(NEW.owner_user_id, NEW.campus_id, NEW.region_id, ARRAY['national_admin', 'captain']) THEN
    -- Lock the grants in id order without bumping updated_at (Review nit).
    PERFORM x.id
      FROM public.hulc_roles x
     WHERE x.user_id = NEW.owner_user_id AND x.role = 'core_team' AND x.revoked_at IS NULL
     ORDER BY x.id
       FOR UPDATE;
    -- Write a dedicated lock row so RR / SERIALIZABLE raise 40001.
    -- SELECT FOR UPDATE alone is not enough: Postgres only serializes
    -- if the locked row was actually updated or deleted.
    INSERT INTO public.hulc_core_cap_locks (owner_user_id)
    VALUES (NEW.owner_user_id)
    ON CONFLICT (owner_user_id) DO UPDATE
      SET owner_user_id = EXCLUDED.owner_user_id;
    SELECT count(*) INTO v_active
    FROM public.hulc_people p
    WHERE p.owner_user_id = NEW.owner_user_id
      AND p.id <> NEW.id
      AND p.merged_into IS NULL
      AND p.opted_out_at IS NULL
      AND p.stage <> 'rooted'
      AND (p.side_state IS NULL OR p.side_state = 'meetup_needed');
    IF v_active >= public.hulc_core_team_cap() THEN
      RAISE EXCEPTION 'owner_at_cap: this core team member already has % active people', v_active
        USING ERRCODE = 'HU001';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS hulc_people_before_write ON public.hulc_people;
CREATE TRIGGER hulc_people_before_write
  BEFORE INSERT OR UPDATE ON public.hulc_people
  FOR EACH ROW EXECUTE FUNCTION public.hulc_people_before_write();

-- Under-18 rules on contact details.
CREATE OR REPLACE FUNCTION public.hulc_person_contacts_minor_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_minor boolean;
BEGIN
  SELECT p.is_minor INTO v_minor FROM public.hulc_people p WHERE p.id = NEW.person_id;
  IF v_minor THEN
    IF NEW.whatsapp_e164 IS NOT NULL OR NEW.email IS NOT NULL THEN
      RAISE EXCEPTION 'minor_field_not_allowed: under-18s have no own phone or email; use the guardian contact'
        USING ERRCODE = 'HU005';
    END IF;
  ELSIF NEW.guardian_name IS NOT NULL OR NEW.guardian_whatsapp_e164 IS NOT NULL OR NEW.guardian_relationship IS NOT NULL THEN
    RAISE EXCEPTION 'guardian_only_for_minor: guardian contact is only kept for under-18s'
      USING ERRCODE = 'HU006';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS hulc_person_contacts_minor_rules ON public.hulc_person_contacts;
CREATE TRIGGER hulc_person_contacts_minor_rules
  BEFORE INSERT OR UPDATE ON public.hulc_person_contacts
  FOR EACH ROW EXECUTE FUNCTION public.hulc_person_contacts_minor_rules();

-- Responses: person and night always follow the capture; none
-- for minors.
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

DROP TRIGGER IF EXISTS hulc_person_responses_before_insert ON public.hulc_person_responses;
CREATE TRIGGER hulc_person_responses_before_insert
  BEFORE INSERT OR UPDATE ON public.hulc_person_responses
  FOR EACH ROW EXECUTE FUNCTION public.hulc_person_responses_before_insert();

CREATE OR REPLACE FUNCTION public.hulc_person_private_minor_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.hulc_people p WHERE p.id = NEW.person_id AND p.is_minor) THEN
    RAISE EXCEPTION 'minor_field_not_allowed: no prayer needs are kept for under-18s'
      USING ERRCODE = 'HU005';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS hulc_person_private_minor_rules ON public.hulc_person_private;
CREATE TRIGGER hulc_person_private_minor_rules
  BEFORE INSERT OR UPDATE ON public.hulc_person_private
  FOR EACH ROW EXECUTE FUNCTION public.hulc_person_private_minor_rules();

-- Timeline writers. The only writers to hulc_timeline.
-- Actor: the signed-in caller (RPCs), else updated_by /
-- captured_by / actor_user_id set by Backend's service-role write.
CREATE OR REPLACE FUNCTION public.hulc_people_timeline()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := COALESCE((SELECT auth.uid()), NEW.updated_by);
BEGIN
  IF NEW.stage IS DISTINCT FROM OLD.stage THEN
    INSERT INTO public.hulc_timeline (person_id, kind, from_value, to_value, actor_user_id)
    VALUES (NEW.id, 'stage_changed', OLD.stage, NEW.stage, v_actor);
  END IF;
  IF NEW.side_state IS DISTINCT FROM OLD.side_state THEN
    INSERT INTO public.hulc_timeline (person_id, kind, from_value, to_value, actor_user_id)
    VALUES (NEW.id, 'side_state_changed', OLD.side_state, NEW.side_state, v_actor);
  END IF;
  IF NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id THEN
    INSERT INTO public.hulc_timeline (person_id, kind, from_value, to_value, actor_user_id)
    VALUES (NEW.id, 'owner_changed', OLD.owner_user_id::text, NEW.owner_user_id::text, v_actor);
  END IF;
  IF NEW.next_step IS DISTINCT FROM OLD.next_step OR NEW.next_step_at IS DISTINCT FROM OLD.next_step_at THEN
    INSERT INTO public.hulc_timeline (person_id, kind, from_value, to_value, actor_user_id)
    VALUES (NEW.id, 'next_step_changed', OLD.next_step, NEW.next_step, v_actor);
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS hulc_people_timeline ON public.hulc_people;
CREATE TRIGGER hulc_people_timeline
  AFTER UPDATE ON public.hulc_people
  FOR EACH ROW EXECUTE FUNCTION public.hulc_people_timeline();

-- Owner set at insert (e.g. paper list with an owner) is in the
-- story too.
CREATE OR REPLACE FUNCTION public.hulc_people_timeline_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.owner_user_id IS NOT NULL THEN
    INSERT INTO public.hulc_timeline (person_id, kind, from_value, to_value, actor_user_id)
    VALUES (NEW.id, 'owner_changed', NULL, NEW.owner_user_id::text, COALESCE((SELECT auth.uid()), NEW.created_by));
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS hulc_people_timeline_insert ON public.hulc_people;
CREATE TRIGGER hulc_people_timeline_insert
  AFTER INSERT ON public.hulc_people
  FOR EACH ROW EXECUTE FUNCTION public.hulc_people_timeline_insert();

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

DROP TRIGGER IF EXISTS hulc_captures_timeline ON public.hulc_captures;
CREATE TRIGGER hulc_captures_timeline
  AFTER INSERT ON public.hulc_captures
  FOR EACH ROW EXECUTE FUNCTION public.hulc_captures_timeline();

CREATE OR REPLACE FUNCTION public.hulc_contact_log_timeline()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.hulc_timeline (person_id, kind, to_value, actor_user_id)
  VALUES (NEW.person_id, 'contact_logged', NEW.channel, COALESCE((SELECT auth.uid()), NEW.actor_user_id));
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS hulc_contact_log_timeline ON public.hulc_contact_log;
CREATE TRIGGER hulc_contact_log_timeline
  AFTER INSERT ON public.hulc_contact_log
  FOR EACH ROW EXECUTE FUNCTION public.hulc_contact_log_timeline();

-- Trigger functions are not callable directly.
REVOKE ALL ON FUNCTION public.hulc_append_only_guard()               FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hulc_people_before_write()             FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hulc_person_contacts_minor_rules()     FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hulc_person_responses_before_insert()  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hulc_person_private_minor_rules()      FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hulc_people_timeline()                 FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hulc_people_timeline_insert()          FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hulc_captures_timeline()               FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hulc_contact_log_timeline()            FROM PUBLIC, anon, authenticated;

-- ── Read helpers ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.hulc_person_access(p_person_id uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  r     record;
BEGIN
  IF v_uid IS NULL OR NOT public.is_active_hub_user() THEN
    RETURN NULL;
  END IF;

  SELECT p.id, p.campus_id, p.region_id, p.inbox_scope, p.is_minor,
         p.owner_user_id, p.merged_into, p.opted_out_at
    INTO r
  FROM public.hulc_people p
  WHERE p.id = p_person_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF public.is_admin() THEN
    RETURN 'full';
  END IF;
  IF public.hulc_user_role_covers(v_uid, r.campus_id, r.region_id, ARRAY['national_admin', 'captain']) THEN
    RETURN 'full';
  END IF;
  IF r.is_minor THEN
    RETURN NULL;
  END IF;
  IF r.owner_user_id = v_uid
     AND public.hulc_user_role_covers(v_uid, r.campus_id, r.region_id, ARRAY['core_team', 'follow_up_helper']) THEN
    RETURN 'full';
  END IF;
  IF r.owner_user_id IS NULL
     AND r.merged_into IS NULL
     AND r.opted_out_at IS NULL
     AND r.inbox_scope = 'campus'
     AND public.hulc_user_role_covers(v_uid, r.campus_id, NULL, ARRAY['core_team']) THEN
    RETURN 'inbox';
  END IF;
  IF EXISTS (
       SELECT 1 FROM public.hulc_captures c
       WHERE c.person_id = p_person_id
         AND c.night_id IS NOT NULL
         AND public.hulc_caller_hosts_night(c.night_id)
     ) THEN
    RETURN 'host';
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.hulc_can_see_person(p_person_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$ SELECT public.hulc_person_access(p_person_id) IS NOT NULL $$;

-- Phone, email, guardian, prayer need, timeline, contact log.
CREATE OR REPLACE FUNCTION public.hulc_can_see_private(p_person_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$ SELECT public.hulc_person_access(p_person_id) = 'full' $$;

-- Captures and responses: full or inbox access to the person. Hosts
-- get no table rows (see hulc_host_night_people in 483). p_night_id is
-- kept so the signature stays stable for callers; it no longer widens
-- access.
CREATE OR REPLACE FUNCTION public.hulc_can_see_capture(p_person_id uuid, p_night_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(public.hulc_person_access(p_person_id) IN ('full', 'inbox'), false);
$$;

REVOKE ALL ON FUNCTION public.hulc_person_access(uuid)         FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_can_see_person(uuid)        FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_can_see_private(uuid)       FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_can_see_capture(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hulc_person_access(uuid)         TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_can_see_person(uuid)        TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_can_see_private(uuid)       TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_can_see_capture(uuid, uuid) TO authenticated, service_role;

-- ── RLS ──────────────────────────────────────────────────────
ALTER TABLE public.hulc_consent_texts    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hulc_people           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hulc_person_contacts  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hulc_captures         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hulc_person_responses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hulc_person_private   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hulc_timeline         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hulc_contact_log      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hulc_access_log       ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "HULC role holders and admins read consent texts" ON public.hulc_consent_texts;
CREATE POLICY "HULC role holders and admins read consent texts"
  ON public.hulc_consent_texts
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_active_hub_user())
    AND ((SELECT public.is_admin()) OR (SELECT public.hulc_caller_has_role()))
  );

DROP POLICY IF EXISTS "HULC roles in scope and admins read newcomers" ON public.hulc_people;
CREATE POLICY "HULC roles in scope and admins read newcomers"
  ON public.hulc_people
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_active_hub_user())
    AND ((SELECT public.is_admin()) OR public.hulc_person_access(id) IN ('full', 'inbox'))
  );

DROP POLICY IF EXISTS "Owner, area leads and admins read newcomer contact details" ON public.hulc_person_contacts;
CREATE POLICY "Owner, area leads and admins read newcomer contact details"
  ON public.hulc_person_contacts
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_active_hub_user())
    AND ((SELECT public.is_admin()) OR public.hulc_can_see_private(person_id))
  );

DROP POLICY IF EXISTS "HULC roles in scope and admins read captures" ON public.hulc_captures;
CREATE POLICY "HULC roles in scope and admins read captures"
  ON public.hulc_captures
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_active_hub_user())
    AND ((SELECT public.is_admin()) OR public.hulc_can_see_capture(person_id, night_id))
  );

DROP POLICY IF EXISTS "HULC roles in scope and admins read faith responses" ON public.hulc_person_responses;
CREATE POLICY "HULC roles in scope and admins read faith responses"
  ON public.hulc_person_responses
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_active_hub_user())
    AND ((SELECT public.is_admin()) OR public.hulc_can_see_capture(person_id, night_id))
  );

DROP POLICY IF EXISTS "Owner, area leads and admins read prayer needs" ON public.hulc_person_private;
CREATE POLICY "Owner, area leads and admins read prayer needs"
  ON public.hulc_person_private
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_active_hub_user())
    AND ((SELECT public.is_admin()) OR public.hulc_can_see_private(person_id))
  );

DROP POLICY IF EXISTS "Owner, area leads and admins read the timeline" ON public.hulc_timeline;
CREATE POLICY "Owner, area leads and admins read the timeline"
  ON public.hulc_timeline
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_active_hub_user())
    AND ((SELECT public.is_admin()) OR public.hulc_can_see_private(person_id))
  );

DROP POLICY IF EXISTS "Owner, area leads and admins read the contact log" ON public.hulc_contact_log;
CREATE POLICY "Owner, area leads and admins read the contact log"
  ON public.hulc_contact_log
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_active_hub_user())
    AND ((SELECT public.is_admin()) OR public.hulc_can_see_private(person_id))
  );

DROP POLICY IF EXISTS "National admins and FFSA admins read the access log" ON public.hulc_access_log;
CREATE POLICY "National admins and FFSA admins read the access log"
  ON public.hulc_access_log
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_active_hub_user())
    AND ((SELECT public.is_admin()) OR (SELECT public.hulc_caller_has_role(ARRAY['national_admin'])))
  );

REVOKE ALL ON TABLE public.hulc_consent_texts    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.hulc_people           FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.hulc_person_contacts  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.hulc_captures         FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.hulc_person_responses FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.hulc_person_private   FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.hulc_timeline         FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.hulc_contact_log      FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.hulc_access_log       FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE public.hulc_consent_texts    TO authenticated;
GRANT SELECT ON TABLE public.hulc_people           TO authenticated;
GRANT SELECT ON TABLE public.hulc_person_contacts  TO authenticated;
GRANT SELECT ON TABLE public.hulc_captures         TO authenticated;
GRANT SELECT ON TABLE public.hulc_person_responses TO authenticated;
GRANT SELECT ON TABLE public.hulc_person_private   TO authenticated;
GRANT SELECT ON TABLE public.hulc_timeline         TO authenticated;
GRANT SELECT ON TABLE public.hulc_contact_log      TO authenticated;
GRANT SELECT ON TABLE public.hulc_access_log       TO authenticated;

GRANT ALL ON TABLE public.hulc_consent_texts    TO service_role;
GRANT ALL ON TABLE public.hulc_people           TO service_role;
GRANT ALL ON TABLE public.hulc_person_contacts  TO service_role;
GRANT ALL ON TABLE public.hulc_captures         TO service_role;
GRANT ALL ON TABLE public.hulc_person_responses TO service_role;
GRANT ALL ON TABLE public.hulc_person_private   TO service_role;
GRANT ALL ON TABLE public.hulc_timeline         TO service_role;
GRANT ALL ON TABLE public.hulc_contact_log      TO service_role;
GRANT ALL ON TABLE public.hulc_access_log       TO service_role;

-- Append-only tables: the service role may insert and read, never
-- update, delete or truncate (FK cascades from a person delete run as
-- the table owner and are unaffected).
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.hulc_timeline   FROM service_role;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.hulc_access_log FROM service_role;

COMMIT;
