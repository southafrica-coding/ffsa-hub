-- Disposable RLS / RPC check for HULC phase 1 (migrations 479–482).
-- Not a migration. Stubs the FFSA tables and helpers the HULC
-- migrations call, applies 479–482 (twice, to prove re-apply is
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

CREATE EXTENSION IF NOT EXISTS pgcrypto;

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
  is_active boolean DEFAULT true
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
-- Re-apply: must be idempotent.
\ir ../migrations/479_hulc_structure_roles.sql
\ir ../migrations/480_hulc_nights.sql
\ir ../migrations/481_hulc_people_timeline.sql
\ir ../migrations/482_hulc_follow_up_rpcs.sql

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

INSERT INTO public.users (id, email, is_active) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'admin@test',     true),
  ('a0000000-0000-4000-8000-000000000002', 'super@test',     true),
  ('a0000000-0000-4000-8000-000000000003', 'national@test',  true),
  ('a0000000-0000-4000-8000-000000000004', 'regioncap@test', true),
  ('a0000000-0000-4000-8000-000000000005', 'campuscap@test', true),
  ('a0000000-0000-4000-8000-000000000006', 'core1@test',     true),
  ('a0000000-0000-4000-8000-000000000007', 'core2@test',     true),
  ('a0000000-0000-4000-8000-000000000008', 'corecap@test',   true),
  ('a0000000-0000-4000-8000-000000000009', 'corewits@test',  true),
  ('a0000000-0000-4000-8000-00000000000a', 'host@test',      true),
  ('a0000000-0000-4000-8000-00000000000b', 'hostexp@test',   true),
  ('a0000000-0000-4000-8000-00000000000c', 'helper@test',    true),
  ('a0000000-0000-4000-8000-00000000000d', 'revoked@test',   true),
  ('a0000000-0000-4000-8000-00000000000e', 'inactive@test',  false),
  ('a0000000-0000-4000-8000-00000000000f', 'deptmember@test', true),
  ('a0000000-0000-4000-8000-000000000010', 'scopedadmin@test', true);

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
SELECT pg_temp.expect('host sees people captured at their night (not the minor)', pg_temp.people(:host), 'P1');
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
SELECT pg_temp.expect('host reads responses from their night', pg_temp.people(:host, 'hulc_person_responses'), 'P1');
SELECT pg_temp.expect('dept member reads no responses',     pg_temp.people(:deptmember, 'hulc_person_responses'), '-');
SELECT pg_temp.expect('host reads captures of their night only', pg_temp.people(:host, 'hulc_captures'),       'P1');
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
SELECT pg_temp.expect('adult with responses cannot be turned into a minor (HU005)',
  pg_temp.exec('service', $$UPDATE public.hulc_people SET is_minor = true, contact_id = NULL WHERE id = '40000000-0000-4000-8000-000000000002'$$), 'err HU005');
SELECT pg_temp.expect('same WhatsApp twice is refused (23505)',
  pg_temp.exec('service', $$INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164) VALUES ('40000000-0000-4000-8000-000000000007', '+27000000001')$$), 'err 23505');
SELECT pg_temp.expect('same WhatsApp flagged as shared phone is allowed',
  pg_temp.exec('service', $$INSERT INTO public.hulc_person_contacts (person_id, whatsapp_e164, shared_phone) VALUES ('40000000-0000-4000-8000-000000000007', '+27000000001', true)$$), 'rows=1');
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
SELECT pg_temp.expect('timeline is append-only (update)',
  pg_temp.exec('service', $$UPDATE public.hulc_timeline SET to_value = 'x'$$), 'err HU008');
SELECT pg_temp.expect('timeline is append-only (delete)',
  pg_temp.exec('service', $$DELETE FROM public.hulc_timeline$$), 'err HU008');
SELECT pg_temp.expect('access log is append-only (update)',
  pg_temp.exec('service', $$UPDATE public.hulc_access_log SET action = 'export'$$), 'err HU008');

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
  pg_temp.scalar(:host, format($q$SELECT people_added || '/' || with_owner || '/' || waiting_for_owner FROM public.hulc_close_night(%L)$q$, :n1)), '2/2/0');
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
