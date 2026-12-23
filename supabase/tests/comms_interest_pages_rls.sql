-- Disposable check for migration 510 (comms interest pages). Not a migration.
-- Stubs the tables/helpers 510 depends on (labels, contacts, users, role and
-- permission tables, handle_updated_at, is_admin/has_role/has_permission),
-- applies 510 twice, checks the public view, grants, RLS, constraints and the
-- form validator, then rolls back and re-applies.
--
--   dropdb --if-exists comms_interest_pages && createdb comms_interest_pages
--   psql -v ON_ERROR_STOP=1 -d comms_interest_pages -f supabase/tests/comms_interest_pages_rls.sql
--
-- Never point this at a shared or hosted database. Prints PASS lines; any
-- failure raises and stops (ON_ERROR_STOP).

\set ON_ERROR_STOP 1

DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE service_role NOLOGIN BYPASSRLS; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER ROLE service_role BYPASSRLS;

-- Supabase's default privileges hand new public tables to anon too (the
-- supabase_admin default ACL); reproduce the worst case so the REVOKEs in 510
-- are actually exercised.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;

CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

CREATE TABLE public.users (id uuid PRIMARY KEY, email text, is_active boolean DEFAULT true);
CREATE TABLE public.contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  first_name text NOT NULL, last_name text NOT NULL, email text
);
CREATE TABLE public.labels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), slug text UNIQUE NOT NULL, name text NOT NULL
);
CREATE TABLE public.roles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text UNIQUE NOT NULL);
CREATE TABLE public.user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id), role_id uuid NOT NULL REFERENCES public.roles (id),
  scope_type text, scope_id uuid
);
CREATE TABLE public.permissions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), key text UNIQUE NOT NULL);
CREATE TABLE public.user_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id), permission_id uuid NOT NULL REFERENCES public.permissions (id),
  scope_type text, scope_id uuid
);
CREATE TABLE public.role_permissions (
  role_id uuid NOT NULL REFERENCES public.roles (id), permission_id uuid NOT NULL REFERENCES public.permissions (id)
);

CREATE FUNCTION public.handle_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END; $$;

-- Same shape as prod (secdef, empty search_path); scope handling trimmed to unscoped grants.
CREATE FUNCTION public.has_any_role(required_roles text[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.is_active IS NOT FALSE)
     AND EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.roles r ON r.id = ur.role_id
                 WHERE ur.user_id = auth.uid() AND r.name = ANY (required_roles) AND ur.scope_type IS NULL);
$$;
CREATE FUNCTION public.is_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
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

-- Fixtures (fake data only).
INSERT INTO public.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'admin@example.test'),
  ('00000000-0000-0000-0000-0000000000a2', 'comms@example.test'),
  ('00000000-0000-0000-0000-0000000000a3', 'reader@example.test'),
  ('00000000-0000-0000-0000-0000000000a4', 'labels@example.test'),
  ('00000000-0000-0000-0000-0000000000a5', 'plain@example.test'),
  ('00000000-0000-0000-0000-0000000000a6', 'view-orphan@example.test');
INSERT INTO public.roles (name) VALUES ('admin'), ('comms_admin');
INSERT INTO public.permissions (key) VALUES ('campaigns.read'), ('communications.manage_labels'), ('communications.view');
INSERT INTO public.user_roles (user_id, role_id)
  SELECT '00000000-0000-0000-0000-0000000000a1', id FROM public.roles WHERE name = 'admin';
INSERT INTO public.user_roles (user_id, role_id)
  SELECT '00000000-0000-0000-0000-0000000000a2', id FROM public.roles WHERE name = 'comms_admin';
INSERT INTO public.user_permissions (user_id, permission_id)
  SELECT '00000000-0000-0000-0000-0000000000a3', id FROM public.permissions WHERE key = 'campaigns.read';
INSERT INTO public.user_permissions (user_id, permission_id)
  SELECT '00000000-0000-0000-0000-0000000000a4', id FROM public.permissions WHERE key = 'communications.manage_labels';
