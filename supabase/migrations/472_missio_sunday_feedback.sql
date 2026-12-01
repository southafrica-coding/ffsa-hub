-- ============================================================
-- FFSA Hub — Migration 472: Missio Sunday team-lead feedback
-- ============================================================
-- Schema for the Missio Sunday team-lead feedback form
-- (/workspace/missio-sunday-feedback/sunday-feedback-mockup.html).
-- One invite and at most one note per Planning Center plan +
-- team + person. The public form is opened from a WhatsApp
-- link; the token route writes through the service role after
-- checking the hash. Raw tokens are never stored.
--
--   missio_sunday_feedback_invites  one row per
--                                   (org, pco_plan_id, pco_team_id,
--                                   pco_person_id). Token rotation
--                                   updates this row in place.
--   missio_sunday_feedback          one submitted note per invite
--                                   (and therefore per plan + team
--                                   + person). A resubmit updates
--                                   that row.
--
-- Does NOT touch 460 (missio_pco_config / missio_pco_team_map),
-- 339 (missio_house_feedback / missio_feedback_links) or
-- missio_followups. No FK to missio_pco_team_map: unmapped
-- PCO-only teams (Worship Team, Service Leaders, Host) can
-- still be invited. hub_team_id is the serve-form slug from
-- src/lib/missio/serve-teams.ts (same text column as 460),
-- not a UUID. There is no missio_teams table on this base
-- (origin/feat/missio-sundays-pco 442963d0, #791).
-- team_name (text NOT NULL) is the PCO team display name
-- so the debrief can show it without pastors reading the
-- 460 team map. Named CHECK
-- missio_sunday_feedback_invites_team_name_len:
--   team_name = btrim(team_name, WS)
--   AND char_length(team_name) BETWEEN 1 AND 120
--   AND translate(team_name, WS, '') <> ''
-- WS is the explicit set (not POSIX \s, which does not
-- match NBSP or zero-width on PG17): space, tab, newline,
-- CR, NBSP (U+00A0), U+200B, U+200C, U+200D, U+2060,
-- U+FEFF, written as U&' \0009\000A\000D\00A0\200B\200C\200D\2060\FEFF'.
-- So the stored value has no leading/trailing character
-- from that set, and at least one character outside it.
-- DROP/ADD after CREATE TABLE upgrades the CHECK over
-- b0170b4f. A re-apply over 431570b9 must rollback first:
-- CREATE TABLE IF NOT EXISTS will not add the column.
--
-- People are referenced by pco_person_id only. No phone,
-- email or person-name columns. celebrate_followup is free-text
-- form content (the mockup has a name + a short note); it
-- is not a contact record.
--
-- Numbered 472. This branch is based on 442963d0, whose
-- latest migration is 460. 471 is the join-fields branch
-- (feat/missio-join-fields). 460–462 are in use on other
-- unmerged branches; 463–469 are reserved for Gideon's
-- renumber. No 472 file on main, remotes, or other local
-- branches. (remotes/pr/472 is an unrelated old PR.)
--
-- NOT APPLIED. Vercel previews share the production
-- database, so applying this anywhere is Jack's call.
-- Jack OK'd this as a draft that stays off (1 Dec 2026
-- 15:21 SAST, via FFSAHUB Lead).
--
-- team_answers size: named CHECK
-- missio_sunday_feedback_team_answers_size uses the immutable
-- expression octet_length(team_answers::text) <= 16384 (16 KiB
-- of the canonical jsonb text). pg_column_size() is STABLE
-- (storage / toast), so it cannot appear in a CHECK.
-- DROP/ADD after CREATE TABLE so a re-apply over 52d99d6d
-- adds the cap (CREATE TABLE IF NOT EXISTS would not).
--
-- Access model
--   * anon / PUBLIC: no table privileges and no policies.
--     Adds no functions, so 457 (anon reaches only the 8
--     storefront objects) and 459 (anon executes only the
--     7 keep-list functions) still hold.
--   * authenticated: SELECT only, gated by RLS:
--       (SELECT public.is_active_hub_user())
--       AND public.has_org_role_id(org_id, ARRAY['pastor','admin'])
--     No insert, update or delete policies. No is_admin()
--     arm and no team_leader / coach / house_church_leader
--     read. Writes go through service_role in the token
--     route (same as 339 / 426).
--   * RLS is ENABLE + FORCE on both tables (same as 426 /
--     428). FORCE applies to the table owner only when that
--     role does not have BYPASSRLS. On prod, postgres (the
--     table owner) and service_role have BYPASSRLS, so
--     service_role writes bypass RLS. FORCE is consistency
--     and defence-in-depth with 426/428, not a limit on
--     those roles.
--   * service_role (BYPASSRLS): ALL.
--
-- Rollback: supabase/rollbacks/472_missio_sunday_feedback.sql
-- Idempotent. Safe to run twice. One transaction. No DO
-- blocks.
-- ============================================================

