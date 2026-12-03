-- Disposable RLS / RPC check for HULC phase 1 (migrations 479–484).
-- Not a migration. Stubs the FFSA tables and helpers the HULC
-- migrations call, applies 479–484 (twice, to prove re-apply is
-- safe), then reads and writes as: FFSA admin, super_admin, HULC
-- national admin, region captain, campus captain, two core team
-- members, a core team member who is also captain, a core team
-- member at another campus, a host, a host whose role expired, a
-- follow-up helper, a revoked core team member, a deactivated
-- core team member, a department member with no HULC role, the
-- service role, and anon.
--
--   dropdb --if-exists hulc_phase1 && createdb hulc_phase1
--   psql -v ON_ERROR_STOP=1 -d hulc_phase1 -f supabase/tests/hulc_phase1_rls.sql
--
-- Never point this at a shared or hosted database. All names
-- and numbers are made up.

\set ON_ERROR_STOP 1
SET client_min_messages = warning;

-- Same layout as prod: pgcrypto lives in schema extensions, not
-- public (R5 MF-1). A call that is not qualified extensions.* fails
-- here with 42883, exactly as it would on prod.
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE service_role NOLOGIN BYPASSRLS; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER ROLE service_role BYPASSRLS;

CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid()
RETURNS uuid
LANGUAGE sql STABLE
AS $$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;

-- Stub of the hosted auth.users columns this test needs. The
-- 484 lookup reads only id, email and raw_app_meta_data.
CREATE TABLE auth.users (
  id uuid PRIMARY KEY,
  email text,
  raw_app_meta_data jsonb DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Hosted defaults before 456 (tables open to anon) and after 452
-- (new functions executable by postgres and service_role only), so
-- the migrations' own REVOKE / GRANT lines are what is tested.
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO service_role;

CREATE TABLE public.users (
  id uuid PRIMARY KEY,
  email text,
  is_active boolean DEFAULT true,
  display_name text
);
CREATE TABLE public.contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  first_name text NOT NULL,
  last_name text
);
CREATE TABLE public.events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text
);
CREATE TABLE public.roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text UNIQUE NOT NULL
);
CREATE TABLE public.user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  role_id uuid NOT NULL REFERENCES public.roles (id),
  scope_type text,
  scope_id uuid
);

CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- Same bodies as prod (002 / 458).
CREATE OR REPLACE FUNCTION public.has_any_role(required_roles text[])
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles ur JOIN public.roles r ON r.id = ur.role_id
    WHERE ur.user_id = auth.uid() AND r.name = ANY (required_roles) AND ur.scope_type IS NULL
  );
$$;
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.has_any_role(ARRAY['super_admin', 'admin']);
$$;
CREATE OR REPLACE FUNCTION public.is_active_hub_user()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT auth.uid()) AND u.is_active IS NOT FALSE);
$$;
GRANT EXECUTE ON FUNCTION public.has_any_role(text[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_active_hub_user() TO authenticated, service_role;

\ir ../migrations/479_hulc_structure_roles.sql
\ir ../migrations/480_hulc_nights.sql
\ir ../migrations/481_hulc_people_timeline.sql
\ir ../migrations/482_hulc_follow_up_rpcs.sql
\ir ../migrations/483_hulc_capture_host_reads.sql
\ir ../migrations/484_hulc_backend_support.sql
-- Re-apply: must be idempotent.
\ir ../migrations/479_hulc_structure_roles.sql
\ir ../migrations/480_hulc_nights.sql
\ir ../migrations/481_hulc_people_timeline.sql
\ir ../migrations/482_hulc_follow_up_rpcs.sql
\ir ../migrations/483_hulc_capture_host_reads.sql
\ir ../migrations/484_hulc_backend_support.sql

-- ── Fixtures ──────────────────────────────────────────────
-- Regions: R1 (two campuses C1, C2), R2 (campus C3).
INSERT INTO public.hulc_regions (id, slug, name) VALUES
  ('10000000-0000-4000-8000-000000000001', 'region-one', 'Region One'),
  ('10000000-0000-4000-8000-000000000002', 'region-two', 'Region Two');
INSERT INTO public.hulc_campuses (id, region_id, slug, name) VALUES
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'campus-one',   'Campus One'),
  ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', 'campus-two',   'Campus Two'),
  ('20000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000002', 'campus-three', 'Campus Three');

INSERT INTO public.roles (name) VALUES ('admin'), ('super_admin'), ('staff');

INSERT INTO public.users (id, email, is_active, display_name) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'admin@test',     true,  'Admin'),
  ('a0000000-0000-4000-8000-000000000002', 'super@test',     true,  'Super'),
  ('a0000000-0000-4000-8000-000000000003', 'national@test',  true,  'National'),
  ('a0000000-0000-4000-8000-000000000004', 'regioncap@test', true,  'Region Cap'),
  ('a0000000-0000-4000-8000-000000000005', 'campuscap@test', true,  'Campus Cap'),
  ('a0000000-0000-4000-8000-000000000006', 'core1@test',     true,  'Core One'),
  ('a0000000-0000-4000-8000-000000000007', 'core2@test',     true,  'Core Two'),
  ('a0000000-0000-4000-8000-000000000008', 'corecap@test',   true,  'Core Cap'),
  ('a0000000-0000-4000-8000-000000000009', 'corewits@test',  true,  'Core Wits'),
  ('a0000000-0000-4000-8000-00000000000a', 'host@test',      true,  'Host'),
  ('a0000000-0000-4000-8000-00000000000b', 'hostexp@test',   true,  'Host Expired'),
  ('a0000000-0000-4000-8000-00000000000c', 'helper@test',    true,  'Helper'),
  ('a0000000-0000-4000-8000-00000000000d', 'revoked@test',   true,  'Revoked'),
  ('a0000000-0000-4000-8000-00000000000e', 'inactive@test',  false, 'Inactive'),
  ('a0000000-0000-4000-8000-00000000000f', 'deptmember@test', true, 'Dept Member'),
  ('a0000000-0000-4000-8000-000000000010', 'scopedadmin@test', true, 'Scoped Admin');

\set admin      '''a0000000-0000-4000-8000-000000000001'''
\set super      '''a0000000-0000-4000-8000-000000000002'''
\set national   '''a0000000-0000-4000-8000-000000000003'''
\set regioncap  '''a0000000-0000-4000-8000-000000000004'''
\set campuscap  '''a0000000-0000-4000-8000-000000000005'''
\set core1      '''a0000000-0000-4000-8000-000000000006'''
\set core2      '''a0000000-0000-4000-8000-000000000007'''
\set corecap    '''a0000000-0000-4000-8000-000000000008'''
\set corewits   '''a0000000-0000-4000-8000-000000000009'''
\set host       '''a0000000-0000-4000-8000-00000000000a'''
\set hostexp    '''a0000000-0000-4000-8000-00000000000b'''
\set helper     '''a0000000-0000-4000-8000-00000000000c'''
\set revoked    '''a0000000-0000-4000-8000-00000000000d'''
\set inactive   '''a0000000-0000-4000-8000-00000000000e'''
\set deptmember '''a0000000-0000-4000-8000-00000000000f'''
\set scopedadmin '''a0000000-0000-4000-8000-000000000010'''

-- FFSA admin and super_admin are unscoped user_roles. "scopedadmin"
-- holds admin scoped to something else: not an FFSA admin pass.
-- "deptmember" stands in for a HULC department member / Leadership
-- Team member with only the staff role and no HULC role.
INSERT INTO public.user_roles (user_id, role_id, scope_type, scope_id)
SELECT v.uid::uuid, r.id, v.st, v.sid::uuid
FROM (VALUES
  ('a0000000-0000-4000-8000-000000000001', 'admin',       NULL,       NULL),
  ('a0000000-0000-4000-8000-000000000002', 'super_admin', NULL,       NULL),
  ('a0000000-0000-4000-8000-00000000000f', 'staff',       NULL,       NULL),
  ('a0000000-0000-4000-8000-000000000010', 'admin',       'ministry', '99999999-0000-4000-8000-000000000001')
) AS v(uid, role, st, sid)
JOIN public.roles r ON r.name = v.role;

INSERT INTO public.hulc_roles (user_id, role, scope_type, region_id, campus_id, granted_at, expires_at, revoked_at) VALUES
  ('a0000000-0000-4000-8000-000000000003', 'national_admin',   'national', NULL, NULL, now() - interval '30 days', NULL, NULL),
  ('a0000000-0000-4000-8000-000000000004', 'captain',          'region',   '10000000-0000-4000-8000-000000000001', NULL, now() - interval '30 days', NULL, NULL),
  ('a0000000-0000-4000-8000-000000000005', 'captain',          'campus',   NULL, '20000000-0000-4000-8000-000000000001', now() - interval '30 days', NULL, NULL),
  ('a0000000-0000-4000-8000-000000000006', 'core_team',        'campus',   NULL, '20000000-0000-4000-8000-000000000001', now() - interval '30 days', NULL, NULL),
  ('a0000000-0000-4000-8000-000000000007', 'core_team',        'campus',   NULL, '20000000-0000-4000-8000-000000000001', now() - interval '30 days', NULL, NULL),
  ('a0000000-0000-4000-8000-000000000008', 'core_team',        'campus',   NULL, '20000000-0000-4000-8000-000000000001', now() - interval '30 days', NULL, NULL),
  ('a0000000-0000-4000-8000-000000000008', 'captain',          'campus',   NULL, '20000000-0000-4000-8000-000000000001', now() - interval '30 days', NULL, NULL),
  ('a0000000-0000-4000-8000-000000000009', 'core_team',        'campus',   NULL, '20000000-0000-4000-8000-000000000002', now() - interval '30 days', NULL, NULL),
  ('a0000000-0000-4000-8000-00000000000a', 'host',             'campus',   NULL, '20000000-0000-4000-8000-000000000001', now() - interval '1 day',   now() + interval '7 days', NULL),
  ('a0000000-0000-4000-8000-00000000000b', 'host',             'campus',   NULL, '20000000-0000-4000-8000-000000000001', now() - interval '30 days', now() - interval '1 day', NULL),
  ('a0000000-0000-4000-8000-00000000000c', 'follow_up_helper', 'campus',   NULL, '20000000-0000-4000-8000-000000000001', now() - interval '30 days', NULL, NULL),
  ('a0000000-0000-4000-8000-00000000000d', 'core_team',        'campus',   NULL, '20000000-0000-4000-8000-000000000001', now() - interval '30 days', NULL, now() - interval '1 day'),
  ('a0000000-0000-4000-8000-00000000000e', 'core_team',        'campus',   NULL, '20000000-0000-4000-8000-000000000001', now() - interval '30 days', NULL, NULL);

-- Nights: N1 at C1 (hosted by host and hostexp), N2 at C2.
INSERT INTO public.hulc_nights (id, campus_id, night_type_id)
SELECT v.id::uuid, v.campus::uuid, t.id
FROM (VALUES
  ('30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001'),
  ('30000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002')
) AS v(id, campus)
JOIN public.hulc_night_types t ON t.slug = 'jesus_night';
INSERT INTO public.hulc_night_hosts (night_id, user_id) VALUES
  ('30000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-00000000000a'),
  ('30000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-00000000000b');
INSERT INTO public.hulc_connect_links (token, campus_id) VALUES
  ('fixtureTOKENfixtureTOKENfixture01', '20000000-0000-4000-8000-000000000001');

-- People (names are labels: P1..P8).
--  P1 adult C1 unowned (campus inbox), captured at N1: gave_life, need_prayer + prayer text
--  P2 adult C1 owned by core1, prayer text
--  P3 adult C2 unowned
--  P4 minor C1 unowned, guardian contact
--  P5 adult C1 opted out, unowned
--  P6 adult C3 unowned
--  P7 adult C1 unowned (for assignment tests)
--  P8 adult, region R1 inbox (no campus)
INSERT INTO public.contacts (id, first_name) VALUES ('c0000000-0000-4000-8000-000000000001', 'P1');
INSERT INTO public.hulc_people (id, campus_id, region_id, inbox_scope, first_name, is_minor, side_state, contact_id, first_source) VALUES
  ('40000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', NULL, 'campus', 'P1', false, NULL, 'c0000000-0000-4000-8000-000000000001', 'connect_card'),
  ('40000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', NULL, 'campus', 'P2', false, NULL, NULL, 'host_added'),
  ('40000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000002', NULL, 'campus', 'P3', false, NULL, NULL, 'connect_card'),
  ('40000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000001', NULL, 'campus', 'P4', true,  NULL, NULL, 'connect_card'),
  ('40000000-0000-4000-8000-000000000005', '20000000-0000-4000-8000-000000000001', NULL, 'campus', 'P5', false, 'opted_out', NULL, 'connect_card'),
  ('40000000-0000-4000-8000-000000000006', '20000000-0000-4000-8000-000000000003', NULL, 'campus', 'P6', false, NULL, NULL, 'connect_card'),
  ('40000000-0000-4000-8000-000000000007', '20000000-0000-4000-8000-000000000001', NULL, 'campus', 'P7', false, NULL, NULL, 'after_the_night'),
  ('40000000-0000-4000-8000-000000000008', NULL, '10000000-0000-4000-8000-000000000001', 'region', 'P8', false, NULL, NULL, 'connect_card');
UPDATE public.hulc_people SET owner_user_id = 'a0000000-0000-4000-8000-000000000006'
 WHERE id = '40000000-0000-4000-8000-000000000002';

INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164) VALUES
  ('40000000-0000-4000-8000-000000000001', '+27000000001'),
  ('40000000-0000-4000-8000-000000000002', '+27000000002'),
  ('40000000-0000-4000-8000-000000000003', '+27000000003');
INSERT INTO public.hulc_person_contacts (person_id, guardian_name, guardian_whatsapp_e164, guardian_relationship) VALUES
  ('40000000-0000-4000-8000-000000000004', 'Guardian of P4', '+27000000094', 'parent');

