-- Disposable check for migration 511 (interest consent guard on v_campaign_audience).
-- Not a migration. Stubs the existing tables, replays migration 234's view, applies
-- 510 then 511 (twice), checks every scenario, then rollback 511 (exact restore),
-- rollback check and re-apply.
--
--   dropdb --if-exists comms_interest_guard && createdb comms_interest_guard
--   psql -v ON_ERROR_STOP=1 -d comms_interest_guard -f supabase/tests/comms_interest_audience_guard.sql
--
-- Never point this at a shared or hosted database. Fake data only. Prints
-- PASS lines; any failure raises and stops.

\set ON_ERROR_STOP 1

DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE service_role NOLOGIN BYPASSRLS; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER ROLE service_role BYPASSRLS;

-- Prod's postgres default privileges: authenticated and service_role get new tables and
-- functions, anon does not (457). PUBLIC keeps EXECUTE on functions unless revoked.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO authenticated, service_role;

CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

CREATE TABLE public.users (id uuid PRIMARY KEY, is_active boolean DEFAULT true);
CREATE TABLE public.contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  first_name text NOT NULL DEFAULT 'Test', last_name text NOT NULL DEFAULT 'Person',
  email text, email_normalized text,
  marketing_status text NOT NULL DEFAULT 'subscribed'
);
CREATE TABLE public.labels (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), slug text UNIQUE NOT NULL, name text NOT NULL);
CREATE TABLE public.contact_labels (
  contact_id uuid NOT NULL REFERENCES public.contacts (id) ON DELETE CASCADE,
  label_id uuid NOT NULL REFERENCES public.labels (id) ON DELETE CASCADE,
  added_at timestamptz NOT NULL DEFAULT now(),
  added_via text NOT NULL,
  added_by uuid,
  PRIMARY KEY (contact_id, label_id)
);
CREATE TABLE public.campaigns (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text);
CREATE TABLE public.campaign_labels (campaign_id uuid NOT NULL REFERENCES public.campaigns (id), label_id uuid NOT NULL REFERENCES public.labels (id));
CREATE TABLE public.campaign_contacts (campaign_id uuid NOT NULL REFERENCES public.campaigns (id), contact_id uuid NOT NULL REFERENCES public.contacts (id), PRIMARY KEY (campaign_id, contact_id));
CREATE TABLE public.unsubscribes (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), contact_id uuid NOT NULL, label_id uuid, source text DEFAULT 'test');
CREATE TABLE public.email_suppressions (email_normalized text PRIMARY KEY, reason text);
CREATE TABLE public.consent_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid NOT NULL, at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL, label_id uuid, source text NOT NULL DEFAULT 'web_form'
);
CREATE TABLE public.roles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text UNIQUE NOT NULL);
CREATE TABLE public.user_roles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, role_id uuid NOT NULL, scope_type text);
CREATE TABLE public.permissions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), key text UNIQUE NOT NULL);
CREATE TABLE public.user_permissions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, permission_id uuid NOT NULL, scope_type text);
CREATE TABLE public.role_permissions (role_id uuid NOT NULL, permission_id uuid NOT NULL);

CREATE FUNCTION public.handle_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END; $$;
CREATE FUNCTION public.has_any_role(required_roles text[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.is_active IS NOT FALSE)
     AND EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.roles r ON r.id = ur.role_id
                 WHERE ur.user_id = auth.uid() AND r.name = ANY (required_roles) AND ur.scope_type IS NULL);
$$;
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT public.has_any_role(ARRAY['super_admin', 'admin']);
$$;
CREATE FUNCTION public.has_role(required_role text, check_scope_type text DEFAULT NULL, check_scope_id uuid DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT public.has_any_role(ARRAY[required_role]);
$$;
CREATE FUNCTION public.has_permission(required_permission text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.is_active IS NOT FALSE)
     AND (EXISTS (SELECT 1 FROM public.user_permissions up JOIN public.permissions p ON p.id = up.permission_id
                  WHERE up.user_id = auth.uid() AND p.key = required_permission AND up.scope_type IS NULL)
       OR EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.role_permissions rp ON rp.role_id = ur.role_id
                  JOIN public.permissions p ON p.id = rp.permission_id
                  WHERE ur.user_id = auth.uid() AND p.key = required_permission AND ur.scope_type IS NULL));
$$;