-- a6 holds only the orphan 'communications.view' key: must NOT count.
INSERT INTO public.user_permissions (user_id, permission_id)
  SELECT '00000000-0000-0000-0000-0000000000a6', id FROM public.permissions WHERE key = 'communications.view';
INSERT INTO public.labels (id, slug, name) VALUES ('00000000-0000-0000-0000-00000000b001', 'missions-trips', 'Missions Trips');
INSERT INTO public.contacts (id, first_name, last_name, email) VALUES
  ('00000000-0000-0000-0000-00000000c001', 'Test', 'One', 'one@example.test'),
  ('00000000-0000-0000-0000-00000000c002', 'Test', 'Two', 'two@example.test');

-- ======================================================================
-- Apply twice (idempotent)
-- ======================================================================
\ir ../migrations/510_comms_interest_pages.sql
\ir ../migrations/510_comms_interest_pages.sql

-- Seed through the owner (bypasses RLS/grants): open, closed, future, expired pages.
INSERT INTO public.comms_interest_pages (id, slug, label_id, title, blurb, is_closed, opens_at, closes_at, created_by) VALUES
  ('00000000-0000-0000-0000-00000000d001', 'open-page',    '00000000-0000-0000-0000-00000000b001', 'Open page',    'blurb', false, NULL, NULL, '00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-00000000d002', 'closed-flag',  '00000000-0000-0000-0000-00000000b001', 'Closed flag',  NULL,    true,  NULL, NULL, NULL),
  ('00000000-0000-0000-0000-00000000d003', 'not-yet',      '00000000-0000-0000-0000-00000000b001', 'Not yet',      NULL,    false, now() + interval '1 day', NULL, NULL),
  ('00000000-0000-0000-0000-00000000d004', 'expired',      '00000000-0000-0000-0000-00000000b001', 'Expired',      NULL,    false, NULL, now() - interval '1 day', NULL),
  ('00000000-0000-0000-0000-00000000d005', 'in-window',    '00000000-0000-0000-0000-00000000b001', 'In window',    NULL,    false, now() - interval '1 day', now() + interval '1 day', NULL);
INSERT INTO public.comms_interest_signups (page_id, contact_id, answers, keep_updated, source) VALUES
  ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', '{"q":"a"}', true, 'flyer-june');

-- ======================================================================
-- Public view: open pages only, public columns only
-- ======================================================================
SET ROLE anon;
SELECT set_config('request.jwt.claim.sub', '', false);
DO $$
DECLARE slugs text; cols text;
BEGIN
  SELECT string_agg(slug, ',' ORDER BY slug) INTO slugs FROM public.v_comms_interest_pages_public;
  IF slugs IS DISTINCT FROM 'in-window,open-page' THEN
    RAISE EXCEPTION 'FAIL view rows: %', slugs;
  END IF;
  SELECT string_agg(attname, ',' ORDER BY attnum) INTO cols
    FROM pg_attribute WHERE attrelid = 'public.v_comms_interest_pages_public'::regclass AND attnum > 0 AND NOT attisdropped;
  IF cols <> 'slug,title,blurb,cover_image_url,form_definition,opens_at,closes_at' THEN
    RAISE EXCEPTION 'FAIL view columns: %', cols;
  END IF;
  RAISE NOTICE 'PASS anon sees open pages only (%) with public columns only', slugs;
END $$;

