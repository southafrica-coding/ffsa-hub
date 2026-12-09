-- ============================================================
-- FFSA Hub — Migration 426: Missio public serve sign-up
-- ============================================================
-- DRAFT. Not applied to any hosted database by the change that
-- adds this file. Previews share the production database, so do
-- not run this in the Supabase SQL editor until Jack OKs it.
--
-- Public form at /serve/missio/join and /serve/missio/join/[token].
-- WhatsApp on-ramp and Planning Center matching are code flags,
-- both off by default. This file does not seed teams, people,
-- tokens, or submissions.
--
-- HARD WALL. The three new tables have no policies for anon or
-- authenticated: the service role writes them after the public
-- API has checked the hashed token or an open-form rate limit,
-- and pastors read them through requireOrgRole + the service
-- role. No is_admin bypass, no FFSA role helper, no contacts
-- permission, no GRANT to anon or authenticated.
--
-- Session flow gains 'onramp' so the WhatsApp bot can ask for a
-- name and issue a personal link when SERVE_JOIN_ONRAMP_ENABLED
-- is later turned on. Existing menu / serve / rest rows are
-- unchanged.
--
-- Idempotent: CREATE IF NOT EXISTS, DROP POLICY IF EXISTS,
-- DROP TRIGGER IF EXISTS, DROP CONSTRAINT IF EXISTS.
-- ============================================================

-- ────────────────────────────────────────────────────────────
-- 1. WhatsApp session flow: allow onramp
-- ────────────────────────────────────────────────────────────

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.conname
    FROM pg_catalog.pg_constraint c
    WHERE c.conrelid = 'public.missio_whatsapp_bot_sessions'::regclass
      AND c.contype = 'c'
      AND pg_catalog.pg_get_constraintdef(c.oid) ~* 'flow'
      AND pg_catalog.pg_get_constraintdef(c.oid) ~* 'menu'
      AND pg_catalog.pg_get_constraintdef(c.oid) !~* 'onramp'
  LOOP
    EXECUTE format('ALTER TABLE public.missio_whatsapp_bot_sessions DROP CONSTRAINT %I', r.conname);
  END LOOP;
END
$$;

ALTER TABLE public.missio_whatsapp_bot_sessions
  DROP CONSTRAINT IF EXISTS missio_whatsapp_bot_sessions_flow_check;

ALTER TABLE public.missio_whatsapp_bot_sessions
  ADD CONSTRAINT missio_whatsapp_bot_sessions_flow_check
  CHECK (flow IN ('menu', 'serve', 'rest', 'onramp'));

COMMENT ON CONSTRAINT missio_whatsapp_bot_sessions_flow_check ON public.missio_whatsapp_bot_sessions IS
  'menu, serve, rest, or onramp (the serve-join WhatsApp name-and-link path).';