-- Prod-like RLS on what the (security_invoker) view reads: staff only.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['contacts', 'contact_labels', 'campaign_labels', 'campaign_contacts'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format($f$CREATE POLICY staff_read ON public.%I FOR SELECT TO authenticated USING (
      (SELECT public.is_admin()) OR (SELECT public.has_role('comms_admin'))
      OR (SELECT public.has_permission('campaigns.read')) OR (SELECT public.has_permission('campaigns.draft'))
      OR (SELECT public.has_permission('communications.manage_labels')))$f$, t);
  END LOOP;
END $$;

INSERT INTO public.users (id) SELECT ('00000000-0000-0000-0000-0000000000a' || i)::uuid FROM generate_series(1, 7) i;
INSERT INTO public.roles (name) VALUES ('admin'), ('comms_admin');
INSERT INTO public.permissions (key) VALUES ('campaigns.read'), ('communications.manage_labels'), ('campaigns.draft');
INSERT INTO public.user_roles (user_id, role_id) SELECT '00000000-0000-0000-0000-0000000000a1', id FROM public.roles WHERE name = 'admin';
INSERT INTO public.user_roles (user_id, role_id) SELECT '00000000-0000-0000-0000-0000000000a2', id FROM public.roles WHERE name = 'comms_admin';
INSERT INTO public.user_permissions (user_id, permission_id) SELECT '00000000-0000-0000-0000-0000000000a3', id FROM public.permissions WHERE key = 'campaigns.read';
INSERT INTO public.user_permissions (user_id, permission_id) SELECT '00000000-0000-0000-0000-0000000000a4', id FROM public.permissions WHERE key = 'communications.manage_labels';
INSERT INTO public.user_permissions (user_id, permission_id) SELECT '00000000-0000-0000-0000-0000000000a6', id FROM public.permissions WHERE key = 'campaigns.draft';
-- a5 = ordinary signed-in user (no staff rights). a7 = nothing either.

-- ======================================================================
-- The ORIGINAL view, exactly as migration 234 defines it (the current prod
-- definition; see the prod-text check below), with its grants and comment.
-- ======================================================================
CREATE OR REPLACE VIEW public.v_campaign_audience
WITH (security_invoker = true) AS
SELECT DISTINCT campaign_id, contact_id, email, email_normalized, first_name, last_name
FROM (
  SELECT ccl.campaign_id, c.id AS contact_id, c.email, c.email_normalized, c.first_name, c.last_name
  FROM public.campaign_labels ccl
  JOIN public.contact_labels cl ON cl.label_id = ccl.label_id
  JOIN public.contacts c        ON c.id = cl.contact_id
  WHERE NOT EXISTS (
    SELECT 1 FROM public.unsubscribes u
    WHERE u.contact_id = c.id
      AND u.label_id = ccl.label_id
  )

  UNION

  SELECT cc.campaign_id, c.id AS contact_id, c.email, c.email_normalized, c.first_name, c.last_name
  FROM public.campaign_contacts cc
  JOIN public.contacts c ON c.id = cc.contact_id
) a
WHERE a.email IS NOT NULL
  AND a.email_normalized IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM public.contacts c
    WHERE c.id = a.contact_id AND c.marketing_status = 'subscribed'
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.unsubscribes u
    WHERE u.contact_id = a.contact_id
      AND u.label_id IS NULL
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.email_suppressions s
    WHERE s.email_normalized = a.email_normalized
  );
COMMENT ON VIEW public.v_campaign_audience IS
  'Resolved recipient list per campaign, minus unsubscribes (global AND per-topic), suppressions and non-subscribed marketing_status. security_invoker: runs as the caller. The send path uses the service-role client and is unaffected.';
REVOKE ALL ON public.v_campaign_audience FROM PUBLIC, anon;
GRANT ALL ON public.v_campaign_audience TO authenticated, service_role;

-- Snapshot of the original, for the exact-restore check.
CREATE TABLE public._orig_view AS
SELECT pg_get_viewdef('public.v_campaign_audience'::regclass, true) AS def,
       (SELECT reloptions::text FROM pg_class WHERE oid = 'public.v_campaign_audience'::regclass) AS opts,
       (SELECT relacl::text FROM pg_class WHERE oid = 'public.v_campaign_audience'::regclass) AS acl,
       obj_description('public.v_campaign_audience'::regclass) AS cmt,
       (SELECT string_agg(attname || ':' || format_type(atttypid, atttypmod), ',' ORDER BY attnum)
          FROM pg_attribute WHERE attrelid = 'public.v_campaign_audience'::regclass AND attnum > 0 AND NOT attisdropped) AS cols;

