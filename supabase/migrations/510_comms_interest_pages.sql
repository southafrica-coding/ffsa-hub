-- ============================================================
-- FFSA Hub — Migration 510: Communications interest sign-up pages
--
-- Data layer for public pages at /interest/<slug>. Staff build a page
-- (title, blurb, cover, a fully editable form) tied to a label; a visitor
-- signs up and the SERVER records a sign-up row (service role). The optional
-- "Keep me updated" tick is stored as keep_updated; false means saved with no
-- marketing consent for that topic. Every sign-up gets the page's label,
-- whether or not it was ticked; the tick only decides marketing consent. See docs/contracts/comms-interest-pages.md.
--
-- Adds:
--   public.comms_interest_form_is_valid(jsonb)   form_definition validator
--   public.comms_interest_pages                  one row per page
--   public.comms_interest_signups                one row per (page, contact)
--   public.v_comms_interest_pages_public         the ONLY public read path (open pages)
--
-- Access:
--   anon / non-staff   no grant on either table. Reads open pages through the view.
--   staff (authenticated)  RLS using the existing comms keys (see policies).
--   sign-up writes     service role only. No INSERT/UPDATE/DELETE grant for
--                      anon or authenticated on comms_interest_signups.
--
-- Numbered 510: 479-484 HULC (#843-847), 485 (#850), 486/487 (#852/#857),
-- 500/501 visa, 502 comms consent (#856), 503 (#514), 504-506 reserved for
-- other comms streams. 510 is above every number on main or any open PR
-- branch, so it cannot collide. Gaps in numbering are fine here.
--
-- Not applied to prod. Idempotent (safe to run twice).
-- Depends on existing: public.labels, public.contacts, public.users,
-- public.handle_updated_at(), public.is_admin(), public.has_role(text,..),
-- public.has_permission(text). Does NOT depend on the 502 consent columns.
-- ============================================================

BEGIN;

-- ------------------------------------------------------------
-- 0. form_definition validator (pure jsonb logic, no dynamic SQL)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.comms_interest_form_is_valid(def jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  f        jsonb;
  w        jsonb;
  v        jsonb;
  q        jsonb;
  o        jsonb;
  qs       jsonb;
  opts     jsonb;
  k        text;
  qtype    text;
  qid      text;
  seen_ids text[] := '{}';
  seen_val text[];
  nopts    int;
BEGIN
  IF def IS NULL OR jsonb_typeof(def) <> 'object' THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(def) AS t(key)
             WHERE t.key NOT IN ('version', 'fields', 'questions', 'wording')) THEN
    RETURN false;
  END IF;
  IF def->'version' IS DISTINCT FROM '1'::jsonb THEN RETURN false; END IF;

  -- fields
  f := def->'fields';
  IF f IS NULL OR jsonb_typeof(f) <> 'object' THEN RETURN false; END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(f)) <> 4 THEN RETURN false; END IF;
  FOREACH k IN ARRAY ARRAY['first_name', 'last_name', 'email', 'phone'] LOOP
    v := f->k;
    IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN false; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_object_keys(v) AS t(key)
               WHERE t.key NOT IN ('show', 'required', 'label')) THEN
      RETURN false;
    END IF;
    IF jsonb_typeof(v->'show') IS DISTINCT FROM 'boolean'
       OR jsonb_typeof(v->'required') IS DISTINCT FROM 'boolean' THEN
      RETURN false;
    END IF;
    IF (v->>'required')::boolean AND NOT (v->>'show')::boolean THEN RETURN false; END IF;
    IF v->'label' IS NOT NULL THEN
      IF jsonb_typeof(v->'label') <> 'string'
         OR char_length(v->>'label') NOT BETWEEN 1 AND 80 THEN
        RETURN false;
      END IF;
    END IF;
  END LOOP;
  -- first name always collected; email or phone must be collected so a contact can be matched or created
  IF NOT ((f->'first_name'->>'show')::boolean AND (f->'first_name'->>'required')::boolean) THEN
    RETURN false;
  END IF;
  IF NOT (((f->'email'->>'show')::boolean AND (f->'email'->>'required')::boolean)
       OR ((f->'phone'->>'show')::boolean AND (f->'phone'->>'required')::boolean)) THEN
    RETURN false;
  END IF;

  -- questions (array order is display order)
  qs := def->'questions';
  IF qs IS NULL OR jsonb_typeof(qs) <> 'array' OR jsonb_array_length(qs) > 30 THEN
    RETURN false;
  END IF;
  FOR q IN SELECT value FROM jsonb_array_elements(qs) LOOP
    IF jsonb_typeof(q) <> 'object' THEN RETURN false; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_object_keys(q) AS t(key)
               WHERE t.key NOT IN ('id', 'type', 'label', 'help', 'required', 'options')) THEN
      RETURN false;
    END IF;
    IF jsonb_typeof(q->'id') IS DISTINCT FROM 'string' THEN RETURN false; END IF;
    qid := q->>'id';
    IF qid !~ '^[a-z][a-z0-9_]{0,39}$' OR qid = ANY (seen_ids) THEN RETURN false; END IF;
    seen_ids := seen_ids || qid;
    IF jsonb_typeof(q->'type') IS DISTINCT FROM 'string' THEN RETURN false; END IF;
    qtype := q->>'type';
    IF qtype NOT IN ('text', 'textarea', 'single_choice', 'multi_choice', 'yes_no', 'number', 'date') THEN
      RETURN false;
    END IF;
    IF jsonb_typeof(q->'label') IS DISTINCT FROM 'string'
       OR char_length(q->>'label') NOT BETWEEN 1 AND 200 THEN
      RETURN false;
    END IF;
    IF jsonb_typeof(q->'required') IS DISTINCT FROM 'boolean' THEN RETURN false; END IF;
    IF q->'help' IS NOT NULL THEN
      IF jsonb_typeof(q->'help') <> 'string' OR char_length(q->>'help') > 300 THEN
        RETURN false;
      END IF;
    END IF;
    opts := q->'options';
    IF qtype IN ('single_choice', 'multi_choice') THEN
      IF opts IS NULL OR jsonb_typeof(opts) <> 'array' THEN RETURN false; END IF;
      nopts := jsonb_array_length(opts);
      IF nopts < 2 OR nopts > 30 THEN RETURN false; END IF;
      seen_val := '{}';
      FOR o IN SELECT value FROM jsonb_array_elements(opts) LOOP
        IF jsonb_typeof(o) <> 'object' THEN RETURN false; END IF;
        IF EXISTS (SELECT 1 FROM jsonb_object_keys(o) AS t(key)
                   WHERE t.key NOT IN ('value', 'label')) THEN
          RETURN false;
        END IF;
        IF jsonb_typeof(o->'value') IS DISTINCT FROM 'string'
           OR jsonb_typeof(o->'label') IS DISTINCT FROM 'string' THEN
          RETURN false;
        END IF;
        IF (o->>'value') !~ '^[a-z0-9][a-z0-9_-]{0,39}$'
           OR (o->>'value') = ANY (seen_val)
           OR char_length(o->>'label') NOT BETWEEN 1 AND 120 THEN
          RETURN false;
        END IF;
        seen_val := seen_val || (o->>'value');
      END LOOP;
    ELSE
      IF opts IS NOT NULL AND (jsonb_typeof(opts) <> 'array' OR jsonb_array_length(opts) <> 0) THEN
        RETURN false;
      END IF;
    END IF;
  END LOOP;

  -- wording
  w := def->'wording';
  IF w IS NULL OR jsonb_typeof(w) <> 'object' THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(w) AS t(key)
             WHERE t.key NOT IN ('submit_label', 'consent_label', 'consent_help',
                                 'success_message', 'closed_message')) THEN
    RETURN false;
  END IF;
  IF jsonb_typeof(w->'submit_label') IS DISTINCT FROM 'string'
     OR char_length(w->>'submit_label') NOT BETWEEN 1 AND 60 THEN RETURN false; END IF;
  IF jsonb_typeof(w->'consent_label') IS DISTINCT FROM 'string'
     OR char_length(w->>'consent_label') NOT BETWEEN 1 AND 200 THEN RETURN false; END IF;
  IF jsonb_typeof(w->'success_message') IS DISTINCT FROM 'string'
     OR char_length(w->>'success_message') NOT BETWEEN 1 AND 500 THEN RETURN false; END IF;
  IF jsonb_typeof(w->'closed_message') IS DISTINCT FROM 'string'
     OR char_length(w->>'closed_message') NOT BETWEEN 1 AND 500 THEN RETURN false; END IF;
  IF w->'consent_help' IS NOT NULL THEN
    IF jsonb_typeof(w->'consent_help') <> 'string' OR char_length(w->>'consent_help') > 500 THEN
      RETURN false;
    END IF;
  END IF;

  RETURN true;