-- ────────────────────────────────────────────────────────────
-- 2. Personal join tokens. Raw token is never stored.
-- ────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.missio_serve_join_tokens (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES public.organisations (id),
  token_hash    text NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  nonce         text NOT NULL CHECK (length(nonce) BETWEEN 16 AND 128),
  phone_e164    text NOT NULL CHECK (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  prefill_name  text CHECK (prefill_name IS NULL OR length(prefill_name) BETWEEN 1 AND 80),
  thread_id     uuid REFERENCES public.missio_whatsapp_threads (id) ON DELETE SET NULL,
  expires_at    timestamptz NOT NULL,
  used_at       timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT missio_serve_join_tokens_hash_key UNIQUE (token_hash)
);

CREATE INDEX IF NOT EXISTS missio_serve_join_tokens_org_idx
  ON public.missio_serve_join_tokens (org_id, created_at DESC);

CREATE INDEX IF NOT EXISTS missio_serve_join_tokens_thread_open_idx
  ON public.missio_serve_join_tokens (thread_id)
  WHERE thread_id IS NOT NULL AND used_at IS NULL;

COMMENT ON TABLE public.missio_serve_join_tokens IS
  'Personal /serve/missio/join links. Stores the SHA-256 hash and nonce, never the raw token.';

-- ────────────────────────────────────────────────────────────
-- 3. Submissions and people
-- ────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.missio_serve_submissions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id             uuid NOT NULL REFERENCES public.organisations (id),
  token_id           uuid REFERENCES public.missio_serve_join_tokens (id) ON DELETE SET NULL,
  source             text NOT NULL CHECK (source IN ('open', 'token', 'whatsapp')),
  status             text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'reviewed', 'invited', 'closed')),
  submitter_first    text NOT NULL CHECK (length(submitter_first) BETWEEN 1 AND 80),
  submitter_last     text CHECK (submitter_last IS NULL OR length(submitter_last) BETWEEN 1 AND 80),
  submitter_phone    text NOT NULL CHECK (length(submitter_phone) BETWEEN 1 AND 32),
  submitter_email    text NOT NULL CHECK (length(submitter_email) BETWEEN 3 AND 200),
  time_ids           text[] NOT NULL CHECK (pg_catalog.cardinality(time_ids) BETWEEN 1 AND 8),
  availability       text NOT NULL CHECK (availability IN ('most_sundays', 'monthly', 'midweek', 'not_sure')),
  experience         text NOT NULL CHECK (experience IN ('yes', 'a_little', 'not_yet')),
  in_house_church    boolean NOT NULL,
  house_id           uuid REFERENCES public.house_churches (id) ON DELETE SET NULL,
  campus             text CHECK (campus IS NULL OR campus IN ('potch', 'jhb')),
  note               text CHECK (note IS NULL OR length(note) BETWEEN 1 AND 1000),
  photo_consent      boolean NOT NULL DEFAULT false,
  whatsapp_opt_in    boolean NOT NULL,
  data_consent       boolean NOT NULL,
  guardian_consent   boolean NOT NULL DEFAULT false,
  consent_version    text NOT NULL,
  consent_at         timestamptz NOT NULL DEFAULT now(),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT missio_serve_submissions_house_shape CHECK (
    (in_house_church = true AND house_id IS NOT NULL)
    OR (in_house_church = false AND house_id IS NULL)
  ),
  CONSTRAINT missio_serve_submissions_consent_shape CHECK (
    data_consent = true AND whatsapp_opt_in = true
  )
);

CREATE INDEX IF NOT EXISTS missio_serve_submissions_org_idx
  ON public.missio_serve_submissions (org_id, created_at DESC);

CREATE INDEX IF NOT EXISTS missio_serve_submissions_status_idx
  ON public.missio_serve_submissions (org_id, status, created_at DESC);

COMMENT ON TABLE public.missio_serve_submissions IS
  'Public Missio serve sign-ups. No seed rows. Pastors review these in /missio/volunteers.';