INSERT INTO public.hulc_captures (id, person_id, night_id, campus_id, source, idempotency_key, consent_given, consent_wording) VALUES
  ('50000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'connect_card', 'idem-key-fixture-0001', true, 'Fixture consent wording'),
  ('50000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000002', NULL, '20000000-0000-4000-8000-000000000001', 'host_added', NULL, true, 'Fixture consent wording'),
  ('50000000-0000-4000-8000-000000000004', '40000000-0000-4000-8000-000000000004', '30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'connect_card', NULL, false, NULL);
INSERT INTO public.hulc_person_responses (capture_id, person_id, response) VALUES
  ('50000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'gave_life'),
  ('50000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 'need_prayer'),
  ('50000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000002', 'recommitted');
INSERT INTO public.hulc_person_private (person_id, capture_id, body) VALUES
  ('40000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001', 'Fixture prayer one'),
  ('40000000-0000-4000-8000-000000000002', NULL, 'Fixture prayer two');
INSERT INTO public.hulc_access_log (person_id, actor_user_id, action) VALUES
  ('40000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000003', 'view_person');

-- ── Harness ───────────────────────────────────────────────
CREATE TEMP TABLE checks (
  n serial PRIMARY KEY,
  label text NOT NULL,
  got text,
  want text,
  ok boolean NOT NULL
);
GRANT ALL ON checks TO PUBLIC;
GRANT ALL ON SEQUENCE checks_n_seq TO PUBLIC;

CREATE FUNCTION pg_temp.expect(label text, got text, want text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO checks (label, got, want, ok) VALUES (label, got, want, got IS NOT DISTINCT FROM want);
  IF got IS DISTINCT FROM want THEN
    RAISE WARNING 'FAIL %: got [%] want [%]', label, got, want;
  END IF;
END;
$$;

CREATE FUNCTION pg_temp.become(who text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF who = 'anon' THEN
    PERFORM set_config('request.jwt.claim.sub', '', true);
    EXECUTE 'SET LOCAL ROLE anon';
  ELSIF who = 'service' THEN
    PERFORM set_config('request.jwt.claim.sub', '', true);
    EXECUTE 'SET LOCAL ROLE service_role';
  ELSIF who = 'postgres' THEN
    PERFORM set_config('request.jwt.claim.sub', '', true);
    EXECUTE 'RESET ROLE';
  ELSE
    PERFORM set_config('request.jwt.claim.sub', who, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
  END IF;
END;
$$;

CREATE FUNCTION pg_temp.exec(who text, stmt text)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  n int;
BEGIN
  PERFORM pg_temp.become(who);
  EXECUTE stmt;
  GET DIAGNOSTICS n = ROW_COUNT;
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN 'rows=' || n;
EXCEPTION WHEN OTHERS THEN
  RETURN 'err ' || SQLSTATE;
END;
$$;

CREATE FUNCTION pg_temp.scalar(who text, stmt text)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  v text;
BEGIN
  PERFORM pg_temp.become(who);
  EXECUTE stmt INTO v;
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN v;
EXCEPTION WHEN OTHERS THEN
  RETURN 'err ' || SQLSTATE;
END;
$$;

-- Which people (by first_name) a user reads from a table.
CREATE FUNCTION pg_temp.people(who text, tbl text DEFAULT 'hulc_people')
RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(pg_temp.scalar(who, format($q$
    SELECT string_agg(DISTINCT p.first_name, ',' ORDER BY p.first_name)
    FROM public.%I x JOIN public.hulc_people p ON p.id = %s
  $q$, tbl, CASE WHEN tbl = 'hulc_people' THEN 'x.id' ELSE 'x.person_id' END)), '-');
$$;

-- ── anon ──────────────────────────────────────────────────
SELECT pg_temp.expect('anon cannot read hulc_people',     pg_temp.exec('anon', 'SELECT * FROM public.hulc_people'), 'err 42501');
SELECT pg_temp.expect('anon cannot read hulc_regions',    pg_temp.exec('anon', 'SELECT * FROM public.hulc_regions'), 'err 42501');
SELECT pg_temp.expect('anon cannot read hulc_roles',      pg_temp.exec('anon', 'SELECT * FROM public.hulc_roles'), 'err 42501');
SELECT pg_temp.expect('anon cannot read hulc_nights',     pg_temp.exec('anon', 'SELECT * FROM public.hulc_nights'), 'err 42501');
SELECT pg_temp.expect('anon cannot read person contacts', pg_temp.exec('anon', 'SELECT * FROM public.hulc_person_contacts'), 'err 42501');
SELECT pg_temp.expect('anon cannot read timeline',        pg_temp.exec('anon', 'SELECT * FROM public.hulc_timeline'), 'err 42501');
SELECT pg_temp.expect('anon cannot read connect links',   pg_temp.exec('anon', 'SELECT * FROM public.hulc_connect_links'), 'err 42501');
SELECT pg_temp.expect('anon cannot insert a newcomer',    pg_temp.exec('anon', $$INSERT INTO public.hulc_people (campus_id, first_name, first_source) VALUES ('20000000-0000-4000-8000-000000000001', 'X', 'connect_card')$$), 'err 42501');
SELECT pg_temp.expect('anon cannot call hulc_caller_has_role', pg_temp.exec('anon', 'SELECT public.hulc_caller_has_role()'), 'err 42501');
SELECT pg_temp.expect('anon cannot call hulc_person_access',   pg_temp.exec('anon', $$SELECT public.hulc_person_access('40000000-0000-4000-8000-000000000001')$$), 'err 42501');
SELECT pg_temp.expect('anon cannot call hulc_close_night',     pg_temp.exec('anon', $$SELECT * FROM public.hulc_close_night('30000000-0000-4000-8000-000000000001')$$), 'err 42501');
SELECT pg_temp.expect('anon has no EXECUTE on any hulc function',
  (SELECT coalesce(string_agg(p.proname, ','), '-') FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname LIKE 'hulc\_%' AND has_function_privilege('anon', p.oid, 'EXECUTE')), '-');
SELECT pg_temp.expect('anon has no privilege on any hulc table',
  (SELECT coalesce(string_agg(c.relname, ','), '-') FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname LIKE 'hulc\_%' AND c.relkind = 'r'
      AND (has_table_privilege('anon', c.oid, 'SELECT') OR has_table_privilege('anon', c.oid, 'INSERT')
        OR has_table_privilege('anon', c.oid, 'UPDATE') OR has_table_privilege('anon', c.oid, 'DELETE'))), '-');
SELECT pg_temp.expect('RLS on every hulc table',
  (SELECT coalesce(string_agg(c.relname, ','), '-') FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname LIKE 'hulc\_%' AND c.relkind = 'r' AND NOT c.relrowsecurity), '-');
SELECT pg_temp.expect('authenticated may only SELECT hulc tables',
  (SELECT coalesce(string_agg(c.relname, ','), '-') FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname LIKE 'hulc\_%' AND c.relkind = 'r'
      AND (has_table_privilege('authenticated', c.oid, 'INSERT') OR has_table_privilege('authenticated', c.oid, 'UPDATE')
        OR has_table_privilege('authenticated', c.oid, 'DELETE') OR has_table_privilege('authenticated', c.oid, 'TRUNCATE'))), '-');
SELECT pg_temp.expect('every hulc SECURITY DEFINER function pins search_path',
  (SELECT coalesce(string_agg(p.proname, ','), '-') FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname LIKE 'hulc\_%' AND p.prosecdef
      AND NOT (coalesce(p.proconfig, '{}') @> ARRAY['search_path=""'])), '-');

-- ── Who sees which newcomers ──────────────────────────────
SELECT pg_temp.expect('FFSA admin sees every newcomer',      pg_temp.people(:admin),     'P1,P2,P3,P4,P5,P6,P7,P8');
SELECT pg_temp.expect('super_admin sees every newcomer',     pg_temp.people(:super),     'P1,P2,P3,P4,P5,P6,P7,P8');
SELECT pg_temp.expect('national admin sees every newcomer',  pg_temp.people(:national),  'P1,P2,P3,P4,P5,P6,P7,P8');
SELECT pg_temp.expect('region captain sees the region',      pg_temp.people(:regioncap), 'P1,P2,P3,P4,P5,P7,P8');
SELECT pg_temp.expect('campus captain sees the campus',      pg_temp.people(:campuscap), 'P1,P2,P4,P5,P7');
SELECT pg_temp.expect('core1 sees own + campus inbox (no minor, no opted out)', pg_temp.people(:core1), 'P1,P2,P7');
SELECT pg_temp.expect('core2 sees campus inbox, not core1''s person', pg_temp.people(:core2), 'P1,P7');
SELECT pg_temp.expect('core team at campus two sees only its inbox', pg_temp.people(:corewits), 'P3');
SELECT pg_temp.expect('host reads no hulc_people rows at all (host level is function-only)', pg_temp.people(:host), '-');
SELECT pg_temp.expect('expired host sees nobody',            pg_temp.people(:hostexp),   '-');
SELECT pg_temp.expect('follow-up helper with no people sees nobody', pg_temp.people(:helper), '-');
SELECT pg_temp.expect('revoked core team sees nobody',       pg_temp.people(:revoked),   '-');
SELECT pg_temp.expect('deactivated core team sees nobody',   pg_temp.people(:inactive),  '-');
SELECT pg_temp.expect('department member without a HULC role sees nobody', pg_temp.people(:deptmember), '-');
SELECT pg_temp.expect('scoped (non-FFSA) admin sees nobody', pg_temp.people(:scopedadmin), '-');

-- ── Phones, prayer, responses, timeline ───────────────────
SELECT pg_temp.expect('admin reads contact details',        pg_temp.people(:admin, 'hulc_person_contacts'),     'P1,P2,P3,P4');
SELECT pg_temp.expect('campus captain reads campus contacts (incl. guardian)', pg_temp.people(:campuscap, 'hulc_person_contacts'), 'P1,P2,P4');
SELECT pg_temp.expect('core1 reads only own person''s phone', pg_temp.people(:core1, 'hulc_person_contacts'),   'P2');
SELECT pg_temp.expect('core2 reads no phones (inbox only)', pg_temp.people(:core2, 'hulc_person_contacts'),     '-');
SELECT pg_temp.expect('host reads no phones',               pg_temp.people(:host, 'hulc_person_contacts'),      '-');
SELECT pg_temp.expect('dept member reads no phones',        pg_temp.people(:deptmember, 'hulc_person_contacts'), '-');
SELECT pg_temp.expect('core1 reads only own prayer need',   pg_temp.people(:core1, 'hulc_person_private'),     'P2');
SELECT pg_temp.expect('campus captain reads prayer needs',  pg_temp.people(:campuscap, 'hulc_person_private'), 'P1,P2');
SELECT pg_temp.expect('host reads no prayer needs',         pg_temp.people(:host, 'hulc_person_private'),      '-');
SELECT pg_temp.expect('core2 reads no prayer needs',        pg_temp.people(:core2, 'hulc_person_private'),     '-');
SELECT pg_temp.expect('dept member reads no prayer needs',  pg_temp.people(:deptmember, 'hulc_person_private'), '-');
SELECT pg_temp.expect('admin reads prayer needs',           pg_temp.people(:admin, 'hulc_person_private'),     'P1,P2');
SELECT pg_temp.expect('core2 reads inbox responses',        pg_temp.people(:core2, 'hulc_person_responses'),   'P1');
SELECT pg_temp.expect('host reads no responses', pg_temp.people(:host, 'hulc_person_responses'), '-');
SELECT pg_temp.expect('dept member reads no responses',     pg_temp.people(:deptmember, 'hulc_person_responses'), '-');
SELECT pg_temp.expect('host reads no captures', pg_temp.people(:host, 'hulc_captures'),       '-');
SELECT pg_temp.expect('core1 reads timeline of own person', pg_temp.people(:core1, 'hulc_timeline'),           'P2');
SELECT pg_temp.expect('core2 reads no timeline',            pg_temp.people(:core2, 'hulc_timeline'),           '-');
SELECT pg_temp.expect('host reads no timeline',             pg_temp.people(:host, 'hulc_timeline'),            '-');
SELECT pg_temp.expect('national admin reads access log',    pg_temp.scalar(:national, 'SELECT count(*) FROM public.hulc_access_log'), '1');
SELECT pg_temp.expect('captain cannot read access log',     pg_temp.scalar(:campuscap, 'SELECT count(*) FROM public.hulc_access_log'), '0');
SELECT pg_temp.expect('admin reads access log',             pg_temp.scalar(:admin, 'SELECT count(*) FROM public.hulc_access_log'), '1');

-- ── Structure, roles, nights ──────────────────────────────
SELECT pg_temp.expect('HULC role holder reads campuses',    pg_temp.scalar(:host, 'SELECT count(*) FROM public.hulc_campuses'), '3');
SELECT pg_temp.expect('dept member reads no campuses',      pg_temp.scalar(:deptmember, 'SELECT count(*) FROM public.hulc_campuses'), '0');
SELECT pg_temp.expect('admin reads campuses',               pg_temp.scalar(:admin, 'SELECT count(*) FROM public.hulc_campuses'), '3');
SELECT pg_temp.expect('host reads only own role rows',      pg_temp.scalar(:host, 'SELECT count(*) FROM public.hulc_roles'), '1');
SELECT pg_temp.expect('core1 reads campus-one campus-scoped grants', pg_temp.scalar(:core1, 'SELECT count(*) FROM public.hulc_roles'), '10');
SELECT pg_temp.expect('region captain reads region + its campuses grants', pg_temp.scalar(:regioncap, 'SELECT count(*) FROM public.hulc_roles'), '12');
SELECT pg_temp.expect('national admin reads all grants',    pg_temp.scalar(:national, 'SELECT count(*) FROM public.hulc_roles'), '13');
SELECT pg_temp.expect('core1 reads campus-one nights only', pg_temp.scalar(:core1, 'SELECT string_agg(id::text, '','') FROM public.hulc_nights'), '30000000-0000-4000-8000-000000000001');
SELECT pg_temp.expect('host reads their night',             pg_temp.scalar(:host, 'SELECT count(*) FROM public.hulc_nights'), '1');
SELECT pg_temp.expect('expired host reads no nights',       pg_temp.scalar(:hostexp, 'SELECT count(*) FROM public.hulc_nights'), '0');
SELECT pg_temp.expect('dept member reads no nights',        pg_temp.scalar(:deptmember, 'SELECT count(*) FROM public.hulc_nights'), '0');
SELECT pg_temp.expect('admin cannot read connect links (service role only)', pg_temp.exec(:admin, 'SELECT * FROM public.hulc_connect_links'), 'err 42501');
SELECT pg_temp.expect('service role reads connect links',   pg_temp.scalar('service', 'SELECT count(*) FROM public.hulc_connect_links'), '1');
SELECT pg_temp.expect('admin cannot insert newcomers directly', pg_temp.exec(:admin, $$INSERT INTO public.hulc_people (campus_id, first_name, first_source) VALUES ('20000000-0000-4000-8000-000000000001', 'X', 'connect_card')$$), 'err 42501');
SELECT pg_temp.expect('captain cannot grant roles directly', pg_temp.exec(:campuscap, $$INSERT INTO public.hulc_roles (user_id, role, scope_type, campus_id) VALUES ('a0000000-0000-4000-8000-00000000000f', 'core_team', 'campus', '20000000-0000-4000-8000-000000000001')$$), 'err 42501');
SELECT pg_temp.expect('core1 cannot update a newcomer directly', pg_temp.exec(:core1, $$UPDATE public.hulc_people SET stage = 'rooted' WHERE id = '40000000-0000-4000-8000-000000000002'$$), 'err 42501');
SELECT pg_temp.expect('caller_has_role true for host',      pg_temp.scalar(:host, 'SELECT public.hulc_caller_has_role()::text'), 'true');
SELECT pg_temp.expect('caller_has_role false for expired host', pg_temp.scalar(:hostexp, 'SELECT public.hulc_caller_has_role()::text'), 'false');
SELECT pg_temp.expect('caller_has_role false for dept member',  pg_temp.scalar(:deptmember, 'SELECT public.hulc_caller_has_role()::text'), 'false');
SELECT pg_temp.expect('authenticated cannot call internal hulc_user_role_covers',
  pg_temp.exec(:core1, $$SELECT public.hulc_user_role_covers('a0000000-0000-4000-8000-000000000005', NULL, NULL, NULL)$$), 'err 42501');

-- ── Under-18, guardian, duplicates ────────────────────────
SELECT pg_temp.expect('minor cannot have own WhatsApp (HU005)',
  pg_temp.exec('service', $$UPDATE public.hulc_person_contacts SET whatsapp_e164 = '+27000000004' WHERE person_id = '40000000-0000-4000-8000-000000000004'$$), 'err HU005');
SELECT pg_temp.expect('minor cannot have faith responses (HU005)',
  pg_temp.exec('service', $$INSERT INTO public.hulc_person_responses (capture_id, person_id, response) VALUES ('50000000-0000-4000-8000-000000000004', '40000000-0000-4000-8000-000000000004', 'gave_life')$$), 'err HU005');
SELECT pg_temp.expect('minor cannot have a prayer need (HU005)',
  pg_temp.exec('service', $$INSERT INTO public.hulc_person_private (person_id, body) VALUES ('40000000-0000-4000-8000-000000000004', 'x')$$), 'err HU005');
SELECT pg_temp.expect('minor cannot have a CRM contact',
  pg_temp.exec('service', $$UPDATE public.hulc_people SET contact_id = 'c0000000-0000-4000-8000-000000000001' WHERE id = '40000000-0000-4000-8000-000000000004'$$), 'err 23514');
SELECT pg_temp.expect('adult cannot have a guardian contact (HU006)',
  pg_temp.exec('service', $$UPDATE public.hulc_person_contacts SET guardian_name = 'G' WHERE person_id = '40000000-0000-4000-8000-000000000001'$$), 'err HU006');
SELECT pg_temp.expect('adult owned by core team cannot be turned into a minor (HU002, N4)',
  pg_temp.exec('service', $$UPDATE public.hulc_people SET is_minor = true, contact_id = NULL WHERE id = '40000000-0000-4000-8000-000000000002'$$), 'err HU002');
SELECT pg_temp.expect('same WhatsApp twice is refused (23505)',
  pg_temp.exec('service', $$INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164) VALUES ('40000000-0000-4000-8000-000000000007', '+27000000001')$$), 'err 23505');
SELECT pg_temp.expect('same WhatsApp flagged as shared phone is allowed',
  pg_temp.exec('service', $$INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164, shared_phone) VALUES ('40000000-0000-4000-8000-000000000007', '+27000000001', true)$$), 'rows=1');
SELECT pg_temp.expect('adult with contact details cannot be turned into a minor (HU005)',
  pg_temp.exec('service', $$UPDATE public.hulc_people SET is_minor = true WHERE id = '40000000-0000-4000-8000-000000000007'$$), 'err HU005');
SELECT pg_temp.expect('bad E.164 refused',
  pg_temp.exec('service', $$UPDATE public.hulc_person_contacts SET whatsapp_e164 = '0710000000' WHERE person_id = '40000000-0000-4000-8000-000000000003'$$), 'err 23514');
SELECT pg_temp.expect('idempotency key is unique',
  pg_temp.exec('service', $$INSERT INTO public.hulc_captures (person_id, source, idempotency_key) VALUES ('40000000-0000-4000-8000-000000000001', 'connect_card', 'idem-key-fixture-0001')$$), 'err 23505');
SELECT pg_temp.expect('consent without a wording snapshot refused',
  pg_temp.exec('service', $$INSERT INTO public.hulc_captures (person_id, source, consent_given) VALUES ('40000000-0000-4000-8000-000000000001', 'connect_card', true)$$), 'err 23514');
SELECT pg_temp.expect('NBSP-only first name refused',
  pg_temp.exec('service', format($f$INSERT INTO public.hulc_people (campus_id, first_name, first_source) VALUES ('20000000-0000-4000-8000-000000000001', %L, 'connect_card')$f$, U&'\00A0')), 'err 23514');
SELECT pg_temp.expect('role scope shape enforced (core_team cannot be national)',
  pg_temp.exec('service', $$INSERT INTO public.hulc_roles (user_id, role, scope_type) VALUES ('a0000000-0000-4000-8000-00000000000f', 'core_team', 'national')$$), 'err 23514');
SELECT pg_temp.expect('duplicate live grant refused',
  pg_temp.exec('service', $$INSERT INTO public.hulc_roles (user_id, role, scope_type, campus_id) VALUES ('a0000000-0000-4000-8000-000000000006', 'core_team', 'campus', '20000000-0000-4000-8000-000000000001')$$), 'err 23505');

-- ── Assigning owners, cap of 5 ────────────────────────────
SELECT pg_temp.expect('dept member cannot assign (not found)',
  pg_temp.exec(:deptmember, $$SELECT public.hulc_assign_owner('40000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-00000000000f')$$), 'err P0002');
SELECT pg_temp.expect('service role cannot call RPCs without a user',
  pg_temp.exec('service', $$SELECT public.hulc_assign_owner('40000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000006')$$), 'err 42501');
SELECT pg_temp.expect('core1 cannot assign an inbox person to core2',
  pg_temp.exec(:core1, $$SELECT public.hulc_assign_owner('40000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000007')$$), 'err 42501');
SELECT pg_temp.expect('host cannot assign',
  pg_temp.exec(:host, $$SELECT public.hulc_assign_owner('40000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-00000000000a')$$), 'err 42501');
SELECT pg_temp.expect('core team at another campus cannot see to assign',
  pg_temp.exec(:corewits, $$SELECT public.hulc_assign_owner('40000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000009')$$), 'err P0002');
SELECT pg_temp.expect('captain cannot assign to a user with no HULC role (HU002)',
  pg_temp.exec(:campuscap, $$SELECT public.hulc_assign_owner('40000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-00000000000f')$$), 'err HU002');
SELECT pg_temp.expect('captain cannot assign to core team of another campus (HU002)',
  pg_temp.exec(:regioncap, $$SELECT public.hulc_assign_owner('40000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000009')$$), 'err HU002');
SELECT pg_temp.expect('captain cannot give a minor to core team (HU002)',
  pg_temp.exec(:campuscap, $$SELECT public.hulc_assign_owner('40000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000006')$$), 'err HU002');
SELECT pg_temp.expect('captain keeps a minor',
  pg_temp.exec(:campuscap, $$SELECT public.hulc_assign_owner('40000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000005')$$), 'rows=1');
SELECT pg_temp.expect('opted-out person cannot be assigned (HU009)',
  pg_temp.exec(:campuscap, $$SELECT public.hulc_assign_owner('40000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000006')$$), 'err HU009');
SELECT pg_temp.expect('core1 takes an inbox person for themselves',
  pg_temp.exec(:core1, $$SELECT public.hulc_assign_owner('40000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000006')$$), 'rows=1');
SELECT pg_temp.expect('assigning moves new to assigned',
  (SELECT stage || '/' || (owner_assigned_at IS NOT NULL)::text FROM public.hulc_people WHERE id = '40000000-0000-4000-8000-000000000001'), 'assigned/true');
SELECT pg_temp.expect('timeline records the owner change with the actor',
  (SELECT to_value || '/' || actor_user_id FROM public.hulc_timeline WHERE person_id = '40000000-0000-4000-8000-000000000001' AND kind = 'owner_changed' ORDER BY id DESC LIMIT 1),
  'a0000000-0000-4000-8000-000000000006/a0000000-0000-4000-8000-000000000006');
SELECT pg_temp.expect('core2 no longer sees P1 once owned',  pg_temp.people(:core2), 'P7');
SELECT pg_temp.expect('core2 cannot take P1 now (not found)',
  pg_temp.exec(:core2, $$SELECT public.hulc_assign_owner('40000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000007')$$), 'err P0002');

-- Give core2 five active people (service role: paper-list owners).
INSERT INTO public.hulc_people (campus_id, first_name, first_source, owner_user_id)
SELECT '20000000-0000-4000-8000-000000000001', 'Load' || g, 'after_the_night', 'a0000000-0000-4000-8000-000000000007'
FROM generate_series(1, 5) g;
SELECT pg_temp.expect('a sixth for core2 at insert is refused (HU001)',
  pg_temp.exec('service', $$INSERT INTO public.hulc_people (campus_id, first_name, first_source, owner_user_id) VALUES ('20000000-0000-4000-8000-000000000001', 'Load6', 'after_the_night', 'a0000000-0000-4000-8000-000000000007')$$), 'err HU001');
SELECT pg_temp.expect('captain cannot push core2 past the cap (HU001)',
  pg_temp.exec(:campuscap, $$SELECT public.hulc_assign_owner('40000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000007')$$), 'err HU001');
SELECT pg_temp.expect('owner_load shows core2 at cap',
  pg_temp.scalar(:campuscap, $$SELECT active_count || '/' || cap || '/' || at_cap FROM public.hulc_owner_load('20000000-0000-4000-8000-000000000001') WHERE user_id = 'a0000000-0000-4000-8000-000000000007'$$), '5/5/true');
SELECT pg_temp.expect('owner_load: captain has no cap',
  pg_temp.scalar(:campuscap, $$SELECT coalesce(cap::text, 'none') FROM public.hulc_owner_load('20000000-0000-4000-8000-000000000001') WHERE user_id = 'a0000000-0000-4000-8000-000000000005'$$), 'none');
SELECT pg_temp.expect('owner_load: core team + captain has no cap',
  pg_temp.scalar(:campuscap, $$SELECT coalesce(cap::text, 'none') FROM public.hulc_owner_load('20000000-0000-4000-8000-000000000001') WHERE user_id = 'a0000000-0000-4000-8000-000000000008'$$), 'none');
SELECT pg_temp.expect('host cannot read owner_load',
  pg_temp.exec(:host, $$SELECT * FROM public.hulc_owner_load('20000000-0000-4000-8000-000000000001')$$), 'err 42501');
-- An opted-out or rooted person does not count toward the cap.
UPDATE public.hulc_people SET stage = 'rooted' WHERE first_name = 'Load1';
SELECT pg_temp.expect('rooted person frees a slot for core2',
  pg_temp.exec(:campuscap, $$SELECT public.hulc_assign_owner('40000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000007')$$), 'rows=1');
UPDATE public.hulc_people SET owner_user_id = NULL WHERE id = '40000000-0000-4000-8000-000000000007';
-- Captains have no cap: give the core-team-who-is-captain six.
INSERT INTO public.hulc_people (campus_id, first_name, first_source, owner_user_id)
SELECT '20000000-0000-4000-8000-000000000001', 'Cap' || g, 'after_the_night', 'a0000000-0000-4000-8000-000000000008'
FROM generate_series(1, 6) g;
SELECT pg_temp.expect('core team member who is also captain has no cap',
  pg_temp.exec(:campuscap, $$SELECT public.hulc_assign_owner('40000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000008')$$), 'rows=1');
SELECT pg_temp.expect('captain unassigns (back to the inbox)',
  pg_temp.exec(:campuscap, $$SELECT public.hulc_assign_owner('40000000-0000-4000-8000-000000000007', NULL)$$), 'rows=1');
SELECT pg_temp.expect('unassign moves assigned back to new',
  (SELECT stage || '/' || coalesce(owner_assigned_at::text, 'null') FROM public.hulc_people WHERE id = '40000000-0000-4000-8000-000000000007'), 'new/null');

-- ── Stages, contact log, access log ───────────────────────
SELECT pg_temp.expect('core2 cannot move core1''s person',
  pg_temp.exec(:core2, $$SELECT public.hulc_set_stage('40000000-0000-4000-8000-000000000002', 'met_up')$$), 'err P0002');
SELECT pg_temp.expect('core2 cannot move an inbox person (inbox access only)',
  pg_temp.exec(:core2, $$SELECT public.hulc_set_stage('40000000-0000-4000-8000-000000000007', 'contacted')$$), 'err 42501');
SELECT pg_temp.expect('core1 logs WhatsApp on P1',
  pg_temp.exec(:core1, $$SELECT public.hulc_log_contact('40000000-0000-4000-8000-000000000001', 'whatsapp')$$), 'rows=1');
SELECT pg_temp.expect('logging contact moves assigned to contacted',
  (SELECT stage FROM public.hulc_people WHERE id = '40000000-0000-4000-8000-000000000001'), 'contacted');
SELECT pg_temp.expect('core1 moves P1 to met up',
  pg_temp.exec(:core1, $$SELECT public.hulc_set_stage('40000000-0000-4000-8000-000000000001', 'met_up')$$), 'rows=1');
SELECT pg_temp.expect('bad stage refused (23514)',
  pg_temp.exec(:core1, $$SELECT public.hulc_set_stage('40000000-0000-4000-8000-000000000001', 'saved')$$), 'err 23514');
SELECT pg_temp.expect('timeline story for P1',
  (SELECT string_agg(kind || ':' || coalesce(to_value, ''), ' > ' ORDER BY id) FROM public.hulc_timeline
    WHERE person_id = '40000000-0000-4000-8000-000000000001' AND kind <> 'owner_changed'),
  'captured:connect_card > stage_changed:assigned > contact_logged:whatsapp > stage_changed:contacted > stage_changed:met_up');
SELECT pg_temp.expect('captain cannot log contact with an opted-out person (HU009)',
  pg_temp.exec(:campuscap, $$SELECT public.hulc_log_contact('40000000-0000-4000-8000-000000000005', 'whatsapp')$$), 'err HU009');
SELECT pg_temp.expect('core1 sets a next step',
  pg_temp.exec(:core1, $$SELECT public.hulc_set_next_step('40000000-0000-4000-8000-000000000001', 'Small group Wed 18:00', now() + interval '1 day')$$), 'rows=1');
SELECT pg_temp.expect('core1 opts P1 out',
  pg_temp.exec(:core1, $$SELECT public.hulc_set_stage('40000000-0000-4000-8000-000000000001', 'met_up', 'opted_out')$$), 'rows=1');
SELECT pg_temp.expect('opting out stamps opted_out_at',
  (SELECT (opted_out_at IS NOT NULL)::text FROM public.hulc_people WHERE id = '40000000-0000-4000-8000-000000000001'), 'true');
SELECT pg_temp.expect('core1 logs viewing the prayer need',
  pg_temp.exec(:core1, $$SELECT public.hulc_log_access('40000000-0000-4000-8000-000000000001', 'view_private')$$), 'rows=1');
SELECT pg_temp.expect('host cannot log a private view',
  pg_temp.exec(:host, $$SELECT public.hulc_log_access('40000000-0000-4000-8000-000000000001', 'view_private')$$), 'err 42501');
SELECT pg_temp.expect('core1 cannot log an export',
  pg_temp.exec(:core1, $$SELECT public.hulc_log_access(NULL, 'export')$$), 'err 42501');
SELECT pg_temp.expect('timeline is append-only for the service role (update: no grant)',
  pg_temp.exec('service', $$UPDATE public.hulc_timeline SET to_value = 'x'$$), 'err 42501');
SELECT pg_temp.expect('timeline is append-only for the service role (delete: no grant)',
  pg_temp.exec('service', $$DELETE FROM public.hulc_timeline$$), 'err 42501');
SELECT pg_temp.expect('access log is append-only for the service role (update: no grant)',
  pg_temp.exec('service', $$UPDATE public.hulc_access_log SET action = 'export'$$), 'err 42501');
SELECT pg_temp.expect('access log is append-only for the service role (delete: no grant)',
  pg_temp.exec('service', $$DELETE FROM public.hulc_access_log$$), 'err 42501');
SELECT pg_temp.expect('access log is append-only for the service role (truncate: no grant)',
  pg_temp.exec('service', $$TRUNCATE public.hulc_access_log$$), 'err 42501');
SELECT pg_temp.expect('access log: the table owner is stopped by the trigger (update, HU008)',
  pg_temp.exec('postgres', $$UPDATE public.hulc_access_log SET action = 'export'$$), 'err HU008');
SELECT pg_temp.expect('access log: the table owner is stopped by the trigger (delete, HU008)',
  pg_temp.exec('postgres', $$DELETE FROM public.hulc_access_log$$), 'err HU008');
SELECT pg_temp.expect('timeline: the table owner is stopped by the trigger (update, HU008)',
  pg_temp.exec('postgres', $$UPDATE public.hulc_timeline SET to_value = 'x'$$), 'err HU008');
SELECT pg_temp.expect('timeline: the table owner is stopped by the trigger (delete, HU008)',
  pg_temp.exec('postgres', $$DELETE FROM public.hulc_timeline$$), 'err HU008');

-- ── Nights: counters, gaps, close ─────────────────────────
\set n1 '''30000000-0000-4000-8000-000000000001'''
\set n2 '''30000000-0000-4000-8000-000000000002'''
SELECT pg_temp.expect('host sets gave_life = 3',  pg_temp.exec(:host, format('SELECT public.hulc_set_count(%L, %L, 3)', :n1, 'gave_life')), 'rows=1');
SELECT pg_temp.expect('host sets in_room = 23',   pg_temp.exec(:host, format('SELECT public.hulc_set_count(%L, %L, 23)', :n1, 'in_room')), 'rows=1');
SELECT pg_temp.expect('setting again is idempotent', pg_temp.exec(:host, format('SELECT public.hulc_set_count(%L, %L, 3)', :n1, 'gave_life')), 'rows=1');
SELECT pg_temp.expect('core1 cannot run a night',  pg_temp.exec(:core1, format('SELECT public.hulc_set_count(%L, %L, 9)', :n1, 'gave_life')), 'err 42501');
SELECT pg_temp.expect('expired host cannot see the night', pg_temp.exec(:hostexp, format('SELECT public.hulc_set_count(%L, %L, 9)', :n1, 'gave_life')), 'err P0002');
SELECT pg_temp.expect('dept member cannot see the night',  pg_temp.exec(:deptmember, format('SELECT * FROM public.hulc_close_night(%L)', :n1)), 'err P0002');
SELECT pg_temp.expect('negative count refused', pg_temp.exec(:host, format('SELECT public.hulc_set_count(%L, %L, -1)', :n1, 'healed')), 'err 22023');
SELECT pg_temp.expect('gap status: gave_life counted 3, added 1, missing 2',
  pg_temp.scalar(:host, format($q$SELECT counted || '/' || added || '/' || explained || '/' || missing FROM public.hulc_night_gap_status(%L) WHERE kind = 'gave_life'$q$, :n1)), '3/1/0/2');
SELECT pg_temp.expect('core1 can read the gap status (campus core team)',
  pg_temp.scalar(:core1, format($q$SELECT missing FROM public.hulc_night_gap_status(%L) WHERE kind = 'gave_life'$q$, :n1)), '2');
SELECT pg_temp.expect('close refused while a gap is open (HU003)', pg_temp.exec(:host, format('SELECT * FROM public.hulc_close_night(%L)', :n1)), 'err HU003');
SELECT pg_temp.expect('explaining more than missing is refused', pg_temp.exec(:host, format($q$SELECT public.hulc_explain_gap(%L, 'gave_life', 'left_before_details', 3)$q$, :n1)), 'err 22023');
SELECT pg_temp.expect('host explains one: left before details', pg_temp.exec(:host, format($q$SELECT public.hulc_explain_gap(%L, 'gave_life', 'left_before_details')$q$, :n1)), 'rows=1');
SELECT pg_temp.expect('host: one counted by mistake', pg_temp.exec(:host, format($q$SELECT public.hulc_explain_gap(%L, 'gave_life', 'counted_by_mistake')$q$, :n1)), 'rows=1');
SELECT pg_temp.expect('counted by mistake lowers the counter',
  (SELECT value::text FROM public.hulc_night_counts WHERE night_id = '30000000-0000-4000-8000-000000000001' AND kind = 'gave_life'), '2');
SELECT pg_temp.expect('gap status now resolved',
  pg_temp.scalar(:host, format($q$SELECT sum(missing)::text FROM public.hulc_night_gap_status(%L)$q$, :n1)), '0');
SELECT pg_temp.expect('host closes the night',
  pg_temp.scalar(:host, format($q$SELECT people_added || '/' || with_owner || '/' || waiting_for_owner FROM public.hulc_close_night(%L)$q$, :n1)), '2/0/2');
SELECT pg_temp.expect('night is closed, closer stamped',
  (SELECT status || '/' || closed_by FROM public.hulc_nights WHERE id = '30000000-0000-4000-8000-000000000001'), 'closed/a0000000-0000-4000-8000-00000000000a');
SELECT pg_temp.expect('closing again is safe (offline retry)', pg_temp.exec(:host, format('SELECT * FROM public.hulc_close_night(%L)', :n1)), 'rows=1');
SELECT pg_temp.expect('counters locked after close (HU004)', pg_temp.exec(:host, format('SELECT public.hulc_set_count(%L, %L, 4)', :n1, 'gave_life')), 'err HU004');
SELECT pg_temp.expect('gaps locked after close (HU004)', pg_temp.exec(:host, format($q$SELECT public.hulc_explain_gap(%L, 'healed', 'declined_number')$q$, :n1)), 'err HU004');
SELECT pg_temp.expect('FFSA admin can run any night', pg_temp.exec(:admin, format('SELECT public.hulc_set_count(%L, %L, 1)', :n2, 'healed')), 'rows=1');
SELECT pg_temp.expect('region captain closes campus-two night with a gap? refused', pg_temp.exec(:regioncap, format('SELECT * FROM public.hulc_close_night(%L)', :n2)), 'err HU003');
SELECT pg_temp.expect('host of N1 cannot see N2', pg_temp.exec(:host, format('SELECT * FROM public.hulc_night_gap_status(%L)', :n2)), 'err P0002');

-- ── POPIA delete cascades through the append-only timeline ─
SELECT pg_temp.expect('deleting a person removes their story',
  pg_temp.exec('service', $$DELETE FROM public.hulc_people WHERE id = '40000000-0000-4000-8000-000000000003'$$), 'rows=1');
SELECT pg_temp.expect('no orphan timeline rows',
  (SELECT count(*)::text FROM public.hulc_timeline WHERE person_id = '40000000-0000-4000-8000-000000000003'), '0');

-- ══════════════════════════════════════════════════════════
-- Review fixes (must-fix 1–3, N1–N7), capture, bump, D1–D3
-- ══════════════════════════════════════════════════════════
-- Extra users: core3 (clean cap fixture), deactivated host, a member.
INSERT INTO public.users (id, email, is_active) VALUES
  ('a0000000-0000-4000-8000-000000000011', 'core3@test',    true),
  ('a0000000-0000-4000-8000-000000000012', 'member@test',   true),
  ('a0000000-0000-4000-8000-000000000013', 'gone@test',     true);
\set core3  '''a0000000-0000-4000-8000-000000000011'''
\set member '''a0000000-0000-4000-8000-000000000012'''
\set gone   '''a0000000-0000-4000-8000-000000000013'''
\set n5 '''30000000-0000-4000-8000-000000000005'''
\set n6 '''30000000-0000-4000-8000-000000000006'''
\set n7 '''30000000-0000-4000-8000-000000000007'''

INSERT INTO public.hulc_roles (user_id, role, scope_type, campus_id) VALUES
  ('a0000000-0000-4000-8000-000000000011', 'core_team', 'campus', '20000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000012', 'member',    'campus', '20000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000013', 'host',      'campus', '20000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000013', 'core_team', 'campus', '20000000-0000-4000-8000-000000000001');
INSERT INTO public.hulc_nights (id, campus_id, night_type_id, status, closed_at)
SELECT v.id::uuid, '20000000-0000-4000-8000-000000000001', t.id, v.st, CASE WHEN v.st = 'closed' THEN now() END
FROM (VALUES
  ('30000000-0000-4000-8000-000000000005', 'open'),
  ('30000000-0000-4000-8000-000000000006', 'ended'),
  ('30000000-0000-4000-8000-000000000007', 'open')) AS v(id, st)
JOIN public.hulc_night_types t ON t.slug = 'jesus_night';
-- N5 hosted by host; N7 hosted by a plain member, an expired host and (later) a deactivated user.
INSERT INTO public.hulc_night_hosts (night_id, user_id) VALUES
  ('30000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-00000000000a'),
  ('30000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000012'),
  ('30000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-00000000000b'),
  ('30000000-0000-4000-8000-000000000007', 'a0000000-0000-4000-8000-000000000013');
UPDATE public.users SET is_active = false WHERE id = 'a0000000-0000-4000-8000-000000000013';

-- ── Must-fix 1: a host row needs a live HOST grant ───────────
SELECT pg_temp.expect('MF1 member listed as host cannot run the night',
  pg_temp.scalar(:member, format('SELECT public.hulc_can_run_night(%L)::text', :n7)), 'false');
SELECT pg_temp.expect('MF1 member listed as host cannot even see the night',
  pg_temp.scalar(:member, format('SELECT public.hulc_can_see_night(%L)::text', :n7)), 'false');
SELECT pg_temp.expect('MF1 member listed as host cannot set counts (not found)',
  pg_temp.exec(:member, format('SELECT public.hulc_set_count(%L, %L, 3)', :n7, 'gave_life')), 'err P0002');
SELECT pg_temp.expect('MF1 expired host (still listed) cannot run the night',
  pg_temp.scalar(:hostexp, format('SELECT public.hulc_can_run_night(%L)::text', :n7)), 'false');
SELECT pg_temp.expect('MF1 live host can run their night',
  pg_temp.scalar(:host, format('SELECT public.hulc_can_run_night(%L)::text', :n5)), 'true');
SELECT pg_temp.expect('MF1 core team member with no host grant cannot be a host',
  pg_temp.scalar(:core1, format('SELECT public.hulc_caller_hosts_night(%L)::text', :n5)), 'false');

-- ── N6 / N2: member has no reads; deactivated users hold nothing
SELECT pg_temp.expect('N6 member reads no regions',   pg_temp.scalar(:member, 'SELECT count(*)::text FROM public.hulc_regions'), '0');
SELECT pg_temp.expect('N6 member reads no campuses',  pg_temp.scalar(:member, 'SELECT count(*)::text FROM public.hulc_campuses'), '0');
SELECT pg_temp.expect('N6 member reads no night types', pg_temp.scalar(:member, 'SELECT count(*)::text FROM public.hulc_night_types'), '0');
SELECT pg_temp.expect('N6 member reads no consent texts', pg_temp.scalar(:member, 'SELECT count(*)::text FROM public.hulc_consent_texts'), '0');
SELECT pg_temp.expect('N6 member reads no nights',    pg_temp.scalar(:member, 'SELECT count(*)::text FROM public.hulc_nights'), '0');
SELECT pg_temp.expect('N6 member reads no people',    pg_temp.people(:member), '-');
SELECT pg_temp.expect('N6 member still reads their own role row', pg_temp.scalar(:member, 'SELECT count(*)::text FROM public.hulc_roles'), '1');
SELECT pg_temp.expect('N6 hulc_caller_has_role(NULL) is false for a member',
  pg_temp.scalar(:member, 'SELECT public.hulc_caller_has_role(NULL)::text'), 'false');
SELECT pg_temp.expect('N6 core team still reads campuses',  pg_temp.scalar(:core1, 'SELECT (count(*) > 0)::text FROM public.hulc_campuses'), 'true');
SELECT pg_temp.expect('N2 deactivated user holds no role',
  public.hulc_user_role_covers('a0000000-0000-4000-8000-000000000013', '20000000-0000-4000-8000-000000000001', NULL, ARRAY['host', 'core_team'])::text, 'false');
SELECT pg_temp.expect('N2 deactivated host cannot see the night',
  pg_temp.scalar(:gone, format('SELECT public.hulc_can_see_night(%L)::text', :n7)), 'false');
SELECT pg_temp.expect('N2 deactivated core member cannot be made owner (HU002)',
  pg_temp.exec('service', $$UPDATE public.hulc_people SET owner_user_id = 'a0000000-0000-4000-8000-000000000013' WHERE id = '40000000-0000-4000-8000-000000000007'$$), 'err HU002');
SELECT pg_temp.expect('N2 deactivated user is not in owner load',
  pg_temp.scalar(:campuscap, $$SELECT count(*)::text FROM public.hulc_owner_load('20000000-0000-4000-8000-000000000001') WHERE user_id = 'a0000000-0000-4000-8000-000000000013'$$), '0');
SELECT pg_temp.expect('N2 active core member is in owner load',
  pg_temp.scalar(:campuscap, $$SELECT count(*)::text FROM public.hulc_owner_load('20000000-0000-4000-8000-000000000001') WHERE user_id = 'a0000000-0000-4000-8000-000000000006'$$), '1');

-- ── Must-fix 2: set_stage keeps side_state, never leaves opted_out
-- (P2 is owned by core1; side_state starts empty.)
SELECT pg_temp.expect('MF2 set_stage sets a side state',
  pg_temp.scalar(:core1, $$SELECT side_state FROM public.hulc_set_stage('40000000-0000-4000-8000-000000000002', 'contacted', 'not_now')$$), 'not_now');
SELECT pg_temp.expect('MF2 stage-only move keeps side_state (NULL = keep)',
  pg_temp.scalar(:core1, $$SELECT side_state FROM public.hulc_set_stage('40000000-0000-4000-8000-000000000002', 'met_up')$$), 'not_now');
SELECT pg_temp.expect('MF2 stage-only move did move the stage',
  (SELECT stage FROM public.hulc_people WHERE id = '40000000-0000-4000-8000-000000000002'), 'met_up');
SELECT pg_temp.expect('MF2 side_state "clear" clears it',
  coalesce(pg_temp.scalar(:core1, $$SELECT side_state FROM public.hulc_set_stage('40000000-0000-4000-8000-000000000002', 'met_up', 'clear')$$), 'null'), 'null');
SELECT pg_temp.expect('MF2 owner can opt a person out through set_stage',
  pg_temp.scalar(:core1, $$SELECT side_state FROM public.hulc_set_stage('40000000-0000-4000-8000-000000000002', 'met_up', 'opted_out')$$), 'opted_out');
SELECT pg_temp.expect('MF2 opted-out person cannot be moved by the owner (22023)',
  pg_temp.exec(:core1, $$SELECT public.hulc_set_stage('40000000-0000-4000-8000-000000000002', 'connected')$$), 'err 22023');
SELECT pg_temp.expect('MF2 opted-out person cannot be "cleared" by the owner (22023)',
  pg_temp.exec(:core1, $$SELECT public.hulc_set_stage('40000000-0000-4000-8000-000000000002', 'met_up', 'clear')$$), 'err 22023');
SELECT pg_temp.expect('MF2 opted-out person cannot be moved by a captain either (22023)',
  pg_temp.exec(:campuscap, $$SELECT public.hulc_set_stage('40000000-0000-4000-8000-000000000002', 'connected', 'meetup_needed')$$), 'err 22023');
SELECT pg_temp.expect('MF2 FFSA admin cannot use set_stage to reverse it either (22023)',
  pg_temp.exec(:admin, $$SELECT public.hulc_set_stage('40000000-0000-4000-8000-000000000002', 'connected', 'clear')$$), 'err 22023');
SELECT pg_temp.expect('MF2 person is still opted out with the stamp kept',
  (SELECT (side_state = 'opted_out' AND opted_out_at IS NOT NULL)::text FROM public.hulc_people WHERE id = '40000000-0000-4000-8000-000000000002'), 'true');

-- ── D1 (provisional): hulc_reverse_opt_out ──────────────────
-- P2 (owner core1) and P5 (unowned) are opted out; P6 (campus three, other region) too.
UPDATE public.hulc_people SET side_state = 'opted_out' WHERE id = '40000000-0000-4000-8000-000000000006';
SELECT pg_temp.expect('D1 owner cannot reverse an opt-out (42501)',
  pg_temp.exec(:core1, $$SELECT public.hulc_reverse_opt_out('40000000-0000-4000-8000-000000000002', 'asked to come back')$$), 'err 42501');
SELECT pg_temp.expect('D1 core team member with no access to an opted-out person gets not found',
  pg_temp.exec(:core2, $$SELECT public.hulc_reverse_opt_out('40000000-0000-4000-8000-000000000005', 'asked to come back')$$), 'err P0002');
SELECT pg_temp.expect('D1 host cannot reverse (not found)',
  pg_temp.exec(:host, $$SELECT public.hulc_reverse_opt_out('40000000-0000-4000-8000-000000000005', 'asked to come back')$$), 'err P0002');
SELECT pg_temp.expect('D1 dept member cannot reverse (not found)',
  pg_temp.exec(:deptmember, $$SELECT public.hulc_reverse_opt_out('40000000-0000-4000-8000-000000000005', 'asked to come back')$$), 'err P0002');
SELECT pg_temp.expect('D1 captain outside the area cannot reverse (not found)',
  pg_temp.exec(:regioncap, $$SELECT public.hulc_reverse_opt_out('40000000-0000-4000-8000-000000000006', 'asked to come back')$$), 'err P0002');
SELECT pg_temp.expect('D1 anon cannot call it',
  pg_temp.exec('anon', $$SELECT public.hulc_reverse_opt_out('40000000-0000-4000-8000-000000000005', 'x')$$), 'err 42501');
SELECT pg_temp.expect('D1 reason is required (22023)',
  pg_temp.exec(:campuscap, $$SELECT public.hulc_reverse_opt_out('40000000-0000-4000-8000-000000000005', NULL)$$), 'err 22023');
SELECT pg_temp.expect('D1 blank reason refused (22023)',
  pg_temp.exec(:campuscap, $$SELECT public.hulc_reverse_opt_out('40000000-0000-4000-8000-000000000005', '   ')$$), 'err 22023');
SELECT pg_temp.expect('D1 invisible-characters-only reason refused (22023)',
  pg_temp.exec(:campuscap, format($q$SELECT public.hulc_reverse_opt_out('40000000-0000-4000-8000-000000000005', %L)$q$, U&'\00A0\200B ')), 'err 22023');
SELECT pg_temp.expect('D1 captain reverses with a reason',
  pg_temp.scalar(:campuscap, $$SELECT coalesce(side_state, 'cleared') || '/' || (opted_out_at IS NULL)::text FROM public.hulc_reverse_opt_out('40000000-0000-4000-8000-000000000005', 'Asked in person to be followed up')$$), 'cleared/true');
SELECT pg_temp.expect('D1 the reason is on the timeline',
  (SELECT to_value || '/' || actor_user_id::text FROM public.hulc_timeline WHERE person_id = '40000000-0000-4000-8000-000000000005' AND kind = 'opt_out_reversed'),
  'Asked in person to be followed up/a0000000-0000-4000-8000-000000000005');
SELECT pg_temp.expect('D1 reversing twice is refused (22023)',
  pg_temp.exec(:campuscap, $$SELECT public.hulc_reverse_opt_out('40000000-0000-4000-8000-000000000005', 'again')$$), 'err 22023');
SELECT pg_temp.expect('D1 region captain reverses in their region',
  pg_temp.exec(:regioncap, $$SELECT public.hulc_reverse_opt_out('40000000-0000-4000-8000-000000000002', 'Owner agreed after a call')$$), 'rows=1');
SELECT pg_temp.expect('D1 national admin reverses anywhere',
  pg_temp.exec(:national, $$SELECT public.hulc_reverse_opt_out('40000000-0000-4000-8000-000000000006', 'Parent called the office')$$), 'rows=1');
UPDATE public.hulc_people SET side_state = 'opted_out' WHERE id = '40000000-0000-4000-8000-000000000006';
SELECT pg_temp.expect('D1 FFSA admin reverses anywhere',
  pg_temp.exec(:admin, $$SELECT public.hulc_reverse_opt_out('40000000-0000-4000-8000-000000000006', 'Admin follow-up')$$), 'rows=1');
SELECT pg_temp.expect('D1 reversal keeps owner and stage',
  (SELECT owner_user_id::text || '/' || stage FROM public.hulc_people WHERE id = '40000000-0000-4000-8000-000000000002'),
  'a0000000-0000-4000-8000-000000000006/met_up');
SELECT pg_temp.expect('D1 owner can move the person again after a reversal',
  pg_temp.exec(:core1, $$SELECT public.hulc_set_stage('40000000-0000-4000-8000-000000000002', 'connected')$$), 'rows=1');
SELECT pg_temp.expect('D1 function is not open to PUBLIC or anon',
  has_function_privilege('anon', 'public.hulc_reverse_opt_out(uuid, text)', 'EXECUTE')::text, 'false');

-- ── Must-fix 3 + N1: the cap on re-activation ────────────────
-- core3 starts clean. Z1..Z8 are throwaway adults at campus one.
INSERT INTO public.hulc_people (id, campus_id, first_name, first_source)
SELECT ('40000000-0000-4000-8000-0000000001' || lpad(g::text, 2, '0'))::uuid, '20000000-0000-4000-8000-000000000001', 'Z' || g, 'connect_card'
FROM generate_series(1, 8) g;
UPDATE public.hulc_people SET owner_user_id = 'a0000000-0000-4000-8000-000000000011'
 WHERE first_name IN ('Z1', 'Z2', 'Z3', 'Z4', 'Z5');
SELECT pg_temp.expect('MF3 core3 holds five active people',
  (SELECT count(*)::text FROM public.hulc_people WHERE owner_user_id = 'a0000000-0000-4000-8000-000000000011'), '5');
SELECT pg_temp.expect('MF3 sixth person refused (HU001)',
  pg_temp.exec('service', $$UPDATE public.hulc_people SET owner_user_id = 'a0000000-0000-4000-8000-000000000011' WHERE first_name = 'Z6'$$), 'err HU001');
SELECT pg_temp.expect('MF3 owner opts one out, freeing a slot',
  pg_temp.exec(:core3, $$SELECT public.hulc_set_stage(id, 'contacted', 'opted_out') FROM public.hulc_people WHERE first_name = 'Z5'$$), 'rows=1');
SELECT pg_temp.expect('MF3 captain fills the slot',
  pg_temp.exec(:campuscap, $$SELECT public.hulc_assign_owner(id, 'a0000000-0000-4000-8000-000000000011') FROM public.hulc_people WHERE first_name = 'Z6'$$), 'rows=1');
SELECT pg_temp.expect('MF3 D1 reversal for a capped owner at five is refused (HU001)',
  pg_temp.exec(:campuscap, $$SELECT public.hulc_reverse_opt_out(id, 'Wants to come back') FROM public.hulc_people WHERE first_name = 'Z5'$$), 'err HU001');
SELECT pg_temp.expect('MF3 the refused reversal left the opt-out in place',
  (SELECT side_state FROM public.hulc_people WHERE first_name = 'Z5'), 'opted_out');
SELECT pg_temp.expect('MF3 rooting one frees a slot',
  pg_temp.exec(:core3, $$SELECT public.hulc_set_stage(id, 'rooted') FROM public.hulc_people WHERE first_name = 'Z1'$$), 'rows=1');
SELECT pg_temp.expect('MF3 reversal now fits',
  pg_temp.exec(:campuscap, $$SELECT public.hulc_reverse_opt_out(id, 'Wants to come back') FROM public.hulc_people WHERE first_name = 'Z5'$$), 'rows=1');
SELECT pg_temp.expect('MF3 rooted person cannot move back to active at five (HU001)',
  pg_temp.exec(:core3, $$SELECT public.hulc_set_stage(id, 'contacted') FROM public.hulc_people WHERE first_name = 'Z1'$$), 'err HU001');
SELECT pg_temp.expect('MF3 service role cannot re-activate a rooted person at five (HU001)',
  pg_temp.exec('service', $$UPDATE public.hulc_people SET stage = 'connected' WHERE first_name = 'Z1'$$), 'err HU001');
SELECT pg_temp.expect('MF3 not_now parks a person (frees a slot)',
  pg_temp.exec(:core3, $$SELECT public.hulc_set_stage(id, 'contacted', 'not_now') FROM public.hulc_people WHERE first_name = 'Z2'$$), 'rows=1');
SELECT pg_temp.expect('MF3 the freed slot is taken',
  pg_temp.exec('service', $$UPDATE public.hulc_people SET owner_user_id = 'a0000000-0000-4000-8000-000000000011' WHERE first_name = 'Z7'$$), 'rows=1');
SELECT pg_temp.expect('MF3 clearing not_now at five is refused (HU001)',
  pg_temp.exec(:core3, $$SELECT public.hulc_set_stage(id, 'contacted', 'clear') FROM public.hulc_people WHERE first_name = 'Z2'$$), 'err HU001');
SELECT pg_temp.expect('MF3 meetup_needed counts as active (moving not_now to meetup_needed is refused)',
  pg_temp.exec(:core3, $$SELECT public.hulc_set_stage(id, 'contacted', 'meetup_needed') FROM public.hulc_people WHERE first_name = 'Z2'$$), 'err HU001');
SELECT pg_temp.expect('MF3 still exactly five active',
  (SELECT count(*)::text FROM public.hulc_people WHERE owner_user_id = 'a0000000-0000-4000-8000-000000000011' AND stage <> 'rooted' AND opted_out_at IS NULL AND (side_state IS NULL OR side_state = 'meetup_needed')), '5');
SELECT pg_temp.expect('MF3 a captain is not capped (re-activation allowed)',
  pg_temp.exec('service', $$UPDATE public.hulc_people SET owner_user_id = 'a0000000-0000-4000-8000-000000000005' WHERE first_name = 'Z8'$$), 'rows=1');

-- ── N4: becoming a minor ─────────────────────────────────────
SELECT pg_temp.expect('N4 captain-owned adult can become a minor (no data to clear)',
  pg_temp.exec('service', $$UPDATE public.hulc_people SET is_minor = true WHERE first_name = 'Z8'$$), 'rows=1');
SELECT pg_temp.expect('N4 a minor cannot then be handed to a core team member (HU002)',
  pg_temp.exec('service', $$UPDATE public.hulc_people SET owner_user_id = 'a0000000-0000-4000-8000-000000000006' WHERE first_name = 'Z8'$$), 'err HU002');
SELECT pg_temp.expect('N4 refused flip left the adult as is',
  (SELECT is_minor::text || '/' || owner_user_id::text FROM public.hulc_people WHERE first_name = 'Z3'), 'false/a0000000-0000-4000-8000-000000000011');
SELECT pg_temp.expect('N4 flip with a core owner refused (HU002)',
  pg_temp.exec('service', $$UPDATE public.hulc_people SET is_minor = true WHERE first_name = 'Z3'$$), 'err HU002');

-- ── N3: expired-but-unrevoked grant does not block a re-grant ─
SELECT pg_temp.expect('N3 re-granting the same host role after it expired works',
  pg_temp.exec('service', $$INSERT INTO public.hulc_roles (user_id, role, scope_type, campus_id) VALUES ('a0000000-0000-4000-8000-00000000000b', 'host', 'campus', '20000000-0000-4000-8000-000000000001')$$), 'rows=1');
SELECT pg_temp.expect('N3 the expired row was revoked, not deleted (audit kept)',
  (SELECT count(*) FILTER (WHERE revoked_at IS NOT NULL)::text || '/' || count(*)::text FROM public.hulc_roles WHERE user_id = 'a0000000-0000-4000-8000-00000000000b' AND role = 'host'), '1/2');
SELECT pg_temp.expect('N3 a second live duplicate is still refused (23505)',
  pg_temp.exec('service', $$INSERT INTO public.hulc_roles (user_id, role, scope_type, campus_id) VALUES ('a0000000-0000-4000-8000-00000000000b', 'host', 'campus', '20000000-0000-4000-8000-000000000001')$$), 'err 23505');
SELECT pg_temp.expect('N3 the re-granted host now runs N7',
  pg_temp.scalar(:hostexp, format('SELECT public.hulc_can_run_night(%L)::text', :n7)), 'true');

-- ── N5: append-only (service role cannot touch, and can still insert)
SELECT pg_temp.expect('N5 service role can still append to the access log',
  pg_temp.exec('service', $$INSERT INTO public.hulc_access_log (person_id, actor_user_id, action) VALUES ('40000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000003', 'view_person')$$), 'rows=1');
SELECT pg_temp.expect('N5 service role can still read the access log',
  pg_temp.scalar('service', $$SELECT (count(*) >= 2)::text FROM public.hulc_access_log$$), 'true');

-- ── hulc_capture ─────────────────────────────────────────────
CREATE TEMP TABLE caps (label text PRIMARY KEY, person_id uuid, outcome text, owner_user_id uuid, capture_id uuid, contact_id uuid, out_of_scope_match boolean, reconnect_requested boolean);
GRANT ALL ON caps TO PUBLIC;
CREATE FUNCTION pg_temp.cap(label text, payload text, who text DEFAULT 'service')
RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.exec(who, format('INSERT INTO caps SELECT %L, f.* FROM public.hulc_capture(%L::jsonb) f', label, payload));
$$;
CREATE FUNCTION pg_temp.capval(label text, col text)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text;
BEGIN
  EXECUTE format('SELECT %I::text FROM caps WHERE label = %L', col, label) INTO v;
  RETURN v;
END;
$$;
INSERT INTO public.contacts (id, first_name) VALUES
  ('c0000000-0000-4000-8000-000000000002', 'Zola'),
  ('c0000000-0000-4000-8000-000000000003', 'Matched');
INSERT INTO public.hulc_consent_texts (id, version, locale, body, is_active) VALUES
  ('c1000000-0000-4000-8000-000000000001', 1, 'en', 'Fixture consent v1 body', true);

SELECT pg_temp.expect('CAP1 adult card capture creates', pg_temp.cap('c1', format($j$
  {"idempotency_key":"capture-key-0000001","source":"connect_card","night_id":%s,"first_name":"  Zola ","last_name":"Test",
   "whatsapp_e164":"+27710000001","email":"Zola@Test.example","responses":["gave_life","need_prayer","gave_life"],
   "prayer_need":"Fixture prayer three","consent_given":true,"consent_text_id":"c1000000-0000-4000-8000-000000000001",
   "contact_id":"c0000000-0000-4000-8000-000000000002","captured_by":"a0000000-0000-4000-8000-00000000000a","school_name":"Fixture School","year_of_study":2,"unknown_key":"ignored"}
$j$, to_json(:n5::text))), 'rows=1');
SELECT pg_temp.expect('CAP1 outcome created', pg_temp.capval('c1', 'outcome'), 'created');
SELECT pg_temp.expect('CAP1 no owner yet (inbox)', coalesce(pg_temp.capval('c1', 'owner_user_id'), 'none'), 'none');
SELECT pg_temp.expect('CAP1 campus comes from the night, name is trimmed, source and contact kept',
  (SELECT campus_id::text || '/' || inbox_scope || '/' || first_name || '/' || first_source || '/' || contact_id::text || '/' || created_by::text
     FROM public.hulc_people WHERE id = pg_temp.capval('c1', 'person_id')::uuid),
  '20000000-0000-4000-8000-000000000001/campus/Zola/connect_card/c0000000-0000-4000-8000-000000000002/a0000000-0000-4000-8000-00000000000a');
SELECT pg_temp.expect('CAP1 email lower-cased, number stored',
  (SELECT email || '/' || whatsapp_e164 FROM public.hulc_person_contacts WHERE person_id = pg_temp.capval('c1', 'person_id')::uuid), 'zola@test.example/+27710000001');
SELECT pg_temp.expect('CAP1 responses de-duplicated',
  (SELECT string_agg(response, ',' ORDER BY response) FROM public.hulc_person_responses WHERE capture_id = pg_temp.capval('c1', 'capture_id')::uuid), 'gave_life,need_prayer');
SELECT pg_temp.expect('CAP1 prayer need stored private, tied to the capture',
  (SELECT body FROM public.hulc_person_private WHERE capture_id = pg_temp.capval('c1', 'capture_id')::uuid), 'Fixture prayer three');
SELECT pg_temp.expect('CAP1 consent wording copied from the text',
  (SELECT consent_wording FROM public.hulc_captures WHERE id = pg_temp.capval('c1', 'capture_id')::uuid), 'Fixture consent v1 body');
SELECT pg_temp.expect('CAP1 timeline has the capture, actor is the host',
  (SELECT kind || '/' || actor_user_id::text FROM public.hulc_timeline WHERE person_id = pg_temp.capval('c1', 'person_id')::uuid), 'captured/a0000000-0000-4000-8000-00000000000a');
SELECT pg_temp.expect('CAP1 writes nothing to contacts / CRM',
  (SELECT count(*)::text FROM public.contacts), '3');

SELECT pg_temp.expect('CAP2 repeat key is accepted', pg_temp.cap('c2', format($j$
  {"idempotency_key":"capture-key-0000001","source":"connect_card","night_id":%s,"first_name":"Zola","whatsapp_e164":"+27710000001","responses":["healed"]}
$j$, to_json(:n5::text))), 'rows=1');
SELECT pg_temp.expect('CAP2 repeat key returns already_saved', pg_temp.capval('c2', 'outcome'), 'already_saved');
SELECT pg_temp.expect('CAP2 same person and capture back',
  (SELECT (a.person_id = b.person_id AND a.capture_id = b.capture_id)::text FROM caps a, caps b WHERE a.label = 'c1' AND b.label = 'c2'), 'true');
SELECT pg_temp.expect('CAP2 repeat added nothing (one capture, two responses)',
  (SELECT count(*)::text FROM public.hulc_captures WHERE idempotency_key = 'capture-key-0000001')
  || '/' || (SELECT count(*)::text FROM public.hulc_person_responses WHERE person_id = pg_temp.capval('c1', 'person_id')::uuid), '1/2');
SELECT pg_temp.expect('CAP2 repeat key with different content still returns the original',
  pg_temp.capval('c2', 'contact_id'), 'c0000000-0000-4000-8000-000000000002');

SELECT pg_temp.expect('CAP3 same number, new key: matched', pg_temp.cap('c3', format($j$
  {"idempotency_key":"capture-key-0000002","source":"host_added","night_id":%s,"first_name":"Zola Again","whatsapp_e164":"+27710000001","responses":["healed"],"consent_given":false,"contact_id":"c0000000-0000-4000-8000-000000000003"}
$j$, to_json(:n5::text))), 'rows=1');
SELECT pg_temp.expect('CAP3 outcome matched, same person, new capture',
  pg_temp.capval('c3', 'outcome') || '/' || (pg_temp.capval('c3', 'person_id') = pg_temp.capval('c1', 'person_id'))::text || '/' || (pg_temp.capval('c3', 'capture_id') <> pg_temp.capval('c1', 'capture_id'))::text,
  'matched/true/true');
SELECT pg_temp.expect('CAP3 no second person, name unchanged',
  (SELECT count(*)::text FROM public.hulc_people WHERE first_name LIKE 'Zola%') || '/' || (SELECT first_name FROM public.hulc_people WHERE id = pg_temp.capval('c1', 'person_id')::uuid), '1/Zola');
SELECT pg_temp.expect('CAP3 the new response is added to the existing person',
  (SELECT count(*)::text FROM public.hulc_person_responses WHERE person_id = pg_temp.capval('c1', 'person_id')::uuid), '3');
SELECT pg_temp.expect('CAP3 an existing CRM link is not overwritten',
  (SELECT contact_id::text FROM public.hulc_people WHERE id = pg_temp.capval('c1', 'person_id')::uuid), 'c0000000-0000-4000-8000-000000000002');

SELECT pg_temp.expect('CAP4 matching an owned person returns the owner', pg_temp.cap('c4', format($j$
  {"idempotency_key":"capture-key-0000003","source":"connect_card","night_id":%s,"first_name":"Someone","whatsapp_e164":"+27000000002","contact_id":"c0000000-0000-4000-8000-000000000003"}
$j$, to_json(:n5::text))), 'rows=1');
SELECT pg_temp.expect('CAP4 matched P2 and its owner',
  pg_temp.capval('c4', 'outcome') || '/' || pg_temp.capval('c4', 'person_id') || '/' || pg_temp.capval('c4', 'owner_user_id'),
  'matched/40000000-0000-4000-8000-000000000002/a0000000-0000-4000-8000-000000000006');
SELECT pg_temp.expect('CAP4 a missing CRM link is filled in on a matched person',
  (SELECT contact_id::text FROM public.hulc_people WHERE id = '40000000-0000-4000-8000-000000000002'), 'c0000000-0000-4000-8000-000000000003');

SELECT pg_temp.expect('CAP5 shared phone creates a new person', pg_temp.cap('c5', $j$
  {"idempotency_key":"capture-key-0000004","source":"connect_card","campus_id":"20000000-0000-4000-8000-000000000001","first_name":"Sibling","whatsapp_e164":"+27000000002","shared_phone":true}
$j$), 'rows=1');
SELECT pg_temp.expect('CAP5 outcome created (shared)', pg_temp.capval('c5', 'outcome'), 'created');
SELECT pg_temp.expect('CAP5 a later non-shared capture on that number matches the original owner, not the shared copy',
  pg_temp.cap('c5b', $j$ {"idempotency_key":"capture-key-0000005","source":"connect_card","campus_id":"20000000-0000-4000-8000-000000000001","first_name":"X","whatsapp_e164":"+27000000002"} $j$), 'rows=1');
SELECT pg_temp.expect('CAP5 matched P2', pg_temp.capval('c5b', 'person_id'), '40000000-0000-4000-8000-000000000002');

-- merged person: the number follows the chain
INSERT INTO public.hulc_people (id, campus_id, first_name, first_source) VALUES
  ('40000000-0000-4000-8000-000000000201', '20000000-0000-4000-8000-000000000001', 'Keeper', 'connect_card'),
  ('40000000-0000-4000-8000-000000000202', '20000000-0000-4000-8000-000000000001', 'Dupe', 'connect_card');
INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164) VALUES ('40000000-0000-4000-8000-000000000202', '+27710000003');
UPDATE public.hulc_people SET merged_into = '40000000-0000-4000-8000-000000000201' WHERE id = '40000000-0000-4000-8000-000000000202';
SELECT pg_temp.expect('CAP6 number held by a merged person lands on the keeper', pg_temp.cap('c6', $j$
  {"idempotency_key":"capture-key-0000006","source":"after_the_night","campus_id":"20000000-0000-4000-8000-000000000001","first_name":"Dupe","whatsapp_e164":"+27710000003"} $j$), 'rows=1');
SELECT pg_temp.expect('CAP6 matched to keeper', pg_temp.capval('c6', 'outcome') || '/' || pg_temp.capval('c6', 'person_id'), 'matched/40000000-0000-4000-8000-000000000201');

-- Minors (item 4: no consent is allowed)
SELECT pg_temp.expect('CAP7 minor with guardian only, no consent, no consent text', pg_temp.cap('c7', format($j$
  {"idempotency_key":"capture-key-0000007","source":"connect_card","night_id":%s,"first_name":"Kid","is_minor":true,"school_name":"Fixture High",
   "guardian_name":"Guardian of Kid","guardian_whatsapp_e164":"+27710000007","guardian_relationship":"parent","consent_given":false}
$j$, to_json(:n5::text))), 'rows=1');
SELECT pg_temp.expect('CAP7 minor stored with guardian contact only',
  (SELECT p.is_minor::text || '/' || coalesce(pc.whatsapp_e164, 'no-own-number') || '/' || pc.guardian_name || '/' || coalesce(p.contact_id::text, 'no-crm')
     FROM public.hulc_people p JOIN public.hulc_person_contacts pc ON pc.person_id = p.id WHERE p.id = pg_temp.capval('c7', 'person_id')::uuid),
  'true/no-own-number/Guardian of Kid/no-crm');
SELECT pg_temp.expect('CAP7 minor has no responses and no prayer need',
  (SELECT count(*)::text FROM public.hulc_person_responses WHERE person_id = pg_temp.capval('c7', 'person_id')::uuid)
  || '/' || (SELECT count(*)::text FROM public.hulc_person_private WHERE person_id = pg_temp.capval('c7', 'person_id')::uuid), '0/0');
SELECT pg_temp.expect('CAP7 minor with own phone refused (HU005)',
  pg_temp.cap('c7a', '{"idempotency_key":"capture-key-0000101","source":"connect_card","campus_id":"20000000-0000-4000-8000-000000000001","first_name":"Kid2","is_minor":true,"whatsapp_e164":"+27710000008"}'), 'err HU005');
SELECT pg_temp.expect('CAP7 minor with own email refused (HU005)',
  pg_temp.cap('c7b', '{"idempotency_key":"capture-key-0000102","source":"connect_card","campus_id":"20000000-0000-4000-8000-000000000001","first_name":"Kid2","is_minor":true,"email":"k@test.example"}'), 'err HU005');
SELECT pg_temp.expect('CAP7 minor with responses refused (HU005)',
  pg_temp.cap('c7c', '{"idempotency_key":"capture-key-0000103","source":"connect_card","campus_id":"20000000-0000-4000-8000-000000000001","first_name":"Kid2","is_minor":true,"responses":["gave_life"]}'), 'err HU005');
SELECT pg_temp.expect('CAP7 minor with a prayer need refused (HU005)',
  pg_temp.cap('c7d', '{"idempotency_key":"capture-key-0000104","source":"connect_card","campus_id":"20000000-0000-4000-8000-000000000001","first_name":"Kid2","is_minor":true,"prayer_need":"x"}'), 'err HU005');
SELECT pg_temp.expect('CAP7 adult with a guardian refused (HU006)',
  pg_temp.cap('c7e', '{"idempotency_key":"capture-key-0000105","source":"connect_card","campus_id":"20000000-0000-4000-8000-000000000001","first_name":"Adult2","guardian_name":"G"}'), 'err HU006');
SELECT pg_temp.expect('CAP7 minor with a CRM contact refused (23514) and leaves no orphan',
  pg_temp.cap('c7f', '{"idempotency_key":"capture-key-0000008","source":"connect_card","campus_id":"20000000-0000-4000-8000-000000000001","first_name":"KidCrm","is_minor":true,"guardian_name":"G","contact_id":"c0000000-0000-4000-8000-000000000002"}'), 'err 23514');
SELECT pg_temp.expect('CAP7 no KidCrm / Kid2 / Adult2 rows after the refusals',
  (SELECT count(*)::text FROM public.hulc_people WHERE first_name IN ('KidCrm', 'Kid2', 'Adult2')), '0');

-- Rollback of the whole call: no orphans on a late failure
SELECT pg_temp.expect('CAP8 bad response value refused (23514)',
  pg_temp.cap('c8', '{"idempotency_key":"capture-key-0000009","source":"connect_card","campus_id":"20000000-0000-4000-8000-000000000001","first_name":"Orphan","whatsapp_e164":"+27710000050","responses":["bogus"]}'), 'err 23514');
SELECT pg_temp.expect('CAP8 nothing was left behind (people, number, capture)',
  (SELECT count(*)::text FROM public.hulc_people WHERE first_name = 'Orphan')
  || '/' || (SELECT count(*)::text FROM public.hulc_person_contacts WHERE whatsapp_e164 = '+27710000050')
  || '/' || (SELECT count(*)::text FROM public.hulc_captures WHERE idempotency_key = 'capture-key-0000009'), '0/0/0');
SELECT pg_temp.expect('CAP8 consent given without wording or text refused (23514)',
  pg_temp.cap('c8b', '{"idempotency_key":"capture-key-0000106","source":"connect_card","campus_id":"20000000-0000-4000-8000-000000000001","first_name":"Orphan","consent_given":true}'), 'err 23514');
SELECT pg_temp.expect('CAP8 unknown consent text refused (22023)',
  pg_temp.cap('c8c', '{"idempotency_key":"capture-key-0000107","source":"connect_card","campus_id":"20000000-0000-4000-8000-000000000001","first_name":"Orphan","consent_given":true,"consent_text_id":"c1000000-0000-4000-8000-0000000000ff"}'), 'err 22023');
SELECT pg_temp.expect('CAP8 unknown captured_by refused (23503), no orphan',
  pg_temp.cap('c8d', '{"idempotency_key":"capture-key-0000108","source":"connect_card","campus_id":"20000000-0000-4000-8000-000000000001","first_name":"Orphan","captured_by":"a0000000-0000-4000-8000-0000000000ff"}'), 'err 23503');
SELECT pg_temp.expect('CAP8 no Orphan after any of them', (SELECT count(*)::text FROM public.hulc_people WHERE first_name = 'Orphan'), '0');

-- Night rules (item 5)
SELECT pg_temp.expect('CAP9 closed night refuses a connect card (HU004)',
  pg_temp.cap('c9a', format('{"idempotency_key":"capture-key-0000109","source":"connect_card","night_id":%s,"first_name":"Late"}', to_json(:n1::text))), 'err HU004');
SELECT pg_temp.expect('CAP9 closed night refuses a host add (HU004)',
  pg_temp.cap('c9b', format('{"idempotency_key":"capture-key-0000110","source":"host_added","night_id":%s,"first_name":"Late"}', to_json(:n1::text))), 'err HU004');
SELECT pg_temp.expect('CAP9 closed night still takes an after-the-night add',
  pg_temp.cap('c9c', format('{"idempotency_key":"capture-key-0000111","source":"after_the_night","night_id":%s,"first_name":"Late"}', to_json(:n1::text))), 'rows=1');
SELECT pg_temp.expect('CAP9 ended night accepts a connect card',
  pg_temp.cap('c9d', format('{"idempotency_key":"capture-key-0000010","source":"connect_card","night_id":%s,"first_name":"Ended"}', to_json(:n6::text))), 'rows=1');
SELECT pg_temp.expect('CAP9 unknown night refused (22023)',
  pg_temp.cap('c9e', '{"idempotency_key":"capture-key-0000112","source":"connect_card","night_id":"30000000-0000-4000-8000-0000000000ff","first_name":"Ghost"}'), 'err 22023');
SELECT pg_temp.expect('CAP9 campus that is not the night''s campus refused (22023)',
  pg_temp.cap('c9f', format('{"idempotency_key":"capture-key-0000113","source":"connect_card","night_id":%s,"campus_id":"20000000-0000-4000-8000-000000000002","first_name":"Ghost"}', to_json(:n5::text))), 'err 22023');
UPDATE public.hulc_nights SET status = 'closed', closed_at = now() WHERE id = '30000000-0000-4000-8000-000000000006';
SELECT pg_temp.expect('CAP9 repeat key on a night that has since closed still returns already_saved',
  pg_temp.cap('c9g', format('{"idempotency_key":"capture-key-0000010","source":"connect_card","night_id":%s,"first_name":"Ended"}', to_json(:n6::text))), 'rows=1');
SELECT pg_temp.expect('CAP9 already_saved', pg_temp.capval('c9g', 'outcome'), 'already_saved');
SELECT pg_temp.expect('CAP9 a new key on the now-closed night is refused (HU004)',
  pg_temp.cap('c9h', format('{"idempotency_key":"capture-key-0000011","source":"connect_card","night_id":%s,"first_name":"Ended2"}', to_json(:n6::text))), 'err HU004');

-- Bad payloads
SELECT pg_temp.expect('CAP10 null payload refused (22023)', pg_temp.exec('service', 'SELECT * FROM public.hulc_capture(NULL)'), 'err 22023');
SELECT pg_temp.expect('CAP10 array payload refused (22023)', pg_temp.cap('c10a', '[]'), 'err 22023');
SELECT pg_temp.expect('CAP10 missing idempotency_key refused (22023)',
  pg_temp.cap('c10k', '{"source":"after_the_night","first_name":"NoKey"}'), 'err 22023');
SELECT pg_temp.expect('CAP10 missing first_name refused (22023)', pg_temp.cap('c10b', '{"idempotency_key":"capture-key-0000114","source":"connect_card","campus_id":"20000000-0000-4000-8000-000000000001"}'), 'err 22023');
SELECT pg_temp.expect('CAP10 blank first_name refused (22023)', pg_temp.cap('c10c', '{"idempotency_key":"capture-key-0000115","source":"connect_card","campus_id":"20000000-0000-4000-8000-000000000001","first_name":"   "}'), 'err 22023');
SELECT pg_temp.expect('CAP10 unknown source refused (22023)', pg_temp.cap('c10d', '{"idempotency_key":"capture-key-0000116","source":"walk_in","first_name":"A"}'), 'err 22023');
SELECT pg_temp.expect('CAP10 bad uuid refused (22023)', pg_temp.cap('c10e', '{"idempotency_key":"capture-key-0000117","source":"connect_card","night_id":"nope","first_name":"A"}'), 'err 22023');
SELECT pg_temp.expect('CAP10 responses not an array refused (22023)', pg_temp.cap('c10f', '{"idempotency_key":"capture-key-0000118","source":"connect_card","campus_id":"20000000-0000-4000-8000-000000000001","first_name":"A","responses":"gave_life"}'), 'err 22023');
SELECT pg_temp.expect('CAP10 bad E.164 refused (23514)', pg_temp.cap('c10g', '{"idempotency_key":"capture-key-0000119","source":"connect_card","campus_id":"20000000-0000-4000-8000-000000000001","first_name":"A","whatsapp_e164":"0710000000"}'), 'err 23514');
SELECT pg_temp.expect('CAP10 bad idempotency key format refused (22023)', pg_temp.cap('c10h', '{"idempotency_key":"short","source":"connect_card","campus_id":"20000000-0000-4000-8000-000000000001","first_name":"A"}'), 'err 22023');
SELECT pg_temp.expect('CAP10 no campus or region: national inbox (allowed)', pg_temp.cap('c10i', '{"idempotency_key":"capture-key-0000120","source":"after_the_night","first_name":"NoCampus"}'), 'rows=1');
SELECT pg_temp.expect('CAP10 national-inbox person has inbox_scope national',
  (SELECT inbox_scope FROM public.hulc_people WHERE id = pg_temp.capval('c10i', 'person_id')::uuid), 'national');

-- Opted-out match: capture is kept, new answers are not
INSERT INTO public.hulc_people (id, campus_id, first_name, first_source) VALUES
  ('40000000-0000-4000-8000-000000000203', '20000000-0000-4000-8000-000000000001', 'Optout', 'connect_card');
INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164) VALUES ('40000000-0000-4000-8000-000000000203', '+27710000009');
UPDATE public.hulc_people SET side_state = 'opted_out' WHERE id = '40000000-0000-4000-8000-000000000203';
SELECT pg_temp.expect('CAP11 opted-out person is matched', pg_temp.cap('c11', $j$
  {"idempotency_key":"capture-key-0000012","source":"connect_card","campus_id":"20000000-0000-4000-8000-000000000001","first_name":"Optout","whatsapp_e164":"+27710000009","responses":["gave_life"],"prayer_need":"private"} $j$), 'rows=1');
SELECT pg_temp.expect('CAP11 matched, capture row kept, no answers stored',
  pg_temp.capval('c11', 'outcome') || '/' || (SELECT count(*)::text FROM public.hulc_captures WHERE person_id = '40000000-0000-4000-8000-000000000203')
  || '/' || (SELECT count(*)::text FROM public.hulc_person_responses WHERE person_id = '40000000-0000-4000-8000-000000000203')
  || '/' || (SELECT count(*)::text FROM public.hulc_person_private WHERE person_id = '40000000-0000-4000-8000-000000000203'), 'matched/1/0/0');
SELECT pg_temp.expect('CAP11 the person stays opted out',
  (SELECT side_state FROM public.hulc_people WHERE id = '40000000-0000-4000-8000-000000000203'), 'opted_out');

-- Privileges
SELECT pg_temp.expect('CAP12 FFSA admin cannot call hulc_capture (service role only)', pg_temp.cap('c12a', '{"idempotency_key":"capture-key-0000121","source":"connect_card","first_name":"A"}', :admin), 'err 42501');
SELECT pg_temp.expect('CAP12 anon cannot call it', pg_temp.cap('c12b', '{"idempotency_key":"capture-key-0000122","source":"connect_card","first_name":"A"}', 'anon'), 'err 42501');
SELECT pg_temp.expect('CAP12 a host cannot call it', pg_temp.cap('c12c', '{"idempotency_key":"capture-key-0000123","source":"connect_card","first_name":"A"}', :host), 'err 42501');
SELECT pg_temp.expect('CAP12 authenticated has no EXECUTE', has_function_privilege('authenticated', 'public.hulc_capture(jsonb)', 'EXECUTE')::text, 'false');
SELECT pg_temp.expect('CAP12 anon has no EXECUTE', has_function_privilege('anon', 'public.hulc_capture(jsonb)', 'EXECUTE')::text, 'false');
SELECT pg_temp.expect('CAP12 service role has EXECUTE', has_function_privilege('service_role', 'public.hulc_capture(jsonb)', 'EXECUTE')::text, 'true');
SELECT pg_temp.expect('CAP12 SECURITY DEFINER with an empty search_path',
  (SELECT (prosecdef AND proconfig @> ARRAY['search_path=""'])::text FROM pg_proc WHERE oid = 'public.hulc_capture(jsonb)'::regprocedure), 'true');
SELECT pg_temp.expect('CAP12 the service role is held to the closed-night rule too',
  pg_temp.cap('c12d', format('{"idempotency_key":"capture-key-0000124","source":"host_added","night_id":%s,"first_name":"A"}', to_json(:n1::text))), 'err HU004');

-- ── hulc_bump_count ──────────────────────────────────────────
SELECT pg_temp.expect('BUMP1 first bump creates the counter', pg_temp.scalar(:host, format($q$SELECT public.hulc_bump_count(%L, 'gave_life', 1)::text$q$, :n5)), '1');
SELECT pg_temp.expect('BUMP1 second bump adds', pg_temp.scalar(:host, format($q$SELECT public.hulc_bump_count(%L, 'gave_life', 1)::text$q$, :n5)), '2');
SELECT pg_temp.expect('BUMP1 negative step takes away', pg_temp.scalar(:host, format($q$SELECT public.hulc_bump_count(%L, 'gave_life', -1)::text$q$, :n5)), '1');
SELECT pg_temp.expect('BUMP1 floor is zero (never negative)', pg_temp.scalar(:host, format($q$SELECT public.hulc_bump_count(%L, 'gave_life', -5)::text$q$, :n5)), '0');
SELECT pg_temp.expect('BUMP1 floor holds at zero', pg_temp.scalar(:host, format($q$SELECT public.hulc_bump_count(%L, 'gave_life', -1)::text$q$, :n5)), '0');
SELECT pg_temp.expect('BUMP1 a decrement on a counter that does not exist yet lands on zero',
  pg_temp.scalar(:host, format($q$SELECT public.hulc_bump_count(%L, 'healed', -3)::text$q$, :n5)), '0');
SELECT pg_temp.expect('BUMP1 the row is stored with the editor',
  (SELECT value::text || '/' || updated_by::text FROM public.hulc_night_counts WHERE night_id = :n5 AND kind = 'gave_life'), '0/a0000000-0000-4000-8000-00000000000a');
SELECT pg_temp.expect('BUMP2 hulc_set_count is unchanged: absolute set', pg_temp.scalar(:host, format($q$SELECT public.hulc_set_count(%L, 'in_room', 40)::text$q$, :n5)), '40');
SELECT pg_temp.expect('BUMP2 bump after set builds on it', pg_temp.scalar(:host, format($q$SELECT public.hulc_bump_count(%L, 'in_room', 2)::text$q$, :n5)), '42');
SELECT pg_temp.expect('BUMP2 upper bound is the table limit', pg_temp.scalar(:host, format($q$SELECT public.hulc_set_count(%L, 'in_room', 99999)::text$q$, :n5)), '99999');
SELECT pg_temp.expect('BUMP2 never past 100000', pg_temp.scalar(:host, format($q$SELECT public.hulc_bump_count(%L, 'in_room', 500)::text$q$, :n5)), '100000');
SELECT pg_temp.expect('BUMP3 zero step refused (22023)', pg_temp.exec(:host, format($q$SELECT public.hulc_bump_count(%L, 'gave_life', 0)$q$, :n5)), 'err 22023');
SELECT pg_temp.expect('BUMP3 null step refused (22023)', pg_temp.exec(:host, format($q$SELECT public.hulc_bump_count(%L, 'gave_life', NULL)$q$, :n5)), 'err 22023');
SELECT pg_temp.expect('BUMP3 huge step refused (22023)', pg_temp.exec(:host, format($q$SELECT public.hulc_bump_count(%L, 'gave_life', 1001)$q$, :n5)), 'err 22023');
SELECT pg_temp.expect('BUMP3 unknown kind refused (23514)', pg_temp.exec(:host, format($q$SELECT public.hulc_bump_count(%L, 'bogus', 1)$q$, :n5)), 'err 23514');
SELECT pg_temp.expect('BUMP4 core team (not a host) cannot bump (42501)', pg_temp.exec(:core1, format($q$SELECT public.hulc_bump_count(%L, 'gave_life', 1)$q$, :n5)), 'err 42501');
SELECT pg_temp.expect('BUMP4 a member cannot bump (not found)', pg_temp.exec(:member, format($q$SELECT public.hulc_bump_count(%L, 'gave_life', 1)$q$, :n7)), 'err P0002');
SELECT pg_temp.expect('BUMP4 a host of another night cannot bump (not found)', pg_temp.exec(:host, format($q$SELECT public.hulc_bump_count(%L, 'gave_life', 1)$q$, :n2)), 'err P0002');
SELECT pg_temp.expect('BUMP4 captain can bump', pg_temp.exec(:campuscap, format($q$SELECT public.hulc_bump_count(%L, 'gave_life', 1)$q$, :n5)), 'rows=1');
SELECT pg_temp.expect('BUMP4 closed night refuses (HU004)', pg_temp.exec(:host, format($q$SELECT public.hulc_bump_count(%L, 'gave_life', 1)$q$, :n1)), 'err HU004');
SELECT pg_temp.expect('BUMP4 anon cannot call it', pg_temp.exec('anon', format($q$SELECT public.hulc_bump_count(%L, 'gave_life', 1)$q$, :n5)), 'err 42501');
SELECT pg_temp.expect('BUMP4 ended night accepts a bump',
  pg_temp.exec(:admin, format($q$SELECT public.hulc_bump_count(%L, 'gave_life', 1)$q$, '30000000-0000-4000-8000-000000000008')), 'err P0002');

-- ── D2 / D3 (provisional): host-level reads ──────────────────
-- Fixtures at N5: Zola (inbox, from CAP1), "Owned" (owned by core1, captured at N5), and the minor Kid.
SELECT pg_temp.cap('d1', format($j$ {"idempotency_key":"capture-key-0000020","source":"host_added","night_id":%s,"first_name":"Owned","last_name":"Surname","whatsapp_e164":"+27710000020","responses":["recommitted"],"prayer_need":"Owned prayer","captured_by":"a0000000-0000-4000-8000-00000000000a"} $j$, to_json(:n5::text)));
UPDATE public.hulc_people SET owner_user_id = 'a0000000-0000-4000-8000-000000000006', next_step = 'Call after church'
 WHERE id = pg_temp.capval('d1', 'person_id')::uuid;
UPDATE public.hulc_people SET next_step = 'Zola inbox step', residence = 'Fixture residence'
 WHERE id = pg_temp.capval('c1', 'person_id')::uuid;
INSERT INTO public.hulc_people (id, campus_id, first_name, first_source, stage) VALUES
  ('40000000-0000-4000-8000-000000000204', '20000000-0000-4000-8000-000000000001', 'Rooted', 'connect_card', 'rooted');
INSERT INTO public.hulc_captures (person_id, night_id, campus_id, source) VALUES
  ('40000000-0000-4000-8000-000000000204', :n5, '20000000-0000-4000-8000-000000000001', 'connect_card');

SELECT pg_temp.expect('D2 host cannot SELECT hulc_people at all', pg_temp.exec(:host, 'SELECT count(*) FROM public.hulc_people'), 'rows=1');
SELECT pg_temp.expect('D2 host reads zero people rows', pg_temp.scalar(:host, 'SELECT count(*)::text FROM public.hulc_people'), '0');
SELECT pg_temp.expect('D2 host reads zero person_contacts', pg_temp.scalar(:host, 'SELECT count(*)::text FROM public.hulc_person_contacts'), '0');
SELECT pg_temp.expect('D2 host reads zero captures, responses, prayer needs, timeline',
  pg_temp.scalar(:host, 'SELECT (SELECT count(*) FROM public.hulc_captures) || ''/'' || (SELECT count(*) FROM public.hulc_person_responses) || ''/'' || (SELECT count(*) FROM public.hulc_person_private) || ''/'' || (SELECT count(*) FROM public.hulc_timeline)'), '0/0/0/0');
SELECT pg_temp.expect('D2 host cannot read next_step directly',
  pg_temp.scalar(:host, 'SELECT count(next_step)::text FROM public.hulc_people'), '0');
SELECT pg_temp.expect('D2 host list is one row per capture; self-submitted cards are Card guest; host_added shows the typed name',
  pg_temp.scalar(:host, format($q$SELECT string_agg(first_name, ',' ORDER BY first_name) FROM public.hulc_host_night_people(%L)$q$, :n5)), 'Card guest,Card guest,Card guest,Card guest,Owned,Zola Again');
SELECT pg_temp.expect('D2 host list has exactly the host-level columns',
  (SELECT string_agg(a, ',' ORDER BY ord) FROM pg_proc p, unnest(p.proargnames, p.proargmodes) WITH ORDINALITY AS t(a, m, ord)
    WHERE p.oid = 'public.hulc_host_night_people(uuid)'::regprocedure AND m = 't'),
  'person_id,capture_id,first_name,campus_id,night_id,stage,source,captured_at');
SELECT pg_temp.expect('D2 a connect_card minor is listed as Card guest, never the typed name or Guest',
  pg_temp.scalar(:host, format($q$SELECT count(*) FILTER (WHERE first_name = 'Kid') || '/' || count(*) FILTER (WHERE first_name = 'Guest') || '/' || count(*) FILTER (WHERE first_name = 'Card guest') FROM public.hulc_host_night_people(%L)$q$, :n5)), '0/0/4');
SELECT pg_temp.expect('D2 host list leaves out opted-out people who were not captured at this night',
  pg_temp.scalar(:host, format($q$SELECT count(*)::text FROM public.hulc_host_night_people(%L) WHERE first_name = 'Optout'$q$, :n5)), '0');
SELECT pg_temp.expect('D2 every row has null person_id and stage; source is kept',
  pg_temp.scalar(:host, format($q$SELECT coalesce(person_id::text, 'null') || '/' || coalesce(stage, 'null') || '/' || source FROM public.hulc_host_night_people(%L) WHERE first_name = 'Owned'$q$, :n5)), 'null/null/host_added');
SELECT pg_temp.expect('D2 host cannot list a night they do not host (not found)',
  pg_temp.exec(:host, format('SELECT * FROM public.hulc_host_night_people(%L)', :n2)), 'err P0002');
SELECT pg_temp.expect('D2 expired-then-member cannot list (not found)',
  pg_temp.exec(:member, format('SELECT * FROM public.hulc_host_night_people(%L)', :n7)), 'err P0002');
SELECT pg_temp.expect('D2 anon cannot list', pg_temp.exec('anon', format('SELECT * FROM public.hulc_host_night_people(%L)', :n5)), 'err 42501');
SELECT pg_temp.expect('D2 a core member with no host grant cannot list (42501)',
  pg_temp.exec(:core1, format('SELECT * FROM public.hulc_host_night_people(%L)', :n5)), 'err 42501');
SELECT pg_temp.expect('D2 captain lists the night', pg_temp.scalar(:campuscap, format('SELECT count(*)::text FROM public.hulc_host_night_people(%L)', :n5)), '6');
SELECT pg_temp.expect('D2 list length equals the counts RPC (sum of sources)',
  pg_temp.scalar(:host, format($q$SELECT ((SELECT count(*) FROM public.hulc_host_night_people(%1$L)) = (SELECT connect_card + host_added + after_the_night FROM public.hulc_night_capture_counts(%1$L)))::text$q$, :n5)), 'true');
SELECT pg_temp.expect('D2 counts: host sees how many were added and how',
  pg_temp.scalar(:host, format($q$SELECT people_added || '/' || connect_card || '/' || host_added || '/' || after_the_night FROM public.hulc_night_capture_counts(%L)$q$, :n5)),
  (SELECT count(DISTINCT person_id) || '/' || count(*) FILTER (WHERE source = 'connect_card') || '/' || count(*) FILTER (WHERE source = 'host_added') || '/' || count(*) FILTER (WHERE source = 'after_the_night')
     FROM public.hulc_captures WHERE night_id = :n5));
SELECT pg_temp.expect('D2 counts: not found for a stranger', pg_temp.exec(:member, format('SELECT * FROM public.hulc_night_capture_counts(%L)', :n7)), 'err P0002');
SELECT pg_temp.expect('D2 counts and host list are not open to anon or PUBLIC',
  has_function_privilege('anon', 'public.hulc_night_capture_counts(uuid)', 'EXECUTE')::text || has_function_privilege('anon', 'public.hulc_host_night_people(uuid)', 'EXECUTE')::text, 'falsefalse');
SELECT pg_temp.expect('D2 host person access level is host',
  pg_temp.scalar(:host, format($q$SELECT public.hulc_person_access(%L)$q$, pg_temp.capval('c1', 'person_id'))), 'host');
SELECT pg_temp.expect('D2 get-person-for-assign style read returns nothing for a host',
  pg_temp.scalar(:host, format($q$SELECT count(*)::text FROM public.hulc_people WHERE id = %L$q$, pg_temp.capval('c1', 'person_id'))), '0');

-- Core inbox: next_step visible, prayer needs not.
SELECT pg_temp.expect('D2 inbox core member reads next_step of an inbox person',
  pg_temp.scalar(:core2, format($q$SELECT next_step FROM public.hulc_people WHERE id = %L$q$, pg_temp.capval('c1', 'person_id'))), 'Zola inbox step');
SELECT pg_temp.expect('D2 inbox core member reads no prayer needs',
  pg_temp.scalar(:core2, format($q$SELECT count(*)::text FROM public.hulc_person_private WHERE person_id = %L$q$, pg_temp.capval('c1', 'person_id'))), '0');
SELECT pg_temp.expect('D2 inbox core member reads no responses of a person they do not own',
  pg_temp.scalar(:core2, format($q$SELECT count(*)::text FROM public.hulc_person_responses WHERE person_id = %L$q$, pg_temp.capval('c1', 'person_id'))), '3');
SELECT pg_temp.expect('D2 the owner reads their own person with prayer need',
  pg_temp.scalar(:core1, format($q$SELECT count(*)::text FROM public.hulc_person_private WHERE person_id = %L$q$, pg_temp.capval('d1', 'person_id'))), '1');

-- D3: core2 is a core member AND a live host of N5.
INSERT INTO public.hulc_roles (user_id, role, scope_type, campus_id) VALUES
  ('a0000000-0000-4000-8000-000000000007', 'host', 'campus', '20000000-0000-4000-8000-000000000001');
INSERT INTO public.hulc_night_hosts (night_id, user_id) VALUES (:n5, 'a0000000-0000-4000-8000-000000000007');
SELECT pg_temp.expect('D3 core2 (also host) still has inbox access to an inbox person',
  pg_temp.scalar(:core2, format($q$SELECT public.hulc_person_access(%L)$q$, pg_temp.capval('c1', 'person_id'))), 'inbox');
SELECT pg_temp.expect('D3 core2 gets host level only for core1''s person from their night',
  pg_temp.scalar(:core2, format($q$SELECT public.hulc_person_access(%L)$q$, pg_temp.capval('d1', 'person_id'))), 'host');
SELECT pg_temp.expect('D3 core2 cannot SELECT core1''s person row',
  pg_temp.scalar(:core2, format($q$SELECT count(*)::text FROM public.hulc_people WHERE id = %L$q$, pg_temp.capval('d1', 'person_id'))), '0');
SELECT pg_temp.expect('D3 core2 reads none of core1''s person''s prayer, responses, contacts, captures, timeline',
  pg_temp.scalar(:core2, format($q$SELECT (SELECT count(*) FROM public.hulc_person_private WHERE person_id = %1$L) || '/' || (SELECT count(*) FROM public.hulc_person_responses WHERE person_id = %1$L) || '/' || (SELECT count(*) FROM public.hulc_person_contacts WHERE person_id = %1$L) || '/' || (SELECT count(*) FROM public.hulc_captures WHERE person_id = %1$L) || '/' || (SELECT count(*) FROM public.hulc_timeline WHERE person_id = %1$L)$q$, pg_temp.capval('d1', 'person_id'))), '0/0/0/0/0');
SELECT pg_temp.expect('D3 core2 sees core1''s person in the host list of their own night',
  pg_temp.scalar(:core2, format($q$SELECT count(*)::text FROM public.hulc_host_night_people(%L) WHERE first_name = 'Owned'$q$, :n5)), '1');
SELECT pg_temp.expect('D3 core2 gets no host level for core3''s person (not captured at a night core2 hosts)',
  coalesce(pg_temp.scalar(:core2, $q$SELECT public.hulc_person_access(id) FROM public.hulc_people WHERE first_name = 'Z3'$q$), 'none'), 'none');
SELECT pg_temp.expect('D3 core2 cannot move or assign core1''s person (not full access)',
  pg_temp.exec(:core2, format($q$SELECT public.hulc_set_stage(%L, 'contacted')$q$, pg_temp.capval('d1', 'person_id'))), 'err 42501');
SELECT pg_temp.expect('D3 core2 cannot reverse an opt-out as a host (no captain role)',
  pg_temp.exec(:core2, format($q$SELECT public.hulc_reverse_opt_out(%L, 'x')$q$, pg_temp.capval('d1', 'person_id'))), 'err 42501');
SELECT pg_temp.expect('D3 core2 cannot read core1''s next_step',
  pg_temp.scalar(:core2, format($q$SELECT count(next_step)::text FROM public.hulc_people WHERE id = %L$q$, pg_temp.capval('d1', 'person_id'))), '0');
SELECT pg_temp.expect('D3 dropping the host grant takes the host level away at once',
  (SELECT 1 FROM (SELECT pg_temp.exec('service', $$UPDATE public.hulc_roles SET revoked_at = now() WHERE user_id = 'a0000000-0000-4000-8000-000000000007' AND role = 'host'$$)) x)::text, '1');
SELECT pg_temp.expect('D3 core2 then has no access to core1''s person',
  coalesce(pg_temp.scalar(:core2, format($q$SELECT public.hulc_person_access(%L)$q$, pg_temp.capval('d1', 'person_id'))), 'none'), 'none');


-- Build a dblink connstr that reaches THIS postmaster, honouring a
-- non-default port and unix socket (Review nit). Never rely on libpq
-- defaults (PGHOST/PGPORT of a different cluster).
CREATE OR REPLACE FUNCTION pg_temp.dblink_conn()
RETURNS text
LANGUAGE plpgsql
STABLE
AS $c$
DECLARE
  v_port  text := current_setting('port');
  v_socks text := current_setting('unix_socket_directories', true);
  v_sock  text;
  v_addr  inet := inet_server_addr();
BEGIN
  IF v_socks IS NOT NULL AND btrim(v_socks) <> '' AND v_socks IS DISTINCT FROM 'none' THEN
    v_sock := btrim(split_part(v_socks, ',', 1));
    IF v_sock <> '' THEN
      RETURN format('host=%s port=%s dbname=%s user=%s', v_sock, v_port, current_database(), current_user);
    END IF;
  END IF;
  RETURN format('host=%s port=%s dbname=%s user=%s',
                COALESCE(host(v_addr), '127.0.0.1'),
                v_port,
                current_database(),
                current_user);
END;
$c$;

-- ── dblink race: the unique-violation retry path ─────────────
-- A competing session commits the same number between the lookup
-- and the insert. Needs the dblink extension; skipped (and reported)
-- when the server lacks it.
DO $$ BEGIN CREATE EXTENSION IF NOT EXISTS dblink; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'dblink unavailable'; END $$;
SELECT exists (SELECT 1 FROM pg_extension WHERE extname = 'dblink') AS have_dblink \gset
\if :have_dblink
CREATE TABLE public.hulc_test_race_flag (n int);
CREATE FUNCTION public.hulc_test_race_trigger() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  IF NEW.whatsapp_e164 = '+27710000099' AND NOT EXISTS (SELECT 1 FROM public.hulc_test_race_flag) THEN
    PERFORM public.dblink_exec(pg_temp.dblink_conn(), 'INSERT INTO public.hulc_test_race_flag VALUES (1)');
    PERFORM public.dblink_exec(pg_temp.dblink_conn(), $d$
      WITH p AS (INSERT INTO public.hulc_people (campus_id, first_name, first_source)
                 VALUES ('20000000-0000-4000-8000-000000000001', 'Racer', 'connect_card') RETURNING id)
      INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164) SELECT id, '+27710000099' FROM p $d$);
  END IF;
  RETURN NEW;
END $f$;
CREATE TRIGGER hulc_test_race BEFORE INSERT ON public.hulc_person_contacts
  FOR EACH ROW EXECUTE FUNCTION public.hulc_test_race_trigger();
SELECT pg_temp.expect('RACE1 a number committed by someone else mid-call is matched, not an error',
  pg_temp.cap('r1', $j$ {"idempotency_key":"capture-key-0000030","source":"connect_card","campus_id":"20000000-0000-4000-8000-000000000001","first_name":"Loser","whatsapp_e164":"+27710000099","responses":["gave_life"]} $j$), 'rows=1');
SELECT pg_temp.expect('RACE1 outcome matched, to the racer',
  pg_temp.capval('r1', 'outcome') || '/' || (SELECT first_name FROM public.hulc_people WHERE id = pg_temp.capval('r1', 'person_id')::uuid), 'matched/Racer');
SELECT pg_temp.expect('RACE1 no orphan hulc_people row for the losing attempt',
  (SELECT count(*)::text FROM public.hulc_people WHERE first_name = 'Loser')
  || '/' || (SELECT count(*)::text FROM public.hulc_people WHERE first_name = 'Racer'), '0/1');
SELECT pg_temp.expect('RACE1 the capture and its response landed on the racer',
  (SELECT count(*)::text FROM public.hulc_captures WHERE idempotency_key = 'capture-key-0000030' AND person_id = pg_temp.capval('r1', 'person_id')::uuid)
  || '/' || (SELECT count(*)::text FROM public.hulc_person_responses WHERE capture_id = pg_temp.capval('r1', 'capture_id')::uuid), '1/1');
DROP TRIGGER hulc_test_race ON public.hulc_person_contacts;
DROP FUNCTION public.hulc_test_race_trigger();
DROP TABLE public.hulc_test_race_flag;
\else
SELECT pg_temp.expect('RACE1 skipped: dblink not available on this server', 'skipped', 'skipped');
\endif

-- ── D4 out-of-scope match + self_consent_reopen (provisional) ─
INSERT INTO public.users (id, email, is_active) VALUES
  ('a0000000-0000-4000-8000-000000000014', 'core4@test', true);
INSERT INTO public.hulc_roles (user_id, role, scope_type, campus_id) VALUES
  ('a0000000-0000-4000-8000-000000000014', 'core_team', 'campus', '20000000-0000-4000-8000-000000000001');
\set core4 '''a0000000-0000-4000-8000-000000000014'''

INSERT INTO public.hulc_people (id, campus_id, first_name, last_name, first_source, stage)
VALUES ('40000000-0000-4000-8000-000000000301', '20000000-0000-4000-8000-000000000002', 'HomeName', 'Secret', 'connect_card', 'contacted');
INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164, email)
VALUES ('40000000-0000-4000-8000-000000000301', '+27710000301', 'home@test.example');
UPDATE public.hulc_people SET next_step = 'Do not leak this', residence = 'Other campus house'
 WHERE id = '40000000-0000-4000-8000-000000000301';

SELECT pg_temp.expect('D4 out-of-scope match succeeds', pg_temp.cap('d4a', format($j$
  {"idempotency_key":"capture-key-0000040","source":"connect_card","night_id":%s,"first_name":"TypedName",
   "whatsapp_e164":"+27710000301","responses":["gave_life","need_prayer"],"prayer_need":"Held prayer",
   "consent_given":true,"consent_text_id":"c1000000-0000-4000-8000-000000000001",
   "match_other_campus":"no_night"}
$j$, to_json(:n5::text))), 'rows=1');
SELECT pg_temp.expect('D4 outcome matched, no person_id, no owner, flag set',
  pg_temp.capval('d4a', 'outcome') || '/' || coalesce(pg_temp.capval('d4a', 'person_id'), 'null')
  || '/' || coalesce(pg_temp.capval('d4a', 'owner_user_id'), 'null')
  || '/' || pg_temp.capval('d4a', 'out_of_scope_match')
  || '/' || coalesce(pg_temp.capval('d4a', 'contact_id'), 'null'),
  'matched/null/null/true/null');
SELECT pg_temp.expect('D4 capture_id is returned and stays on the night',
  (SELECT (c.night_id = :n5 AND c.person_id IS NULL AND c.matched_person_id = '40000000-0000-4000-8000-000000000301'
           AND c.submitted_first_name = 'TypedName' AND c.campus_id = '20000000-0000-4000-8000-000000000001')::text
     FROM public.hulc_captures c WHERE c.id = pg_temp.capval('d4a', 'capture_id')::uuid), 'true');
SELECT pg_temp.expect('D4 match_other_campus no_night is a no-op (night_id is kept, not moved to the other campus)',
  (SELECT (night_id IS NOT NULL AND campus_id = '20000000-0000-4000-8000-000000000001')::text
     FROM public.hulc_captures WHERE id = pg_temp.capval('d4a', 'capture_id')::uuid), 'true');
SELECT pg_temp.expect('D4 no answers or prayer written onto the person',
  (SELECT count(*)::text FROM public.hulc_person_responses WHERE person_id = '40000000-0000-4000-8000-000000000301')
  || '/' || (SELECT count(*)::text FROM public.hulc_person_private WHERE person_id = '40000000-0000-4000-8000-000000000301'), '0/0');
SELECT pg_temp.expect('D4 answers are held, full-access only',
  (SELECT array_to_string(responses, ',') || '/' || prayer_need FROM public.hulc_held_answers
    WHERE capture_id = pg_temp.capval('d4a', 'capture_id')::uuid), 'gave_life,need_prayer/Held prayer');
SELECT pg_temp.expect('D4 timeline on the matched person references the held capture',
  (SELECT kind || '/' || from_value || '/' || to_value FROM public.hulc_timeline
    WHERE person_id = '40000000-0000-4000-8000-000000000301' AND kind = 'out_of_scope_capture'),
  'out_of_scope_capture/' || pg_temp.capval('d4a', 'capture_id') || '/held_answers');
SELECT pg_temp.expect('D4 host list shows Card guest for a self-submitted card, not the person, with null person_id and stage',
  pg_temp.scalar(:host, format($q$SELECT coalesce(person_id::text, 'null') || '/' || first_name || '/' || coalesce(stage, 'null') || '/' || campus_id::text FROM public.hulc_host_night_people(%L) WHERE capture_id = %L$q$, :n5, pg_temp.capval('d4a', 'capture_id'))),
  'null/Card guest/null/20000000-0000-4000-8000-000000000001');
SELECT pg_temp.expect('D4 host list does not include the matched person real name or home campus',
  pg_temp.scalar(:host, format($q$SELECT count(*)::text FROM public.hulc_host_night_people(%L) WHERE first_name = 'HomeName' OR campus_id = '20000000-0000-4000-8000-000000000002'$q$, :n5)), '0');
SELECT pg_temp.expect('D4 host cannot read held answers',
  pg_temp.scalar(:host, format($q$SELECT count(*)::text FROM public.hulc_held_answers WHERE capture_id = %L$q$, pg_temp.capval('d4a', 'capture_id'))), '0');
SELECT pg_temp.expect('D4 host cannot read the matched person timeline',
  pg_temp.scalar(:host, $q$SELECT count(*)::text FROM public.hulc_timeline WHERE person_id = '40000000-0000-4000-8000-000000000301'$q$), '0');
SELECT pg_temp.expect('D4 campus-one captain (not covering campus two) cannot read held answers',
  pg_temp.scalar(:campuscap, format($q$SELECT count(*)::text FROM public.hulc_held_answers WHERE capture_id = %L$q$, pg_temp.capval('d4a', 'capture_id'))), '0');
SELECT pg_temp.expect('D4 region captain (covers campus two) can read held answers',
  pg_temp.scalar(:regioncap, format($q$SELECT prayer_need FROM public.hulc_held_answers WHERE capture_id = %L$q$, pg_temp.capval('d4a', 'capture_id'))), 'Held prayer');
SELECT pg_temp.expect('D4 region captain can read the out-of-scope timeline row',
  pg_temp.scalar(:regioncap, $q$SELECT count(*)::text FROM public.hulc_timeline WHERE person_id = '40000000-0000-4000-8000-000000000301' AND kind = 'out_of_scope_capture'$q$), '1');
SELECT pg_temp.expect('D4 core inbox at campus one cannot read held answers',
  pg_temp.scalar(:core2, format($q$SELECT count(*)::text FROM public.hulc_held_answers WHERE capture_id = %L$q$, pg_temp.capval('d4a', 'capture_id'))), '0');
SELECT pg_temp.expect('D4 counts include the out-of-scope capture',
  (SELECT (count(*) FILTER (WHERE source = 'connect_card') >= 1)::text FROM public.hulc_captures WHERE night_id = :n5 AND person_id IS NULL), 'true');

SELECT pg_temp.expect('D4 repeat key is already_saved and still redacted', pg_temp.cap('d4b', format($j$
  {"idempotency_key":"capture-key-0000040","source":"connect_card","night_id":%s,"first_name":"TypedName","whatsapp_e164":"+27710000301"}
$j$, to_json(:n5::text))), 'rows=1');
SELECT pg_temp.expect('D4 already_saved keeps null person_id and the flag',
  pg_temp.capval('d4b', 'outcome') || '/' || coalesce(pg_temp.capval('d4b', 'person_id'), 'null')
  || '/' || pg_temp.capval('d4b', 'out_of_scope_match')
  || '/' || (pg_temp.capval('d4b', 'capture_id') = pg_temp.capval('d4a', 'capture_id'))::text,
  'already_saved/null/true/true');

SELECT pg_temp.expect('D4 in-scope match at the person campus returns the person',
  pg_temp.cap('d4c', $j$ {"idempotency_key":"capture-key-0000041","source":"after_the_night","campus_id":"20000000-0000-4000-8000-000000000002","first_name":"HomeName","whatsapp_e164":"+27710000301"} $j$), 'rows=1');
SELECT pg_temp.expect('D4 in-scope flags are false and person_id is returned',
  pg_temp.capval('d4c', 'outcome') || '/' || pg_temp.capval('d4c', 'person_id') || '/' || pg_temp.capval('d4c', 'out_of_scope_match'),
  'matched/40000000-0000-4000-8000-000000000301/false');

SELECT pg_temp.expect('LOOK1 in-scope lookup returns the person',
  pg_temp.scalar('service', $q$SELECT person_id::text || '/' || out_of_scope_match::text FROM public.hulc_lookup_whatsapp('+27710000301', NULL, '20000000-0000-4000-8000-000000000002')$q$),
  '40000000-0000-4000-8000-000000000301/false');
SELECT pg_temp.expect('LOOK1 out-of-scope lookup returns no person_id and no owner',
  pg_temp.scalar('service', format($q$SELECT coalesce(person_id::text, 'null') || '/' || coalesce(owner_user_id::text, 'null') || '/' || coalesce(campus_id::text, 'null') || '/' || out_of_scope_match::text FROM public.hulc_lookup_whatsapp('+27710000301', %L, NULL)$q$, :n5)),
  'null/null/null/true');
SELECT pg_temp.expect('LOOK1 unknown number returns no row',
  pg_temp.exec('service', $q$SELECT * FROM public.hulc_lookup_whatsapp('+27719999999', NULL, '20000000-0000-4000-8000-000000000001')$q$), 'rows=0');
SELECT pg_temp.expect('LOOK1 a host cannot call the lookup',
  pg_temp.exec(:host, $q$SELECT * FROM public.hulc_lookup_whatsapp('+27710000301', NULL, '20000000-0000-4000-8000-000000000001')$q$), 'err 42501');
SELECT pg_temp.expect('LOOK1 anon cannot call the lookup',
  pg_temp.exec('anon', $q$SELECT * FROM public.hulc_lookup_whatsapp('+27710000301')$q$), 'err 42501');
SELECT pg_temp.expect('LOOK1 authenticated has no EXECUTE',
  has_function_privilege('authenticated', 'public.hulc_lookup_whatsapp(text, uuid, uuid)', 'EXECUTE')::text, 'false');

INSERT INTO public.hulc_people (id, campus_id, first_name, first_source)
VALUES ('40000000-0000-4000-8000-000000000302', '20000000-0000-4000-8000-000000000001', 'ReopenMe', 'connect_card');
INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164)
VALUES ('40000000-0000-4000-8000-000000000302', '+27710000302');
UPDATE public.hulc_people SET owner_user_id = 'a0000000-0000-4000-8000-000000000006', side_state = 'opted_out'
 WHERE id = '40000000-0000-4000-8000-000000000302';