END;
$$;

COMMENT ON FUNCTION public.comms_interest_form_is_valid(jsonb) IS
  'Validates comms_interest_pages.form_definition (version 1). Pure jsonb checks, no dynamic SQL. Returns false, never raises, for any input shape.';

-- Validation is not an API: nobody but the table owner and the CHECK needs it.
REVOKE ALL ON FUNCTION public.comms_interest_form_is_valid(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.comms_interest_form_is_valid(jsonb) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 1. comms_interest_pages
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.comms_interest_pages (
  id              uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  slug            text        NOT NULL,
  label_id        uuid        NOT NULL REFERENCES public.labels (id) ON DELETE RESTRICT,
  title           text        NOT NULL,
  blurb           text,
  cover_image_url text,
  form_definition jsonb       NOT NULL DEFAULT '{
    "version": 1,
    "fields": {
      "first_name": {"show": true,  "required": true},
      "last_name":  {"show": true,  "required": false},
      "email":      {"show": true,  "required": true},
      "phone":      {"show": false, "required": false}
    },
    "questions": [],
    "wording": {
      "submit_label": "Sign me up",
      "consent_label": "Keep me updated about this",
      "success_message": "Thank you, we have your details.",
      "closed_message": "This sign-up is closed. Thank you for your interest."
    }
  }'::jsonb,
  opens_at        timestamptz,
  closes_at       timestamptz,
  is_closed       boolean     NOT NULL DEFAULT false,
  created_by      uuid        REFERENCES public.users (id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT comms_interest_pages_slug_key UNIQUE (slug),
  CONSTRAINT comms_interest_pages_slug_check
    CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(slug) BETWEEN 3 AND 60),
  CONSTRAINT comms_interest_pages_title_check
    CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  CONSTRAINT comms_interest_pages_blurb_check
    CHECK (blurb IS NULL OR char_length(blurb) <= 2000),
  CONSTRAINT comms_interest_pages_cover_check
    CHECK (cover_image_url IS NULL OR (
      char_length(cover_image_url) <= 2048
      AND cover_image_url ~ '^https://[^[:space:]/?#]'
      AND cover_image_url !~ '[[:space:][:cntrl:]]'
    )),
  CONSTRAINT comms_interest_pages_dates_check
    CHECK (opens_at IS NULL OR closes_at IS NULL OR closes_at > opens_at),
  CONSTRAINT comms_interest_pages_form_check
    CHECK (octet_length(form_definition::text) <= 65536
           AND public.comms_interest_form_is_valid(form_definition))
);