CREATE TABLE IF NOT EXISTS public.missio_serve_people (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id    uuid NOT NULL REFERENCES public.missio_serve_submissions (id) ON DELETE CASCADE,
  sort_order       integer NOT NULL CHECK (sort_order >= 0),
  role             text NOT NULL CHECK (role IN ('submitter', 'spouse', 'child', 'parent', 'sibling', 'other')),
  kind             text NOT NULL CHECK (kind IN ('adult', 'child')),
  age_band         text CHECK (age_band IS NULL OR age_band IN ('0-5', '6-11', '12-17')),
  first_name       text NOT NULL CHECK (length(first_name) BETWEEN 1 AND 80),
  last_name        text CHECK (last_name IS NULL OR length(last_name) BETWEEN 1 AND 80),
  phone            text CHECK (phone IS NULL OR length(phone) BETWEEN 1 AND 32),
  email            text CHECK (email IS NULL OR length(email) BETWEEN 3 AND 200),
  team_ids         text[] NOT NULL CHECK (pg_catalog.cardinality(team_ids) BETWEEN 1 AND 12),
  team_other       text CHECK (team_other IS NULL OR length(team_other) BETWEEN 1 AND 200),
  pco_status       text NOT NULL CHECK (pco_status IN ('matched', 'not_found', 'ambiguous', 'skipped')),
  pco_person_id    text CHECK (pco_person_id IS NULL OR length(pco_person_id) BETWEEN 1 AND 64),
  pco_person_name  text CHECK (pco_person_name IS NULL OR length(pco_person_name) BETWEEN 1 AND 200),
  invite_decision  text NOT NULL CHECK (invite_decision IN ('not_applicable', 'queued', 'blocked_flag_off')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT missio_serve_people_age_shape CHECK (
    (kind = 'child' AND age_band IS NOT NULL) OR (kind = 'adult' AND age_band IS NULL)
  ),
  CONSTRAINT missio_serve_people_submission_order UNIQUE (submission_id, sort_order)
);

CREATE INDEX IF NOT EXISTS missio_serve_people_submission_idx
  ON public.missio_serve_people (submission_id, sort_order);

COMMENT ON TABLE public.missio_serve_people IS
  'People on a serve sign-up, including the submitter. PCO ids are stored only after a match.';

-- ────────────────────────────────────────────────────────────
-- 4. Org + house guards
-- ────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.missio_serve_join_org_is_missio()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.organisations o
    WHERE o.id = NEW.org_id
      AND o.slug = 'missio'
  ) THEN
    RAISE EXCEPTION 'missio_serve_join_org_not_missio' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.missio_serve_join_org_is_missio() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.missio_serve_join_org_is_missio() TO service_role;

CREATE OR REPLACE FUNCTION public.missio_serve_join_house_in_org()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.house_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.house_churches h
    WHERE h.id = NEW.house_id
      AND h.org_id = NEW.org_id
  ) THEN
    RAISE EXCEPTION 'missio_serve_join_house_not_in_org' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.missio_serve_join_house_in_org() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.missio_serve_join_house_in_org() TO service_role;

DROP TRIGGER IF EXISTS missio_serve_join_tokens_org ON public.missio_serve_join_tokens;
CREATE TRIGGER missio_serve_join_tokens_org
  BEFORE INSERT OR UPDATE OF org_id ON public.missio_serve_join_tokens
  FOR EACH ROW
  EXECUTE FUNCTION public.missio_serve_join_org_is_missio();

DROP TRIGGER IF EXISTS missio_serve_submissions_org ON public.missio_serve_submissions;
CREATE TRIGGER missio_serve_submissions_org
  BEFORE INSERT OR UPDATE OF org_id ON public.missio_serve_submissions
  FOR EACH ROW
  EXECUTE FUNCTION public.missio_serve_join_org_is_missio();

DROP TRIGGER IF EXISTS missio_serve_submissions_house ON public.missio_serve_submissions;
CREATE TRIGGER missio_serve_submissions_house
  BEFORE INSERT OR UPDATE OF house_id, org_id ON public.missio_serve_submissions
  FOR EACH ROW
  EXECUTE FUNCTION public.missio_serve_join_house_in_org();

-- ────────────────────────────────────────────────────────────
-- 5. RLS: revoke everything; no policies. Service role only.
-- ────────────────────────────────────────────────────────────

ALTER TABLE public.missio_serve_join_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.missio_serve_join_tokens FORCE ROW LEVEL SECURITY;
ALTER TABLE public.missio_serve_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.missio_serve_submissions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.missio_serve_people ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.missio_serve_people FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS missio_serve_join_tokens_deny ON public.missio_serve_join_tokens;
DROP POLICY IF EXISTS missio_serve_submissions_deny ON public.missio_serve_submissions;
DROP POLICY IF EXISTS missio_serve_people_deny ON public.missio_serve_people;

REVOKE ALL ON TABLE public.missio_serve_join_tokens FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.missio_serve_submissions FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.missio_serve_people FROM PUBLIC, anon, authenticated;