-- A consented connect card must NOT reopen (self_consent_reopen is a no-op).
SELECT pg_temp.expect('REC1 consented connect card on an opted-out person is accepted',
  pg_temp.cap('rec1', format($j$
    {"idempotency_key":"capture-key-0000042","source":"connect_card","night_id":%s,"first_name":"ReopenMe",
     "whatsapp_e164":"+27710000302","responses":["recommitted"],"prayer_need":"Back again",
     "consent_given":true,"consent_text_id":"c1000000-0000-4000-8000-000000000001","self_consent_reopen":true}
  $j$, to_json(:n5::text))), 'rows=1');
SELECT pg_temp.expect('REC1 flags: in scope, reconnect requested, person_id returned',
  pg_temp.capval('rec1', 'outcome') || '/' || pg_temp.capval('rec1', 'person_id')
  || '/' || pg_temp.capval('rec1', 'out_of_scope_match') || '/' || pg_temp.capval('rec1', 'reconnect_requested')
  || '/' || pg_temp.capval('rec1', 'owner_user_id'),
  'matched/40000000-0000-4000-8000-000000000302/false/true/a0000000-0000-4000-8000-000000000006');
SELECT pg_temp.expect('REC1 person stays opted out with the same owner (self_consent_reopen is a no-op)',
  (SELECT (side_state = 'opted_out' AND opted_out_at IS NOT NULL AND owner_user_id = 'a0000000-0000-4000-8000-000000000006')::text
     FROM public.hulc_people WHERE id = '40000000-0000-4000-8000-000000000302'), 'true');