CREATE INDEX IF NOT EXISTS comms_interest_pages_label_id_idx
  ON public.comms_interest_pages (label_id);

DROP TRIGGER IF EXISTS comms_interest_pages_updated_at ON public.comms_interest_pages;
CREATE TRIGGER comms_interest_pages_updated_at
  BEFORE UPDATE ON public.comms_interest_pages
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

COMMENT ON TABLE public.comms_interest_pages IS
  'Public interest sign-up pages at /interest/<slug>. Staff-edited; public reads go through v_comms_interest_pages_public (open pages only).';
COMMENT ON COLUMN public.comms_interest_pages.form_definition IS
  'Versioned form JSON (fields, questions, wording). Validated by comms_interest_form_is_valid(). Shape: docs/contracts/comms-interest-pages.md.';
COMMENT ON COLUMN public.comms_interest_pages.is_closed IS
  'Staff kill switch. A page is open when NOT is_closed AND opens_at <= now() (or null) AND closes_at > now() (or null).';

-- ------------------------------------------------------------
-- 2. comms_interest_signups
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.comms_interest_signups (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  page_id      uuid        NOT NULL REFERENCES public.comms_interest_pages (id) ON DELETE RESTRICT,
  contact_id   uuid        NOT NULL REFERENCES public.contacts (id) ON DELETE CASCADE,
  answers      jsonb       NOT NULL DEFAULT '{}'::jsonb,
  keep_updated boolean     NOT NULL DEFAULT false,
  consent_text text,
  source       text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT comms_interest_signups_page_contact_key UNIQUE (page_id, contact_id),
  CONSTRAINT comms_interest_signups_answers_check
    CHECK (jsonb_typeof(answers) = 'object' AND octet_length(answers::text) <= 20480),
  CONSTRAINT comms_interest_signups_consent_text_check
    CHECK (consent_text IS NULL OR char_length(consent_text) BETWEEN 1 AND 500),
  CONSTRAINT comms_interest_signups_source_check
    CHECK (source IS NULL OR (char_length(source) BETWEEN 1 AND 64 AND source !~ '[[:cntrl:]]'))
);