BEGIN;

SET LOCAL search_path = '';

-- ────────────────────────────────────────────────────────────
-- 1. Invites (parent). One row per plan + team + person.
-- ────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.missio_sunday_feedback_invites (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id           uuid NOT NULL REFERENCES public.organisations (id) ON DELETE RESTRICT,
  service_date     date NOT NULL,
  pco_plan_id      text NOT NULL
                   CONSTRAINT missio_sunday_feedback_invites_pco_plan_id_digits
                   CHECK (pco_plan_id ~ '^[0-9]{1,20}$'),
  pco_team_id      text NOT NULL
                   CONSTRAINT missio_sunday_feedback_invites_pco_team_id_digits
                   CHECK (pco_team_id ~ '^[0-9]{1,20}$'),
  pco_person_id    text NOT NULL
                   CONSTRAINT missio_sunday_feedback_invites_pco_person_id_digits
                   CHECK (pco_person_id ~ '^[0-9]{1,20}$'),
  -- Serve-form slug (tech-team, setup-and-set-down, …), or
  -- NULL for a PCO-only / unmapped team. Not a foreign key:
  -- serve-teams is a TypeScript module, not a table.
  hub_team_id      text NULL
                   CONSTRAINT missio_sunday_feedback_invites_hub_team_id_len
                   CHECK (hub_team_id IS NULL OR length(hub_team_id) BETWEEN 1 AND 80),
  -- PCO team display name, so the debrief can show it without
  -- pastors reading missio_pco_team_map (460).
  team_name        text NOT NULL
                   CONSTRAINT missio_sunday_feedback_invites_team_name_len
                   CHECK (
                     team_name = btrim(team_name, U&' \0009\000A\000D\00A0\200B\200C\200D\2060\FEFF')
                     AND char_length(team_name) BETWEEN 1 AND 120
                     AND translate(team_name, U&' \0009\000A\000D\00A0\200B\200C\200D\2060\FEFF', '') <> ''
                   ),
  position         text NULL
                   CONSTRAINT missio_sunday_feedback_invites_position_len
                   CHECK (position IS NULL OR length(position) BETWEEN 1 AND 200),
  channel          text NOT NULL DEFAULT 'whatsapp'
                   CONSTRAINT missio_sunday_feedback_invites_channel_check
                   CHECK (channel IN ('whatsapp')),
  status           text NOT NULL DEFAULT 'pending'
                   CONSTRAINT missio_sunday_feedback_invites_status_check
                   CHECK (status IN ('pending', 'sent', 'reminded', 'submitted', 'expired', 'cancelled')),
  -- SHA-256 hex of the raw token. Never the raw token.
  token_hash       text NULL
                   CONSTRAINT missio_sunday_feedback_invites_token_hash_sha256
                   CHECK (token_hash IS NULL OR token_hash ~ '^[0-9a-f]{64}$'),
  expires_at       timestamptz NULL,
  sent_at          timestamptz NULL,
  reminded_at      timestamptz NULL,
  submitted_at     timestamptz NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT missio_sunday_feedback_invites_plan_team_person_key
    UNIQUE (org_id, pco_plan_id, pco_team_id, pco_person_id),
  -- Wide unique so the child can reference invite + org +
  -- plan/team/person + service_date together, and cannot
  -- point the invite_id at one row and the keys at another.
  CONSTRAINT missio_sunday_feedback_invites_id_keys_key
    UNIQUE (id, org_id, pco_plan_id, pco_team_id, pco_person_id, service_date),
  CONSTRAINT missio_sunday_feedback_invites_token_expiry_check
    CHECK (token_hash IS NULL OR expires_at IS NOT NULL),
  CONSTRAINT missio_sunday_feedback_invites_reminded_after_sent_check
    CHECK (reminded_at IS NULL OR (sent_at IS NOT NULL AND reminded_at >= sent_at)),
  CONSTRAINT missio_sunday_feedback_invites_submitted_after_sent_check
    CHECK (submitted_at IS NULL OR sent_at IS NULL OR submitted_at >= sent_at),
  CONSTRAINT missio_sunday_feedback_invites_status_shape_check
    CHECK (
      (status = 'pending'
        AND sent_at IS NULL AND reminded_at IS NULL AND submitted_at IS NULL)
      OR (status = 'sent'
        AND sent_at IS NOT NULL AND reminded_at IS NULL AND submitted_at IS NULL)
      OR (status = 'reminded'
        AND sent_at IS NOT NULL AND reminded_at IS NOT NULL AND submitted_at IS NULL)
      OR (status = 'submitted'
        AND submitted_at IS NOT NULL)
      OR (status = 'expired'
        AND submitted_at IS NULL AND expires_at IS NOT NULL)
      OR (status = 'cancelled'
        AND submitted_at IS NULL)
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS missio_sunday_feedback_invites_token_hash_key
  ON public.missio_sunday_feedback_invites (token_hash)
  WHERE token_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS missio_sunday_feedback_invites_org_date_idx
  ON public.missio_sunday_feedback_invites (org_id, service_date);

CREATE INDEX IF NOT EXISTS missio_sunday_feedback_invites_org_status_idx
  ON public.missio_sunday_feedback_invites (org_id, status, service_date);

COMMENT ON TABLE public.missio_sunday_feedback_invites IS
  'Invites for the Missio Sunday team-lead feedback form (472). One row per org + PCO plan + team + person; rotate the token in place. Stores the SHA-256 hash, never the raw token. No phone, email or person-name columns. team_name is the PCO team display name. Pastors and org admins read; the service role writes.';
COMMENT ON COLUMN public.missio_sunday_feedback_invites.hub_team_id IS
  'Serve-form slug (tech-team, setup-and-set-down, …), or NULL for a PCO-only / unmapped team. Not a foreign key: serve-teams is a TypeScript module, not a table.';
COMMENT ON COLUMN public.missio_sunday_feedback_invites.team_name IS
  'Planning Center team display name, so the debrief can show it without reading missio_pco_team_map. CHECK: equals btrim of an explicit whitespace set (space, tab, newline, CR, NBSP, U+200B, U+200C, U+200D, U+2060, U+FEFF; not POSIX \s), char_length BETWEEN 1 AND 120, and at least one character outside that set.';
COMMENT ON COLUMN public.missio_sunday_feedback_invites.pco_person_id IS
  'Planning Center person id (digits only). The only person reference; no name, phone or email is stored.';
COMMENT ON COLUMN public.missio_sunday_feedback_invites.token_hash IS
  'SHA-256 hex of the raw invite token. Unique when set. Never the raw token.';
COMMENT ON COLUMN public.missio_sunday_feedback_invites.channel IS
  'How the invite is sent. Currently only whatsapp.';
COMMENT ON COLUMN public.missio_sunday_feedback_invites.status IS
  'pending (not sent), sent, reminded, submitted, expired, or cancelled. expired and cancelled cannot have a submitted_at.';

DROP TRIGGER IF EXISTS set_updated_at ON public.missio_sunday_feedback_invites;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.missio_sunday_feedback_invites
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ────────────────────────────────────────────────────────────
-- 2. Submitted notes (child). One row per invite.
-- ────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.missio_sunday_feedback (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id              uuid NOT NULL REFERENCES public.organisations (id) ON DELETE RESTRICT,
  invite_id           uuid NOT NULL,
  service_date        date NOT NULL,
  pco_plan_id         text NOT NULL
                      CONSTRAINT missio_sunday_feedback_pco_plan_id_digits
                      CHECK (pco_plan_id ~ '^[0-9]{1,20}$'),
  pco_team_id         text NOT NULL
                      CONSTRAINT missio_sunday_feedback_pco_team_id_digits
                      CHECK (pco_team_id ~ '^[0-9]{1,20}$'),
  pco_person_id       text NOT NULL
                      CONSTRAINT missio_sunday_feedback_pco_person_id_digits
                      CHECK (pco_person_id ~ '^[0-9]{1,20}$'),
  hub_team_id         text NULL
                      CONSTRAINT missio_sunday_feedback_hub_team_id_len
                      CHECK (hub_team_id IS NULL OR length(hub_team_id) BETWEEN 1 AND 80),
  position            text NULL
                      CONSTRAINT missio_sunday_feedback_position_len
                      CHECK (position IS NULL OR length(position) BETWEEN 1 AND 200),
  -- Core answers from the mockup. rating / went_well / improve
  -- are required on submit; issues and celebrate_followup are
  -- optional. The mockup's person_name + person_note go in
  -- celebrate_followup as free text (app-formatted).
  rating              smallint NOT NULL
                      CONSTRAINT missio_sunday_feedback_rating_check
                      CHECK (rating BETWEEN 1 AND 5),
  went_well           text NOT NULL
                      CONSTRAINT missio_sunday_feedback_went_well_len
                      CHECK (length(went_well) BETWEEN 1 AND 2000),
  improve             text NOT NULL
                      CONSTRAINT missio_sunday_feedback_improve_len
                      CHECK (length(improve) BETWEEN 1 AND 2000),
  issues              text NULL
                      CONSTRAINT missio_sunday_feedback_issues_len
                      CHECK (issues IS NULL OR length(issues) BETWEEN 1 AND 2000),
  celebrate_followup  text NULL
                      CONSTRAINT missio_sunday_feedback_celebrate_followup_len
                      CHECK (celebrate_followup IS NULL OR length(celebrate_followup) BETWEEN 1 AND 2000),
  -- Team-specific questions (e.g. tech: av_quality, equipment).
  -- Size cap is added below (DROP/ADD) so a re-apply over
  -- 52d99d6d upgrades; listed here so a fresh CREATE has it too.
  team_answers        jsonb NOT NULL DEFAULT '{}'::jsonb
                      CONSTRAINT missio_sunday_feedback_team_answers_object
                      CHECK (jsonb_typeof(team_answers) = 'object')
                      CONSTRAINT missio_sunday_feedback_team_answers_size
                      CHECK (octet_length(team_answers::text) <= 16384),
  submitted_at        timestamptz NOT NULL DEFAULT now(),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT missio_sunday_feedback_invite_id_key UNIQUE (invite_id),
  CONSTRAINT missio_sunday_feedback_plan_team_person_key
    UNIQUE (org_id, pco_plan_id, pco_team_id, pco_person_id),
  CONSTRAINT missio_sunday_feedback_invite_keys_fkey
    FOREIGN KEY (invite_id, org_id, pco_plan_id, pco_team_id, pco_person_id, service_date)
    REFERENCES public.missio_sunday_feedback_invites (id, org_id, pco_plan_id, pco_team_id, pco_person_id, service_date)
    ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS missio_sunday_feedback_org_date_idx
  ON public.missio_sunday_feedback (org_id, service_date);

COMMENT ON TABLE public.missio_sunday_feedback IS
  'Submitted Missio Sunday team-lead feedback (472). One row per invite (plan + team + person). Pastors and org admins read; the service role writes after the token is checked. No phone, email or name columns.';
COMMENT ON COLUMN public.missio_sunday_feedback.rating IS
  'Overall, how did this Sunday go? 1 (Tough) to 5 (Great).';
COMMENT ON COLUMN public.missio_sunday_feedback.went_well IS
  'What went well? Required on submit, 1–2000 characters.';
COMMENT ON COLUMN public.missio_sunday_feedback.improve IS
  'What should we improve for next week? Required on submit, 1–2000 characters.';
COMMENT ON COLUMN public.missio_sunday_feedback.issues IS
  'Optional issues or incidents. 1–2000 characters when set.';
COMMENT ON COLUMN public.missio_sunday_feedback.celebrate_followup IS
  'Optional “anyone to celebrate or follow up” free text (mockup: name + short note, app-formatted). Not a contact record.';
COMMENT ON COLUMN public.missio_sunday_feedback.team_answers IS
  'Team-specific answers as a JSON object. The tech-team mockup uses av_quality (1–5) and equipment. Other teams may use other keys. CHECK jsonb_typeof = object, and octet_length(team_answers::text) <= 16384.';
COMMENT ON COLUMN public.missio_sunday_feedback.hub_team_id IS
  'Serve-form slug, or NULL for a PCO-only / unmapped team. Copied from the invite; not a foreign key.';
COMMENT ON COLUMN public.missio_sunday_feedback.pco_person_id IS
  'Planning Center person id (digits only). Must match the invite. No name, phone or email is stored.';

DROP TRIGGER IF EXISTS set_updated_at ON public.missio_sunday_feedback;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.missio_sunday_feedback
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- DROP/ADD so a re-apply over 52d99d6d (which had only the
-- object CHECK) adds the 16 KiB cap. Fresh CREATE already
-- has both; this replaces that one in place.
ALTER TABLE public.missio_sunday_feedback
  DROP CONSTRAINT IF EXISTS missio_sunday_feedback_team_answers_size;
ALTER TABLE public.missio_sunday_feedback
  ADD CONSTRAINT missio_sunday_feedback_team_answers_size
  CHECK (octet_length(team_answers::text) <= 16384);

-- DROP/ADD so a re-apply over b0170b4f (which only checked
-- char_length(btrim(team_name)) BETWEEN 1 AND 120) tightens
-- the whitespace rules. Fresh CREATE already has the new
-- expression; this replaces that one in place.
ALTER TABLE public.missio_sunday_feedback_invites
  DROP CONSTRAINT IF EXISTS missio_sunday_feedback_invites_team_name_len;
ALTER TABLE public.missio_sunday_feedback_invites
  ADD CONSTRAINT missio_sunday_feedback_invites_team_name_len
  CHECK (
    team_name = btrim(team_name, U&' \0009\000A\000D\00A0\200B\200C\200D\2060\FEFF')
    AND char_length(team_name) BETWEEN 1 AND 120
    AND translate(team_name, U&' \0009\000A\000D\00A0\200B\200C\200D\2060\FEFF', '') <> ''
  );

-- ────────────────────────────────────────────────────────────
-- 3. RLS + grants
-- ────────────────────────────────────────────────────────────

ALTER TABLE public.missio_sunday_feedback_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.missio_sunday_feedback_invites FORCE ROW LEVEL SECURITY;
ALTER TABLE public.missio_sunday_feedback         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.missio_sunday_feedback         FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Missio pastors and admins read Sunday feedback invites"
  ON public.missio_sunday_feedback_invites;
CREATE POLICY "Missio pastors and admins read Sunday feedback invites"
  ON public.missio_sunday_feedback_invites
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_active_hub_user())
    AND public.has_org_role_id(org_id, ARRAY['pastor', 'admin'])
  );

DROP POLICY IF EXISTS "Missio pastors and admins read Sunday feedback"
  ON public.missio_sunday_feedback;
CREATE POLICY "Missio pastors and admins read Sunday feedback"
  ON public.missio_sunday_feedback
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_active_hub_user())
    AND public.has_org_role_id(org_id, ARRAY['pastor', 'admin'])
  );

REVOKE ALL ON TABLE public.missio_sunday_feedback_invites FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.missio_sunday_feedback         FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE public.missio_sunday_feedback_invites TO authenticated;
GRANT SELECT ON TABLE public.missio_sunday_feedback         TO authenticated;

GRANT ALL ON TABLE public.missio_sunday_feedback_invites TO service_role;
GRANT ALL ON TABLE public.missio_sunday_feedback         TO service_role;

COMMIT;

-- ============================================================
-- Validation (run after applying; read-only)
-- ------------------------------------------------------------
--   SELECT relname, relrowsecurity, relforcerowsecurity
--     FROM pg_class
--     WHERE relname IN ('missio_sunday_feedback','missio_sunday_feedback_invites');
--   -- anon has no table privilege on either; a team_leader,
--   -- coach, or other-org pastor sees 0 rows; a Missio pastor
--   -- or org admin can SELECT; authenticated INSERT/UPDATE/
--   -- DELETE is denied (no grant).
-- ============================================================