SELECT pg_temp.expect('REC1 answers are held, not written onto the person',
  (SELECT count(*)::text FROM public.hulc_held_answers WHERE capture_id = pg_temp.capval('rec1', 'capture_id')::uuid AND prayer_need = 'Back again')
  || '/' || (SELECT count(*)::text FROM public.hulc_person_responses WHERE person_id = '40000000-0000-4000-8000-000000000302')
  || '/' || (SELECT count(*)::text FROM public.hulc_person_private WHERE person_id = '40000000-0000-4000-8000-000000000302'),
  '1/0/0');
SELECT pg_temp.expect('REC1 a reconnect request row was filed, still open',
  (SELECT (resolved_at IS NULL AND person_id = '40000000-0000-4000-8000-000000000302')::text
     FROM public.hulc_reconnect_requests WHERE capture_id = pg_temp.capval('rec1', 'capture_id')::uuid), 'true');
SELECT pg_temp.expect('REC1 timeline records wants to reconnect with the capture id',
  (SELECT from_value || '/' || to_value FROM public.hulc_timeline
    WHERE person_id = '40000000-0000-4000-8000-000000000302' AND kind = 'reconnect_requested'
    ORDER BY created_at DESC LIMIT 1),
  pg_temp.capval('rec1', 'capture_id') || '/wants to reconnect');
SELECT pg_temp.expect('REC1 host cannot see the reconnect request',
  pg_temp.scalar(:host, format($q$SELECT count(*)::text FROM public.hulc_reconnect_requests WHERE capture_id = %L$q$, pg_temp.capval('rec1', 'capture_id'))), '0');
SELECT pg_temp.expect('REC1 the core-team owner cannot see the reconnect request',
  pg_temp.scalar(:core1, format($q$SELECT count(*)::text FROM public.hulc_reconnect_requests WHERE capture_id = %L$q$, pg_temp.capval('rec1', 'capture_id'))), '0');
SELECT pg_temp.expect('REC1 the campus captain can see the reconnect request',
  pg_temp.scalar(:campuscap, format($q$SELECT (resolved_at IS NULL)::text FROM public.hulc_reconnect_requests WHERE capture_id = %L$q$, pg_temp.capval('rec1', 'capture_id'))), 'true');
SELECT pg_temp.expect('REC1 a repeat key returns reconnect_requested and does not reopen',
  pg_temp.cap('rec1b', format($j$
    {"idempotency_key":"capture-key-0000042","source":"connect_card","night_id":%s,"first_name":"ReopenMe",
     "whatsapp_e164":"+27710000302","consent_given":true,"consent_text_id":"c1000000-0000-4000-8000-000000000001","self_consent_reopen":true}
  $j$, to_json(:n5::text))), 'rows=1');
SELECT pg_temp.expect('REC1 already_saved keeps the flag and the opt-out',
  pg_temp.capval('rec1b', 'outcome') || '/' || pg_temp.capval('rec1b', 'reconnect_requested')
  || '/' || (SELECT side_state FROM public.hulc_people WHERE id = '40000000-0000-4000-8000-000000000302'),
  'already_saved/true/opted_out');

-- Without consent, no reconnect request; answers are still held (MF-B).
SELECT pg_temp.expect('REC1b no consent does not file a reconnect request',
  pg_temp.cap('rec1c', format($j$
    {"idempotency_key":"capture-key-0000043","source":"connect_card","night_id":%s,"first_name":"ReopenMe",
     "whatsapp_e164":"+27710000302","responses":["healed"],"consent_given":false}
  $j$, to_json(:n5::text))), 'rows=1');
SELECT pg_temp.expect('REC1b no consent: still opted out, answers held, no request, flag false',
  pg_temp.capval('rec1c', 'reconnect_requested')
  || '/' || (SELECT side_state FROM public.hulc_people WHERE id = '40000000-0000-4000-8000-000000000302')
  || '/' || (SELECT count(*)::text FROM public.hulc_held_answers WHERE capture_id = pg_temp.capval('rec1c', 'capture_id')::uuid)
  || '/' || (SELECT count(*)::text FROM public.hulc_reconnect_requests WHERE capture_id = pg_temp.capval('rec1c', 'capture_id')::uuid)
  || '/' || (SELECT count(*)::text FROM public.hulc_person_responses WHERE person_id = '40000000-0000-4000-8000-000000000302' AND response = 'healed'),
  'false/opted_out/1/0/0');

-- Out of scope: same reconnect rule, no details to the host.
UPDATE public.hulc_people SET side_state = 'opted_out' WHERE id = '40000000-0000-4000-8000-000000000301';
SELECT pg_temp.expect('REC2 out-of-scope consented card files a reconnect with no person details returned',
  pg_temp.cap('rec2', format($j$
    {"idempotency_key":"capture-key-0000044","source":"connect_card","night_id":%s,"first_name":"TypedAgain",
     "whatsapp_e164":"+27710000301","responses":["healed"],"prayer_need":"Should be held",
     "consent_given":true,"consent_text_id":"c1000000-0000-4000-8000-000000000001","self_consent_reopen":true}
  $j$, to_json(:n5::text))), 'rows=1');
SELECT pg_temp.expect('REC2 flags: out of scope, reconnect requested, no person_id, still opted out',
  pg_temp.capval('rec2', 'out_of_scope_match') || '/' || pg_temp.capval('rec2', 'reconnect_requested')
  || '/' || coalesce(pg_temp.capval('rec2', 'person_id'), 'null')
  || '/' || (SELECT side_state FROM public.hulc_people WHERE id = '40000000-0000-4000-8000-000000000301'),
  'true/true/null/opted_out');
SELECT pg_temp.expect('REC2 answers held, not on the person, reconnect row and timeline exist, no opt_out_reversed',
  (SELECT count(*)::text FROM public.hulc_held_answers WHERE capture_id = pg_temp.capval('rec2', 'capture_id')::uuid AND prayer_need = 'Should be held')
  || '/' || (SELECT count(*)::text FROM public.hulc_person_responses WHERE person_id = '40000000-0000-4000-8000-000000000301' AND response = 'healed')
  || '/' || (SELECT count(*)::text FROM public.hulc_reconnect_requests WHERE capture_id = pg_temp.capval('rec2', 'capture_id')::uuid AND resolved_at IS NULL)
  || '/' || (SELECT count(*)::text FROM public.hulc_timeline WHERE person_id = '40000000-0000-4000-8000-000000000301' AND kind = 'reconnect_requested')
  || '/' || (SELECT count(*)::text FROM public.hulc_timeline WHERE person_id = '40000000-0000-4000-8000-000000000301' AND kind = 'opt_out_reversed'),
  '1/0/1/1/0');
SELECT pg_temp.expect('REC2 host cannot see the out-of-scope reconnect request',
  pg_temp.scalar(:host, format($q$SELECT count(*)::text FROM public.hulc_reconnect_requests WHERE capture_id = %L$q$, pg_temp.capval('rec2', 'capture_id'))), '0');
SELECT pg_temp.expect('REC2 campus-one captain cannot see a campus-two reconnect request',
  pg_temp.scalar(:campuscap, format($q$SELECT count(*)::text FROM public.hulc_reconnect_requests WHERE capture_id = %L$q$, pg_temp.capval('rec2', 'capture_id'))), '0');
SELECT pg_temp.expect('REC2 region captain can see the out-of-scope reconnect request (no extra details on the flag)',
  pg_temp.scalar(:regioncap, format($q$SELECT count(*)::text FROM public.hulc_reconnect_requests WHERE capture_id = %L$q$, pg_temp.capval('rec2', 'capture_id'))), '1');
SELECT pg_temp.expect('REC2 host list still shows only the typed name',
  pg_temp.scalar(:host, format($q$SELECT coalesce(person_id::text, 'null') || '/' || first_name FROM public.hulc_host_night_people(%L) WHERE capture_id = %L$q$, :n5, pg_temp.capval('rec2', 'capture_id'))),
  'null/Card guest');

-- Only hulc_reverse_opt_out clears the opt-out, and it resolves the request.
SELECT pg_temp.expect('REC3 service role still cannot call hulc_reverse_opt_out',
  pg_temp.exec('service', $q$SELECT public.hulc_reverse_opt_out('40000000-0000-4000-8000-000000000302', 'should not work')$q$), 'err 42501');
SELECT pg_temp.expect('REC3 the owner cannot reverse the opt-out',
  pg_temp.exec(:core1, $q$SELECT public.hulc_reverse_opt_out('40000000-0000-4000-8000-000000000302', 'I am the owner')$q$), 'err 42501');
SELECT pg_temp.expect('REC3 campus captain reverses with a reason and the request is resolved',
  pg_temp.exec(:campuscap, $q$SELECT public.hulc_reverse_opt_out('40000000-0000-4000-8000-000000000302', 'Called and confirmed')$q$), 'rows=1');
SELECT pg_temp.expect('REC3 person is no longer opted out, request resolved by the captain',
  (SELECT (opted_out_at IS NULL AND side_state IS NULL)::text FROM public.hulc_people WHERE id = '40000000-0000-4000-8000-000000000302')
  || '/' || (SELECT (resolved_at IS NOT NULL AND resolved_by = 'a0000000-0000-4000-8000-000000000005')::text
               FROM public.hulc_reconnect_requests WHERE capture_id = pg_temp.capval('rec1', 'capture_id')::uuid),
  'true/true');
SELECT pg_temp.expect('REC3 a second open request on the same person would also resolve — none left open',
  (SELECT count(*)::text FROM public.hulc_reconnect_requests
    WHERE person_id = '40000000-0000-4000-8000-000000000302' AND resolved_at IS NULL), '0');
SELECT pg_temp.expect('REC3 same-campus reverse attaches the in-scope held answers',
  (SELECT count(*)::text FROM public.hulc_person_responses
    WHERE person_id = '40000000-0000-4000-8000-000000000302' AND response = 'recommitted')
  || '/' || (SELECT count(*)::text FROM public.hulc_held_answers
              WHERE capture_id = pg_temp.capval('rec1', 'capture_id')::uuid AND applied_at IS NOT NULL),
  '1/1');

-- Region captain resolves the out-of-scope person's request.
SELECT pg_temp.expect('REC3 region captain resolves the out-of-scope reconnect',
  pg_temp.exec(:regioncap, $q$SELECT public.hulc_reverse_opt_out('40000000-0000-4000-8000-000000000301', 'Confirmed at their campus')$q$), 'rows=1');
SELECT pg_temp.expect('REC3 out-of-scope request is resolved, person no longer opted out',
  (SELECT side_state IS NULL FROM public.hulc_people WHERE id = '40000000-0000-4000-8000-000000000301')::text
  || '/' || (SELECT (resolved_at IS NOT NULL)::text FROM public.hulc_reconnect_requests WHERE capture_id = pg_temp.capval('rec2', 'capture_id')::uuid),
  'true/true');
SELECT pg_temp.expect('REC3 out-of-scope held answers stay held after reverse',
  (SELECT (applied_at IS NULL)::text FROM public.hulc_held_answers WHERE capture_id = pg_temp.capval('rec2', 'capture_id')::uuid)
  || '/' || (SELECT count(*)::text FROM public.hulc_person_responses
              WHERE person_id = '40000000-0000-4000-8000-000000000301' AND response = 'healed'),
  'true/0');


DO $$ BEGIN CREATE EXTENSION IF NOT EXISTS dblink; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'dblink unavailable'; END $$;
SELECT exists (SELECT 1 FROM pg_extension WHERE extname = 'dblink') AS have_dblink_d4 \gset
\if :have_dblink_d4
CREATE TABLE public.hulc_test_race_flag_d4 (n int);
CREATE FUNCTION public.hulc_test_race_trigger_d4() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  IF NEW.whatsapp_e164 = '+27710000399' AND NOT EXISTS (SELECT 1 FROM public.hulc_test_race_flag_d4) THEN
    PERFORM public.dblink_exec(pg_temp.dblink_conn(), 'INSERT INTO public.hulc_test_race_flag_d4 VALUES (1)');
    PERFORM public.dblink_exec(pg_temp.dblink_conn(), $d$
      WITH p AS (INSERT INTO public.hulc_people (campus_id, first_name, first_source)
                 VALUES ('20000000-0000-4000-8000-000000000002', 'OtherCampRacer', 'connect_card') RETURNING id)
      INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164) SELECT id, '+27710000399' FROM p $d$);
  END IF;
  RETURN NEW;
END $f$;
CREATE TRIGGER hulc_test_race_d4 BEFORE INSERT ON public.hulc_person_contacts
  FOR EACH ROW EXECUTE FUNCTION public.hulc_test_race_trigger_d4();
SELECT pg_temp.expect('D4RACE mid-call other-campus number is redacted, not attached',
  pg_temp.cap('d4r', format($j$ {"idempotency_key":"capture-key-0000046","source":"connect_card","night_id":%s,"first_name":"TypedRacer","whatsapp_e164":"+27710000399","responses":["gave_life"]} $j$, to_json(:n5::text))), 'rows=1');
SELECT pg_temp.expect('D4RACE outcome matched, person_id null, out_of_scope',
  pg_temp.capval('d4r', 'outcome') || '/' || coalesce(pg_temp.capval('d4r', 'person_id'), 'null') || '/' || pg_temp.capval('d4r', 'out_of_scope_match'),
  'matched/null/true');
SELECT pg_temp.expect('D4RACE capture stayed on the night with the typed name',
  (SELECT (c.night_id = :n5 AND c.person_id IS NULL AND c.submitted_first_name = 'TypedRacer'
           AND p.first_name = 'OtherCampRacer')::text
     FROM public.hulc_captures c JOIN public.hulc_people p ON p.id = c.matched_person_id
    WHERE c.id = pg_temp.capval('d4r', 'capture_id')::uuid), 'true');
SELECT pg_temp.expect('D4RACE no answers on the racer, held instead, no orphan TypedRacer person',
  (SELECT count(*)::text FROM public.hulc_person_responses r JOIN public.hulc_people p ON p.id = r.person_id WHERE p.first_name = 'OtherCampRacer')
  || '/' || (SELECT count(*)::text FROM public.hulc_held_answers WHERE capture_id = pg_temp.capval('d4r', 'capture_id')::uuid)
  || '/' || (SELECT count(*)::text FROM public.hulc_people WHERE first_name = 'TypedRacer'),
  '0/1/0');
DROP TRIGGER hulc_test_race_d4 ON public.hulc_person_contacts;
DROP FUNCTION public.hulc_test_race_trigger_d4();
DROP TABLE public.hulc_test_race_flag_d4;
\else
SELECT pg_temp.expect('D4RACE skipped: dblink not available on this server', 'skipped', 'skipped');
\endif



-- ── Review nits + host-attested consent (provisional, pending Jack) ──

-- NIT1: cap lock no longer bumps the core_team grant's updated_at.
INSERT INTO public.users (id, email, is_active) VALUES
  ('a0000000-0000-4000-8000-000000000021', 'lockcore@test', true);
INSERT INTO public.hulc_roles (user_id, role, scope_type, campus_id)
  VALUES ('a0000000-0000-4000-8000-000000000021', 'core_team', 'campus', '20000000-0000-4000-8000-000000000001');
INSERT INTO public.hulc_people (id, campus_id, first_name, first_source)
  VALUES ('40000000-0000-4000-8000-000000000401', '20000000-0000-4000-8000-000000000001', 'LockCap', 'connect_card');
SELECT updated_at AS lock_grant_at FROM public.hulc_roles
 WHERE user_id = 'a0000000-0000-4000-8000-000000000021' AND role = 'core_team' \gset
SELECT pg_sleep(0.05);
SELECT pg_temp.expect('NIT1 assign a person to a core member succeeds',
  pg_temp.exec(:campuscap, $$SELECT public.hulc_assign_owner('40000000-0000-4000-8000-000000000401', 'a0000000-0000-4000-8000-000000000021')$$), 'rows=1');
SELECT pg_temp.expect('NIT1 cap lock does not bump the core_team grant updated_at',
  (SELECT (updated_at = :'lock_grant_at'::timestamptz)::text FROM public.hulc_roles
    WHERE user_id = 'a0000000-0000-4000-8000-000000000021' AND role = 'core_team'), 'true');

-- NIT4: newly typed last name / email stay on the capture, not the person.
INSERT INTO public.hulc_people (id, campus_id, first_name, last_name, first_source)
  VALUES ('40000000-0000-4000-8000-000000000402', '20000000-0000-4000-8000-000000000001', 'KeptName', 'OldSurname', 'connect_card');
INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164, email)
  VALUES ('40000000-0000-4000-8000-000000000402', '+27710000401', 'old@test.example');
SELECT pg_temp.expect('NIT4 in-scope match accepts a new last name and email',
  pg_temp.cap('n4a', $j$ {"idempotency_key":"capture-key-0000201","source":"connect_card","night_id":"30000000-0000-4000-8000-000000000005","first_name":"TypedNew","last_name":"NewSurname","email":"new@test.example","whatsapp_e164":"+27710000401"} $j$), 'rows=1');
SELECT pg_temp.expect('NIT4 person last name and email are unchanged',
  (SELECT last_name || '/' || pc.email FROM public.hulc_people p
     JOIN public.hulc_person_contacts pc ON pc.person_id = p.id
    WHERE p.id = '40000000-0000-4000-8000-000000000402'),
  'OldSurname/old@test.example');
SELECT pg_temp.expect('NIT4 typed last name and email landed on the capture',
  (SELECT submitted_last_name || '/' || submitted_email FROM public.hulc_captures
    WHERE id = pg_temp.capval('n4a', 'capture_id')::uuid),
  'NewSurname/new@test.example');

INSERT INTO public.hulc_people (id, campus_id, first_name, last_name, first_source)
  VALUES ('40000000-0000-4000-8000-000000000403', '20000000-0000-4000-8000-000000000002', 'OtherKept', 'HomeSurname', 'connect_card');
INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164, email)
  VALUES ('40000000-0000-4000-8000-000000000403', '+27710000402', 'home@test.example');
SELECT pg_temp.expect('NIT4 out-of-scope match also keeps typed values on the capture',
  pg_temp.cap('n4b', $j$ {"idempotency_key":"capture-key-0000202","source":"connect_card","night_id":"30000000-0000-4000-8000-000000000005","first_name":"TypedOO","last_name":"NightSurname","email":"night@test.example","whatsapp_e164":"+27710000402"} $j$), 'rows=1');
SELECT pg_temp.expect('NIT4 out-of-scope person is unchanged, capture holds the typed values',
  (SELECT p.last_name || '/' || pc.email FROM public.hulc_people p
     JOIN public.hulc_person_contacts pc ON pc.person_id = p.id
    WHERE p.id = '40000000-0000-4000-8000-000000000403')
  || '/' || (SELECT submitted_last_name || '/' || submitted_email FROM public.hulc_captures
              WHERE id = pg_temp.capval('n4b', 'capture_id')::uuid),
  'HomeSurname/home@test.example/NightSurname/night@test.example');

-- NIT5: merge walk errors instead of stopping silently at 5.
INSERT INTO public.hulc_people (id, campus_id, first_name, first_source) VALUES
  ('40000000-0000-4000-8000-000000000410', '20000000-0000-4000-8000-000000000001', 'M0', 'connect_card'),
  ('40000000-0000-4000-8000-000000000411', '20000000-0000-4000-8000-000000000001', 'M1', 'connect_card'),
  ('40000000-0000-4000-8000-000000000412', '20000000-0000-4000-8000-000000000001', 'M2', 'connect_card'),
  ('40000000-0000-4000-8000-000000000413', '20000000-0000-4000-8000-000000000001', 'M3', 'connect_card'),
  ('40000000-0000-4000-8000-000000000414', '20000000-0000-4000-8000-000000000001', 'M4', 'connect_card'),
  ('40000000-0000-4000-8000-000000000415', '20000000-0000-4000-8000-000000000001', 'M5', 'connect_card'),
  ('40000000-0000-4000-8000-000000000416', '20000000-0000-4000-8000-000000000001', 'M6', 'connect_card');
UPDATE public.hulc_people SET merged_into = '40000000-0000-4000-8000-000000000411' WHERE id = '40000000-0000-4000-8000-000000000410';
UPDATE public.hulc_people SET merged_into = '40000000-0000-4000-8000-000000000412' WHERE id = '40000000-0000-4000-8000-000000000411';
UPDATE public.hulc_people SET merged_into = '40000000-0000-4000-8000-000000000413' WHERE id = '40000000-0000-4000-8000-000000000412';
UPDATE public.hulc_people SET merged_into = '40000000-0000-4000-8000-000000000414' WHERE id = '40000000-0000-4000-8000-000000000413';
UPDATE public.hulc_people SET merged_into = '40000000-0000-4000-8000-000000000415' WHERE id = '40000000-0000-4000-8000-000000000414';
UPDATE public.hulc_people SET merged_into = '40000000-0000-4000-8000-000000000416' WHERE id = '40000000-0000-4000-8000-000000000415';
INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164)
  VALUES ('40000000-0000-4000-8000-000000000410', '+27710000410');
SELECT pg_temp.expect('NIT5 a 6-hop merge chain is refused (22023)',
  pg_temp.cap('n5a', $j$ {"idempotency_key":"capture-key-0000203","source":"connect_card","campus_id":"20000000-0000-4000-8000-000000000001","first_name":"Walker","whatsapp_e164":"+27710000410"} $j$), 'err 22023');
SELECT pg_temp.expect('NIT5 too-long error names the chain',
  (SELECT got FROM checks WHERE label = 'NIT5 a 6-hop merge chain is refused (22023)'), 'err 22023');
-- tighten: exec detail
SELECT pg_temp.expect('NIT5 follow_merged raises merge_chain_too_long',
  pg_temp.exec('service', $$SELECT public.hulc_follow_merged('40000000-0000-4000-8000-000000000410')$$), 'err 22023');

INSERT INTO public.hulc_people (id, campus_id, first_name, first_source) VALUES
  ('40000000-0000-4000-8000-000000000420', '20000000-0000-4000-8000-000000000001', 'LoopA', 'connect_card'),
  ('40000000-0000-4000-8000-000000000421', '20000000-0000-4000-8000-000000000001', 'LoopB', 'connect_card');
UPDATE public.hulc_people SET merged_into = '40000000-0000-4000-8000-000000000421' WHERE id = '40000000-0000-4000-8000-000000000420';
UPDATE public.hulc_people SET merged_into = '40000000-0000-4000-8000-000000000420' WHERE id = '40000000-0000-4000-8000-000000000421';
INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164)
  VALUES ('40000000-0000-4000-8000-000000000420', '+27710000420');
SELECT pg_temp.expect('NIT5 a merge loop is refused (22023)',
  pg_temp.cap('n5b', $j$ {"idempotency_key":"capture-key-0000204","source":"connect_card","campus_id":"20000000-0000-4000-8000-000000000001","first_name":"Looper","whatsapp_e164":"+27710000420"} $j$), 'err 22023');
SELECT pg_temp.expect('NIT5 follow_merged raises merge_chain_loop',
  pg_temp.exec('service', $$SELECT public.hulc_follow_merged('40000000-0000-4000-8000-000000000420')$$), 'err 22023');

-- A 5-hop chain that ends on a live person is accepted.
INSERT INTO public.hulc_people (id, campus_id, first_name, first_source) VALUES
  ('40000000-0000-4000-8000-000000000430', '20000000-0000-4000-8000-000000000001', 'S0', 'connect_card'),
  ('40000000-0000-4000-8000-000000000431', '20000000-0000-4000-8000-000000000001', 'S1', 'connect_card'),
  ('40000000-0000-4000-8000-000000000432', '20000000-0000-4000-8000-000000000001', 'S2', 'connect_card'),
  ('40000000-0000-4000-8000-000000000433', '20000000-0000-4000-8000-000000000001', 'S3', 'connect_card'),
  ('40000000-0000-4000-8000-000000000434', '20000000-0000-4000-8000-000000000001', 'S4', 'connect_card'),
  ('40000000-0000-4000-8000-000000000435', '20000000-0000-4000-8000-000000000001', 'S5', 'connect_card');
UPDATE public.hulc_people SET merged_into = '40000000-0000-4000-8000-000000000431' WHERE id = '40000000-0000-4000-8000-000000000430';
UPDATE public.hulc_people SET merged_into = '40000000-0000-4000-8000-000000000432' WHERE id = '40000000-0000-4000-8000-000000000431';
UPDATE public.hulc_people SET merged_into = '40000000-0000-4000-8000-000000000433' WHERE id = '40000000-0000-4000-8000-000000000432';
UPDATE public.hulc_people SET merged_into = '40000000-0000-4000-8000-000000000434' WHERE id = '40000000-0000-4000-8000-000000000433';
UPDATE public.hulc_people SET merged_into = '40000000-0000-4000-8000-000000000435' WHERE id = '40000000-0000-4000-8000-000000000434';
INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164)
  VALUES ('40000000-0000-4000-8000-000000000430', '+27710000430');
SELECT pg_temp.expect('NIT5 a 5-hop chain that ends on a live person is matched',
  pg_temp.cap('n5c', $j$ {"idempotency_key":"capture-key-0000205","source":"connect_card","campus_id":"20000000-0000-4000-8000-000000000001","first_name":"ShortWalk","whatsapp_e164":"+27710000430"} $j$), 'rows=1');
SELECT pg_temp.expect('NIT5 5-hop match landed on the live person',
  pg_temp.capval('n5c', 'person_id'), '40000000-0000-4000-8000-000000000435');

-- ATT: host-attested consent (provisional). after_the_night is not allowed.
SELECT pg_temp.expect('ATT1 host_added with live host attestation succeeds',
  pg_temp.cap('att1', format($j$ {"idempotency_key":"capture-key-0000210","source":"host_added","night_id":%s,"first_name":"Attested","whatsapp_e164":"+27710000440","responses":["gave_life"],"consent_attested_by_host":true,"attested_by":"a0000000-0000-4000-8000-00000000000a","captured_by":"a0000000-0000-4000-8000-00000000000a"} $j$, to_json(:n5::text))), 'rows=1');
SELECT pg_temp.expect('ATT1 consent_given stays false; attestation is stored; answers are written',
  (SELECT consent_given::text || '/' || consent_attested_by_host::text || '/' || attested_by::text
     FROM public.hulc_captures WHERE id = pg_temp.capval('att1', 'capture_id')::uuid)
  || '/' || (SELECT count(*)::text FROM public.hulc_person_responses
              WHERE capture_id = pg_temp.capval('att1', 'capture_id')::uuid),
  'false/true/a0000000-0000-4000-8000-00000000000a/1');

SELECT pg_temp.expect('ATT2 a campus captain may attest without being listed as a host',
  pg_temp.cap('att2', format($j$ {"idempotency_key":"capture-key-0000211","source":"host_added","night_id":%s,"first_name":"CapAttest","whatsapp_e164":"+27710000441","consent_attested_by_host":true,"attested_by":"a0000000-0000-4000-8000-000000000005","captured_by":"a0000000-0000-4000-8000-000000000005"} $j$, to_json(:n5::text))), 'rows=1');
SELECT pg_temp.expect('ATT2 captain attestation leaves consent_given false',
  (SELECT consent_given::text FROM public.hulc_captures WHERE id = pg_temp.capval('att2', 'capture_id')::uuid), 'false');

SELECT pg_temp.expect('ATT3 after_the_night attestation is refused (22023)',
  pg_temp.cap('att3', format($j$ {"idempotency_key":"capture-key-0000212","source":"after_the_night","night_id":%s,"first_name":"LateAttest","consent_attested_by_host":true,"attested_by":"a0000000-0000-4000-8000-00000000000a","captured_by":"a0000000-0000-4000-8000-00000000000a"} $j$, to_json(:n5::text))), 'err 22023');
SELECT pg_temp.expect('ATT3 connect_card attestation is refused (22023)',
  pg_temp.cap('att3b', format($j$ {"idempotency_key":"capture-key-0000213","source":"connect_card","night_id":%s,"first_name":"CardAttest","consent_attested_by_host":true,"attested_by":"a0000000-0000-4000-8000-00000000000a","captured_by":"a0000000-0000-4000-8000-00000000000a"} $j$, to_json(:n5::text))), 'err 22023');
SELECT pg_temp.expect('ATT3 attested true without attested_by is refused (22023)',
  pg_temp.cap('att3c', format($j$ {"idempotency_key":"capture-key-0000214","source":"host_added","night_id":%s,"first_name":"NoWho","consent_attested_by_host":true,"captured_by":"a0000000-0000-4000-8000-00000000000a"} $j$, to_json(:n5::text))), 'err 22023');
SELECT pg_temp.expect('ATT3 attested_by without the flag is refused (22023)',
  pg_temp.cap('att3d', format($j$ {"idempotency_key":"capture-key-0000215","source":"host_added","night_id":%s,"first_name":"NoFlag","attested_by":"a0000000-0000-4000-8000-00000000000a","captured_by":"a0000000-0000-4000-8000-00000000000a"} $j$, to_json(:n5::text))), 'err 22023');
SELECT pg_temp.expect('ATT3 attested_by who is not the caller or captured_by is refused (22023)',
  pg_temp.cap('att3e', format($j$ {"idempotency_key":"capture-key-0000216","source":"host_added","night_id":%s,"first_name":"WrongWho","consent_attested_by_host":true,"attested_by":"a0000000-0000-4000-8000-000000000006","captured_by":"a0000000-0000-4000-8000-00000000000a"} $j$, to_json(:n5::text))), 'err 22023');
SELECT pg_temp.expect('ATT3 a core member who is not a host or captain is 42501',
  pg_temp.cap('att3f', format($j$ {"idempotency_key":"capture-key-0000217","source":"host_added","night_id":%s,"first_name":"CoreAttest","consent_attested_by_host":true,"attested_by":"a0000000-0000-4000-8000-000000000006","captured_by":"a0000000-0000-4000-8000-000000000006"} $j$, to_json(:n5::text))), 'err 42501');

-- Attestation never counts as consent_given: opted-out + host attest
-- does not file a reconnect request (reconnect still needs a consented connect_card).
INSERT INTO public.hulc_people (id, campus_id, first_name, first_source, side_state)
  VALUES ('40000000-0000-4000-8000-000000000440', '20000000-0000-4000-8000-000000000001', 'OptAttest', 'connect_card', 'opted_out');
INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164)
  VALUES ('40000000-0000-4000-8000-000000000440', '+27710000450');
SELECT pg_temp.expect('ATT4 opted-out match with host attestation stays opted out',
  pg_temp.cap('att4', format($j$ {"idempotency_key":"capture-key-0000218","source":"host_added","night_id":%s,"first_name":"OptAttest","whatsapp_e164":"+27710000450","responses":["healed"],"consent_attested_by_host":true,"attested_by":"a0000000-0000-4000-8000-00000000000a","captured_by":"a0000000-0000-4000-8000-00000000000a"} $j$, to_json(:n5::text))), 'rows=1');
SELECT pg_temp.expect('ATT4 no reconnect, consent_given false, answers not written onto the person',
  pg_temp.capval('att4', 'reconnect_requested')
  || '/' || (SELECT consent_given::text || '/' || consent_attested_by_host::text FROM public.hulc_captures
              WHERE id = pg_temp.capval('att4', 'capture_id')::uuid)
  || '/' || (SELECT count(*)::text FROM public.hulc_reconnect_requests
              WHERE person_id = '40000000-0000-4000-8000-000000000440')
  || '/' || (SELECT count(*)::text FROM public.hulc_person_responses
              WHERE person_id = '40000000-0000-4000-8000-000000000440')
  || '/' || (SELECT (side_state = 'opted_out')::text FROM public.hulc_people
              WHERE id = '40000000-0000-4000-8000-000000000440'),
  'false/false/true/0/0/true');

SELECT pg_temp.expect('ATT4 attestation does not bypass minor rules (HU005)',
  pg_temp.cap('att4b', format($j$ {"idempotency_key":"capture-key-0000219","source":"host_added","night_id":%s,"first_name":"KidAttest","is_minor":true,"whatsapp_e164":"+27710000451","consent_attested_by_host":true,"attested_by":"a0000000-0000-4000-8000-00000000000a","captured_by":"a0000000-0000-4000-8000-00000000000a"} $j$, to_json(:n5::text))), 'err HU005');

SELECT pg_temp.expect('ATT5 CHECK refuses attestation on a connect_card row',
  pg_temp.exec('service', $$INSERT INTO public.hulc_captures (person_id, source, idempotency_key, consent_attested_by_host, attested_by)
    VALUES ('40000000-0000-4000-8000-000000000402', 'connect_card', 'capture-key-0000220', true, 'a0000000-0000-4000-8000-00000000000a')$$), 'err 23514');


-- ── Confirm reconnect, attach held capture, close_night people_added,
--    and national/FFSA attestation (provisional, pending Jack) ──

-- ATT6: national admin and FFSA admin may attest host_added without
-- being a live host or captain. attested_by is the acting user
-- (captured_by, since the service role is the SQL caller).
SELECT pg_temp.expect('ATT6 a national admin may attest host_added',
  pg_temp.cap('att6n', format($j$ {"idempotency_key":"capture-key-0000301","source":"host_added","night_id":%s,"first_name":"NatAttest","whatsapp_e164":"+27710000510","consent_attested_by_host":true,"attested_by":"a0000000-0000-4000-8000-000000000003","captured_by":"a0000000-0000-4000-8000-000000000003"} $j$, to_json(:n5::text))), 'rows=1');
SELECT pg_temp.expect('ATT6 national attestation stored, consent_given stays false',
  (SELECT consent_given::text || '/' || consent_attested_by_host::text || '/' || attested_by::text
     FROM public.hulc_captures WHERE id = pg_temp.capval('att6n', 'capture_id')::uuid),
  'false/true/a0000000-0000-4000-8000-000000000003');
SELECT pg_temp.expect('ATT6 an FFSA admin may attest host_added',
  pg_temp.cap('att6a', format($j$ {"idempotency_key":"capture-key-0000302","source":"host_added","night_id":%s,"first_name":"AdmAttest","whatsapp_e164":"+27710000511","consent_attested_by_host":true,"attested_by":"a0000000-0000-4000-8000-000000000001","captured_by":"a0000000-0000-4000-8000-000000000001"} $j$, to_json(:n5::text))), 'rows=1');
SELECT pg_temp.expect('ATT6 a super_admin may attest host_added',
  pg_temp.cap('att6s', format($j$ {"idempotency_key":"capture-key-0000303","source":"host_added","night_id":%s,"first_name":"SupAttest","whatsapp_e164":"+27710000512","consent_attested_by_host":true,"attested_by":"a0000000-0000-4000-8000-000000000002","captured_by":"a0000000-0000-4000-8000-000000000002"} $j$, to_json(:n5::text))), 'rows=1');
SELECT pg_temp.expect('ATT6 a scoped admin is still 42501',
  pg_temp.cap('att6x', format($j$ {"idempotency_key":"capture-key-0000304","source":"host_added","night_id":%s,"first_name":"ScpAttest","consent_attested_by_host":true,"attested_by":"a0000000-0000-4000-8000-000000000010","captured_by":"a0000000-0000-4000-8000-000000000010"} $j$, to_json(:n5::text))), 'err 42501');

-- CNF1: confirm by request id attaches answers and clears the opt-out.
INSERT INTO public.hulc_people (id, campus_id, first_name, first_source, side_state, owner_user_id)
  VALUES ('40000000-0000-4000-8000-000000000501', '20000000-0000-4000-8000-000000000001', 'ConfirmMe', 'connect_card', 'opted_out', 'a0000000-0000-4000-8000-000000000006');
INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164)
  VALUES ('40000000-0000-4000-8000-000000000501', '+27710000501');
SELECT pg_temp.expect('CNF1 consented card files a reconnect request',
  pg_temp.cap('cnf1', format($j$ {"idempotency_key":"capture-key-0000310","source":"connect_card","night_id":%s,"first_name":"ConfirmMe","whatsapp_e164":"+27710000501","responses":["healed"],"prayer_need":"Held prayer","consent_given":true,"consent_text_id":"c1000000-0000-4000-8000-000000000001"} $j$, to_json(:n5::text))), 'rows=1');
SELECT id AS cnf1_req FROM public.hulc_reconnect_requests
 WHERE capture_id = pg_temp.capval('cnf1', 'capture_id')::uuid \gset
SELECT pg_temp.expect('CNF1 service role cannot confirm (needs a user session)',
  pg_temp.exec('service', format('SELECT public.hulc_confirm_reconnect(%L, %L)', :'cnf1_req', 'yes')), 'err 42501');
SELECT pg_temp.expect('CNF1 the core-team owner cannot confirm',
  pg_temp.exec(:core1, format('SELECT public.hulc_confirm_reconnect(%L, %L)', :'cnf1_req', 'yes')), 'err P0002');
SELECT pg_temp.expect('CNF1 a blank reason is refused',
  pg_temp.exec(:campuscap, format('SELECT public.hulc_confirm_reconnect(%L, %L)', :'cnf1_req', '   ')), 'err 22023');
SELECT pg_temp.expect('CNF1 the campus captain confirms the request',
  pg_temp.exec(:campuscap, format('SELECT public.hulc_confirm_reconnect(%L, %L)', :'cnf1_req', 'They asked to come back')), 'rows=1');
SELECT pg_temp.expect('CNF1 person is no longer opted out; answers and prayer are on the person',
  (SELECT (side_state IS NULL)::text FROM public.hulc_people WHERE id = '40000000-0000-4000-8000-000000000501')
  || '/' || (SELECT count(*)::text FROM public.hulc_person_responses
              WHERE person_id = '40000000-0000-4000-8000-000000000501' AND response = 'healed')
  || '/' || (SELECT body FROM public.hulc_person_private
              WHERE person_id = '40000000-0000-4000-8000-000000000501' AND capture_id = pg_temp.capval('cnf1', 'capture_id')::uuid)
  || '/' || (SELECT (applied_at IS NOT NULL)::text FROM public.hulc_held_answers
              WHERE capture_id = pg_temp.capval('cnf1', 'capture_id')::uuid)
  || '/' || (SELECT (resolved_at IS NOT NULL)::text FROM public.hulc_reconnect_requests WHERE id = :'cnf1_req'::uuid),
  'true/1/Held prayer/true/true');
SELECT pg_temp.expect('CNF1 timeline has opt_out_reversed and reconnect_confirmed with the reason',
  (SELECT string_agg(kind || ':' || to_value, ',' ORDER BY id)
     FROM public.hulc_timeline
    WHERE person_id = '40000000-0000-4000-8000-000000000501'
      AND kind IN ('opt_out_reversed', 'reconnect_confirmed')),
  'opt_out_reversed:They asked to come back,reconnect_confirmed:They asked to come back');
SELECT pg_temp.expect('CNF1 confirming a resolved request is refused',
  pg_temp.exec(:campuscap, format('SELECT public.hulc_confirm_reconnect(%L, %L)', :'cnf1_req', 'again')), 'err 22023');

-- CNF2: out-of-scope reconnect; confirm attaches without revealing the
-- person on the capture (hosts still see only the typed name).
INSERT INTO public.hulc_people (id, campus_id, first_name, first_source, side_state)
  VALUES ('40000000-0000-4000-8000-000000000502', '20000000-0000-4000-8000-000000000002', 'ConfirmOO', 'connect_card', 'opted_out');
INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164)
  VALUES ('40000000-0000-4000-8000-000000000502', '+27710000502');
SELECT pg_temp.expect('CNF2 out-of-scope consented card files a reconnect',
  pg_temp.cap('cnf2', format($j$ {"idempotency_key":"capture-key-0000311","source":"connect_card","night_id":%s,"first_name":"TypedCNF","whatsapp_e164":"+27710000502","responses":["gave_life"],"prayer_need":"OO prayer","consent_given":true,"consent_text_id":"c1000000-0000-4000-8000-000000000001"} $j$, to_json(:n5::text))), 'rows=1');
SELECT id AS cnf2_req FROM public.hulc_reconnect_requests
 WHERE capture_id = pg_temp.capval('cnf2', 'capture_id')::uuid \gset
SELECT pg_temp.expect('CNF2 campus-one captain cannot confirm a campus-two request',
  pg_temp.exec(:campuscap, format('SELECT public.hulc_confirm_reconnect(%L, %L)', :'cnf2_req', 'yes')), 'err P0002');
SELECT pg_temp.expect('CNF2 the region captain confirms the out-of-scope request',
  pg_temp.exec(:regioncap, format('SELECT public.hulc_confirm_reconnect(%L, %L)', :'cnf2_req', 'Card from another campus')), 'rows=1');
SELECT pg_temp.expect('CNF2 answers landed on the person; capture stays redacted; host sees Card guest',
  (SELECT (side_state IS NULL)::text FROM public.hulc_people WHERE id = '40000000-0000-4000-8000-000000000502')
  || '/' || (SELECT count(*)::text FROM public.hulc_person_responses
              WHERE person_id = '40000000-0000-4000-8000-000000000502' AND response = 'gave_life')
  || '/' || (SELECT (person_id IS NULL AND submitted_first_name = 'TypedCNF')::text
               FROM public.hulc_captures WHERE id = pg_temp.capval('cnf2', 'capture_id')::uuid)
  || '/' || pg_temp.scalar(:host, format($q$SELECT first_name FROM public.hulc_host_night_people(%L) WHERE capture_id = %L$q$, :n5, pg_temp.capval('cnf2', 'capture_id'))),
  'true/1/true/Card guest');

-- CNF3: clearing the opt-out still raises HU001 when the owner is at cap.
INSERT INTO public.users (id, email, is_active) VALUES
  ('a0000000-0000-4000-8000-000000000031', 'cnfcap@test', true);
INSERT INTO public.hulc_roles (user_id, role, scope_type, campus_id)
  VALUES ('a0000000-0000-4000-8000-000000000031', 'core_team', 'campus', '20000000-0000-4000-8000-000000000001');
INSERT INTO public.hulc_people (id, campus_id, first_name, first_source, owner_user_id)
SELECT ('40000000-0000-4000-8000-00000000051' || g)::uuid,
       '20000000-0000-4000-8000-000000000001', 'CapFill' || g, 'connect_card',
       'a0000000-0000-4000-8000-000000000031'
  FROM generate_series(1, 5) g;
INSERT INTO public.hulc_people (id, campus_id, first_name, first_source, side_state, owner_user_id)
  VALUES ('40000000-0000-4000-8000-000000000516', '20000000-0000-4000-8000-000000000001', 'CapOpt', 'connect_card', 'opted_out', 'a0000000-0000-4000-8000-000000000031');
INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164)
  VALUES ('40000000-0000-4000-8000-000000000516', '+27710000516');
SELECT pg_temp.expect('CNF3 consented card on a capped owner''s opted-out person',
  pg_temp.cap('cnf3', format($j$ {"idempotency_key":"capture-key-0000312","source":"connect_card","night_id":%s,"first_name":"CapOpt","whatsapp_e164":"+27710000516","responses":["healed"],"consent_given":true,"consent_text_id":"c1000000-0000-4000-8000-000000000001"} $j$, to_json(:n5::text))), 'rows=1');
SELECT id AS cnf3_req FROM public.hulc_reconnect_requests
 WHERE capture_id = pg_temp.capval('cnf3', 'capture_id')::uuid \gset
SELECT pg_temp.expect('CNF3 confirm raises HU001 and leaves the person opted out, request open, answers held',
  pg_temp.exec(:campuscap, format('SELECT public.hulc_confirm_reconnect(%L, %L)', :'cnf3_req', 'try')), 'err HU001');
SELECT pg_temp.expect('CNF3 cap refusal was all-or-nothing',
  (SELECT (side_state = 'opted_out')::text FROM public.hulc_people WHERE id = '40000000-0000-4000-8000-000000000516')
  || '/' || (SELECT (resolved_at IS NULL)::text FROM public.hulc_reconnect_requests WHERE id = :'cnf3_req'::uuid)
  || '/' || (SELECT (applied_at IS NULL)::text FROM public.hulc_held_answers
              WHERE capture_id = pg_temp.capval('cnf3', 'capture_id')::uuid)
  || '/' || (SELECT count(*)::text FROM public.hulc_person_responses
              WHERE person_id = '40000000-0000-4000-8000-000000000516'),
  'true/true/true/0');

-- CNF4: attach held answers from an out-of-scope capture that is not a reconnect.
INSERT INTO public.hulc_people (id, campus_id, first_name, first_source)
  VALUES ('40000000-0000-4000-8000-000000000520', '20000000-0000-4000-8000-000000000002', 'AttachMe', 'connect_card');
INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164)
  VALUES ('40000000-0000-4000-8000-000000000520', '+27710000520');
SELECT pg_temp.expect('CNF4 out-of-scope card holds answers without a reconnect',
  pg_temp.cap('cnf4', format($j$ {"idempotency_key":"capture-key-0000313","source":"connect_card","night_id":%s,"first_name":"TypedAtt","whatsapp_e164":"+27710000520","responses":["recommitted"],"prayer_need":"Attach prayer"} $j$, to_json(:n5::text))), 'rows=1');
INSERT INTO public.hulc_people (id, campus_id, first_name, first_source, side_state)
  VALUES ('40000000-0000-4000-8000-000000000521', '20000000-0000-4000-8000-000000000002', 'AttachRec', 'connect_card', 'opted_out');
INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164)
  VALUES ('40000000-0000-4000-8000-000000000521', '+27710000521');
SELECT pg_temp.expect('CNF4 consented out-of-scope card files a reconnect (for the attach refusal)',
  pg_temp.cap('cnf4r', format($j$ {"idempotency_key":"capture-key-0000314","source":"connect_card","night_id":%s,"first_name":"TypedRec","whatsapp_e164":"+27710000521","responses":["healed"],"consent_given":true,"consent_text_id":"c1000000-0000-4000-8000-000000000001"} $j$, to_json(:n5::text))), 'rows=1');
SELECT pg_temp.expect('CNF4 attaching an open reconnect capture is refused',
  pg_temp.exec(:regioncap, format('SELECT public.hulc_attach_held_capture(%L, %L)', pg_temp.capval('cnf4r', 'capture_id'), 'nope')), 'err 22023');
SELECT pg_temp.expect('CNF4 an inbox core member cannot attach',
  pg_temp.exec(:core1, format('SELECT public.hulc_attach_held_capture(%L, %L)', pg_temp.capval('cnf4', 'capture_id'), 'nope')), 'err P0002');
SELECT pg_temp.expect('CNF4 a blank reason is refused',
  pg_temp.exec(:regioncap, format('SELECT public.hulc_attach_held_capture(%L, %L)', pg_temp.capval('cnf4', 'capture_id'), '')), 'err 22023');
SELECT pg_temp.expect('CNF4 the region captain attaches the held capture',
  pg_temp.exec(:regioncap, format('SELECT public.hulc_attach_held_capture(%L, %L)', pg_temp.capval('cnf4', 'capture_id'), 'Seen the card')), 'rows=1');
SELECT pg_temp.expect('CNF4 answers are on the person; capture stays redacted; held row marked applied',
  (SELECT count(*)::text FROM public.hulc_person_responses
    WHERE person_id = '40000000-0000-4000-8000-000000000520' AND response = 'recommitted')
  || '/' || (SELECT body FROM public.hulc_person_private
              WHERE person_id = '40000000-0000-4000-8000-000000000520'
                AND capture_id = pg_temp.capval('cnf4', 'capture_id')::uuid)
  || '/' || (SELECT (person_id IS NULL)::text FROM public.hulc_captures
              WHERE id = pg_temp.capval('cnf4', 'capture_id')::uuid)
  || '/' || (SELECT (applied_at IS NOT NULL)::text FROM public.hulc_held_answers
              WHERE capture_id = pg_temp.capval('cnf4', 'capture_id')::uuid)
  || '/' || (SELECT to_value FROM public.hulc_timeline
              WHERE person_id = '40000000-0000-4000-8000-000000000520' AND kind = 'held_answers_attached'),
  '1/Attach prayer/true/true/Seen the card');
SELECT pg_temp.expect('CNF4 attaching twice is refused',
  pg_temp.exec(:regioncap, format('SELECT public.hulc_attach_held_capture(%L, %L)', pg_temp.capval('cnf4', 'capture_id'), 'again')), 'err 22023');

-- CLO1: close_night.people_added matches hulc_night_capture_counts
-- (includes out-of-scope captures). with_owner / waiting_for_owner
-- stay on attached, unmerged people only.
INSERT INTO public.hulc_nights (id, campus_id, night_type_id, status)
SELECT '30000000-0000-4000-8000-000000000008'::uuid, '20000000-0000-4000-8000-000000000001', t.id, 'open'
  FROM public.hulc_night_types t WHERE t.slug = 'jesus_night';
INSERT INTO public.hulc_night_hosts (night_id, user_id)
  VALUES ('30000000-0000-4000-8000-000000000008', 'a0000000-0000-4000-8000-00000000000a');
SELECT pg_temp.expect('CLO1 in-scope capture on the new night',
  pg_temp.cap('clo1a', format($j$ {"idempotency_key":"capture-key-0000320","source":"host_added","night_id":%s,"first_name":"CloseIn"} $j$, to_json('30000000-0000-4000-8000-000000000008'::text))), 'rows=1');
INSERT INTO public.hulc_people (id, campus_id, first_name, first_source)
  VALUES ('40000000-0000-4000-8000-000000000530', '20000000-0000-4000-8000-000000000002', 'CloseOO', 'connect_card');
INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164)
  VALUES ('40000000-0000-4000-8000-000000000530', '+27710000530');
SELECT pg_temp.expect('CLO1 out-of-scope capture on the new night',
  pg_temp.cap('clo1b', format($j$ {"idempotency_key":"capture-key-0000321","source":"connect_card","night_id":%s,"first_name":"CloseTyped","whatsapp_e164":"+27710000530"} $j$, to_json('30000000-0000-4000-8000-000000000008'::text))), 'rows=1');
SELECT pg_temp.expect('CLO1 counts include the out-of-scope capture',
  pg_temp.scalar(:host, format($q$SELECT people_added::text FROM public.hulc_night_capture_counts(%L)$q$, '30000000-0000-4000-8000-000000000008')), '2');
SELECT pg_temp.expect('CLO1 close_night.people_added matches the counts; host-level callers see waiting=added and with_owner=0',
  pg_temp.scalar(:host, format($q$SELECT people_added || '/' || with_owner || '/' || waiting_for_owner FROM public.hulc_close_night(%L)$q$, '30000000-0000-4000-8000-000000000008')), '2/0/2');


-- ATT7 / D7 (provisional): attestation itself is refused for under-18s,
-- even when no other minor-field is present.
SELECT pg_temp.expect('ATT7 host attestation for an under-18 is HU005 even without other minor fields',
  pg_temp.cap('att7', format($j$ {"idempotency_key":"capture-key-0000330","source":"host_added","night_id":%s,"first_name":"KidOnly","is_minor":true,"guardian_name":"G","consent_attested_by_host":true,"attested_by":"a0000000-0000-4000-8000-00000000000a","captured_by":"a0000000-0000-4000-8000-00000000000a"} $j$, to_json(:n5::text))), 'err HU005');

-- D5 (provisional): the host list shows the typed name, not the stored person name.
INSERT INTO public.hulc_people (id, campus_id, first_name, first_source)
  VALUES ('40000000-0000-4000-8000-000000000540', '20000000-0000-4000-8000-000000000001', 'StoredD5', 'connect_card');
INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164)
  VALUES ('40000000-0000-4000-8000-000000000540', '+27710000540');
SELECT pg_temp.expect('D5 in-scope capture with a different typed name',
  pg_temp.cap('d5a', format($j$ {"idempotency_key":"capture-key-0000331","source":"host_added","night_id":%s,"first_name":"TypedD5","whatsapp_e164":"+27710000540","captured_by":"a0000000-0000-4000-8000-00000000000a"} $j$, to_json(:n5::text))), 'rows=1');
SELECT pg_temp.expect('D5 host list shows the typed name; person_id and stage stay null; stored name is unchanged',
  pg_temp.scalar(:host, format($q$SELECT first_name || '/' || coalesce(person_id::text, 'null') || '/' || coalesce(stage, 'null') FROM public.hulc_host_night_people(%L) WHERE capture_id = %L$q$, :n5, pg_temp.capval('d5a', 'capture_id')))
  || '/' || (SELECT first_name FROM public.hulc_people WHERE id = '40000000-0000-4000-8000-000000000540'),
  'TypedD5/null/null/StoredD5');

-- D4b (provisional): the night's campus captain can read held out-of-scope
-- entries (typed name + answers) with no person link. The matched campus
-- captain keeps the timeline and the person-linked held row.
INSERT INTO public.users (id, email, is_active) VALUES
  ('a0000000-0000-4000-8000-000000000032', 'c2cap@test', true);
INSERT INTO public.hulc_roles (user_id, role, scope_type, campus_id, granted_at)
  VALUES ('a0000000-0000-4000-8000-000000000032', 'captain', 'campus', '20000000-0000-4000-8000-000000000002', now() - interval '30 days');
SELECT pg_temp.expect('D4b the night''s campus captain sees the typed name and held answers, no person id',
  pg_temp.scalar(:campuscap, format($q$SELECT first_name || '/' || array_to_string(responses, ',') || '/' || prayer_need || '/' || (applied_at IS NOT NULL)::text FROM public.hulc_night_held_captures(%L) WHERE capture_id = %L$q$, :n5, pg_temp.capval('cnf4', 'capture_id'))),
  'TypedAtt/recommitted/Attach prayer/true');
SELECT pg_temp.expect('D4b the RPC result type has no person_id or matched_person_id',
  (SELECT (pg_get_function_result('public.hulc_night_held_captures(uuid)'::regprocedure) NOT LIKE '%person_id%')::text),
  'true');
SELECT pg_temp.expect('D4b a host cannot read held out-of-scope captures',
  pg_temp.exec(:host, format('SELECT * FROM public.hulc_night_held_captures(%L)', :n5)), 'err 42501');
SELECT pg_temp.expect('D4b a core-team member cannot read them',
  pg_temp.exec(:core1, format('SELECT * FROM public.hulc_night_held_captures(%L)', :n5)), 'err 42501');
SELECT pg_temp.expect('D4b the matched campus captain cannot list another campus''s night',
  pg_temp.exec('a0000000-0000-4000-8000-000000000032', format('SELECT * FROM public.hulc_night_held_captures(%L)', :n5)), 'err P0002');
SELECT pg_temp.expect('D4b the matched campus captain still sees the person-linked held row and timeline',
  pg_temp.scalar('a0000000-0000-4000-8000-000000000032',
    format($q$SELECT (SELECT count(*) FROM public.hulc_held_answers WHERE capture_id = %L AND person_id = '40000000-0000-4000-8000-000000000520')
              || '/' || (SELECT count(*) FROM public.hulc_timeline WHERE person_id = '40000000-0000-4000-8000-000000000520' AND kind IN ('out_of_scope_capture', 'held_answers_attached'))$q$,
            pg_temp.capval('cnf4', 'capture_id'))),
  '1/2');