CREATE INDEX IF NOT EXISTS comms_interest_signups_contact_id_idx
  ON public.comms_interest_signups (contact_id);

DROP TRIGGER IF EXISTS comms_interest_signups_updated_at ON public.comms_interest_signups;
CREATE TRIGGER comms_interest_signups_updated_at
  BEFORE UPDATE ON public.comms_interest_signups
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

COMMENT ON TABLE public.comms_interest_signups IS
  'One row per (page, contact). Written by the server (service role) only. keep_updated false = no marketing consent for the topic.';
COMMENT ON COLUMN public.comms_interest_signups.keep_updated IS
  'The optional "Keep me updated" tick: marketing consent for the page topic only. true: server writes a consent_events row. false: saved with NO marketing consent. Every sign-up gets the page label (contact_labels) regardless of the tick.';
COMMENT ON COLUMN public.comms_interest_signups.source IS
  'The ?src= tag from the URL, trimmed by the server, max 64 chars.';

-- ------------------------------------------------------------
-- 3. Grants (default privileges hand authenticated/service_role full rights; tighten)
-- ------------------------------------------------------------
REVOKE ALL ON TABLE public.comms_interest_pages   FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.comms_interest_signups FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.comms_interest_pages TO authenticated;
GRANT SELECT ON TABLE public.comms_interest_signups TO authenticated;
GRANT ALL ON TABLE public.comms_interest_pages   TO service_role;
GRANT ALL ON TABLE public.comms_interest_signups TO service_role;

-- ------------------------------------------------------------
-- 4. RLS. Staff = the existing communications permissions:
--    read   : admin, role comms_admin, campaigns.read, communications.manage_labels
--    manage : admin, role comms_admin, communications.manage_labels
--    (communications.view is an orphan key with no permissions row; not used.)
-- ------------------------------------------------------------
ALTER TABLE public.comms_interest_pages   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comms_interest_signups ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can read interest pages" ON public.comms_interest_pages;
CREATE POLICY "Staff can read interest pages"
  ON public.comms_interest_pages FOR SELECT TO authenticated
  USING (
    (SELECT auth.uid()) IS NOT NULL
    AND (
      (SELECT public.is_admin())
      OR (SELECT public.has_role('comms_admin'))
      OR (SELECT public.has_permission('campaigns.read'))
      OR (SELECT public.has_permission('communications.manage_labels'))
    )
  );