-- prod's pg_get_viewdef(true), captured 10 Dec 2026 with SELECT only: the replay of
-- main's migration 234 above must deparse to exactly this.
DO $$
DECLARE
  prod text := $prod$ SELECT DISTINCT campaign_id,
    contact_id,
    email,
    email_normalized,
    first_name,
    last_name
   FROM ( SELECT ccl.campaign_id,
            c.id AS contact_id,
            c.email,
            c.email_normalized,
            c.first_name,
            c.last_name
           FROM campaign_labels ccl
             JOIN contact_labels cl ON cl.label_id = ccl.label_id
             JOIN contacts c ON c.id = cl.contact_id
          WHERE NOT (EXISTS ( SELECT 1
                   FROM unsubscribes u
                  WHERE u.contact_id = c.id AND u.label_id = ccl.label_id))
        UNION
         SELECT cc.campaign_id,
            c.id AS contact_id,
            c.email,
            c.email_normalized,
            c.first_name,
            c.last_name
           FROM campaign_contacts cc
             JOIN contacts c ON c.id = cc.contact_id) a
  WHERE email IS NOT NULL AND email_normalized IS NOT NULL AND (EXISTS ( SELECT 1
           FROM contacts c
          WHERE c.id = a.contact_id AND c.marketing_status = 'subscribed'::text)) AND NOT (EXISTS ( SELECT 1
           FROM unsubscribes u
          WHERE u.contact_id = a.contact_id AND u.label_id IS NULL)) AND NOT (EXISTS ( SELECT 1
           FROM email_suppressions s
          WHERE s.email_normalized = a.email_normalized));$prod$;
  mine text;
BEGIN
  SELECT def INTO mine FROM public._orig_view;
  IF regexp_replace(mine, '\s+', ' ', 'g') IS DISTINCT FROM regexp_replace(prod, '\s+', ' ', 'g') THEN
    RAISE EXCEPTION 'FAIL migration 234 replay does not deparse to prod''s v_campaign_audience';
  END IF;
  RAISE NOTICE 'PASS main (migration 234) deparses to the same text as prod''s v_campaign_audience';
END $$;

-- ======================================================================
-- Apply 510, then 511 twice
-- ======================================================================
\ir ../migrations/510_comms_interest_pages.sql
\ir ../migrations/511_comms_interest_audience_guard.sql
\ir ../migrations/511_comms_interest_audience_guard.sql

-- ======================================================================
-- Fixtures (fake data). Labels L1, L2. Pages A and B share L1; page C uses L2.
-- ======================================================================
INSERT INTO public.labels (id, slug, name) VALUES
  ('00000000-0000-0000-0000-0000000000b1', 'topic-one', 'Topic one'),
  ('00000000-0000-0000-0000-0000000000b2', 'topic-two', 'Topic two');
INSERT INTO public.comms_interest_pages (id, slug, label_id, title, created_by) VALUES
  ('00000000-0000-0000-0000-0000000000d1', 'page-a', '00000000-0000-0000-0000-0000000000b1', 'A', NULL),
  ('00000000-0000-0000-0000-0000000000d2', 'page-b', '00000000-0000-0000-0000-0000000000b1', 'B', NULL),
  ('00000000-0000-0000-0000-0000000000d3', 'page-c', '00000000-0000-0000-0000-0000000000b2', 'C', NULL);
INSERT INTO public.campaigns (id, name) VALUES
  ('00000000-0000-0000-0000-0000000000e1', 'C1 label L1'),
  ('00000000-0000-0000-0000-0000000000e2', 'C2 labels L1+L2'),
  ('00000000-0000-0000-0000-0000000000e3', 'C3 hand-picked only'),
  ('00000000-0000-0000-0000-0000000000e4', 'C4 label L2 + hand-picked'),
  ('00000000-0000-0000-0000-0000000000e5', 'C5 label L1 + hand-picked');
INSERT INTO public.campaign_labels VALUES
  ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000b1'),
  ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000b1'),
  ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000b2'),
  ('00000000-0000-0000-0000-0000000000e4', '00000000-0000-0000-0000-0000000000b2'),
  ('00000000-0000-0000-0000-0000000000e5', '00000000-0000-0000-0000-0000000000b1');