SELECT pg_temp.expect('D4b the night''s campus captain cannot see the matched person or the person-linked held row',
  pg_temp.scalar(:campuscap,
    format($q$SELECT (SELECT count(*) FROM public.hulc_people WHERE id = '40000000-0000-4000-8000-000000000520')
              || '/' || (SELECT count(*) FROM public.hulc_held_answers WHERE capture_id = %L)
              || '/' || (SELECT count(*) FROM public.hulc_timeline WHERE person_id = '40000000-0000-4000-8000-000000000520')$q$,
            pg_temp.capval('cnf4', 'capture_id'))),
  '0/0/0');
SELECT pg_temp.expect('D4b a national admin can read held out-of-scope captures',
  pg_temp.scalar(:national, format($q$SELECT (count(*) > 0)::text FROM public.hulc_night_held_captures(%L)$q$, :n5)), 'true');
SELECT pg_temp.expect('D4b an FFSA admin can read them',
  pg_temp.scalar(:admin, format($q$SELECT (count(*) > 0)::text FROM public.hulc_night_held_captures(%L)$q$, :n5)), 'true');
SELECT pg_temp.expect('D4b anon cannot call the RPC',
  pg_temp.exec('anon', format('SELECT * FROM public.hulc_night_held_captures(%L)', :n5)), 'err 42501');


-- MF1 addendum (provisional, Data's call for Review and Jack): the
-- host list includes every capture, including opted-out, minor,
-- merged and out-of-scope. Length equals the counts RPC. host_added
-- people show the typed name; every self-submitted card shows
-- 'Card guest', whatever the age (Lead default, pending Jack).
INSERT INTO public.hulc_nights (id, campus_id, night_type_id, status)
SELECT '30000000-0000-4000-8000-000000000018'::uuid, '20000000-0000-4000-8000-000000000001', t.id, 'open'
  FROM public.hulc_night_types t WHERE t.slug = 'jesus_night';
INSERT INTO public.hulc_night_hosts (night_id, user_id)
  VALUES ('30000000-0000-4000-8000-000000000018', 'a0000000-0000-4000-8000-00000000000a');
SELECT pg_temp.expect('MF1 in-scope adult, first capture',
  pg_temp.cap('mf1a', format($j$ {"idempotency_key":"capture-key-0000340","source":"host_added","night_id":%s,"first_name":"AdultIn","whatsapp_e164":"+27710000560","captured_by":"a0000000-0000-4000-8000-00000000000a"} $j$, to_json('30000000-0000-4000-8000-000000000018'::text))), 'rows=1');
SELECT pg_temp.expect('MF1 second capture of the same adult',
  pg_temp.cap('mf1b', format($j$ {"idempotency_key":"capture-key-0000341","source":"connect_card","night_id":%s,"first_name":"AdultAgain","whatsapp_e164":"+27710000560"} $j$, to_json('30000000-0000-4000-8000-000000000018'::text))), 'rows=1');
INSERT INTO public.hulc_people (id, campus_id, first_name, first_source, side_state)
  VALUES ('40000000-0000-4000-8000-000000000561', '20000000-0000-4000-8000-000000000001', 'OptNight', 'connect_card', 'opted_out');
INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164)
  VALUES ('40000000-0000-4000-8000-000000000561', '+27710000561');
SELECT pg_temp.expect('MF1 opted-out capture',
  pg_temp.cap('mf1c', format($j$ {"idempotency_key":"capture-key-0000342","source":"connect_card","night_id":%s,"first_name":"TypedOut","whatsapp_e164":"+27710000561"} $j$, to_json('30000000-0000-4000-8000-000000000018'::text))), 'rows=1');
INSERT INTO public.hulc_people (id, campus_id, first_name, first_source)
  VALUES ('40000000-0000-4000-8000-000000000562', '20000000-0000-4000-8000-000000000002', 'OtherCamp', 'connect_card');
INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164)
  VALUES ('40000000-0000-4000-8000-000000000562', '+27710000562');
SELECT pg_temp.expect('MF1 out-of-scope capture',
  pg_temp.cap('mf1d', format($j$ {"idempotency_key":"capture-key-0000343","source":"connect_card","night_id":%s,"first_name":"TypedOO","whatsapp_e164":"+27710000562"} $j$, to_json('30000000-0000-4000-8000-000000000018'::text))), 'rows=1');
SELECT pg_temp.expect('MF1 host_added minor shows the typed name',
  pg_temp.cap('mf1e', format($j$ {"idempotency_key":"capture-key-0000344","source":"host_added","night_id":%s,"first_name":"TypedKid","is_minor":true,"guardian_name":"G","captured_by":"a0000000-0000-4000-8000-00000000000a"} $j$, to_json('30000000-0000-4000-8000-000000000018'::text))), 'rows=1');
SELECT pg_temp.expect('MF1 connect_card minor',
  pg_temp.cap('mf1f', format($j$ {"idempotency_key":"capture-key-0000345","source":"connect_card","night_id":%s,"first_name":"SecretKid","is_minor":true,"guardian_name":"G"} $j$, to_json('30000000-0000-4000-8000-000000000018'::text))), 'rows=1');
SELECT pg_temp.expect('MF1 after_the_night minor',
  pg_temp.cap('mf1g', format($j$ {"idempotency_key":"capture-key-0000346","source":"after_the_night","night_id":%s,"first_name":"SecretKid2","is_minor":true,"guardian_name":"G"} $j$, to_json('30000000-0000-4000-8000-000000000018'::text))), 'rows=1');
INSERT INTO public.hulc_people (id, campus_id, first_name, first_source)
  VALUES ('40000000-0000-4000-8000-000000000563', '20000000-0000-4000-8000-000000000001', 'Keeper', 'connect_card'),
         ('40000000-0000-4000-8000-000000000564', '20000000-0000-4000-8000-000000000001', 'Loser', 'connect_card');
UPDATE public.hulc_people SET merged_into = '40000000-0000-4000-8000-000000000563'
 WHERE id = '40000000-0000-4000-8000-000000000564';
INSERT INTO public.hulc_captures (id, person_id, night_id, campus_id, source, submitted_first_name, idempotency_key)
  VALUES ('50000000-0000-4000-8000-000000000564', '40000000-0000-4000-8000-000000000564', '30000000-0000-4000-8000-000000000018', '20000000-0000-4000-8000-000000000001', 'host_added', 'TypedMerge', 'capture-key-0000347');
SELECT pg_temp.expect('MF1 list names: self-submitted cards are Card guest; host_added shows the typed name; person_id always null',
  pg_temp.scalar(:host, format($q$SELECT string_agg(first_name, ',' ORDER BY first_name) || '/' || bool_and(person_id IS NULL AND stage IS NULL)::text FROM public.hulc_host_night_people(%L)$q$, '30000000-0000-4000-8000-000000000018')),
  'AdultIn,Card guest,Card guest,Card guest,Card guest,Card guest,TypedKid,TypedMerge/true');
SELECT pg_temp.expect('MF1 self-submitted minor typed names are not shown',
  pg_temp.scalar(:host, format($q$SELECT count(*)::text FROM public.hulc_host_night_people(%L) WHERE first_name IN ('SecretKid', 'SecretKid2')$q$, '30000000-0000-4000-8000-000000000018')), '0');
SELECT pg_temp.expect('MF1 list length equals the counts RPC across every case',
  pg_temp.scalar(:host, format($q$SELECT ((SELECT count(*) FROM public.hulc_host_night_people(%1$L)) = (SELECT connect_card + host_added + after_the_night FROM public.hulc_night_capture_counts(%1$L)))::text || '/' || (SELECT count(*) FROM public.hulc_host_night_people(%1$L))::text$q$, '30000000-0000-4000-8000-000000000018')),
  'true/8');
SELECT pg_temp.expect('MF1 n5 list length still equals the counts RPC after later captures',
  pg_temp.scalar(:host, format($q$SELECT ((SELECT count(*) FROM public.hulc_host_night_people(%1$L)) = (SELECT connect_card + host_added + after_the_night FROM public.hulc_night_capture_counts(%1$L)))::text$q$, :n5)), 'true');


-- MF2 (provisional): gap "added" counts unapplied held answers once
-- per capture, alongside person_responses, so a night with out-of-
-- scope or opted-out ticked responses can close, and attaching or
-- confirming later does not double-count.
INSERT INTO public.hulc_nights (id, campus_id, night_type_id, status)
SELECT '30000000-0000-4000-8000-000000000019'::uuid, '20000000-0000-4000-8000-000000000001', t.id, 'open'
  FROM public.hulc_night_types t WHERE t.slug = 'jesus_night';
INSERT INTO public.hulc_night_hosts (night_id, user_id)
  VALUES ('30000000-0000-4000-8000-000000000019', 'a0000000-0000-4000-8000-00000000000a');
SELECT pg_temp.expect('MF2 in-scope adult with gave_life is added',
  pg_temp.cap('mf2a', format($j$ {"idempotency_key":"capture-key-0000350","source":"host_added","night_id":%s,"first_name":"GaveAtt","whatsapp_e164":"+27710000570","responses":["gave_life"],"captured_by":"a0000000-0000-4000-8000-00000000000a"} $j$, to_json('30000000-0000-4000-8000-000000000019'::text))), 'rows=1');
INSERT INTO public.hulc_people (id, campus_id, first_name, first_source)
  VALUES ('40000000-0000-4000-8000-000000000570', '20000000-0000-4000-8000-000000000002', 'GaveOos', 'connect_card');
INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164)
  VALUES ('40000000-0000-4000-8000-000000000570', '+27710000571');
SELECT pg_temp.expect('MF2 out-of-scope consented gave_life is held',
  pg_temp.cap('mf2b', format($j$ {"idempotency_key":"capture-key-0000351","source":"connect_card","night_id":%s,"first_name":"GaveOos","whatsapp_e164":"+27710000571","responses":["gave_life"],"consent_given":true,"consent_text_id":"c1000000-0000-4000-8000-000000000001"} $j$, to_json('30000000-0000-4000-8000-000000000019'::text))), 'rows=1');
INSERT INTO public.hulc_people (id, campus_id, first_name, first_source, side_state)
  VALUES ('40000000-0000-4000-8000-000000000571', '20000000-0000-4000-8000-000000000001', 'GaveOpt', 'connect_card', 'opted_out');
INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164)
  VALUES ('40000000-0000-4000-8000-000000000571', '+27710000572');
SELECT pg_temp.expect('MF2 opted-out consented gave_life is held',
  pg_temp.cap('mf2c', format($j$ {"idempotency_key":"capture-key-0000352","source":"connect_card","night_id":%s,"first_name":"GaveOpt","whatsapp_e164":"+27710000572","responses":["gave_life"],"consent_given":true,"consent_text_id":"c1000000-0000-4000-8000-000000000001"} $j$, to_json('30000000-0000-4000-8000-000000000019'::text))), 'rows=1');
SELECT pg_temp.expect('MF2 host sets gave_life = 3',
  pg_temp.exec(:host, format('SELECT public.hulc_set_count(%L, %L, 3)', '30000000-0000-4000-8000-000000000019', 'gave_life')), 'rows=1');
SELECT pg_temp.expect('MF2 attached + held + opted-out held count once each (3/3/0)',
  pg_temp.scalar(:host, format($q$SELECT counted || '/' || added || '/' || explained || '/' || missing FROM public.hulc_night_gap_status(%L) WHERE kind = 'gave_life'$q$, '30000000-0000-4000-8000-000000000019')), '3/3/0/0');
SELECT pg_temp.expect('MF2 attach of the out-of-scope held does not double-count',
  pg_temp.exec(:regioncap, format('SELECT public.hulc_attach_held_capture(%L, %L)', pg_temp.capval('mf2b', 'capture_id'), 'Seen the card')), 'rows=1');
SELECT pg_temp.expect('MF2 after attach still 3/3/0',
  pg_temp.scalar(:host, format($q$SELECT counted || '/' || added || '/' || explained || '/' || missing FROM public.hulc_night_gap_status(%L) WHERE kind = 'gave_life'$q$, '30000000-0000-4000-8000-000000000019')), '3/3/0/0');
SELECT pg_temp.expect('MF2 night can close with held answers counted (no HU003)',
  pg_temp.exec(:host, format('SELECT * FROM public.hulc_close_night(%L)', '30000000-0000-4000-8000-000000000019')), 'rows=1');
SELECT id AS mf2_opt_req FROM public.hulc_reconnect_requests
 WHERE person_id = '40000000-0000-4000-8000-000000000571' AND resolved_at IS NULL;
\gset
SELECT pg_temp.expect('MF2 confirm of the opted-out held does not double-count',
  pg_temp.exec(:campuscap, format('SELECT public.hulc_confirm_reconnect(%L, %L)', :'mf2_opt_req', 'They asked to come back')), 'rows=1');
SELECT pg_temp.expect('MF2 after confirm still 3/3/0',
  pg_temp.scalar(:host, format($q$SELECT counted || '/' || added || '/' || explained || '/' || missing FROM public.hulc_night_gap_status(%L) WHERE kind = 'gave_life'$q$, '30000000-0000-4000-8000-000000000019')), '3/3/0/0');

-- Nit 2: one open reconnect request per person. Resubmits with
-- fresh keys still hold answers and return reconnect_requested, but
-- they link to the existing request and do not spam the timeline.
-- Confirm attaches every linked held capture.
INSERT INTO public.hulc_nights (id, campus_id, night_type_id, status)
SELECT '30000000-0000-4000-8000-00000000001a'::uuid, '20000000-0000-4000-8000-000000000001', t.id, 'open'
  FROM public.hulc_night_types t WHERE t.slug = 'jesus_night';
INSERT INTO public.hulc_night_hosts (night_id, user_id)
  VALUES ('30000000-0000-4000-8000-00000000001a', 'a0000000-0000-4000-8000-00000000000a');
INSERT INTO public.hulc_people (id, campus_id, first_name, first_source, side_state)
  VALUES ('40000000-0000-4000-8000-000000000572', '20000000-0000-4000-8000-000000000001', 'DedupeMe', 'connect_card', 'opted_out');
INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164)
  VALUES ('40000000-0000-4000-8000-000000000572', '+27710000573');
SELECT pg_temp.expect('DED1 first consented card files a request',
  pg_temp.cap('ded1a', format($j$ {"idempotency_key":"capture-key-0000353","source":"connect_card","night_id":%s,"first_name":"DedupeMe","whatsapp_e164":"+27710000573","responses":["recommitted"],"consent_given":true,"consent_text_id":"c1000000-0000-4000-8000-000000000001"} $j$, to_json('30000000-0000-4000-8000-00000000001a'::text))), 'rows=1');
SELECT pg_temp.expect('DED1 second consented card still flags reconnect_requested',
  pg_temp.cap('ded1b', format($j$ {"idempotency_key":"capture-key-0000354","source":"connect_card","night_id":%s,"first_name":"DedupeMe","whatsapp_e164":"+27710000573","responses":["healed"],"consent_given":true,"consent_text_id":"c1000000-0000-4000-8000-000000000001"} $j$, to_json('30000000-0000-4000-8000-00000000001a'::text))), 'rows=1');
SELECT pg_temp.expect('DED1 third consented card still flags reconnect_requested',
  pg_temp.cap('ded1c', format($j$ {"idempotency_key":"capture-key-0000355","source":"connect_card","night_id":%s,"first_name":"DedupeMe","whatsapp_e164":"+27710000573","responses":["need_prayer"],"consent_given":true,"consent_text_id":"c1000000-0000-4000-8000-000000000001"} $j$, to_json('30000000-0000-4000-8000-00000000001a'::text))), 'rows=1');
SELECT pg_temp.expect('DED1 one open request, one timeline row, three held linked, all flags true',
  (SELECT count(*)::text FROM public.hulc_reconnect_requests WHERE person_id = '40000000-0000-4000-8000-000000000572' AND resolved_at IS NULL)
  || '/' || (SELECT count(*)::text FROM public.hulc_timeline WHERE person_id = '40000000-0000-4000-8000-000000000572' AND kind = 'reconnect_requested')
  || '/' || (SELECT count(*)::text FROM public.hulc_held_answers h
              JOIN public.hulc_reconnect_requests r ON r.id = h.request_id
             WHERE r.person_id = '40000000-0000-4000-8000-000000000572' AND r.resolved_at IS NULL AND h.applied_at IS NULL)
  || '/' || pg_temp.capval('ded1a', 'reconnect_requested')
  || '/' || pg_temp.capval('ded1b', 'reconnect_requested')
  || '/' || pg_temp.capval('ded1c', 'reconnect_requested'),
  '1/1/3/true/true/true');
SELECT pg_temp.expect('DED1 unique open-request index exists',
  (SELECT count(*)::text FROM pg_indexes WHERE indexname = 'hulc_reconnect_requests_one_open_person'), '1');
SELECT id AS ded1_req FROM public.hulc_reconnect_requests
 WHERE person_id = '40000000-0000-4000-8000-000000000572' AND resolved_at IS NULL;
\gset
SELECT pg_temp.expect('DED1 confirm attaches all three held captures',
  pg_temp.exec(:campuscap, format('SELECT public.hulc_confirm_reconnect(%L, %L)', :'ded1_req', 'Three cards, one person')), 'rows=1');
SELECT pg_temp.expect('DED1 all three answers landed, no held left, request resolved',
  (SELECT string_agg(response, ',' ORDER BY response) FROM public.hulc_person_responses WHERE person_id = '40000000-0000-4000-8000-000000000572')
  || '/' || (SELECT count(*)::text FROM public.hulc_held_answers WHERE person_id = '40000000-0000-4000-8000-000000000572' AND applied_at IS NULL)
  || '/' || (SELECT (resolved_at IS NOT NULL)::text FROM public.hulc_reconnect_requests WHERE id = :'ded1_req'::uuid)
  || '/' || (SELECT (side_state IS NULL)::text FROM public.hulc_people WHERE id = '40000000-0000-4000-8000-000000000572'),
  'healed,need_prayer,recommitted/0/true/true');


-- ── MF-A–D / Lead 1–4 / 484 backend support ───────────────
CREATE FUNCTION pg_temp.capture_as(uid text, label text, payload text)
RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', uid, true);
  EXECUTE 'SET LOCAL ROLE service_role';
  EXECUTE format('INSERT INTO caps SELECT %L, f.* FROM public.hulc_capture(%L::jsonb) f', label, payload);
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN 'rows=1';
EXCEPTION WHEN OTHERS THEN
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', true);
  RETURN 'err ' || SQLSTATE;
END;
$$;

-- Lead 1: self-submitted cards are Card guest; host_added keeps the typed name.
INSERT INTO public.hulc_nights (id, campus_id, night_type_id, status)
SELECT '30000000-0000-4000-8000-00000000001b'::uuid, '20000000-0000-4000-8000-000000000001', t.id, 'open'
  FROM public.hulc_night_types t WHERE t.slug = 'jesus_night';
INSERT INTO public.hulc_night_hosts (night_id, user_id)
  VALUES ('30000000-0000-4000-8000-00000000001b', 'a0000000-0000-4000-8000-00000000000a');
SELECT pg_temp.expect('Lead1 host_added adult keeps the typed name',
  (pg_temp.cap('l1a', format($j$ {"idempotency_key":"capture-key-0000360","source":"host_added","night_id":%s,"first_name":"TypedHost","whatsapp_e164":"+27710000580","captured_by":"a0000000-0000-4000-8000-00000000000a"} $j$, to_json('30000000-0000-4000-8000-00000000001b'::text))) || '/' ||
   pg_temp.scalar(:host, format($q$SELECT first_name FROM public.hulc_host_night_people(%L) WHERE first_name = 'TypedHost'$q$, '30000000-0000-4000-8000-00000000001b'))),
  'rows=1/TypedHost');
SELECT pg_temp.expect('Lead1 self-submitted adult and minor both show Card guest, never the typed name',
  (pg_temp.cap('l1b', format($j$ {"idempotency_key":"capture-key-0000361","source":"connect_card","night_id":%s,"first_name":"TypedAdult","whatsapp_e164":"+27710000581"} $j$, to_json('30000000-0000-4000-8000-00000000001b'::text))) || '/' ||
   pg_temp.cap('l1c', format($j$ {"idempotency_key":"capture-key-0000362","source":"after_the_night","night_id":%s,"first_name":"TypedMinor","is_minor":true,"guardian_name":"G"} $j$, to_json('30000000-0000-4000-8000-00000000001b'::text))) || '/' ||
   pg_temp.scalar(:host, format($q$SELECT count(*) FILTER (WHERE first_name = 'Card guest') || '/' || count(*) FILTER (WHERE first_name IN ('TypedAdult','TypedMinor','Guest')) FROM public.hulc_host_night_people(%L)$q$, '30000000-0000-4000-8000-00000000001b'))),
  'rows=1/rows=1/2/0');

-- MF-B: host_added of an in-scope opted-out adult keeps faith answers as held; gap 1/1/0; close works.
INSERT INTO public.hulc_people (id, campus_id, first_name, first_source, side_state, opted_out_at)
  VALUES ('40000000-0000-4000-8000-000000000580', '20000000-0000-4000-8000-000000000001', 'OptHost', 'host_added', 'opted_out', now());
INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164)
  VALUES ('40000000-0000-4000-8000-000000000580', '+27710000582');
SELECT pg_temp.expect('MF-B host_added in-scope opted-out capture is accepted',
  pg_temp.cap('mfb', format($j$ {"idempotency_key":"capture-key-0000363","source":"host_added","night_id":%s,"first_name":"OptHost","whatsapp_e164":"+27710000582","responses":["gave_life"],"captured_by":"a0000000-0000-4000-8000-00000000000a"} $j$, to_json('30000000-0000-4000-8000-00000000001b'::text))), 'rows=1');
SELECT pg_temp.expect('MF-B answers are held, not written on the person, and not shown to the host',
  (SELECT count(*)::text FROM public.hulc_held_answers WHERE capture_id = pg_temp.capval('mfb', 'capture_id')::uuid AND applied_at IS NULL AND responses = ARRAY['gave_life']::text[])
  || '/' || (SELECT count(*)::text FROM public.hulc_person_responses WHERE person_id = '40000000-0000-4000-8000-000000000580')
  || '/' || pg_temp.scalar(:host, format($q$SELECT count(*)::text FROM public.hulc_host_night_people(%L) WHERE first_name = 'OptHost'$q$, '30000000-0000-4000-8000-00000000001b')),
  '1/0/1');
SELECT pg_temp.expect('MF-B no-consent connect_card of an opted-out in-scope person also holds answers',
  pg_temp.cap('mfbn', format($j$ {"idempotency_key":"capture-key-0000364","source":"connect_card","night_id":%s,"first_name":"OptCard","whatsapp_e164":"+27710000582","responses":["recommitted"],"consent_given":false} $j$, to_json('30000000-0000-4000-8000-00000000001b'::text))), 'rows=1');
SELECT pg_temp.expect('MF-B no-consent card holds answers and files no reconnect request',
  (SELECT count(*)::text FROM public.hulc_held_answers WHERE capture_id = pg_temp.capval('mfbn', 'capture_id')::uuid AND applied_at IS NULL)
  || '/' || (SELECT count(*)::text FROM public.hulc_reconnect_requests WHERE person_id = '40000000-0000-4000-8000-000000000580'),
  '1/0');
SELECT pg_temp.expect('MF-B set counted gave_life and the gap is 1/1/0',
  (pg_temp.exec(:host, format('SELECT public.hulc_set_count(%L, %L, 1)', '30000000-0000-4000-8000-00000000001b', 'gave_life'))
   || '/' || pg_temp.scalar(:host, format($q$SELECT counted || '/' || added || '/' || explained || '/' || missing FROM public.hulc_night_gap_status(%L) WHERE kind = 'gave_life'$q$, '30000000-0000-4000-8000-00000000001b'))),
  'rows=1/1/1/0/0');

-- MF-C: same number twice, including other-campus, people_added is 1; host close hides owners.
INSERT INTO public.hulc_nights (id, campus_id, night_type_id, status)
SELECT '30000000-0000-4000-8000-00000000001c'::uuid, '20000000-0000-4000-8000-000000000001', t.id, 'open'
  FROM public.hulc_night_types t WHERE t.slug = 'jesus_night';
INSERT INTO public.hulc_night_hosts (night_id, user_id)
  VALUES ('30000000-0000-4000-8000-00000000001c', 'a0000000-0000-4000-8000-00000000000a');
-- Other-campus opted-in adult, owned, captured twice by number at C1.
INSERT INTO public.hulc_people (id, campus_id, first_name, first_source, owner_user_id)
  VALUES ('40000000-0000-4000-8000-000000000581', '20000000-0000-4000-8000-000000000002', 'OosOwned', 'connect_card', 'a0000000-0000-4000-8000-000000000009');
INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164)
  VALUES ('40000000-0000-4000-8000-000000000581', '+27710000583');
SELECT pg_temp.expect('MF-C first other-campus capture',
  pg_temp.cap('mfc1', format($j$ {"idempotency_key":"capture-key-0000365","source":"connect_card","night_id":%s,"first_name":"OosOne","whatsapp_e164":"+27710000583","consent_given":true,"consent_text_id":"c1000000-0000-4000-8000-000000000001"} $j$, to_json('30000000-0000-4000-8000-00000000001c'::text))), 'rows=1');
SELECT pg_temp.expect('MF-C second other-campus capture of the same number',
  pg_temp.cap('mfc2', format($j$ {"idempotency_key":"capture-key-0000366","source":"connect_card","night_id":%s,"first_name":"OosTwo","whatsapp_e164":"+27710000583","consent_given":true,"consent_text_id":"c1000000-0000-4000-8000-000000000001"} $j$, to_json('30000000-0000-4000-8000-00000000001c'::text))), 'rows=1');
SELECT pg_temp.expect('MF-C people_added is 1 for two captures of the same other-campus person',
  pg_temp.scalar(:host, format($q$SELECT people_added::text FROM public.hulc_night_capture_counts(%L)$q$, '30000000-0000-4000-8000-00000000001c')), '1');
SELECT pg_temp.expect('MF-C host close is added/0/added (owners hidden)',
  pg_temp.scalar(:host, format($q$SELECT people_added || '/' || with_owner || '/' || waiting_for_owner FROM public.hulc_close_night(%L)$q$, '30000000-0000-4000-8000-00000000001c')), '1/0/1');
-- Re-open to let the captain close? Already closed. Use a second night 01e for captain split, or check via a query function...
-- close_night on a closed night may fail. Read the captain view from a fresh open night 01e.
INSERT INTO public.hulc_nights (id, campus_id, night_type_id, status)
SELECT '30000000-0000-4000-8000-00000000001e'::uuid, '20000000-0000-4000-8000-000000000001', t.id, 'open'
  FROM public.hulc_night_types t WHERE t.slug = 'jesus_night';
INSERT INTO public.hulc_night_hosts (night_id, user_id)
  VALUES ('30000000-0000-4000-8000-00000000001e', 'a0000000-0000-4000-8000-00000000000a');
SELECT pg_temp.expect('MF-C captain-night first in-scope capture (inbox, then assigned)',
  pg_temp.cap('mfc3', format($j$ {"idempotency_key":"capture-key-0000367","source":"host_added","night_id":%s,"first_name":"OwnedC","whatsapp_e164":"+27710000584","captured_by":"a0000000-0000-4000-8000-00000000000a"} $j$, to_json('30000000-0000-4000-8000-00000000001e'::text))), 'rows=1');
UPDATE public.hulc_people SET owner_user_id = 'a0000000-0000-4000-8000-00000000000c'
 WHERE id = pg_temp.capval('mfc3', 'person_id')::uuid;
SELECT pg_temp.expect('MF-C second in-scope capture of the same number',
  pg_temp.cap('mfc4', format($j$ {"idempotency_key":"capture-key-0000368","source":"host_added","night_id":%s,"first_name":"OwnedC2","whatsapp_e164":"+27710000584","captured_by":"a0000000-0000-4000-8000-00000000000a"} $j$, to_json('30000000-0000-4000-8000-00000000001e'::text))), 'rows=1');
SELECT pg_temp.expect('MF-C host close of an owned matched person is 1/0/1',
  pg_temp.scalar(:host, format($q$SELECT people_added || '/' || with_owner || '/' || waiting_for_owner FROM public.hulc_close_night(%L)$q$, '30000000-0000-4000-8000-00000000001e')), '1/0/1');
-- Night is closed; captain can still... no, already closed by host. Need captain close on a different open night.
-- Recreate 01f for captain-visible split (do not close as host first).
INSERT INTO public.hulc_nights (id, campus_id, night_type_id, status)
SELECT '30000000-0000-4000-8000-00000000001f'::uuid, '20000000-0000-4000-8000-000000000001', t.id, 'open'
  FROM public.hulc_night_types t WHERE t.slug = 'jesus_night';
INSERT INTO public.hulc_night_hosts (night_id, user_id)
  VALUES ('30000000-0000-4000-8000-00000000001f', 'a0000000-0000-4000-8000-00000000000a');
SELECT pg_temp.expect('MF-C captain-split first capture',
  pg_temp.cap('mfc5', format($j$ {"idempotency_key":"capture-key-0000369","source":"host_added","night_id":%s,"first_name":"CapSplit","whatsapp_e164":"+27710000585","captured_by":"a0000000-0000-4000-8000-00000000000a"} $j$, to_json('30000000-0000-4000-8000-00000000001f'::text))), 'rows=1');
UPDATE public.hulc_people SET owner_user_id = 'a0000000-0000-4000-8000-00000000000c'
 WHERE id = pg_temp.capval('mfc5', 'person_id')::uuid;
SELECT pg_temp.expect('MF-C captain-split second capture of the same number',
  pg_temp.cap('mfc6', format($j$ {"idempotency_key":"capture-key-0000370","source":"host_added","night_id":%s,"first_name":"CapSplit2","whatsapp_e164":"+27710000585","captured_by":"a0000000-0000-4000-8000-00000000000a"} $j$, to_json('30000000-0000-4000-8000-00000000001f'::text))), 'rows=1');
SELECT pg_temp.expect('MF-C captain close shows the real owner split 1/1/0',
  pg_temp.scalar(:campuscap, format($q$SELECT people_added || '/' || with_owner || '/' || waiting_for_owner FROM public.hulc_close_night(%L)$q$, '30000000-0000-4000-8000-00000000001f')), '1/1/0');

-- MF-D: host-session capture (service + host jwt) is uniform: created, ids and flags redacted.
SELECT pg_temp.expect('MF-D host-session capture of a new person is uniform created/nulls',
  (pg_temp.capture_as('a0000000-0000-4000-8000-00000000000a', 'mfd1', format($j$ {"idempotency_key":"capture-key-0000371","source":"host_added","night_id":%s,"first_name":"RedactMe","whatsapp_e164":"+27710000586","captured_by":"a0000000-0000-4000-8000-00000000000a"} $j$, to_json('30000000-0000-4000-8000-00000000001b'::text)))
   || '/' || pg_temp.capval('mfd1', 'outcome')
   || '/' || coalesce(pg_temp.capval('mfd1', 'person_id'), 'none')
   || '/' || coalesce(pg_temp.capval('mfd1', 'owner_user_id'), 'none')
   || '/' || coalesce(pg_temp.capval('mfd1', 'contact_id'), 'none')
   || '/' || pg_temp.capval('mfd1', 'out_of_scope_match')
   || '/' || pg_temp.capval('mfd1', 'reconnect_requested')
   || '/' || (pg_temp.capval('mfd1', 'capture_id') IS NOT NULL)::text),
  'rows=1/created/none/none/none/false/false/true');
SELECT pg_temp.expect('MF-D host-session capture of a matched in-scope person is still uniform created/nulls',
  (pg_temp.capture_as('a0000000-0000-4000-8000-00000000000a', 'mfd2', format($j$ {"idempotency_key":"capture-key-0000372","source":"host_added","night_id":%s,"first_name":"RedactMatch","whatsapp_e164":"+27710000586","captured_by":"a0000000-0000-4000-8000-00000000000a"} $j$, to_json('30000000-0000-4000-8000-00000000001b'::text)))
   || '/' || pg_temp.capval('mfd2', 'outcome')
   || '/' || coalesce(pg_temp.capval('mfd2', 'person_id'), 'none')
   || '/' || pg_temp.capval('mfd2', 'out_of_scope_match')),
  'rows=1/created/none/false');
SELECT pg_temp.expect('MF-D service-role capture (no uid) still returns the full row',
  (pg_temp.cap('mfd3', format($j$ {"idempotency_key":"capture-key-0000373","source":"host_added","night_id":%s,"first_name":"SvcFull","whatsapp_e164":"+27710000587","captured_by":"a0000000-0000-4000-8000-00000000000a"} $j$, to_json('30000000-0000-4000-8000-00000000001b'::text)))
   || '/' || pg_temp.capval('mfd3', 'outcome')
   || '/' || (pg_temp.capval('mfd3', 'person_id') IS NOT NULL)::text),
  'rows=1/created/true');

-- MF-A / Lead 2: hosts and core-team owners always get P0002 on attach and confirm.
INSERT INTO public.hulc_nights (id, campus_id, night_type_id, status)
SELECT '30000000-0000-4000-8000-00000000001d'::uuid, '20000000-0000-4000-8000-000000000001', t.id, 'open'
  FROM public.hulc_night_types t WHERE t.slug = 'jesus_night';
INSERT INTO public.hulc_night_hosts (night_id, user_id)
  VALUES ('30000000-0000-4000-8000-00000000001d', 'a0000000-0000-4000-8000-00000000000a');
INSERT INTO public.hulc_people (id, campus_id, first_name, first_source, side_state, opted_out_at, owner_user_id)
  VALUES ('40000000-0000-4000-8000-000000000582', '20000000-0000-4000-8000-000000000001', 'OwnedHeld', 'host_added', 'opted_out', now(), 'a0000000-0000-4000-8000-000000000006');
INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164)
  VALUES ('40000000-0000-4000-8000-000000000582', '+27710000588');
SELECT pg_temp.expect('MF-A opted-out owned person captured with answers and a request',
  pg_temp.cap('mfa1', format($j$ {"idempotency_key":"capture-key-0000374","source":"connect_card","night_id":%s,"first_name":"OwnedHeld","whatsapp_e164":"+27710000588","responses":["healed"],"consent_given":true,"consent_text_id":"c1000000-0000-4000-8000-000000000001"} $j$, to_json('30000000-0000-4000-8000-00000000001d'::text))), 'rows=1');
SELECT id AS mfa_req FROM public.hulc_reconnect_requests
 WHERE person_id = '40000000-0000-4000-8000-000000000582' AND resolved_at IS NULL;
\gset
SELECT pg_temp.expect('MF-A host confirm with a reason is P0002',
  pg_temp.exec(:host, format('SELECT public.hulc_confirm_reconnect(%L, %L)', :'mfa_req', 'please')), 'err P0002');
SELECT pg_temp.expect('MF-A host confirm with a blank reason is the same P0002',
  pg_temp.exec(:host, format('SELECT public.hulc_confirm_reconnect(%L, %L)', :'mfa_req', '')), 'err P0002');
SELECT pg_temp.expect('MF-A core-team owner confirm is P0002',
  pg_temp.exec(:core1, format('SELECT public.hulc_confirm_reconnect(%L, %L)', :'mfa_req', 'I own them')), 'err P0002');
SELECT pg_temp.expect('MF-A host attach of the in-scope capture (blank or with a reason) is P0002',
  pg_temp.exec(:host, format('SELECT public.hulc_attach_held_capture(%L, %L)', pg_temp.capval('mfa1', 'capture_id'), ''))
  || '/' || pg_temp.exec(:host, format('SELECT public.hulc_attach_held_capture(%L, %L)', pg_temp.capval('mfa1', 'capture_id'), 'please')),
  'err P0002/err P0002');
SELECT pg_temp.expect('Lead2 core-team owner attach of the in-scope capture is P0002',
  pg_temp.exec(:core1, format('SELECT public.hulc_attach_held_capture(%L, %L)', pg_temp.capval('mfa1', 'capture_id'), 'I own them')), 'err P0002');
SELECT pg_temp.expect('MF-A captain can confirm the open request',
  pg_temp.exec(:campuscap, format('SELECT public.hulc_confirm_reconnect(%L, %L)', :'mfa_req', 'Captain confirming')), 'rows=1');
SELECT pg_temp.expect('MF-A host confirm of an already-resolved request is still P0002',
  pg_temp.exec(:host, format('SELECT public.hulc_confirm_reconnect(%L, %L)', :'mfa_req', 'late')), 'err P0002');
SELECT pg_temp.expect('MF-A captain confirm of an already-resolved request is 22023',
  pg_temp.exec(:campuscap, format('SELECT public.hulc_confirm_reconnect(%L, %L)', :'mfa_req', 'again')), 'err 22023');
SELECT pg_temp.expect('MF-A service-role confirm (no uid) stays 42501',
  pg_temp.exec('service', format('SELECT public.hulc_confirm_reconnect(%L, %L)', :'mfa_req', 'svc')), 'err 42501');


-- Lead 4: seed an other-campus person, capture at C1, attach, captain sees applied_at.
INSERT INTO public.hulc_people (id, campus_id, first_name, first_source)
  VALUES ('40000000-0000-4000-8000-000000000583', '20000000-0000-4000-8000-000000000002', 'HeldSeen', 'connect_card');
INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164)
  VALUES ('40000000-0000-4000-8000-000000000583', '+27710000589');