DROP POLICY IF EXISTS "Staff can create interest pages" ON public.comms_interest_pages;
CREATE POLICY "Staff can create interest pages"
  ON public.comms_interest_pages FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL
    AND created_by = (SELECT auth.uid())
    AND (
      (SELECT public.is_admin())
      OR (SELECT public.has_role('comms_admin'))
      OR (SELECT public.has_permission('communications.manage_labels'))
    )
  );

DROP POLICY IF EXISTS "Staff can update interest pages" ON public.comms_interest_pages;
CREATE POLICY "Staff can update interest pages"
  ON public.comms_interest_pages FOR UPDATE TO authenticated
  USING (
    (SELECT auth.uid()) IS NOT NULL
    AND (
      (SELECT public.is_admin())
      OR (SELECT public.has_role('comms_admin'))
      OR (SELECT public.has_permission('communications.manage_labels'))
    )
  )
  WITH CHECK (
    (SELECT auth.uid()) IS NOT NULL
    AND (
      (SELECT public.is_admin())
      OR (SELECT public.has_role('comms_admin'))
      OR (SELECT public.has_permission('communications.manage_labels'))
    )
  );

DROP POLICY IF EXISTS "Staff can delete interest pages" ON public.comms_interest_pages;
CREATE POLICY "Staff can delete interest pages"
  ON public.comms_interest_pages FOR DELETE TO authenticated
  USING (
    (SELECT auth.uid()) IS NOT NULL
    AND (
      (SELECT public.is_admin())
      OR (SELECT public.has_role('comms_admin'))
      OR (SELECT public.has_permission('communications.manage_labels'))
    )
  );

DROP POLICY IF EXISTS "Staff can read interest signups" ON public.comms_interest_signups;
CREATE POLICY "Staff can read interest signups"
  ON public.comms_interest_signups FOR SELECT TO authenticated
  USING (
    (SELECT auth.uid()) IS NOT NULL
    AND (
      (SELECT public.is_admin())
      OR (SELECT public.has_role('comms_admin'))
      OR (SELECT public.has_permission('campaigns.read'))
      OR (SELECT public.has_permission('communications.manage_labels'))
    )
  );
-- No INSERT/UPDATE/DELETE policy and no grant on signups for anon or
-- authenticated: the service role (BYPASSRLS) is the only writer.

-- ------------------------------------------------------------
-- 5. Public read path: open pages only, public columns only.
--
-- Deliberately NOT security_invoker: anon has no grant on the base table, and
-- the view is the whole public surface. Justification (cf. the owner-rights
-- view in 169): the view lists six public columns plus the open filter, hides
-- id / label_id / created_by / is_closed / created_at / updated_at, and is
-- security_barrier so a caller's functions cannot see rows before the filter.
-- ------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_comms_interest_pages_public
WITH (security_barrier = true) AS
SELECT
  p.slug,
  p.title,
  p.blurb,
  p.cover_image_url,
  p.form_definition,
  p.opens_at,
  p.closes_at
FROM public.comms_interest_pages p
WHERE NOT p.is_closed
  AND (p.opens_at  IS NULL OR p.opens_at  <= now())
  AND (p.closes_at IS NULL OR p.closes_at >  now());

REVOKE ALL ON public.v_comms_interest_pages_public FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.v_comms_interest_pages_public TO anon, authenticated, service_role;

COMMENT ON VIEW public.v_comms_interest_pages_public IS
  'Public read path for /interest/<slug>: open pages only (not closed, within opens_at/closes_at), public columns only. Owner-rights on purpose; anon has no grant on the base table.';

COMMIT;