-- anon cannot touch the base tables at all
DO $$
BEGIN
  BEGIN PERFORM 1 FROM public.comms_interest_pages; RAISE EXCEPTION 'FAIL anon read pages';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM 1 FROM public.comms_interest_signups; RAISE EXCEPTION 'FAIL anon read signups';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN INSERT INTO public.comms_interest_signups (page_id, contact_id) VALUES ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c002'); RAISE EXCEPTION 'FAIL anon insert signup';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN UPDATE public.comms_interest_signups SET keep_updated = true; RAISE EXCEPTION 'FAIL anon update signup';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN DELETE FROM public.comms_interest_signups; RAISE EXCEPTION 'FAIL anon delete signup';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN INSERT INTO public.comms_interest_pages (slug, label_id, title) VALUES ('anon-page', '00000000-0000-0000-0000-00000000b001', 't'); RAISE EXCEPTION 'FAIL anon insert page';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN UPDATE public.comms_interest_pages SET title = 'x'; RAISE EXCEPTION 'FAIL anon update page';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN DELETE FROM public.comms_interest_pages; RAISE EXCEPTION 'FAIL anon delete page';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.comms_interest_form_is_valid('{}'::jsonb); RAISE EXCEPTION 'FAIL anon can call validator';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS anon cannot read or write either table, nor call the validator';
END $$;
RESET ROLE;

-- ======================================================================
-- Authenticated, no staff permission: view works, tables are empty/blocked
-- ======================================================================
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a5', false);
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM public.v_comms_interest_pages_public;
  IF n <> 2 THEN RAISE EXCEPTION 'FAIL signed-in non-staff view count %', n; END IF;
  SELECT count(*) INTO n FROM public.comms_interest_pages;
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL plain user reads pages: %', n; END IF;
  SELECT count(*) INTO n FROM public.comms_interest_signups;
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL plain user reads signups: %', n; END IF;
  BEGIN
    INSERT INTO public.comms_interest_pages (slug, label_id, title, created_by)
    VALUES ('plain-page', '00000000-0000-0000-0000-00000000b001', 't', '00000000-0000-0000-0000-0000000000a5');
    RAISE EXCEPTION 'FAIL plain user inserted a page';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  UPDATE public.comms_interest_pages SET title = 'hacked';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL plain user updated % pages', n; END IF;
  DELETE FROM public.comms_interest_pages;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL plain user deleted % pages', n; END IF;
  RAISE NOTICE 'PASS signed-in non-staff: view ok, tables locked down';
END $$;
-- authenticated can never write sign-ups, whatever the permission
DO $$
BEGIN
  BEGIN INSERT INTO public.comms_interest_signups (page_id, contact_id) VALUES ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c002'); RAISE EXCEPTION 'FAIL authenticated insert signup';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN UPDATE public.comms_interest_signups SET keep_updated = true; RAISE EXCEPTION 'FAIL authenticated update signup';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN DELETE FROM public.comms_interest_signups; RAISE EXCEPTION 'FAIL authenticated delete signup';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS authenticated has no write grant on signups';
END $$;
RESET ROLE;

-- ======================================================================
-- Staff permissions
-- ======================================================================
-- Orphan communications.view must not grant anything.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a6', false);
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM public.comms_interest_pages;
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL orphan communications.view reads pages'; END IF;
  RAISE NOTICE 'PASS orphan communications.view key grants nothing';
END $$;

-- campaigns.read: reads pages and signups, cannot write pages.
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a3', false);
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM public.comms_interest_pages;
  IF n <> 5 THEN RAISE EXCEPTION 'FAIL campaigns.read pages %', n; END IF;
  SELECT count(*) INTO n FROM public.comms_interest_signups;
  IF n <> 1 THEN RAISE EXCEPTION 'FAIL campaigns.read signups %', n; END IF;
  UPDATE public.comms_interest_pages SET title = 'nope';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL campaigns.read updated pages'; END IF;
  BEGIN
    INSERT INTO public.comms_interest_pages (slug, label_id, title, created_by)
    VALUES ('reader-page', '00000000-0000-0000-0000-00000000b001', 't', '00000000-0000-0000-0000-0000000000a3');
    RAISE EXCEPTION 'FAIL campaigns.read inserted a page';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS campaigns.read: read-only on pages, reads signups';
END $$;