SELECT pg_temp.expect('Lead4 OOS capture is held (no reconnect request, so attach is the path)',
  pg_temp.cap('l4a', format($j$ {"idempotency_key":"capture-key-0000375","source":"connect_card","night_id":%s,"first_name":"HeldSeen","whatsapp_e164":"+27710000589","responses":["healed"],"consent_given":false} $j$, to_json('30000000-0000-4000-8000-00000000001d'::text))), 'rows=1');
SELECT pg_temp.expect('MF-A host attach of an OOS capture (blank or with a reason) is P0002',
  pg_temp.exec(:host, format('SELECT public.hulc_attach_held_capture(%L, %L)', pg_temp.capval('l4a', 'capture_id'), ''))
  || '/' || pg_temp.exec(:host, format('SELECT public.hulc_attach_held_capture(%L, %L)', pg_temp.capval('l4a', 'capture_id'), 'please')),
  'err P0002/err P0002');
SELECT pg_temp.expect('Lead2 core-team attach of an OOS capture is P0002',
  pg_temp.exec(:core1, format('SELECT public.hulc_attach_held_capture(%L, %L)', pg_temp.capval('l4a', 'capture_id'), 'I own them')), 'err P0002');
SELECT pg_temp.expect('Lead4 night captain sees the unapplied held capture (applied_at is null)',
  pg_temp.scalar(:campuscap, format($q$SELECT (applied_at IS NULL)::text FROM public.hulc_night_held_captures(%L) WHERE capture_id = %L$q$, '30000000-0000-4000-8000-00000000001d', pg_temp.capval('l4a', 'capture_id'))), 'true');
SELECT pg_temp.expect('Lead4 a captain covering the matched person attaches the OOS held capture',
  pg_temp.exec(:regioncap, format('SELECT public.hulc_attach_held_capture(%L, %L)', pg_temp.capval('l4a', 'capture_id'), 'Applying held')), 'rows=1');
SELECT pg_temp.expect('Lead4 night captain can see applied_at after attach',
  pg_temp.scalar(:campuscap, format($q$SELECT (applied_at IS NOT NULL)::text FROM public.hulc_night_held_captures(%L) WHERE capture_id = %L$q$, '30000000-0000-4000-8000-00000000001d', pg_temp.capval('l4a', 'capture_id'))), 'true');
SELECT pg_temp.expect('MF-A host attach after it is applied is still P0002',
  pg_temp.exec(:host, format('SELECT public.hulc_attach_held_capture(%L, %L)', pg_temp.capval('l4a', 'capture_id'), 'late')), 'err P0002');
SELECT pg_temp.expect('MF-A core-team attach after it is applied is still P0002',
  pg_temp.exec(:core1, format('SELECT public.hulc_attach_held_capture(%L, %L)', pg_temp.capval('l4a', 'capture_id'), 'late')), 'err P0002');
SELECT pg_temp.expect('MF-A captain attach of an already-applied capture is 22023',
  pg_temp.exec(:regioncap, format('SELECT public.hulc_attach_held_capture(%L, %L)', pg_temp.capval('l4a', 'capture_id'), 'again')), 'err 22023');

-- Q5 / item 5: an owner can SELECT their own hulc_people row through the session.
SELECT pg_temp.expect('Q5 core1 person_access on P2 is full and the session SELECT returns P2',
  pg_temp.scalar(:core1, $$SELECT public.hulc_person_access('40000000-0000-4000-8000-000000000002')$$)
  || '/' || pg_temp.scalar(:core1, $$SELECT first_name FROM public.hulc_people WHERE id = '40000000-0000-4000-8000-000000000002'$$),
  'full/P2');

-- 484 hulc_add_count
SELECT pg_temp.expect('484 add_count first bump stores the result',
  pg_temp.scalar(:host, format($q$SELECT public.hulc_add_count(%L, 'in_room', 3, 'add-count-key-0001')$q$, '30000000-0000-4000-8000-00000000001b')), '3');
SELECT pg_temp.expect('484 add_count repeat key returns the stored result and does not bump again',
  pg_temp.scalar(:host, format($q$SELECT public.hulc_add_count(%L, 'in_room', 5, 'add-count-key-0001')$q$, '30000000-0000-4000-8000-00000000001b'))
  || '/' || (SELECT value::text FROM public.hulc_night_counts WHERE night_id = '30000000-0000-4000-8000-00000000001b' AND kind = 'in_room'),
  '3/3');
SELECT pg_temp.expect('484 add_count rejects a short key',
  pg_temp.exec(:host, format('SELECT public.hulc_add_count(%L, %L, 1, %L)', '30000000-0000-4000-8000-00000000001b', 'in_room', 'short')), 'err 22023');
SELECT pg_temp.expect('484 add_count a stranger cannot see the night',
  pg_temp.exec(:member, format('SELECT public.hulc_add_count(%L, %L, 1, %L)', '30000000-0000-4000-8000-00000000001b', 'in_room', 'add-count-key-0002')), 'err P0002');
SELECT pg_temp.expect('484 close 01b (MF-B gap already 1/1/0) after the in_room bump',
  pg_temp.exec(:host, format('SELECT * FROM public.hulc_close_night(%L)', '30000000-0000-4000-8000-00000000001b')), 'rows=1');
SELECT pg_temp.expect('484 add_count repeat of a stored key still works on a closed night',
  pg_temp.scalar(:host, format($q$SELECT public.hulc_add_count(%L, 'in_room', 9, 'add-count-key-0001')$q$, '30000000-0000-4000-8000-00000000001b')), '3');
SELECT pg_temp.expect('484 add_count a new key on a closed night is rejected',
  pg_temp.exec(:host, format('SELECT public.hulc_add_count(%L, %L, 1, %L)', '30000000-0000-4000-8000-00000000001b', 'in_room', 'add-count-key-0003')), 'err HU004');
SELECT pg_temp.expect('484 authenticated has no SELECT on count_changes and cannot insert',
  pg_temp.exec(:host, 'SELECT count(*) FROM public.hulc_count_changes')
  || '/' || pg_temp.exec(:host, $$INSERT INTO public.hulc_count_changes (night_id, kind, idempotency_key, delta, result) VALUES ('30000000-0000-4000-8000-00000000001b', 'in_room', 'add-count-key-xxxx', 1, 1)$$),
  'err 42501/err 42501');

-- 484 accept_agreement / acceptances RLS
SELECT pg_temp.expect('484 core1 can accept the agreement',
  pg_temp.exec(:core1, $$SELECT version FROM public.hulc_accept_agreement('2026-12-draft-1')$$), 'rows=1');
SELECT pg_temp.expect('484 core1 re-accept keeps the original timestamp',
  pg_temp.scalar(:core1, $$SELECT (accepted_at = (SELECT accepted_at FROM public.hulc_confidentiality_acceptances WHERE user_id = 'a0000000-0000-4000-8000-000000000006' AND version = '2026-12-draft-1'))::text FROM public.hulc_accept_agreement('2026-12-draft-1')$$), 'true');
SELECT pg_temp.expect('484 core1 can SELECT their own acceptance; a captain cannot read it',
  pg_temp.scalar(:core1, $$SELECT count(*)::text FROM public.hulc_confidentiality_acceptances WHERE user_id = 'a0000000-0000-4000-8000-000000000006'$$)
  || '/' || pg_temp.scalar(:campuscap, $$SELECT count(*)::text FROM public.hulc_confidentiality_acceptances WHERE user_id = 'a0000000-0000-4000-8000-000000000006'$$),
  '1/0');
SELECT pg_temp.expect('484 national admin and FFSA admin can read acceptances; a captain can read their own after they accept',
  pg_temp.scalar(:national, $$SELECT count(*)::text FROM public.hulc_confidentiality_acceptances WHERE user_id = 'a0000000-0000-4000-8000-000000000006'$$)
  || '/' || pg_temp.scalar(:admin, $$SELECT count(*)::text FROM public.hulc_confidentiality_acceptances WHERE user_id = 'a0000000-0000-4000-8000-000000000006'$$)
  || '/' || pg_temp.exec(:campuscap, $$SELECT version FROM public.hulc_accept_agreement('2026-12-draft-1')$$)
  || '/' || pg_temp.scalar(:campuscap, $$SELECT count(*)::text FROM public.hulc_confidentiality_acceptances WHERE user_id = 'a0000000-0000-4000-8000-000000000005'$$)
  || '/' || pg_temp.scalar(:campuscap, $$SELECT count(*)::text FROM public.hulc_confidentiality_acceptances WHERE user_id = 'a0000000-0000-4000-8000-000000000006'$$),
  '1/1/rows=1/1/0');
SELECT pg_temp.expect('484 no direct INSERT on acceptances and a blank version is rejected',
  pg_temp.exec(:core1, $$INSERT INTO public.hulc_confidentiality_acceptances (user_id, version) VALUES ('a0000000-0000-4000-8000-000000000006', 'v2')$$)
  || '/' || pg_temp.exec(:core1, $$SELECT public.hulc_accept_agreement('')$$),
  'err 42501/err 22023');

-- 484 display_names
SELECT pg_temp.expect('484 display_names: a host sees themselves, not a dept member or scoped admin',
  pg_temp.scalar(:host, $$SELECT coalesce(string_agg(display_name, ',' ORDER BY display_name), '') FROM public.hulc_display_names(ARRAY['a0000000-0000-4000-8000-00000000000f','a0000000-0000-4000-8000-000000000010','a0000000-0000-4000-8000-00000000000a']::uuid[])$$),
  'Host');
SELECT pg_temp.expect('484 display_names: FFSA admin sees every requested id',
  pg_temp.scalar(:admin, $$SELECT string_agg(display_name, ',' ORDER BY display_name) FROM public.hulc_display_names(ARRAY['a0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000006','a0000000-0000-4000-8000-00000000000a']::uuid[])$$),
  'Admin,Core One,Host');
SELECT pg_temp.expect('484 display_names: core1 sees themselves and a host in their area, not a dept member',
  pg_temp.scalar(:core1, $$SELECT string_agg(display_name, ',' ORDER BY display_name) FROM public.hulc_display_names(ARRAY['a0000000-0000-4000-8000-00000000000f','a0000000-0000-4000-8000-000000000006','a0000000-0000-4000-8000-00000000000a']::uuid[])$$),
  'Core One,Host');
SELECT pg_temp.expect('484 display_names of NULL is zero rows',
  pg_temp.scalar(:admin, $$SELECT count(*)::text FROM public.hulc_display_names(NULL)$$), '0');

-- 484 ensure_night_link (use open 01d)
SELECT pg_temp.expect('484 ensure_night_link creates a 32-char token for the host',
  pg_temp.scalar(:host, format($q$SELECT length(token)::text || '/' || (revoked_at IS NULL)::text FROM public.hulc_ensure_night_link(%L, false)$q$, '30000000-0000-4000-8000-00000000001d')),
  '32/true');
SELECT pg_temp.scalar(:host, format($q$SELECT token FROM public.hulc_ensure_night_link(%L, false)$q$, '30000000-0000-4000-8000-00000000001d')) AS lnk_tok;
\gset
SELECT pg_temp.expect('484 ensure_night_link is idempotent when rotate is false',
  pg_temp.scalar(:host, format($q$SELECT token FROM public.hulc_ensure_night_link(%L, false)$q$, '30000000-0000-4000-8000-00000000001d')),
  :'lnk_tok');
SELECT pg_temp.expect('484 ensure_night_link: a host cannot rotate (42501), the token is unchanged',
  pg_temp.exec(:host, format('SELECT * FROM public.hulc_ensure_night_link(%L, true)', '30000000-0000-4000-8000-00000000001d'))
  || '/' || (SELECT (token = :'lnk_tok')::text FROM public.hulc_connect_links WHERE night_id = '30000000-0000-4000-8000-00000000001d' AND revoked_at IS NULL),
  'err 42501/true');
SELECT pg_temp.expect('484 ensure_night_link rotate (campus captain) issues a new token',
  pg_temp.scalar(:campuscap, format($q$SELECT (token <> %L)::text FROM public.hulc_ensure_night_link(%L, true)$q$, :'lnk_tok', '30000000-0000-4000-8000-00000000001d')),
  'true');
SELECT pg_temp.expect('484 ensure_night_link revoke leaves the old token revoked',
  (SELECT count(*)::text FROM public.hulc_connect_links WHERE night_id = '30000000-0000-4000-8000-00000000001d' AND revoked_at IS NOT NULL AND token = :'lnk_tok'),
  '1');
SELECT pg_temp.expect('484 ensure_night_link: a stranger gets P0002; a core-team member cannot run the night',
  pg_temp.exec(:member, format('SELECT * FROM public.hulc_ensure_night_link(%L, false)', '30000000-0000-4000-8000-00000000001d'))
  || '/' || pg_temp.exec(:core1, format('SELECT * FROM public.hulc_ensure_night_link(%L, false)', '30000000-0000-4000-8000-00000000001d')),
  'err P0002/err 42501');
SELECT pg_temp.expect('484 authenticated has no direct SELECT on connect_links',
  pg_temp.exec(:host, 'SELECT count(*) FROM public.hulc_connect_links'), 'err 42501');

-- 484 lock_invite
INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES
  ('b0000000-0000-4000-8000-000000000001', 'Invite.User@Test.example', '{"hulc_invite": true}'::jsonb),
  ('b0000000-0000-4000-8000-000000000002', 'plain.user@test.example', '{}'::jsonb);
SELECT pg_temp.expect('484 find_auth_user_by_email is service-role only',
  has_function_privilege('anon', 'public.hulc_find_auth_user_by_email(text)', 'EXECUTE')::text
  || has_function_privilege('authenticated', 'public.hulc_find_auth_user_by_email(text)', 'EXECUTE')::text
  || has_function_privilege('service_role', 'public.hulc_find_auth_user_by_email(text)', 'EXECUTE')::text
  || pg_temp.exec('anon', $$SELECT * FROM public.hulc_find_auth_user_by_email('invite.user@test.example')$$)
  || '/' || pg_temp.exec(:host, $$SELECT * FROM public.hulc_find_auth_user_by_email('invite.user@test.example')$$),
  'falsefalsetrueerr 42501/err 42501');

SELECT pg_temp.expect('484 find_auth_user_by_email mixed-case email matches and returns only the hulc_invite marker',
  pg_temp.scalar('service', $$SELECT id::text || '/' || hulc_invite::text FROM public.hulc_find_auth_user_by_email('INVITE.user@test.example')$$),
  'b0000000-0000-4000-8000-000000000001/true');
SELECT pg_temp.expect('484 find_auth_user_by_email with no marker returns hulc_invite false, unknown email is zero rows',
  pg_temp.scalar('service', $$SELECT coalesce(hulc_invite::text, 'null') FROM public.hulc_find_auth_user_by_email('plain.user@test.example')$$)
  || '/' || pg_temp.scalar('service', $$SELECT count(*)::text FROM public.hulc_find_auth_user_by_email('nobody@test.example')$$),
  'false/0');
-- Two auth.users rows, same email. Earlier created_at has the later id, so
-- ORDER BY id alone would be the wrong first row.
INSERT INTO auth.users (id, email, raw_app_meta_data, created_at) VALUES
  ('b0000000-0000-4000-8000-00000000000c', 'Dup.User@test.example', '{"hulc_invite": true}'::jsonb, '2026-01-02 00:00:00+00'),
  ('b0000000-0000-4000-8000-00000000000d', 'dup.user@test.example', '{}'::jsonb, '2026-01-01 00:00:00+00');
SELECT pg_temp.expect('484 find_auth_user_by_email is deterministic: ORDER BY created_at, id (earlier row first, even with a later id)',
  pg_temp.scalar('service', $$SELECT array_to_string(ARRAY(SELECT id::text || '/' || hulc_invite::text FROM public.hulc_find_auth_user_by_email('DUP.user@test.example')), ',')$$),
  'b0000000-0000-4000-8000-00000000000d/false,b0000000-0000-4000-8000-00000000000c/true');

SELECT pg_temp.expect('484 hulc_lock_invite is gone (replaced by hulc_invite_grant)',
  (to_regprocedure('public.hulc_lock_invite(text)') IS NULL)::text, 'true');
SELECT pg_temp.expect('484 live grant unique index still rejects a second unrevoked grant (23505)',
  pg_temp.exec('service', $$INSERT INTO public.hulc_roles (user_id, role, scope_type, campus_id) VALUES ('a0000000-0000-4000-8000-000000000006', 'core_team', 'campus', '20000000-0000-4000-8000-000000000001')$$),
  'err 23505');

-- 484 assign_owner: current owner may pass NULL; trigger writes the timeline; other core cannot.
SELECT count(*)::int AS p2_own_n FROM public.hulc_timeline
 WHERE person_id = '40000000-0000-4000-8000-000000000002' AND kind = 'owner_changed';
\gset
SELECT pg_temp.expect('484 core2 cannot unassign a person they do not own',
  pg_temp.exec(:core2, $$SELECT public.hulc_assign_owner('40000000-0000-4000-8000-000000000002', NULL)$$), 'err P0002');
SELECT pg_temp.expect('484 current owner can unassign with NULL',
  pg_temp.scalar(:core1, $$SELECT coalesce(owner_user_id::text, 'none') FROM public.hulc_assign_owner('40000000-0000-4000-8000-000000000002', NULL)$$), 'none');
SELECT pg_temp.expect('484 unassign wrote exactly one owner_changed timeline row via the trigger',
  (SELECT (count(*) = :p2_own_n + 1)::text FROM public.hulc_timeline
    WHERE person_id = '40000000-0000-4000-8000-000000000002' AND kind = 'owner_changed'),
  'true');

-- ══════════════════════════════════════════════════════════
-- Revision 8 (Review R5 + Lead / Backend round)
-- ══════════════════════════════════════════════════════════
\set r5c1 '''20000000-0000-4000-8000-000000000001'''
\set r5cap2 '''a0000000-0000-4000-8000-0000000000c2'''

-- MF-1: the stub matches prod (pgcrypto in extensions, not public).
SELECT pg_temp.expect('MF-1 pgcrypto is in schema extensions only, like prod',
  (to_regprocedure('public.gen_random_bytes(integer)') IS NULL)::text || '/' || (to_regprocedure('extensions.gen_random_bytes(integer)') IS NOT NULL)::text,
  'true/true');

-- Fixtures
INSERT INTO public.users (id, email, is_active, display_name)
  VALUES ('a0000000-0000-4000-8000-0000000000c2', 'cap2@test', true, 'Cap Two');
INSERT INTO public.hulc_roles (user_id, role, scope_type, campus_id, expires_at) VALUES
  ('a0000000-0000-4000-8000-0000000000c2', 'captain', 'campus', '20000000-0000-4000-8000-000000000002', NULL),
  ('a0000000-0000-4000-8000-0000000000c2', 'host',    'campus', '20000000-0000-4000-8000-000000000001', now() + interval '7 days');
INSERT INTO public.hulc_people (id, campus_id, inbox_scope, first_name, is_minor, first_source) VALUES
  ('40000000-0000-4000-8000-0000000008a1', '20000000-0000-4000-8000-000000000001', 'campus', 'R5P1', false, 'connect_card'),
  ('40000000-0000-4000-8000-0000000008a2', '20000000-0000-4000-8000-000000000001', 'campus', 'R5P2', false, 'connect_card'),
  ('40000000-0000-4000-8000-0000000008a3', '20000000-0000-4000-8000-000000000002', 'campus', 'R5P3', false, 'connect_card'),
  ('40000000-0000-4000-8000-0000000008a4', '20000000-0000-4000-8000-000000000002', 'campus', 'R5P4', false, 'connect_card'),
  ('40000000-0000-4000-8000-0000000008a6', '20000000-0000-4000-8000-000000000001', 'campus', 'R5P6', false, 'connect_card'),
  ('40000000-0000-4000-8000-0000000008a7', '20000000-0000-4000-8000-000000000001', 'campus', 'R5P7', false, 'connect_card'),
  ('40000000-0000-4000-8000-0000000008a8', '20000000-0000-4000-8000-000000000003', 'campus', 'R5P8', false, 'connect_card');
INSERT INTO public.hulc_people (id, campus_id, inbox_scope, first_name, is_minor, first_source, side_state, opted_out_at) VALUES
  ('40000000-0000-4000-8000-0000000008a5', '20000000-0000-4000-8000-000000000001', 'campus', 'R5P5', false, 'connect_card', 'opted_out', now());
INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164) VALUES
  ('40000000-0000-4000-8000-0000000008a1', '+27720000001'),
  ('40000000-0000-4000-8000-0000000008a2', '+27720000002'),
  ('40000000-0000-4000-8000-0000000008a3', '+27720000003'),
  ('40000000-0000-4000-8000-0000000008a4', '+27720000004'),
  ('40000000-0000-4000-8000-0000000008a5', '+27720000005'),
  ('40000000-0000-4000-8000-0000000008a6', '+27720000006'),
  ('40000000-0000-4000-8000-0000000008a7', '+27720000007'),
  ('40000000-0000-4000-8000-0000000008a8', '+27720000008');
UPDATE public.hulc_people SET merged_into = '40000000-0000-4000-8000-0000000008a3' WHERE id = '40000000-0000-4000-8000-0000000008a4';
UPDATE public.hulc_people SET merged_into = '40000000-0000-4000-8000-0000000008a6' WHERE id = '40000000-0000-4000-8000-0000000008a7';
UPDATE public.hulc_people SET owner_user_id = 'a0000000-0000-4000-8000-00000000000c' WHERE id = '40000000-0000-4000-8000-0000000008a2';