-- contact ids: ...0000c01 .. c16
CREATE FUNCTION pg_temp.cid(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('00000000-0000-0000-0000-000000000c' || lpad(n::text, 2, '0'))::uuid $$;
INSERT INTO public.contacts (id, email, email_normalized, marketing_status)
  SELECT pg_temp.cid(i), 'c' || i || '@example.test', 'c' || i || '@example.test',
         CASE WHEN i = 16 THEN 'pending' ELSE 'subscribed' END
    FROM generate_series(1, 16) i;

-- label memberships: (contact, label, added_via)
INSERT INTO public.contact_labels (contact_id, label_id, added_via) VALUES
  (pg_temp.cid(1),  '00000000-0000-0000-0000-0000000000b1', 'interest:page-a'),   -- new, unticked
  (pg_temp.cid(2),  '00000000-0000-0000-0000-0000000000b1', 'manual:staff-add'),  -- had it first
  (pg_temp.cid(3),  '00000000-0000-0000-0000-0000000000b1', 'interest:page-a'),   -- ticked
  (pg_temp.cid(4),  '00000000-0000-0000-0000-0000000000b1', 'interest:page-a'),   -- unticked, later opt-in
  (pg_temp.cid(5),  '00000000-0000-0000-0000-0000000000b1', 'interest:page-a'),   -- unticked, earlier opt-in
  (pg_temp.cid(6),  '00000000-0000-0000-0000-0000000000b1', 'interest:page-a'),   -- opt-in then muted
  (pg_temp.cid(7),  '00000000-0000-0000-0000-0000000000b1', 'interest_page'),     -- legacy added_via
  (pg_temp.cid(8),  '00000000-0000-0000-0000-0000000000b1', 'interest:page-a'),   -- unticked A, ticked B
  (pg_temp.cid(9),  '00000000-0000-0000-0000-0000000000b1', 'interest:page-a'),   -- hand-picked on C5
  (pg_temp.cid(10), '00000000-0000-0000-0000-0000000000b1', 'interest:page-a'),   -- hand-picked on C3 (no labels)
  (pg_temp.cid(11), '00000000-0000-0000-0000-0000000000b1', 'interest:page-a'),   -- hand-picked on C4 (other topic)
  (pg_temp.cid(12), '00000000-0000-0000-0000-0000000000b1', 'interest:page-a'),   -- ticked + global unsubscribe
  (pg_temp.cid(13), '00000000-0000-0000-0000-0000000000b1', 'interest:page-a'),   -- ticked + suppressed
  (pg_temp.cid(14), '00000000-0000-0000-0000-0000000000b1', 'interest:page-a'),   -- L1 via interest, L2 via staff
  (pg_temp.cid(14), '00000000-0000-0000-0000-0000000000b2', 'manual:staff-add'),
  (pg_temp.cid(15), '00000000-0000-0000-0000-0000000000b1', 'interest:page-a'),   -- ticked + per-label unsubscribe
  (pg_temp.cid(16), '00000000-0000-0000-0000-0000000000b1', 'interest:page-a');   -- unticked, pending

INSERT INTO public.comms_interest_signups (page_id, contact_id, keep_updated) VALUES
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(1),  false),
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(2),  false),
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(3),  true),
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(4),  false),
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(5),  false),
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(6),  false),
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(7),  false),
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(8),  false),
  ('00000000-0000-0000-0000-0000000000d2', pg_temp.cid(8),  true),
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(9),  false),
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(10), false),
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(11), false),
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(12), true),
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(13), true),
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(14), false),
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(15), true),
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(16), false);

INSERT INTO public.consent_events (contact_id, at, kind, label_id) VALUES
  (pg_temp.cid(4), now() + interval '1 hour', 'opted_in',    '00000000-0000-0000-0000-0000000000b1'),  -- later
  (pg_temp.cid(5), now() - interval '2 day',  'confirmed',   '00000000-0000-0000-0000-0000000000b1'),  -- earlier
  (pg_temp.cid(6), now() - interval '2 day',  'opted_in',    '00000000-0000-0000-0000-0000000000b1'),
  (pg_temp.cid(6), now() - interval '1 day',  'muted_topic', '00000000-0000-0000-0000-0000000000b1');  -- withdrawn
INSERT INTO public.campaign_contacts VALUES
  ('00000000-0000-0000-0000-0000000000e5', pg_temp.cid(9)),
  ('00000000-0000-0000-0000-0000000000e3', pg_temp.cid(10)),
  ('00000000-0000-0000-0000-0000000000e4', pg_temp.cid(11));