-- comms_admin / admin / manage_labels: full page management, read signups.
DO $$
DECLARE u text; n int; pid uuid;
BEGIN
  FOREACH u IN ARRAY ARRAY['00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000a4'] LOOP
    PERFORM set_config('request.jwt.claim.sub', u, false);
    SELECT count(*) INTO n FROM public.comms_interest_signups;
    IF n <> 1 THEN RAISE EXCEPTION 'FAIL % reads signups %', u, n; END IF;
    INSERT INTO public.comms_interest_pages (slug, label_id, title, created_by)
      VALUES ('staff-' || right(u, 2), '00000000-0000-0000-0000-00000000b001', 'Staff page', u::uuid)
      RETURNING id INTO pid;
    UPDATE public.comms_interest_pages SET title = 'Edited' WHERE id = pid;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 1 THEN RAISE EXCEPTION 'FAIL % update', u; END IF;
    -- cannot impersonate another creator
    BEGIN
      INSERT INTO public.comms_interest_pages (slug, label_id, title, created_by)
        VALUES ('imp-' || right(u, 2), '00000000-0000-0000-0000-00000000b001', 'x', '00000000-0000-0000-0000-0000000000a5');
      RAISE EXCEPTION 'FAIL % inserted with another created_by', u;
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    DELETE FROM public.comms_interest_pages WHERE id = pid;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 1 THEN RAISE EXCEPTION 'FAIL % delete', u; END IF;
  END LOOP;
  RAISE NOTICE 'PASS admin / comms_admin / manage_labels can create, edit, delete pages and read signups';
END $$;
-- Deleting a page that has sign-ups is blocked (RESTRICT), so close it instead.
DO $$
BEGIN
  BEGIN DELETE FROM public.comms_interest_pages WHERE id = '00000000-0000-0000-0000-00000000d001';
    RAISE EXCEPTION 'FAIL deleted a page with signups';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  RAISE NOTICE 'PASS page with sign-ups cannot be deleted';
END $$;
RESET ROLE;

-- ======================================================================
-- Service role: sign-up upsert (repeat updates, not duplicates) + updated_at
-- ======================================================================
SET ROLE service_role;
DO $$
DECLARE n int; t0 timestamptz; t1 timestamptz;
BEGIN
  SELECT updated_at INTO t0 FROM public.comms_interest_signups;
  PERFORM pg_sleep(0.02);
  INSERT INTO public.comms_interest_signups (page_id, contact_id, answers, keep_updated, source)
  VALUES ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001', '{"q":"b"}', true, 'qr-gate')
  ON CONFLICT (page_id, contact_id) DO UPDATE
    SET answers = EXCLUDED.answers, keep_updated = comms_interest_signups.keep_updated OR EXCLUDED.keep_updated, source = EXCLUDED.source;
  SELECT count(*), max(updated_at) INTO n, t1 FROM public.comms_interest_signups
    WHERE page_id = '00000000-0000-0000-0000-00000000d001' AND contact_id = '00000000-0000-0000-0000-00000000c001';
  IF n <> 1 THEN RAISE EXCEPTION 'FAIL upsert duplicated: %', n; END IF;
  IF t1 <= t0 THEN RAISE EXCEPTION 'FAIL updated_at trigger'; END IF;
  BEGIN
    INSERT INTO public.comms_interest_signups (page_id, contact_id) VALUES ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c001');
    RAISE EXCEPTION 'FAIL duplicate (page, contact) allowed';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  -- default is "no consent"
  INSERT INTO public.comms_interest_signups (page_id, contact_id) VALUES ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000c002');
  IF (SELECT keep_updated FROM public.comms_interest_signups WHERE contact_id = '00000000-0000-0000-0000-00000000c002') THEN
    RAISE EXCEPTION 'FAIL keep_updated defaults to true';
  END IF;
  RAISE NOTICE 'PASS service role: upsert keeps one row per (page, contact), updated_at moves, keep_updated defaults false';
END $$;
RESET ROLE;