-- A night at C1 hosted by the host (and optionally cap2).
CREATE FUNCTION pg_temp.r5night(sfx text, with_cap2 boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v uuid := ('30000000-0000-4000-8000-0000000009' || sfx)::uuid;
BEGIN
  INSERT INTO public.hulc_nights (id, campus_id, night_type_id)
  SELECT v, '20000000-0000-4000-8000-000000000001', t.id FROM public.hulc_night_types t WHERE t.slug = 'jesus_night';
  INSERT INTO public.hulc_night_hosts (night_id, user_id) VALUES (v, 'a0000000-0000-4000-8000-00000000000a');
  IF with_cap2 THEN
    INSERT INTO public.hulc_night_hosts (night_id, user_id) VALUES (v, 'a0000000-0000-4000-8000-0000000000c2');
  END IF;
END $$;
-- Host-added capture (service role). key suffix must make a 16+ char key.
CREATE FUNCTION pg_temp.r5add(label text, sfx text, num text, extra text DEFAULT '')
RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.cap(label, format('{"idempotency_key":"r5key-%s-0000000000","source":"host_added","night_id":"30000000-0000-4000-8000-0000000009%s","first_name":"Zed","whatsapp_e164":"%s"%s}', label, sfx, num, extra));
$$;
CREATE FUNCTION pg_temp.r5card(label text, sfx text, num text, uid text DEFAULT NULL)
RETURNS text LANGUAGE sql AS $$
  SELECT CASE WHEN uid IS NULL
    THEN pg_temp.cap(label, format('{"idempotency_key":"r5key-%s-0000000000","source":"connect_card","night_id":"30000000-0000-4000-8000-0000000009%s","first_name":"Who","whatsapp_e164":"%s"}', label, sfx, num))
    ELSE pg_temp.capture_as(uid, label, format('{"idempotency_key":"r5key-%s-0000000000","source":"connect_card","night_id":"30000000-0000-4000-8000-0000000009%s","first_name":"Who","whatsapp_e164":"%s"}', label, sfx, num))
  END;
$$;
CREATE FUNCTION pg_temp.r5close(who text, sfx text)
RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.scalar(who, format('SELECT people_added || ''/'' || with_owner || ''/'' || waiting_for_owner FROM public.hulc_close_night(%L)', '30000000-0000-4000-8000-0000000009' || sfx));
$$;
CREATE FUNCTION pg_temp.r5added(who text, sfx text)
RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.scalar(who, format($q$SELECT added::text FROM public.hulc_night_gap_status(%L) WHERE kind = 'gave_life'$q$, '30000000-0000-4000-8000-0000000009' || sfx));
$$;
CREATE FUNCTION pg_temp.r5counts(who text, sfx text)
RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.scalar(who, format('SELECT people_added::text FROM public.hulc_night_capture_counts(%L)', '30000000-0000-4000-8000-0000000009' || sfx));
$$;
CREATE FUNCTION pg_temp.r5nid(sfx text) RETURNS uuid LANGUAGE sql AS $$ SELECT ('30000000-0000-4000-8000-0000000009' || sfx)::uuid $$;

-- ── MF-3: host-level people_added is per typed number, never merged ──
SELECT pg_temp.r5night(t) FROM unnest(ARRAY['01','02','03','04','05']) t;
SELECT pg_temp.r5add('s1a1', '01', '+27720000101');
SELECT pg_temp.r5add('s1a2', '01', '+27720000102');
SELECT pg_temp.r5add('s1b1', '02', '+27720000003');  -- R5P3 (C2)
SELECT pg_temp.r5add('s1b2', '02', '+27720000004');  -- R5P4, merged into R5P3
SELECT pg_temp.r5add('s1c1', '03', '+27720000006');  -- R5P6 (C1)
SELECT pg_temp.r5add('s1c2', '03', '+27720000007');  -- R5P7 merged into R5P6
SELECT pg_temp.r5add('s1d1', '04', '+27720000003');
SELECT pg_temp.r5add('s1d2', '04', '+27720000008');  -- R5P8 (C3)
SELECT pg_temp.r5add('s1e1', '05', '+27720000002');  -- R5P2, owned
SELECT pg_temp.r5add('s1e2', '05', '+27720000002');  -- same number again (new key)
SELECT pg_temp.expect('MF-3 host people_added: new+new / other-campus merged pair / same-campus merged pair / two other-campus / same owned number twice',
  (SELECT string_agg(pg_temp.r5counts(:host, t), '/' ORDER BY t) FROM unnest(ARRAY['01','02','03','04','05']) t), '2/2/2/2/1');
SELECT pg_temp.expect('MF-3 captain people_added keeps the distinct-person count (merged pairs collapse)',
  (SELECT string_agg(pg_temp.r5counts(:campuscap, t), '/' ORDER BY t) FROM unnest(ARRAY['01','02','03','04','05']) t), '2/1/1/2/1');
SELECT pg_temp.expect('MF-3 region captain, national admin and FFSA admin also keep distinct people',
  pg_temp.r5counts(:regioncap, '02') || '/' || pg_temp.r5counts(:national, '02') || '/' || pg_temp.r5counts(:admin, '03'), '1/1/1');
SELECT pg_temp.expect('MF-3 host close people_added on the same five nights: N/0/N, never merged',
  (SELECT string_agg(pg_temp.r5close(:host, t), ' ' ORDER BY t) FROM unnest(ARRAY['01','02','03','04','05']) t), '2/0/2 2/0/2 2/0/2 2/0/2 1/0/1');
SELECT pg_temp.expect('MF-3 captain re-reading the closed merged-pair night sees one person; the owned night splits',
  pg_temp.r5close(:campuscap, '02') || ' ' || pg_temp.r5close(:campuscap, '05'), '1/0/1 1/1/0');
SELECT pg_temp.expect('MF-3 host-level people_added is identical in the host list length when numbers differ',
  pg_temp.scalar(:host, format('SELECT count(*)::text FROM public.hulc_host_night_people(%L)', pg_temp.r5nid('02'))), '2');

-- ── Gap added: identical for every match type (one per typed number) ──
SELECT pg_temp.r5night(t) FROM unnest(ARRAY['11','12','13','14','15','16']) t;
SELECT pg_temp.r5add('g1', '11', '+27720000131', ',"responses":["gave_life"]');   -- new person
SELECT pg_temp.r5add('g2', '12', '+27720000001', ',"responses":["gave_life"]');   -- same campus, unowned
SELECT pg_temp.r5add('g3', '13', '+27720000002', ',"responses":["gave_life"]');   -- same campus, owned
SELECT pg_temp.r5add('g4', '14', '+27720000003', ',"responses":["gave_life"]');   -- other campus (held)
SELECT pg_temp.r5add('g5', '15', '+27720000005', ',"responses":["gave_life"]');   -- opted out (held)
SELECT pg_temp.r5add('g6a', '16', '+27720000132', ',"responses":["gave_life"]');
SELECT pg_temp.r5add('g6b', '16', '+27720000132', ',"responses":["gave_life"]');  -- same number again
SELECT pg_temp.expect('gap added gave_life is 1 for new / same-campus / owned / other-campus / opted-out / same number twice (host)',
  (SELECT string_agg(pg_temp.r5added(:host, t), '/' ORDER BY t) FROM unnest(ARRAY['11','12','13','14','15','16']) t), '1/1/1/1/1/1');
SELECT pg_temp.expect('gap added is the same for a captain and an FFSA admin',
  (SELECT string_agg(pg_temp.r5added(:campuscap, t) || pg_temp.r5added(:admin, t), '/' ORDER BY t) FROM unnest(ARRAY['11','12','13','14','15','16']) t), '11/11/11/11/11/11');
SELECT pg_temp.expect('gap counted gap: a night with a counter of 1 closes for each type (missing 0 everywhere)',
  (SELECT string_agg(pg_temp.scalar(:host, format($q$SELECT coalesce(sum(missing),0)::text FROM public.hulc_night_gap_status(%L)$q$, pg_temp.r5nid(t))), '/' ORDER BY t) FROM unnest(ARRAY['11','12','13','14','15','16']) t), '0/0/0/0/0/0');

-- ── Lead 1: captain sees real names of in-scope people; OOS stays redacted ──
SELECT pg_temp.r5night('21', true);
SELECT pg_temp.r5card('r5l1a', '21', '+27720000001');    -- in-scope match (R5P1)
SELECT pg_temp.r5card('r5l1b', '21', '+27720000111');    -- new person (typed name Who)
SELECT pg_temp.r5card('r5l1c', '21', '+27720000003');    -- other-campus match (held)
SELECT pg_temp.expect('Lead1 host-level list: every self-submitted card is Card guest',
  pg_temp.scalar(:host, format($q$SELECT string_agg(first_name, ',' ORDER BY first_name) FROM public.hulc_host_night_people(%L)$q$, pg_temp.r5nid('21'))), 'Card guest,Card guest,Card guest');
SELECT pg_temp.expect('Lead1 campus captain, region captain, national, admin see real names of in-scope people; the OOS match stays Card guest',
  pg_temp.scalar(:campuscap, format($q$SELECT string_agg(first_name, ',' ORDER BY first_name) FROM public.hulc_host_night_people(%L)$q$, pg_temp.r5nid('21')))
  || '|' || pg_temp.scalar(:regioncap, format($q$SELECT string_agg(first_name, ',' ORDER BY first_name) FROM public.hulc_host_night_people(%L)$q$, pg_temp.r5nid('21')))
  || '|' || pg_temp.scalar(:national, format($q$SELECT string_agg(first_name, ',' ORDER BY first_name) FROM public.hulc_host_night_people(%L)$q$, pg_temp.r5nid('21')))
  || '|' || pg_temp.scalar(:admin, format($q$SELECT string_agg(first_name, ',' ORDER BY first_name) FROM public.hulc_host_night_people(%L)$q$, pg_temp.r5nid('21'))),
  'Card guest,R5P1,Who|Card guest,R5P1,Who|Card guest,R5P1,Who|Card guest,R5P1,Who');
SELECT pg_temp.expect('Lead1 a captain of another campus who hosts this night is host-level: Card guest',
  pg_temp.scalar(:r5cap2, format($q$SELECT string_agg(first_name, ',' ORDER BY first_name) FROM public.hulc_host_night_people(%L)$q$, pg_temp.r5nid('21'))), 'Card guest,Card guest,Card guest');
SELECT pg_temp.expect('Lead1 person_id and stage stay NULL even for the captain',
  pg_temp.scalar(:campuscap, format($q$SELECT count(*) FILTER (WHERE person_id IS NOT NULL OR stage IS NOT NULL)::text FROM public.hulc_host_night_people(%L)$q$, pg_temp.r5nid('21'))), '0');

-- ── MF-2: per-row scoped gate on attach / confirm; scoped capture redaction ──
SELECT pg_temp.r5night('31', true);
SELECT pg_temp.r5add('z1', '31', '+27720000121', ',"responses":["gave_life"]');   -- new person, C1 night
SELECT pg_temp.r5add('z2', '31', '+27720000001', ',"responses":["gave_life"]');   -- in-scope R5P1
SELECT pg_temp.r5add('z4', '31', '+27720000008', ',"responses":["gave_life"]');   -- C3 person, held
SELECT pg_temp.r5add('z3', '31', '+27720000003', ',"responses":["gave_life"]');   -- C2 person, held (cap2 covers C2)
SELECT pg_temp.expect('MF-2 dual-role (C2 captain + C1 host) attach: new / in-scope C1 / C3 held are P0002 (covers neither the night nor the person)',
  pg_temp.exec(:r5cap2, format('SELECT public.hulc_attach_held_capture(%L, %L)', pg_temp.capval('z1', 'capture_id'), 'x'))
  || '/' || pg_temp.exec(:r5cap2, format('SELECT public.hulc_attach_held_capture(%L, %L)', pg_temp.capval('z2', 'capture_id'), 'x'))
  || '/' || pg_temp.exec(:r5cap2, format('SELECT public.hulc_attach_held_capture(%L, %L)', pg_temp.capval('z4', 'capture_id'), 'x')),
  'err P0002/err P0002/err P0002');
SELECT pg_temp.expect('MF-2 the same dual-role user cannot read held captures for that night (so P0002 leaks nothing new)',
  pg_temp.exec(:r5cap2, format('SELECT * FROM public.hulc_night_held_captures(%L)', pg_temp.r5nid('31'))), 'err 42501');
SELECT pg_temp.expect('MF-2 blank reason by the dual-role user on an uncovered row is the same P0002',
  pg_temp.exec(:r5cap2, format('SELECT public.hulc_attach_held_capture(%L, %L)', pg_temp.capval('z4', 'capture_id'), '')), 'err P0002');
SELECT pg_temp.expect('MF-2 the C1 night captain: new row is 22023 (already attached), C3 held row is P0002 (does not cover the person)',
  pg_temp.exec(:campuscap, format('SELECT public.hulc_attach_held_capture(%L, %L)', pg_temp.capval('z1', 'capture_id'), 'x'))
  || '/' || pg_temp.exec(:campuscap, format('SELECT public.hulc_attach_held_capture(%L, %L)', pg_temp.capval('z4', 'capture_id'), 'x')),
  'err 22023/err P0002');
SELECT pg_temp.expect('MF-2 the C2 captain can attach the held row for the C2 person they cover',
  pg_temp.exec(:r5cap2, format('SELECT public.hulc_attach_held_capture(%L, %L)', pg_temp.capval('z3', 'capture_id'), 'covers C2')), 'rows=1');
-- Confirm: reconnect request on an opted-out C1 person from a C1 night.
SELECT pg_temp.r5night('32', true);
SELECT pg_temp.expect('MF-2 opted-out consenting card files a reconnect request',
  pg_temp.cap('z5', '{"idempotency_key":"r5key-z5-0000000000","source":"connect_card","night_id":"30000000-0000-4000-8000-000000000932","first_name":"Who","whatsapp_e164":"+27720000005","responses":["healed"],"consent_given":true,"consent_text_id":"c1000000-0000-4000-8000-000000000001"}'), 'rows=1');
SELECT id AS r5_req FROM public.hulc_reconnect_requests WHERE person_id = '40000000-0000-4000-8000-0000000008a5' AND resolved_at IS NULL
\gset
SELECT pg_temp.expect('MF-2 dual-role C2 captain confirm of a request on a C1 night and a C1 person is P0002; host and core are P0002',
  pg_temp.exec(:r5cap2, format('SELECT public.hulc_confirm_reconnect(%L, %L)', :'r5_req', 'x'))
  || '/' || pg_temp.exec(:host, format('SELECT public.hulc_confirm_reconnect(%L, %L)', :'r5_req', 'x'))
  || '/' || pg_temp.exec(:core1, format('SELECT public.hulc_confirm_reconnect(%L, %L)', :'r5_req', 'x'))
  || '/' || pg_temp.exec(:r5cap2, format('SELECT public.hulc_confirm_reconnect(%L, %L)', :'r5_req', '')),
  'err P0002/err P0002/err P0002/err P0002');
SELECT pg_temp.expect('MF-2 the C1 captain still confirms it',
  pg_temp.exec(:campuscap, format('SELECT public.hulc_confirm_reconnect(%L, %L)', :'r5_req', 'ok')), 'rows=1');
-- Capture redaction by JWT
SELECT pg_temp.r5night('33', true);
SELECT pg_temp.expect('MF-2 capture via a JWT: C2 captain hosting a C1 night, plain host, C1 captain, region captain, no JWT',
  pg_temp.capture_as('a0000000-0000-4000-8000-0000000000c2', 's4x', '{"idempotency_key":"r5key-s4x-0000000000","source":"host_added","night_id":"30000000-0000-4000-8000-000000000933","first_name":"Zed","whatsapp_e164":"+27720000002"}')
  || pg_temp.capture_as('a0000000-0000-4000-8000-00000000000a', 's4h', '{"idempotency_key":"r5key-s4h-0000000000","source":"host_added","night_id":"30000000-0000-4000-8000-000000000933","first_name":"Zed","whatsapp_e164":"+27720000002"}')
  || pg_temp.capture_as('a0000000-0000-4000-8000-000000000005', 's4c', '{"idempotency_key":"r5key-s4c-0000000000","source":"host_added","night_id":"30000000-0000-4000-8000-000000000933","first_name":"Zed","whatsapp_e164":"+27720000002"}')
  || pg_temp.capture_as('a0000000-0000-4000-8000-000000000004', 's4r', '{"idempotency_key":"r5key-s4r-0000000000","source":"host_added","night_id":"30000000-0000-4000-8000-000000000933","first_name":"Zed","whatsapp_e164":"+27720000002"}')
  || pg_temp.cap('s4s', '{"idempotency_key":"r5key-s4s-0000000000","source":"host_added","night_id":"30000000-0000-4000-8000-000000000933","first_name":"Zed","whatsapp_e164":"+27720000002"}'),
  'rows=1rows=1rows=1rows=1rows=1');
SELECT pg_temp.expect('MF-2 outcome:owner per caller (cap2 redacted, host redacted, C1 captain / region captain / service full)',
  (SELECT string_agg(label || '=' || outcome || ':' || coalesce(owner_user_id::text, '~') || ':' || coalesce(person_id::text, '~'), ' ' ORDER BY label) FROM caps WHERE label IN ('s4x','s4h','s4c','s4r','s4s')),
  's4c=matched:a0000000-0000-4000-8000-00000000000c:40000000-0000-4000-8000-0000000008a2 s4h=created:~:~ s4r=matched:a0000000-0000-4000-8000-00000000000c:40000000-0000-4000-8000-0000000008a2 s4s=matched:a0000000-0000-4000-8000-00000000000c:40000000-0000-4000-8000-0000000008a2 s4x=created:~:~');
SELECT pg_temp.capture_as('a0000000-0000-4000-8000-00000000000a', 's4h2', '{"idempotency_key":"r5key-s4h-0000000000","source":"host_added","night_id":"30000000-0000-4000-8000-000000000933","first_name":"Zed","whatsapp_e164":"+27720000002"}');
SELECT pg_temp.capture_as('a0000000-0000-4000-8000-000000000005', 's4c2', '{"idempotency_key":"r5key-s4h-0000000000","source":"host_added","night_id":"30000000-0000-4000-8000-000000000933","first_name":"Zed","whatsapp_e164":"+27720000002"}');
SELECT pg_temp.expect('MF-2 replay of a saved capture: host stays redacted (created), the covering captain sees already_saved',
  (SELECT outcome FROM caps WHERE label = 's4h2') || '/' || (SELECT outcome FROM caps WHERE label = 's4c2'), 'created/already_saved');

-- ── N1: an inbox member cannot "release" an unowned person (NULL logic) ──
SELECT pg_temp.expect('N1 inbox core assign_owner(unowned, NULL) is rejected (42501), not a silent no-op write',
  pg_temp.exec(:core1, $$SELECT public.hulc_assign_owner('40000000-0000-4000-8000-0000000008a1', NULL)$$), 'err 42501');
SELECT pg_temp.expect('N1 and nothing was written (updated_by unchanged)',
  (SELECT (updated_by IS NULL OR updated_by <> 'a0000000-0000-4000-8000-000000000006')::text FROM public.hulc_people WHERE id = '40000000-0000-4000-8000-0000000008a1'), 'true');
SELECT pg_temp.expect('N1 a captain may still pass NULL on an unowned person',
  pg_temp.exec(:campuscap, $$SELECT public.hulc_assign_owner('40000000-0000-4000-8000-0000000008a1', NULL)$$), 'rows=1');

-- ── N2: display_names timeline-actor branch follows the row's visibility ──
SELECT pg_temp.r5night('41');
SELECT pg_temp.expect('N2 host captures a C2 person (out_of_scope_capture timeline row, actor = host)',
  pg_temp.cap('n2', '{"idempotency_key":"r5key-n2-0000000000","source":"host_added","night_id":"30000000-0000-4000-8000-000000000941","first_name":"Zed","whatsapp_e164":"+27720000003","captured_by":"a0000000-0000-4000-8000-00000000000a"}'), 'rows=1');
SELECT pg_temp.expect('N2 C2 core (inbox on that person) cannot read that timeline row, so the host id returns nothing',
  pg_temp.scalar(:corewits, $$SELECT count(*)::text FROM public.hulc_display_names(ARRAY['a0000000-0000-4000-8000-00000000000a']::uuid[])$$), '0');
SELECT pg_temp.expect('N2 the C2 core can still see themselves',
  pg_temp.scalar(:corewits, $$SELECT count(*)::text FROM public.hulc_display_names(ARRAY['a0000000-0000-4000-8000-000000000009']::uuid[])$$), '1');

-- ── N4 / item 6: closed night, rotate rights, concurrency (race script) ──
SELECT pg_temp.r5night('51');
SELECT pg_temp.expect('N4 host closes an empty night, then ensure_night_link is HU004 (host and captain)',
  pg_temp.r5close(:host, '51') || ' ' || pg_temp.exec(:host, format('SELECT * FROM public.hulc_ensure_night_link(%L, false)', pg_temp.r5nid('51')))
  || ' ' || pg_temp.exec(:campuscap, format('SELECT * FROM public.hulc_ensure_night_link(%L, true)', pg_temp.r5nid('51'))),
  '0/0/0 err HU004 err HU004');
SELECT pg_temp.expect('N4 a host rotate on a closed night is 42501 (rights are checked before the night state)',
  pg_temp.exec(:host, format('SELECT * FROM public.hulc_ensure_night_link(%L, true)', pg_temp.r5nid('51'))), 'err 42501');
SELECT pg_temp.expect('N4 no link was created on the closed night',
  (SELECT count(*)::text FROM public.hulc_connect_links WHERE night_id = pg_temp.r5nid('51')), '0');
SELECT pg_temp.r5night('52', true);
SELECT pg_temp.expect('Item6 rotate false: host, and a C2 captain who hosts a C1 night, may ensure; rotate true needs a covering captain',
  pg_temp.exec(:host, format('SELECT * FROM public.hulc_ensure_night_link(%L, false)', pg_temp.r5nid('52')))
  || '/' || pg_temp.exec(:r5cap2, format('SELECT * FROM public.hulc_ensure_night_link(%L, false)', pg_temp.r5nid('52')))
  || '/' || pg_temp.exec(:host, format('SELECT * FROM public.hulc_ensure_night_link(%L, true)', pg_temp.r5nid('52')))
  || '/' || pg_temp.exec(:r5cap2, format('SELECT * FROM public.hulc_ensure_night_link(%L, true)', pg_temp.r5nid('52')))
  || '/' || pg_temp.exec(:campuscap, format('SELECT * FROM public.hulc_ensure_night_link(%L, true)', pg_temp.r5nid('52')))
  || '/' || pg_temp.exec(:regioncap, format('SELECT * FROM public.hulc_ensure_night_link(%L, true)', pg_temp.r5nid('52')))
  || '/' || pg_temp.exec(:national, format('SELECT * FROM public.hulc_ensure_night_link(%L, true)', pg_temp.r5nid('52')))
  || '/' || pg_temp.exec(:admin, format('SELECT * FROM public.hulc_ensure_night_link(%L, true)', pg_temp.r5nid('52'))),
  'rows=1/rows=1/err 42501/err 42501/rows=1/rows=1/rows=1/rows=1');
SELECT pg_temp.expect('Item6 after four rotations there is still exactly one live link and four revoked',
  (SELECT count(*) FILTER (WHERE revoked_at IS NULL)::text || '/' || count(*) FILTER (WHERE revoked_at IS NOT NULL)::text FROM public.hulc_connect_links WHERE night_id = pg_temp.r5nid('52')), '1/4');

-- ── N3: hulc_invite_grant / hulc_invite_rollback ──
\set r5u1 '''b0000000-0000-4000-8000-0000000000a1'''
\set r5u2 '''b0000000-0000-4000-8000-0000000000a2'''
\set r5u3 '''b0000000-0000-4000-8000-0000000000a3'''
\set r5u4 '''b0000000-0000-4000-8000-0000000000a4'''
SELECT pg_temp.expect('N3 invite functions are service-role only (anon / authenticated / service for grant, then rollback); a host gets 42501',
  has_function_privilege('anon', 'public.hulc_invite_grant(text,uuid,text,uuid,uuid,uuid,timestamptz,uuid,text)', 'EXECUTE')::text
  || has_function_privilege('authenticated', 'public.hulc_invite_grant(text,uuid,text,uuid,uuid,uuid,timestamptz,uuid,text)', 'EXECUTE')::text
  || has_function_privilege('service_role', 'public.hulc_invite_grant(text,uuid,text,uuid,uuid,uuid,timestamptz,uuid,text)', 'EXECUTE')::text
  || has_function_privilege('anon', 'public.hulc_invite_rollback(uuid,text)', 'EXECUTE')::text
  || has_function_privilege('authenticated', 'public.hulc_invite_rollback(uuid,text)', 'EXECUTE')::text
  || has_function_privilege('service_role', 'public.hulc_invite_rollback(uuid,text)', 'EXECUTE')::text
  || '/' || pg_temp.exec(:host, format($q$SELECT * FROM public.hulc_invite_grant('x@test.example', %L, 'member', %L, NULL, NULL, NULL, NULL, NULL)$q$, :r5u1, :r5c1))
  || '/' || pg_temp.exec(:host, format($q$SELECT * FROM public.hulc_invite_rollback(%L, 'x@test.example')$q$, :r5u1)),
  'falsefalsetruefalsefalsetrue/err 42501/err 42501');
SELECT pg_temp.expect('N3 no direct client access to the invite ledger',
  pg_temp.exec(:host, 'SELECT count(*) FROM public.hulc_invite_users'), 'err 42501');
SELECT pg_temp.expect('N3 input errors: blank email, campus and region together, night on a non-host role, night at another campus (22023); bad role is 23514',
  pg_temp.exec('service', format($q$SELECT * FROM public.hulc_invite_grant('  ', %L, 'member', %L, NULL, NULL, NULL, NULL, NULL)$q$, :r5u1, :r5c1))
  || '/' || pg_temp.exec('service', format($q$SELECT * FROM public.hulc_invite_grant('a@test.example', %L, 'captain', %L, '10000000-0000-4000-8000-000000000001', NULL, NULL, NULL, NULL)$q$, :r5u1, :r5c1))
  || '/' || pg_temp.exec('service', format($q$SELECT * FROM public.hulc_invite_grant('a@test.example', %L, 'member', %L, NULL, %L, NULL, NULL, NULL)$q$, :r5u1, :r5c1, pg_temp.r5nid('21')))
  || '/' || pg_temp.exec('service', format($q$SELECT * FROM public.hulc_invite_grant('a@test.example', %L, 'host', '20000000-0000-4000-8000-000000000002', NULL, %L, NULL, NULL, NULL)$q$, :r5u1, pg_temp.r5nid('21')))
  || '/' || pg_temp.exec('service', format($q$SELECT * FROM public.hulc_invite_grant('a@test.example', %L, 'bogus', %L, NULL, NULL, NULL, NULL, NULL)$q$, :r5u1, :r5c1)),
  'err 22023/err 22023/err 22023/err 22023/err 23514');
SELECT pg_temp.expect('N3 a failed invite leaves no users row and no ledger row behind',
  (SELECT count(*)::text FROM public.users WHERE id = :r5u1) || '/' || (SELECT count(*)::text FROM public.hulc_invite_users WHERE user_id = :r5u1), '0/0');
SELECT pg_temp.scalar('service', format($q$SELECT created::text || '/' || role || '/' || scope_type || '/' || (granted_by IS NOT NULL)::text FROM public.hulc_invite_grant('New.Invite@Test.example', %L, 'member', %L, NULL, NULL, NULL, %L, 'welcome')$q$, :r5u1, :r5c1, :admin)) AS r5_inv1
\gset
SELECT pg_temp.expect('N3 first invite: created, grant row returned, email stored lower-case, ledger row written',
  :'r5_inv1' || '/' || (SELECT email FROM public.users WHERE id = :r5u1)
  || '/' || (SELECT count(*)::text FROM public.hulc_invite_users WHERE user_id = :r5u1),
  'true/member/campus/true/new.invite@test.example/1');
SELECT id AS r5_grant1 FROM public.hulc_roles WHERE user_id = :r5u1
\gset
SELECT pg_temp.expect('N3 re-invite is idempotent: same grant, created false, one grant, one ledger row',
  pg_temp.scalar('service', format($q$SELECT (id = %L)::text || '/' || created::text FROM public.hulc_invite_grant('new.invite@test.example', %L, 'member', %L, NULL, NULL, NULL, %L, 'again')$q$, :'r5_grant1', :r5u1, :r5c1, :admin))
  || '/' || (SELECT count(*)::text FROM public.hulc_roles WHERE user_id = :r5u1)
  || '/' || (SELECT count(*)::text FROM public.hulc_invite_users WHERE user_id = :r5u1),
  'true/false/1/1');
SELECT pg_temp.scalar('service', format($q$SELECT created::text FROM public.hulc_invite_grant('new.invite@test.example', %L, 'host', %L, NULL, %L, now() + interval '3 days', %L, NULL)$q$, :r5u1, :r5c1, pg_temp.r5nid('21'), :admin)) AS r5_inv2
\gset
SELECT pg_temp.expect('N3 host invite for a night: created, hulc_night_hosts row, expiry set',
  :'r5_inv2' || '/' || (SELECT count(*)::text FROM public.hulc_night_hosts WHERE user_id = :r5u1 AND night_id = pg_temp.r5nid('21')),
  'true/1');
SELECT pg_temp.scalar('service', format($q$SELECT created::text || '/' || (expires_at > now() + interval '9 days')::text FROM public.hulc_invite_grant('new.invite@test.example', %L, 'host', %L, NULL, %L, now() + interval '10 days', %L, NULL)$q$, :r5u1, :r5c1, pg_temp.r5nid('31'), :admin)) AS r5_inv3
\gset
SELECT pg_temp.expect('N3 host invite for a later night: created false, expiry extended, second night added, still one host grant',
  :'r5_inv3' || '/' || (SELECT count(*)::text FROM public.hulc_night_hosts WHERE user_id = :r5u1)
  || '/' || (SELECT count(*)::text FROM public.hulc_roles WHERE user_id = :r5u1 AND role = 'host' AND revoked_at IS NULL),
  'false/true/2/1');
SELECT pg_temp.expect('N3 an earlier host window does not shorten the expiry',
  pg_temp.scalar('service', format($q$SELECT (expires_at > now() + interval '9 days')::text FROM public.hulc_invite_grant('new.invite@test.example', %L, 'host', %L, NULL, %L, now() + interval '1 day', %L, NULL)$q$, :r5u1, :r5c1, pg_temp.r5nid('21'), :admin)), 'true');
SELECT pg_temp.expect('N3 rollback is refused when any role exists: returns (false, true, has_roles) and the users row stays',
  pg_temp.scalar('service', format($q$SELECT users_row_deleted::text || '/' || has_roles::text || '/' || status FROM public.hulc_invite_rollback(%L, 'new.invite@test.example')$q$, :r5u1))
  || '/' || (SELECT count(*)::text FROM public.users WHERE id = :r5u1),
  'false/true/has_roles/1');
SELECT pg_temp.expect('N3 rollback is refused even when the only role is revoked',
  (SELECT 1 FROM (SELECT set_config('hulc.t', '1', true)) x)::text
  || pg_temp.exec('postgres', format($q$UPDATE public.hulc_roles SET revoked_at = now() WHERE user_id = %L$q$, :r5u1))
  || '/' || pg_temp.scalar('service', format($q$SELECT users_row_deleted::text || '/' || has_roles::text || '/' || status FROM public.hulc_invite_rollback(%L, 'new.invite@test.example')$q$, :r5u1)),
  '1rows=2/false/true/has_roles');
-- A user the invite created whose grant then failed (no role left): rollback deletes it.
INSERT INTO auth.users (id, email) VALUES (:r5u2, 'second.invite@test.example');
SELECT pg_temp.scalar('service', format($q$SELECT created::text FROM public.hulc_invite_grant('second.invite@test.example', %L, 'member', %L, NULL, NULL, NULL, NULL, NULL)$q$, :r5u2, :r5c1)) AS r5_g2;
DELETE FROM public.hulc_roles WHERE user_id = :r5u2;
SELECT pg_temp.scalar('service', format($q$SELECT users_row_deleted::text || '/' || has_roles::text || '/' || status FROM public.hulc_invite_rollback(%L, 'Second.Invite@test.example')$q$, :r5u2)) AS r5_rb2
\gset
SELECT pg_temp.expect('N3 rollback of an invite-made users row with no role: deleted, ledger gone, auth.users untouched',
  :'r5_rb2' || '/' || (SELECT count(*)::text FROM public.users WHERE id = :r5u2)
  || '/' || (SELECT count(*)::text FROM public.hulc_invite_users WHERE user_id = :r5u2)
  || '/' || (SELECT count(*)::text FROM auth.users WHERE id = :r5u2),
  'true/false/deleted/0/0/1');
SELECT pg_temp.expect('N3 rollback twice is safe (nothing left to delete): status none',
  pg_temp.scalar('service', format($q$SELECT users_row_deleted::text || '/' || has_roles::text || '/' || status FROM public.hulc_invite_rollback(%L, 'second.invite@test.example')$q$, :r5u2)), 'false/false/none');
-- A pre-existing Hub user (not created by an invite) is never deleted.
INSERT INTO public.users (id, email, is_active) VALUES (:r5u3, 'pre.existing@test.example', true);
SELECT pg_temp.expect('N3 rollback never deletes a pre-existing users row (no ledger row): status kept_not_invite',
  pg_temp.scalar('service', format($q$SELECT users_row_deleted::text || '/' || has_roles::text || '/' || status FROM public.hulc_invite_rollback(%L, 'pre.existing@test.example')$q$, :r5u3))
  || '/' || (SELECT count(*)::text FROM public.users WHERE id = :r5u3), 'false/false/kept_not_invite/1');
SELECT pg_temp.expect('N3 an invite for an existing users row does not claim it (no ledger row)',
  pg_temp.scalar('service', format($q$SELECT created::text FROM public.hulc_invite_grant('pre.existing@test.example', %L, 'member', %L, NULL, NULL, NULL, NULL, NULL)$q$, :r5u3, :r5c1))
  || '/' || (SELECT count(*)::text FROM public.hulc_invite_users WHERE user_id = :r5u3), 'true/0');
-- Even after the grant is removed, rollback must still refuse: the
-- users row is older and the ledger never recorded it (Rev 9).
DELETE FROM public.hulc_roles WHERE user_id = :r5u3;
SELECT pg_temp.expect('N3 rollback never deletes an older non-invite users row, even after an invite grant is removed (no ledger row)',
  pg_temp.scalar('service', format($q$SELECT users_row_deleted::text || '/' || has_roles::text || '/' || status FROM public.hulc_invite_rollback(%L, 'pre.existing@test.example')$q$, :r5u3))
  || '/' || (SELECT count(*)::text FROM public.users WHERE id = :r5u3)
  || '/' || (SELECT count(*)::text FROM public.hulc_invite_users WHERE user_id = :r5u3),
  'false/false/kept_not_invite/1/0');
-- email mismatch
SELECT pg_temp.scalar('service', format($q$SELECT created::text FROM public.hulc_invite_grant('fourth.invite@test.example', %L, 'member', %L, NULL, NULL, NULL, NULL, NULL)$q$, :r5u4, :r5c1)) AS r5_g4;
DELETE FROM public.hulc_roles WHERE user_id = :r5u4;
SELECT pg_temp.expect('N3 rollback with a different email does not delete the row: status kept_not_invite',
  pg_temp.scalar('service', format($q$SELECT users_row_deleted::text || '/' || status FROM public.hulc_invite_rollback(%L, 'someone.else@test.example')$q$, :r5u4))
  || '/' || (SELECT count(*)::text FROM public.users WHERE id = :r5u4), 'false/kept_not_invite/1');
SELECT pg_temp.expect('N3 invite_grant for a core_team role still goes through the 479 triggers (grant row with the cap rules intact)',
  pg_temp.scalar('service', format($q$SELECT role || '/' || created::text FROM public.hulc_invite_grant('fourth.invite@test.example', %L, 'core_team', %L, NULL, NULL, NULL, NULL, NULL)$q$, :r5u4, :r5c1)), 'core_team/true');

-- ── Rev 9 item 4: grant refuses a users row whose email does not match ──
\set r5u5 '''b0000000-0000-4000-8000-0000000000a5'''
INSERT INTO public.users (id, email, is_active) VALUES (:r5u5, 'Already.Here@test.example', true);
SELECT pg_temp.expect('R9 invite_grant is 22023 when the existing users email does not match (case-insensitive)',
  pg_temp.exec('service', format($q$SELECT created FROM public.hulc_invite_grant('other.email@test.example', %L, 'member', %L, NULL, NULL, NULL, NULL, NULL)$q$, :r5u5, :r5c1))
  || '/' || (SELECT email FROM public.users WHERE id = :r5u5)
  || '/' || (SELECT count(*)::text FROM public.hulc_roles WHERE user_id = :r5u5)
  || '/' || (SELECT count(*)::text FROM public.hulc_invite_users WHERE user_id = :r5u5),
  'err 22023/Already.Here@test.example/0/0');
SELECT pg_temp.expect('R9 invite_grant accepts the same email in a different case and does not rewrite it or claim the ledger',
  pg_temp.scalar('service', format($q$SELECT created::text FROM public.hulc_invite_grant('already.here@test.example', %L, 'member', %L, NULL, NULL, NULL, NULL, NULL)$q$, :r5u5, :r5c1))
  || '/' || (SELECT email FROM public.users WHERE id = :r5u5)
  || '/' || (SELECT count(*)::text FROM public.hulc_invite_users WHERE user_id = :r5u5),
  'true/Already.Here@test.example/0');
DELETE FROM public.hulc_roles WHERE user_id = :r5u5;

-- ── Rev 9 item 5: rollback keeps a referenced users row (23503 / 23001) ──
\set r5u6 '''b0000000-0000-4000-8000-0000000000a6'''
INSERT INTO auth.users (id, email) VALUES (:r5u6, 'referenced.invite@test.example');
SELECT pg_temp.scalar('service', format($q$SELECT created::text FROM public.hulc_invite_grant('referenced.invite@test.example', %L, 'member', %L, NULL, NULL, NULL, NULL, NULL)$q$, :r5u6, :r5c1)) AS r5_g6
\gset
DELETE FROM public.hulc_roles WHERE user_id = :r5u6;
-- attested_by is ON DELETE RESTRICT, so this is a real referencing row.
INSERT INTO public.hulc_captures (
  person_id, source, idempotency_key, consent_attested_by_host, attested_by, campus_id
) VALUES (
  '40000000-0000-4000-8000-0000000008a1', 'host_added', 'r5key-refu6-00000000',
  true, :r5u6, '20000000-0000-4000-8000-000000000001'
);
SELECT pg_temp.expect('R9 rollback returns kept_referenced when a restrict FK blocks the users delete, and the row stays',
  pg_temp.scalar('service', format($q$SELECT users_row_deleted::text || '/' || has_roles::text || '/' || status FROM public.hulc_invite_rollback(%L, 'referenced.invite@test.example')$q$, :r5u6))
  || '/' || (SELECT count(*)::text FROM public.users WHERE id = :r5u6)
  || '/' || (SELECT count(*)::text FROM public.hulc_invite_users WHERE user_id = :r5u6),
  'false/false/kept_referenced/1/1');
DELETE FROM public.hulc_captures WHERE idempotency_key = 'r5key-refu6-00000000';
SELECT pg_temp.scalar('service', format($q$SELECT users_row_deleted::text || '/' || status FROM public.hulc_invite_rollback(%L, 'referenced.invite@test.example')$q$, :r5u6)) AS r9_rb6
\gset
SELECT pg_temp.expect('R9 once the referencing row is gone, rollback deletes the invite-created users row',
  :'r9_rb6' || '/' || (SELECT count(*)::text FROM public.users WHERE id = :r5u6),
  'true/deleted/0');

-- ── Item 5: assign_owner(person, NULL) keeps next_step, clears next_step_at, writes timeline ──
UPDATE public.hulc_people SET next_step = 'Call them', next_step_at = now() + interval '1 day'
 WHERE id = '40000000-0000-4000-8000-0000000008a2';
SELECT (SELECT count(*) FROM public.hulc_timeline WHERE person_id = '40000000-0000-4000-8000-0000000008a2' AND kind = 'owner_changed')::int AS r5_oc,
       (SELECT count(*) FROM public.hulc_timeline WHERE person_id = '40000000-0000-4000-8000-0000000008a2' AND kind = 'next_step_changed')::int AS r5_nc
\gset
SELECT pg_temp.expect('Item5 the owner releases to the inbox: owner NULL, next_step kept, next_step_at cleared',
  pg_temp.scalar(:helper, $$SELECT coalesce(owner_user_id::text, 'none') || '/' || next_step || '/' || (next_step_at IS NULL)::text FROM public.hulc_assign_owner('40000000-0000-4000-8000-0000000008a2', NULL)$$),
  'none/Call them/true');
SELECT pg_temp.expect('Item5 the timeline got an owner_changed row and a next_step_changed row',
  (SELECT (count(*) FILTER (WHERE kind = 'owner_changed') = :r5_oc + 1)::text || '/' || (count(*) FILTER (WHERE kind = 'next_step_changed') = :r5_nc + 1)::text
     FROM public.hulc_timeline WHERE person_id = '40000000-0000-4000-8000-0000000008a2'), 'true/true');
SELECT pg_temp.expect('Item5 assigning a person to someone keeps next_step_at',
  pg_temp.scalar(:campuscap, $$SELECT (next_step_at IS NOT NULL)::text FROM public.hulc_assign_owner('40000000-0000-4000-8000-0000000008a2', 'a0000000-0000-4000-8000-00000000000c')$$), 'false');

-- ── Backend (c): only the current agreement version can be accepted ──
SELECT pg_temp.expect('Agr current version is 2026-12-draft-1 and readable by a signed-in user and the service role; anon cannot call it',
  pg_temp.scalar(:core1, $$SELECT public.hulc_current_agreement_version()$$) || '/' || pg_temp.scalar('service', $$SELECT public.hulc_current_agreement_version()$$) || '/' || pg_temp.exec('anon', $$SELECT public.hulc_current_agreement_version()$$),
  '2026-12-draft-1/2026-12-draft-1/err 42501');
SELECT pg_temp.expect('Agr any other version is 22023 (old, future, odd case, padded text), a blank is 22023',
  pg_temp.exec(:core1, $$SELECT public.hulc_accept_agreement('v0')$$)
  || '/' || pg_temp.exec(:core1, $$SELECT public.hulc_accept_agreement('v2')$$)
  || '/' || pg_temp.exec(:core1, $$SELECT public.hulc_accept_agreement('2026-12-DRAFT-1')$$)
  || '/' || pg_temp.exec(:core1, $$SELECT public.hulc_accept_agreement('2026-12-draft-2')$$)
  || '/' || pg_temp.exec(:core1, $$SELECT public.hulc_accept_agreement('   ')$$),
  'err 22023/err 22023/err 22023/err 22023/err 22023');
SELECT pg_temp.expect('Agr a rejected version leaves no acceptance row; the current version (with padding) is accepted',
  (SELECT count(*)::text FROM public.hulc_confidentiality_acceptances WHERE user_id = 'a0000000-0000-4000-8000-000000000006' AND version <> '2026-12-draft-1')
  || '/' || pg_temp.exec(:core2, $$SELECT public.hulc_accept_agreement('  2026-12-draft-1 ')$$),
  '0/rows=1');
SELECT pg_temp.expect('Agr a user with no HULC role still gets 42501 first (not the version error)',
  pg_temp.exec(:deptmember, $$SELECT public.hulc_accept_agreement('v9')$$), 'err 42501');

-- ── Revision 9: number_key is unreadable by every client role ──
SELECT pg_temp.expect('R9 number_key is not a column on hulc_captures (anon / host / captain / service all see 42703)',
  pg_temp.exec('anon', $$SELECT number_key FROM public.hulc_captures$$)
  || '/' || pg_temp.exec(:host, $$SELECT number_key FROM public.hulc_captures$$)
  || '/' || pg_temp.exec(:campuscap, $$SELECT number_key FROM public.hulc_captures$$)
  || '/' || pg_temp.exec('service', $$SELECT number_key FROM public.hulc_captures$$),
  'err 42703/err 42703/err 42703/err 42703');
SELECT pg_temp.expect('R9 the private side table has no grants for anon, authenticated or service_role',
  has_table_privilege('anon', 'public.hulc_capture_number_keys', 'SELECT')::text
  || '/' || has_table_privilege('authenticated', 'public.hulc_capture_number_keys', 'SELECT')::text
  || '/' || has_table_privilege('service_role', 'public.hulc_capture_number_keys', 'SELECT')::text,
  'false/false/false');
SELECT pg_temp.expect('R9 anon, a host, a campus captain and the service role all get 42501 on the side table',
  pg_temp.exec('anon', $$SELECT number_key FROM public.hulc_capture_number_keys$$)
  || '/' || pg_temp.exec(:host, $$SELECT number_key FROM public.hulc_capture_number_keys$$)
  || '/' || pg_temp.exec(:campuscap, $$SELECT number_key FROM public.hulc_capture_number_keys$$)
  || '/' || pg_temp.exec('service', $$SELECT number_key FROM public.hulc_capture_number_keys$$),
  'err 42501/err 42501/err 42501/err 42501');
SELECT pg_temp.expect('R9 a campus captain can still SELECT capture rows (no number_key column to leak)',
  pg_temp.scalar(:campuscap, $$SELECT (count(*) >= 1)::text FROM public.hulc_captures$$), 'true');

-- ── Rev 9 item 1: empty reason from a C2 night captain is P0002, not 22023 ──
SELECT pg_temp.r5night('91', true);
SELECT pg_temp.r5add('r91h', '91', '+27720000008', ',"responses":["gave_life"]');  -- C3 person, held
UPDATE public.hulc_people
   SET side_state = 'opted_out', opted_out_at = COALESCE(opted_out_at, now())
 WHERE id = '40000000-0000-4000-8000-0000000008a5';
SELECT pg_temp.expect('R9 opted-out C1 card files a reconnect request for the empty-reason confirm test',
  pg_temp.cap('r91c', '{"idempotency_key":"r5key-r91c-000000000","source":"connect_card","night_id":"30000000-0000-4000-8000-000000000991","first_name":"Who","whatsapp_e164":"+27720000005","responses":["healed"],"consent_given":true,"consent_text_id":"c1000000-0000-4000-8000-000000000001"}'), 'rows=1');
SELECT id AS r9_req FROM public.hulc_reconnect_requests
 WHERE person_id = '40000000-0000-4000-8000-0000000008a5' AND resolved_at IS NULL
 ORDER BY created_at DESC LIMIT 1
\gset
SELECT pg_temp.expect('R9 a C2 night captain with an empty reason gets P0002 (not 22023) on confirm and on attach',
  pg_temp.exec(:r5cap2, format('SELECT public.hulc_confirm_reconnect(%L, %L)', :'r9_req', ''))
  || '/' || pg_temp.exec(:r5cap2, format('SELECT public.hulc_confirm_reconnect(%L, %L)', :'r9_req', '   '))
  || '/' || pg_temp.exec(:r5cap2, format('SELECT public.hulc_attach_held_capture(%L, %L)', pg_temp.capval('r91h', 'capture_id'), ''))
  || '/' || pg_temp.exec(:r5cap2, format('SELECT public.hulc_attach_held_capture(%L, %L)', pg_temp.capval('r91h', 'capture_id'), 'x')),
  'err P0002/err P0002/err P0002/err P0002');
-- In-scope C1 captain still gets 22023 for a blank reason (order is scope then reason).
-- r91h is a C3 person on a C1 night: the C1 captain covers the night
-- (first gate) but not the person, so attach is P0002 after the full
-- scope check. Confirm is against the C1 person (r9_req), so an empty
-- reason is still 22023. The C1-on-C1 attach empty-reason case is R10.
SELECT pg_temp.expect('R9 the C1 captain gets 22023 for an empty reason on confirm (C1 person) and P0002 on attach of a C3 held row',
  pg_temp.exec(:campuscap, format('SELECT public.hulc_confirm_reconnect(%L, %L)', :'r9_req', ''))
  || '/' || pg_temp.exec(:campuscap, format('SELECT public.hulc_attach_held_capture(%L, %L)', pg_temp.capval('r91h', 'capture_id'), '')),
  'err 22023/err P0002');

-- ── Rev 10: Review's exact case — C2 night, C1 person; C2 captain
-- covers the night but not the person. Full scope (incl. person-campus
-- / hulc_person_access) runs before the 22023 reason check, so an
-- empty reason and a real reason both return P0002. A C1 captain
-- who covers the person still gets 22023 for an empty reason.
INSERT INTO public.hulc_nights (id, campus_id, night_type_id, status)
SELECT '30000000-0000-4000-8000-00000000c201'::uuid, '20000000-0000-4000-8000-000000000002', t.id, 'open'
  FROM public.hulc_night_types t WHERE t.slug = 'jesus_night';
INSERT INTO public.hulc_night_hosts (night_id, user_id)
  VALUES ('30000000-0000-4000-8000-00000000c201', 'a0000000-0000-4000-8000-0000000000c2');
INSERT INTO public.hulc_people (id, campus_id, first_name, first_source, side_state, opted_out_at)
  VALUES ('40000000-0000-4000-8000-00000000c201', '20000000-0000-4000-8000-000000000001', 'Q9', 'connect_card', 'opted_out', now()),
         ('40000000-0000-4000-8000-00000000c202', '20000000-0000-4000-8000-000000000001', 'Q9b', 'connect_card', NULL, NULL);
INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164)
  VALUES ('40000000-0000-4000-8000-00000000c201', '+27720000991'),
         ('40000000-0000-4000-8000-00000000c202', '+27720000992');
INSERT INTO public.hulc_captures (id, night_id, campus_id, source, submitted_first_name, submitted_last_name, submitted_email, matched_person_id, consent_given, consent_text_id, consent_wording, idempotency_key)
  VALUES ('20000000-0000-4000-8000-00000000c201', '30000000-0000-4000-8000-00000000c201', '20000000-0000-4000-8000-000000000002', 'connect_card', 'Q9', 'One', 'q9@test.example', '40000000-0000-4000-8000-00000000c201', true, 'c1000000-0000-4000-8000-000000000001', 'Fixture consent wording', 'r10repro-card-00000000'),
         ('20000000-0000-4000-8000-00000000c202', '30000000-0000-4000-8000-00000000c201', '20000000-0000-4000-8000-000000000002', 'connect_card', 'Q9b', 'Two', 'q9b@test.example', '40000000-0000-4000-8000-00000000c202', true, 'c1000000-0000-4000-8000-000000000001', 'Fixture consent wording', 'r10repro-held-00000000');
INSERT INTO public.hulc_reconnect_requests (id, person_id, capture_id)
  VALUES ('50000000-0000-4000-8000-00000000c201', '40000000-0000-4000-8000-00000000c201', '20000000-0000-4000-8000-00000000c201');
INSERT INTO public.hulc_held_answers (capture_id, person_id, request_id, responses, submitted_first_name)
  VALUES ('20000000-0000-4000-8000-00000000c201', '40000000-0000-4000-8000-00000000c201', '50000000-0000-4000-8000-00000000c201', ARRAY['gave_life']::text[], 'Q9'),
         ('20000000-0000-4000-8000-00000000c202', '40000000-0000-4000-8000-00000000c202', NULL, ARRAY['gave_life']::text[], 'Q9b');

SELECT pg_temp.expect('R10 C2 night captain, C1 person: empty and real reasons are both P0002 on confirm and attach',
  pg_temp.exec(:r5cap2, $$SELECT public.hulc_confirm_reconnect('50000000-0000-4000-8000-00000000c201', '')$$)
  || '/' || pg_temp.exec(:r5cap2, $$SELECT public.hulc_confirm_reconnect('50000000-0000-4000-8000-00000000c201', 'covers the night')$$)
  || '/' || pg_temp.exec(:r5cap2, $$SELECT public.hulc_attach_held_capture('20000000-0000-4000-8000-00000000c202', '')$$)
  || '/' || pg_temp.exec(:r5cap2, $$SELECT public.hulc_attach_held_capture('20000000-0000-4000-8000-00000000c202', 'covers the night')$$),
  'err P0002/err P0002/err P0002/err P0002');
SELECT pg_temp.expect('R10 C1 captain who covers the person still gets 22023 for an empty reason on confirm and attach',
  pg_temp.exec(:campuscap, $$SELECT public.hulc_confirm_reconnect('50000000-0000-4000-8000-00000000c201', '')$$)
  || '/' || pg_temp.exec(:campuscap, $$SELECT public.hulc_attach_held_capture('20000000-0000-4000-8000-00000000c202', '')$$),
  'err 22023/err 22023');

-- ── Report ────────────────────────────────────────────────
DO $$
DECLARE
  n_pass int;
  n_fail int;
  rec record;
BEGIN
  SELECT count(*) FILTER (WHERE ok), count(*) FILTER (WHERE NOT ok) INTO n_pass, n_fail FROM checks;
  RAISE WARNING 'hulc_phase1_rls: % passed, % failed', n_pass, n_fail;
  IF n_fail > 0 THEN
    FOR rec IN SELECT n, label, got, want FROM checks WHERE NOT ok ORDER BY n LOOP
      RAISE WARNING '  # % % (got % want %)', rec.n, rec.label, rec.got, rec.want;
    END LOOP;
    RAISE EXCEPTION 'hulc_phase1_rls: % checks failed', n_fail;
  END IF;
END $$;