INSERT INTO public.unsubscribes (contact_id, label_id) VALUES
  (pg_temp.cid(12), NULL),
  (pg_temp.cid(15), '00000000-0000-0000-0000-0000000000b1');
INSERT INTO public.email_suppressions VALUES ('c13@example.test', 'hard_bounce');

CREATE FUNCTION pg_temp.audience(p_campaign text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT coalesce(string_agg(right(contact_id::text, 2)::int::text, ',' ORDER BY right(contact_id::text, 2)::int), '')
    FROM public.v_campaign_audience WHERE campaign_id = ('00000000-0000-0000-0000-0000000000' || p_campaign)::uuid
$$;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;

-- ======================================================================
-- Scenarios, as the service role (the sender)
-- ======================================================================
SET ROLE service_role;
DO $$
DECLARE got text;
BEGIN
  -- C1 (label L1)
  got := pg_temp.audience('e1');
  IF got <> '2,3,4,5,8' THEN RAISE EXCEPTION 'FAIL C1 audience: %', got; END IF;
  RAISE NOTICE 'PASS unticked new sign-ups (1,7 legacy added_via,9,10,11,14,16) are out; prior member (2), ticked (3), later opt-in (4), earlier opt-in (5), ticked-on-another-page (8) stay in; withdrawn opt-in (6) is out; global unsubscribe (12), suppressed (13) and topic-unsubscribed (15) stay out  [C1 = %]', got;
  -- C2 (L1 + L2): contact 14 is a real L2 member
  got := pg_temp.audience('e2');
  IF got <> '2,3,4,5,8,14' THEN RAISE EXCEPTION 'FAIL C2 audience: %', got; END IF;
  RAISE NOTICE 'PASS reached through a second, legitimate label (14) stays in  [C2 = %]', got;
  -- C3: hand-picked only, no labels => no topic => not excluded by this guard
  got := pg_temp.audience('e3');
  IF got <> '10' THEN RAISE EXCEPTION 'FAIL C3 audience: %', got; END IF;
  RAISE NOTICE 'PASS hand-picked-only campaign (no labels, no topic): unticked sign-up 10 is still mailable by the guard  [C3 = %]', got;
  -- C4: label L2 + hand-picked 11 whose unticked interest label is L1 (a different topic)
  got := pg_temp.audience('e4');
  IF got <> '11,14' THEN RAISE EXCEPTION 'FAIL C4 audience: %', got; END IF;
  RAISE NOTICE 'PASS hand-picked person whose unticked topic differs from the campaign topic (11) stays in  [C4 = %]', got;
  -- C5: label L1 + hand-picked 9 (unticked on L1)
  got := pg_temp.audience('e5');
  IF got <> '2,3,4,5,8' THEN RAISE EXCEPTION 'FAIL C5 audience: %', got; END IF;
  RAISE NOTICE 'PASS hand-picked unticked sign-up (9) on a campaign for their topic is excluded  [C5 = %]', got;
END $$;
RESET ROLE;

-- Global unsubscribe: marketing_status is untouched by the guard and the row stays
UPDATE public.contacts SET marketing_status = 'unsubscribed_all' WHERE id = pg_temp.cid(12);
SET ROLE service_role;
DO $$ BEGIN
  IF pg_temp.audience('e1') !~ '^2,3,4,5,8$' THEN RAISE EXCEPTION 'FAIL globally unsubscribed contact reappeared'; END IF;
  RAISE NOTICE 'PASS ticked but globally unsubscribed contact (unsubscribed_all + global row) stays excluded; the guard does not re-subscribe anyone';
END $$;
RESET ROLE;
UPDATE public.contacts SET marketing_status = 'subscribed' WHERE id = pg_temp.cid(12);

-- Hand-picking needs the guard: the ORIGINAL view would mail contact 9.
CREATE TABLE public._with_guard AS SELECT * FROM public.v_campaign_audience;
\ir ../rollbacks/511_comms_interest_audience_guard.sql
DO $$
DECLARE o record; n record; has9 boolean;
BEGIN
  SELECT * INTO o FROM public._orig_view;
  SELECT pg_get_viewdef('public.v_campaign_audience'::regclass, true) AS def,
         (SELECT reloptions::text FROM pg_class WHERE oid = 'public.v_campaign_audience'::regclass) AS opts,
         (SELECT relacl::text FROM pg_class WHERE oid = 'public.v_campaign_audience'::regclass) AS acl,
         obj_description('public.v_campaign_audience'::regclass) AS cmt,
         (SELECT string_agg(attname || ':' || format_type(atttypid, atttypmod), ',' ORDER BY attnum)
            FROM pg_attribute WHERE attrelid = 'public.v_campaign_audience'::regclass AND attnum > 0 AND NOT attisdropped) AS cols
    INTO n;
  IF n.def  IS DISTINCT FROM o.def  THEN RAISE EXCEPTION 'FAIL rollback: view definition differs'; END IF;
  IF n.opts IS DISTINCT FROM o.opts THEN RAISE EXCEPTION 'FAIL rollback: options differ: % vs %', n.opts, o.opts; END IF;
  IF n.acl  IS DISTINCT FROM o.acl  THEN RAISE EXCEPTION 'FAIL rollback: ACL differs'; END IF;
  IF n.cmt  IS DISTINCT FROM o.cmt  THEN RAISE EXCEPTION 'FAIL rollback: comment differs'; END IF;
  IF n.cols IS DISTINCT FROM o.cols THEN RAISE EXCEPTION 'FAIL rollback: columns differ'; END IF;
  IF to_regprocedure('public.interest_topic_unconsented(uuid,uuid)') IS NOT NULL THEN RAISE EXCEPTION 'FAIL rollback left the helper'; END IF;
  SELECT EXISTS (SELECT 1 FROM public.v_campaign_audience WHERE campaign_id = '00000000-0000-0000-0000-0000000000e5' AND contact_id = pg_temp.cid(9)) INTO has9;
  IF NOT has9 THEN RAISE EXCEPTION 'FAIL the original view should have mailed hand-picked contact 9 (guard not proven necessary)'; END IF;
  RAISE NOTICE 'PASS rollback restores the original view exactly (definition, options, ACL, comment, columns) and drops the helper; the original view WOULD have mailed hand-picked contact 9';
END $$;
\ir ../rollbacks/511_comms_interest_audience_guard.sql

\ir ../migrations/511_comms_interest_audience_guard.sql

DO $$
DECLARE o record; n record;
BEGIN
  SELECT * INTO o FROM public._orig_view;
  SELECT (SELECT reloptions::text FROM pg_class WHERE oid = 'public.v_campaign_audience'::regclass) AS opts,
         (SELECT relacl::text FROM pg_class WHERE oid = 'public.v_campaign_audience'::regclass) AS acl,
         (SELECT string_agg(attname || ':' || format_type(atttypid, atttypmod), ',' ORDER BY attnum)
            FROM pg_attribute WHERE attrelid = 'public.v_campaign_audience'::regclass AND attnum > 0 AND NOT attisdropped) AS cols
    INTO n;
  IF n.opts IS DISTINCT FROM o.opts THEN RAISE EXCEPTION 'FAIL 511: options changed: %', n.opts; END IF;
  IF n.acl  IS DISTINCT FROM o.acl  THEN RAISE EXCEPTION 'FAIL 511: ACL changed: %', n.acl; END IF;
  IF n.cols IS DISTINCT FROM o.cols THEN RAISE EXCEPTION 'FAIL 511: columns changed'; END IF;
  RAISE NOTICE 'PASS after re-apply: same columns, security_invoker option and ACL as the original view';
END $$;

-- Same answers after the re-apply
SET ROLE service_role;
DO $$ BEGIN
  IF pg_temp.audience('e1') <> '2,3,4,5,8' OR pg_temp.audience('e5') <> '2,3,4,5,8' OR pg_temp.audience('e4') <> '11,14' THEN
    RAISE EXCEPTION 'FAIL audiences differ after re-apply';
  END IF;
  RAISE NOTICE 'PASS audiences identical after rollback and re-apply';
END $$;
RESET ROLE;

-- ======================================================================
-- Who can call the helper, and does the view work for whoever queries it
-- ======================================================================
SET ROLE anon;
DO $$ BEGIN
  BEGIN PERFORM public.interest_topic_unconsented(pg_temp.cid(1), '00000000-0000-0000-0000-0000000000b1');
    RAISE EXCEPTION 'FAIL anon called the helper';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM 1 FROM public.v_campaign_audience;
    RAISE EXCEPTION 'FAIL anon read the view';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS anon cannot call the helper or read the view';
END $$;
RESET ROLE;

-- ordinary signed-in user (a5) and a user with no rights at all (a7)
SET ROLE authenticated;
DO $$
DECLARE u text; n int;
BEGIN
  FOREACH u IN ARRAY ARRAY['00000000-0000-0000-0000-0000000000a5', '00000000-0000-0000-0000-0000000000a7'] LOOP
    PERFORM set_config('request.jwt.claim.sub', u, false);
    BEGIN
      PERFORM public.interest_topic_unconsented(pg_temp.cid(1), '00000000-0000-0000-0000-0000000000b1');
      RAISE EXCEPTION 'FAIL ordinary user % called the helper', u;
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    SELECT count(*) INTO n FROM public.v_campaign_audience;
    IF n <> 0 THEN RAISE EXCEPTION 'FAIL ordinary user % sees % audience rows', u, n; END IF;
  END LOOP;
  PERFORM set_config('request.jwt.claim.sub', '', false);
  BEGIN
    PERFORM public.interest_topic_unconsented(pg_temp.cid(1), '00000000-0000-0000-0000-0000000000b1');
    RAISE EXCEPTION 'FAIL signed-out authenticated called the helper';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS ordinary authenticated users cannot call the helper, and the view returns them nothing (RLS)';
END $$;

-- staff: the helper answers, and the view gives the SAME audiences as the service role
DO $$
DECLARE u text; r boolean; got text;
BEGIN
  FOREACH u IN ARRAY ARRAY['00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a2',
                           '00000000-0000-0000-0000-0000000000a3', '00000000-0000-0000-0000-0000000000a4',
                           '00000000-0000-0000-0000-0000000000a6'] LOOP
    PERFORM set_config('request.jwt.claim.sub', u, false);
    r := public.interest_topic_unconsented(pg_temp.cid(1), '00000000-0000-0000-0000-0000000000b1');
    IF r IS NOT TRUE THEN RAISE EXCEPTION 'FAIL staff % helper answered %', u, r; END IF;
    IF public.interest_topic_unconsented(pg_temp.cid(2), '00000000-0000-0000-0000-0000000000b1') IS NOT FALSE THEN
      RAISE EXCEPTION 'FAIL staff % helper for prior member', u;
    END IF;
    got := pg_temp.audience('e1');
    IF got <> '2,3,4,5,8' THEN RAISE EXCEPTION 'FAIL staff % sees C1 = %', u, got; END IF;
    got := pg_temp.audience('e5');
    IF got <> '2,3,4,5,8' THEN RAISE EXCEPTION 'FAIL staff % sees C5 = %', u, got; END IF;
  END LOOP;
  RAISE NOTICE 'PASS staff (admin, comms_admin, campaigns.read, manage_labels, campaigns.draft) can call the helper and get the same audience as the service role';
END $$;
RESET ROLE;

-- service role and a direct admin connection
SET ROLE service_role;
DO $$ BEGIN
  IF public.interest_topic_unconsented(pg_temp.cid(1), '00000000-0000-0000-0000-0000000000b1') IS NOT TRUE THEN RAISE EXCEPTION 'FAIL service role helper'; END IF;
  RAISE NOTICE 'PASS service role can call the helper';
END $$;
RESET ROLE;
DO $$ BEGIN
  IF public.interest_topic_unconsented(pg_temp.cid(1), '00000000-0000-0000-0000-0000000000b1') IS NOT TRUE THEN RAISE EXCEPTION 'FAIL admin connection helper'; END IF;
  IF has_function_privilege('anon', 'public.interest_topic_unconsented(uuid,uuid)', 'EXECUTE')
     OR has_function_privilege('public', 'public.interest_topic_unconsented(uuid,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL EXECUTE still granted to anon or PUBLIC';
  END IF;
  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = 'public.interest_topic_unconsented(uuid,uuid)'::regprocedure)
     OR NOT ('search_path=""' = ANY (SELECT unnest(proconfig) FROM pg_proc WHERE oid = 'public.interest_topic_unconsented(uuid,uuid)'::regprocedure)) THEN
    RAISE EXCEPTION 'FAIL helper is not SECURITY DEFINER with an empty search_path';
  END IF;
  RAISE NOTICE 'PASS direct admin connection works; EXECUTE revoked from anon and PUBLIC; helper is SECURITY DEFINER with search_path = ''''';
END $$;

SELECT 'ALL PASS' AS result;