-- ======================================================================
-- Constraints: slug, cover, dates, sign-up fields
-- ======================================================================
DO $$
DECLARE s text;
BEGIN
  FOREACH s IN ARRAY ARRAY['Bad-Slug', 'has space', 'trailing-', '-leading', 'dou--ble', 'ab', 'under_score', 'ünï', 'a/b', repeat('a', 61), '']
  LOOP
    BEGIN
      INSERT INTO public.comms_interest_pages (slug, label_id, title) VALUES (s, '00000000-0000-0000-0000-00000000b001', 't');
      RAISE EXCEPTION 'FAIL slug accepted: [%]', s;
    EXCEPTION WHEN check_violation THEN NULL; END;
  END LOOP;
  FOREACH s IN ARRAY ARRAY['abc', 'a1-b2-c3', 'missions-trips-2027', repeat('a', 60)]
  LOOP
    INSERT INTO public.comms_interest_pages (slug, label_id, title) VALUES (s, '00000000-0000-0000-0000-00000000b001', 't');
  END LOOP;
  BEGIN
    INSERT INTO public.comms_interest_pages (slug, label_id, title) VALUES ('abc', '00000000-0000-0000-0000-00000000b001', 't');
    RAISE EXCEPTION 'FAIL duplicate slug accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  DELETE FROM public.comms_interest_pages WHERE slug IN ('abc', 'a1-b2-c3', 'missions-trips-2027', repeat('a', 60));
  RAISE NOTICE 'PASS slug CHECK and unique';
END $$;

DO $$
DECLARE s text;
BEGIN
  FOREACH s IN ARRAY ARRAY['http://x.test/a.png', 'javascript:alert(1)', 'data:image/png;base64,AA', 'https://', 'https:// x.test/a', 'HTTPS://x.test/a', 'https://x.test/a b']
  LOOP
    BEGIN
      INSERT INTO public.comms_interest_pages (slug, label_id, title, cover_image_url) VALUES ('cover-test', '00000000-0000-0000-0000-00000000b001', 't', s);
      RAISE EXCEPTION 'FAIL cover accepted: [%]', s;
    EXCEPTION WHEN check_violation THEN NULL; END;
  END LOOP;
  INSERT INTO public.comms_interest_pages (slug, label_id, title, cover_image_url) VALUES ('cover-test', '00000000-0000-0000-0000-00000000b001', 't', 'https://x.test/a.png');
  DELETE FROM public.comms_interest_pages WHERE slug = 'cover-test';
  BEGIN
    INSERT INTO public.comms_interest_pages (slug, label_id, title, opens_at, closes_at) VALUES ('dates-test', '00000000-0000-0000-0000-00000000b001', 't', now(), now());
    RAISE EXCEPTION 'FAIL closes_at = opens_at accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO public.comms_interest_pages (slug, label_id, title) VALUES ('title-test', '00000000-0000-0000-0000-00000000b001', '   ');
    RAISE EXCEPTION 'FAIL blank title accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO public.comms_interest_pages (slug, label_id, title) VALUES ('label-test', '00000000-0000-0000-0000-00000000bfff', 't');
    RAISE EXCEPTION 'FAIL unknown label accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  BEGIN
    INSERT INTO public.comms_interest_signups (page_id, contact_id, source) VALUES ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000c001', repeat('x', 65));
    RAISE EXCEPTION 'FAIL long source accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO public.comms_interest_signups (page_id, contact_id, source) VALUES ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000c001', E'a\nb');
    RAISE EXCEPTION 'FAIL control char in source accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO public.comms_interest_signups (page_id, contact_id, answers) VALUES ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000c001', '[1]'::jsonb);
    RAISE EXCEPTION 'FAIL non-object answers accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO public.comms_interest_signups (page_id, contact_id, answers) VALUES ('00000000-0000-0000-0000-00000000d002', '00000000-0000-0000-0000-00000000c001', jsonb_build_object('a', repeat('x', 21000)));
    RAISE EXCEPTION 'FAIL oversized answers accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  -- erasing a contact erases the sign-up
  DELETE FROM public.contacts WHERE id = '00000000-0000-0000-0000-00000000c002';
  IF EXISTS (SELECT 1 FROM public.comms_interest_signups WHERE contact_id = '00000000-0000-0000-0000-00000000c002') THEN
    RAISE EXCEPTION 'FAIL contact delete did not cascade';
  END IF;
  RAISE NOTICE 'PASS cover / dates / title / label FK / signup field checks, contact cascade';
END $$;

-- ======================================================================
-- Form validation
-- ======================================================================
CREATE TEMP TABLE form_cases (name text, expect boolean, def jsonb);
GRANT ALL ON form_cases TO PUBLIC;

-- the real default, read from the catalog default expression
CREATE FUNCTION pg_temp.default_form() RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
  INSERT INTO public.comms_interest_pages (slug, label_id, title) VALUES ('default-form-probe', '00000000-0000-0000-0000-00000000b001', 'probe')
    RETURNING form_definition INTO r;
  DELETE FROM public.comms_interest_pages WHERE slug = 'default-form-probe';
  RETURN r;
END $$;

DO $$
DECLARE d jsonb := pg_temp.default_form(); fullform jsonb; c record; got boolean; fails int := 0;
BEGIN
  IF NOT public.comms_interest_form_is_valid(d) THEN RAISE EXCEPTION 'FAIL the column default is not valid'; END IF;
  fullform := d || jsonb_build_object('questions', jsonb_build_array(
    jsonb_build_object('id', 'church', 'type', 'text', 'label', 'Church?', 'required', false),
    jsonb_build_object('id', 'area', 'type', 'single_choice', 'label', 'Area', 'required', true, 'help', 'Pick one',
      'options', jsonb_build_array(jsonb_build_object('value', 'short', 'label', 'Short'), jsonb_build_object('value', 'long', 'label', 'Long'))),
    jsonb_build_object('id', 'regions', 'type', 'multi_choice', 'label', 'Regions', 'required', false,
      'options', jsonb_build_array(jsonb_build_object('value', 'a', 'label', 'A'), jsonb_build_object('value', 'b-1', 'label', 'B'))),
    jsonb_build_object('id', 'ok', 'type', 'yes_no', 'label', 'OK?', 'required', false, 'options', '[]'::jsonb),
    jsonb_build_object('id', 'n', 'type', 'number', 'label', 'N', 'required', false),
    jsonb_build_object('id', 'dt', 'type', 'date', 'label', 'D', 'required', false),
    jsonb_build_object('id', 'ta', 'type', 'textarea', 'label', 'T', 'required', false)));
  INSERT INTO form_cases VALUES
    ('default form', true, d),
    ('full form with every question type', true, fullform),
    ('phone-only identity', true, jsonb_set(jsonb_set(jsonb_set(d, '{fields,email}', '{"show":false,"required":false}'), '{fields,phone}', '{"show":true,"required":true}'), '{fields,last_name,label}', '"Surname"')),
    ('consent_help present', true, jsonb_set(d, '{wording,consent_help}', '"We email you."')),
    ('null', false, NULL),
    ('string', false, '"x"'),
    ('array', false, '[]'),
    ('empty object', false, '{}'),
    ('wrong version', false, jsonb_set(d, '{version}', '2')),
    ('version as string', false, jsonb_set(d, '{version}', '"1"')),
    ('unknown top-level key', false, d || '{"extra":1}'),
    ('missing fields', false, d - 'fields'),
    ('fields not object', false, jsonb_set(d, '{fields}', '[]')),
    ('unknown field key', false, jsonb_set(d, '{fields,age}', '{"show":true,"required":false}')),
    ('missing phone', false, d #- '{fields,phone}'),
    ('required but hidden', false, jsonb_set(d, '{fields,phone}', '{"show":false,"required":true}')),
    ('show not boolean', false, jsonb_set(d, '{fields,last_name,show}', '"yes"')),
    ('first_name hidden', false, jsonb_set(d, '{fields,first_name}', '{"show":false,"required":false}')),
    ('first_name optional', false, jsonb_set(d, '{fields,first_name,required}', 'false')),
    ('no email or phone required', false, jsonb_set(d, '{fields,email}', '{"show":true,"required":false}')),
    ('field label too long', false, jsonb_set(d, '{fields,email,label}', to_jsonb(repeat('x', 81)))),
    ('field label not string', false, jsonb_set(d, '{fields,email,label}', '5')),
    ('field unknown prop', false, jsonb_set(d, '{fields,email,pattern}', '"x"')),
    ('questions missing', false, d - 'questions'),
    ('questions not array', false, jsonb_set(d, '{questions}', '{}')),
    ('31 questions', false, jsonb_set(d, '{questions}', (SELECT jsonb_agg(jsonb_build_object('id', 'q' || i, 'type', 'text', 'label', 'L', 'required', false)) FROM generate_series(1, 31) i))),
    ('30 questions', true, jsonb_set(d, '{questions}', (SELECT jsonb_agg(jsonb_build_object('id', 'q' || i, 'type', 'text', 'label', 'L', 'required', false)) FROM generate_series(1, 30) i))),
    ('question not object', false, jsonb_set(d, '{questions}', '["x"]')),
    ('question bad type', false, jsonb_set(d, '{questions}', '[{"id":"a","type":"file","label":"L","required":false}]')),
    ('question missing required', false, jsonb_set(d, '{questions}', '[{"id":"a","type":"text","label":"L"}]')),
    ('question id uppercase', false, jsonb_set(d, '{questions}', '[{"id":"A","type":"text","label":"L","required":false}]')),
    ('question id starts with digit', false, jsonb_set(d, '{questions}', '[{"id":"1a","type":"text","label":"L","required":false}]')),
    ('question id too long', false, jsonb_set(d, '{questions}', jsonb_build_array(jsonb_build_object('id', 'a' || repeat('b', 40), 'type', 'text', 'label', 'L', 'required', false)))),
    ('question id not string', false, jsonb_set(d, '{questions}', '[{"id":5,"type":"text","label":"L","required":false}]')),
    ('duplicate question ids', false, jsonb_set(d, '{questions}', '[{"id":"a","type":"text","label":"L","required":false},{"id":"a","type":"text","label":"M","required":false}]')),
    ('question empty label', false, jsonb_set(d, '{questions}', '[{"id":"a","type":"text","label":"","required":false}]')),
    ('question unknown key', false, jsonb_set(d, '{questions}', '[{"id":"a","type":"text","label":"L","required":false,"order":1}]')),
    ('question help too long', false, jsonb_set(d, '{questions}', jsonb_build_array(jsonb_build_object('id', 'a', 'type', 'text', 'label', 'L', 'required', false, 'help', repeat('x', 301))))),
    ('choice without options', false, jsonb_set(d, '{questions}', '[{"id":"a","type":"single_choice","label":"L","required":false}]')),
    ('choice with one option', false, jsonb_set(d, '{questions}', '[{"id":"a","type":"single_choice","label":"L","required":false,"options":[{"value":"x","label":"X"}]}]')),
    ('choice duplicate option values', false, jsonb_set(d, '{questions}', '[{"id":"a","type":"multi_choice","label":"L","required":false,"options":[{"value":"x","label":"X"},{"value":"x","label":"Y"}]}]')),
    ('choice option bad value', false, jsonb_set(d, '{questions}', '[{"id":"a","type":"multi_choice","label":"L","required":false,"options":[{"value":"X Y","label":"X"},{"value":"y","label":"Y"}]}]')),
    ('choice option extra key', false, jsonb_set(d, '{questions}', '[{"id":"a","type":"multi_choice","label":"L","required":false,"options":[{"value":"x","label":"X","score":1},{"value":"y","label":"Y"}]}]')),
    ('choice option not object', false, jsonb_set(d, '{questions}', '[{"id":"a","type":"multi_choice","label":"L","required":false,"options":["x","y"]}]')),
    ('text with options', false, jsonb_set(d, '{questions}', '[{"id":"a","type":"text","label":"L","required":false,"options":[{"value":"x","label":"X"}]}]')),
    ('wording missing', false, d - 'wording'),
    ('wording missing closed_message', false, d #- '{wording,closed_message}'),
    ('wording unknown key', false, jsonb_set(d, '{wording,extra}', '"x"')),
    ('wording empty submit', false, jsonb_set(d, '{wording,submit_label}', '""')),
    ('wording submit too long', false, jsonb_set(d, '{wording,submit_label}', to_jsonb(repeat('x', 61)))),
    ('wording success not string', false, jsonb_set(d, '{wording,success_message}', '1')),
    ('consent_help too long', false, jsonb_set(d, '{wording,consent_help}', to_jsonb(repeat('x', 501))));
  FOR c IN SELECT * FROM form_cases LOOP
    got := public.comms_interest_form_is_valid(c.def);
    IF got IS DISTINCT FROM c.expect THEN
      RAISE WARNING 'FAIL form case [%] expected % got %', c.name, c.expect, got;
      fails := fails + 1;
    END IF;
  END LOOP;
  IF fails > 0 THEN RAISE EXCEPTION '% form cases failed', fails; END IF;
  RAISE NOTICE 'PASS form validator: % cases', (SELECT count(*) FROM form_cases);
  -- the table CHECK uses the validator
  BEGIN
    INSERT INTO public.comms_interest_pages (slug, label_id, title, form_definition) VALUES ('form-bad', '00000000-0000-0000-0000-00000000b001', 't', '{}');
    RAISE EXCEPTION 'FAIL invalid form accepted by table';
  EXCEPTION WHEN check_violation THEN NULL; END;
  INSERT INTO public.comms_interest_pages (slug, label_id, title, form_definition) VALUES ('form-full', '00000000-0000-0000-0000-00000000b001', 't', fullform);
  DELETE FROM public.comms_interest_pages WHERE slug = 'form-full';
  RAISE NOTICE 'PASS table CHECK enforces the validator';
END $$;

-- ======================================================================
-- Rollback, then re-apply (and apply once more)
-- ======================================================================
\ir ../rollbacks/510_comms_interest_pages.sql
\ir ../rollbacks/510_comms_interest_pages.sql

DO $$
BEGIN
  IF to_regclass('public.comms_interest_pages') IS NOT NULL
     OR to_regclass('public.comms_interest_signups') IS NOT NULL
     OR to_regclass('public.v_comms_interest_pages_public') IS NOT NULL
     OR to_regprocedure('public.comms_interest_form_is_valid(jsonb)') IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL rollback left objects behind';
  END IF;
  RAISE NOTICE 'PASS rollback removes everything (and is idempotent)';
END $$;

\ir ../migrations/510_comms_interest_pages.sql
\ir ../migrations/510_comms_interest_pages.sql

DO $$
DECLARE r record;
BEGIN
  -- grants after re-apply: anon has nothing on the tables, only SELECT on the view
  FOR r IN SELECT c.relname, has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE') AS any_priv
           FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname IN ('comms_interest_pages', 'comms_interest_signups')
  LOOP
    IF r.any_priv THEN RAISE EXCEPTION 'FAIL anon has privilege on %', r.relname; END IF;
  END LOOP;
  IF NOT has_table_privilege('anon', 'public.v_comms_interest_pages_public', 'SELECT') THEN RAISE EXCEPTION 'FAIL anon cannot read view'; END IF;
  IF has_table_privilege('anon', 'public.v_comms_interest_pages_public', 'INSERT,UPDATE,DELETE') THEN RAISE EXCEPTION 'FAIL anon can write view'; END IF;
  IF has_table_privilege('authenticated', 'public.comms_interest_signups', 'INSERT') THEN RAISE EXCEPTION 'FAIL authenticated can insert signups'; END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.comms_interest_pages'::regclass)
     OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.comms_interest_signups'::regclass) THEN
    RAISE EXCEPTION 'FAIL RLS not enabled';
  END IF;
  RAISE NOTICE 'PASS re-apply after rollback: grants and RLS in place';
END $$;

SELECT 'ALL PASS' AS result;
