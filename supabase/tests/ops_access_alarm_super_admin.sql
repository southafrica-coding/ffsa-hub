-- Disposable local check for migration 515 (ops_access_alarm_allowed_for: an
-- active global super admin has the alarm) and its rollback. Not a migration.
--
-- Stubs only what the function touches (users, roles, user_roles,
-- ops_access_members, auth.uid(), the three API roles), loads 486's REAL
-- ops_access_gates_valid / ops_access_alarm_allowed_for / ops_access_alarm_allowed
-- definitions verbatim as the baseline, then:
--   apply 515 twice -> truth table -> grants/owner/volatility/search_path
--   -> nothing else changed -> rollback twice (must equal 486 byte for byte)
--   -> re-apply.
-- Run from the repo root on a THROWAWAY local database only. It creates roles
-- and tables and refuses to run unless the database is named alarm515_*.
-- Never point it at a shared or remote database.
--
--   createdb alarm515_test
--   psql -v ON_ERROR_STOP=1 -d alarm515_test -f supabase/tests/ops_access_alarm_super_admin.sql
--   dropdb alarm515_test
--
-- Needs a Postgres superuser named postgres (the function owner, as on Supabase).
-- A FAIL case that does not hold raises, so ON_ERROR_STOP aborts the run.
-- All ids are fake.

\set ON_ERROR_STOP 1
SET client_min_messages = notice;

DO $$ BEGIN
  IF current_database() NOT LIKE 'alarm515\_%' THEN
    RAISE EXCEPTION 'refusing to run: database must be named alarm515_* (got %)', current_database();
  END IF;
END $$;

DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE service_role NOLOGIN BYPASSRLS; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE SCHEMA IF NOT EXISTS auth;
GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
-- Supabase's default: every new function in public is executable by the API roles.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;

CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;

-- ---- stub tables (columns as on prod; only what 486/515 read) -------------
CREATE TABLE public.users (id uuid PRIMARY KEY, is_active boolean NOT NULL DEFAULT true);
CREATE TABLE public.roles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL UNIQUE);
CREATE TABLE public.user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id),
  role_id uuid NOT NULL REFERENCES public.roles(id),
  scope_type text, scope_id uuid);
CREATE UNIQUE INDEX one_unscoped_role_per_user ON public.user_roles (user_id, role_id) WHERE scope_type IS NULL AND scope_id IS NULL;
CREATE TABLE public.ops_access_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES public.users(id),
  status text NOT NULL,
  signed_at timestamptz, walkthrough_at timestamptz, walkthrough_by uuid,
  face_enrolled_at timestamptz, face_enrolled_by uuid);
ALTER TABLE public.ops_access_members ENABLE ROW LEVEL SECURITY;  -- the definer functions read it past RLS

-- 486's two permission helpers, stubbed: nobody holds either key.
CREATE FUNCTION public.ops_access_holds_walkthrough_signoff(p_user uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT false $$;
CREATE FUNCTION public.ops_access_holds_face_enrol(p_user uuid) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT false $$;

-- ---- 486 baseline, copied verbatim from supabase/migrations/486_ops_building_access.sql ----
CREATE OR REPLACE FUNCTION public.ops_access_gates_valid(
  p_user uuid, p_signed_at timestamptz, p_walk_at timestamptz, p_walk_by uuid, p_face_at timestamptz, p_face_by uuid
) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p_user IS NOT NULL
    AND p_signed_at IS NOT NULL AND p_walk_at IS NOT NULL AND p_face_at IS NOT NULL
    AND p_walk_by IS NOT NULL AND p_face_by IS NOT NULL
    AND (p_walk_by <> p_user OR public.ops_access_holds_walkthrough_signoff(p_user))
    AND (p_face_by <> p_user OR public.ops_access_holds_face_enrol(p_user));
$$;
REVOKE ALL ON FUNCTION public.ops_access_gates_valid(uuid, timestamptz, timestamptz, uuid, timestamptz, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.ops_access_alarm_allowed_for(p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p_user IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.ops_access_members m
     JOIN public.users u ON u.id = m.user_id
     WHERE m.user_id = p_user
       AND m.status = 'active'
       AND public.ops_access_gates_valid(m.user_id, m.signed_at, m.walkthrough_at, m.walkthrough_by,
                                          m.face_enrolled_at, m.face_enrolled_by)
       AND u.is_active IS NOT FALSE);
$$;
REVOKE ALL ON FUNCTION public.ops_access_alarm_allowed_for(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.ops_access_alarm_allowed(p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p_user IS NOT NULL AND p_user = auth.uid() AND public.ops_access_alarm_allowed_for(p_user);
$$;
REVOKE ALL ON FUNCTION public.ops_access_alarm_allowed(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ops_access_alarm_allowed(uuid) TO authenticated;

-- ---- test helpers ----------------------------------------------------------
CREATE SCHEMA t515;
CREATE TABLE t515.fx (label text PRIMARY KEY, id uuid NOT NULL);
CREATE TABLE t515.snap (k text PRIMARY KEY, v text);
CREATE TABLE t515.matrix (phase text, label text, allowed boolean, PRIMARY KEY (phase, label));

GRANT USAGE ON SCHEMA t515 TO anon, authenticated, service_role;
GRANT SELECT ON t515.fx TO anon, authenticated, service_role;  -- the role-switched checks read the fixture ids

CREATE FUNCTION t515.expect(p_name text, p_ok boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL: %', p_name; END IF;
  RAISE NOTICE 'ok   %', p_name;
END $$;

CREATE FUNCTION t515.uid(p_label text) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT id FROM t515.fx WHERE label = p_label $$;

-- Record the answer of the internal rule for every fixture under a phase name.
CREATE FUNCTION t515.record(p_phase text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO t515.matrix (phase, label, allowed)
  SELECT p_phase, label, public.ops_access_alarm_allowed_for(id) FROM t515.fx
  ON CONFLICT (phase, label) DO UPDATE SET allowed = EXCLUDED.allowed;
$$;

CREATE FUNCTION t515.allowed(p_phase text, p_label text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT allowed FROM t515.matrix WHERE phase = p_phase AND label = p_label $$;

-- Fingerprint of every public function EXCEPT the one 515 changes (source, owner, ACL, flags),
-- and of the public tables (columns, RLS flag, policies, data).
CREATE FUNCTION t515.fp_other() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT md5(
    coalesce((SELECT string_agg(p.oid::regprocedure::text || '|' || pg_get_userbyid(p.proowner) || '|' || p.prosecdef || '|' || p.provolatile::text
                                || '|' || coalesce(p.proconfig::text, '') || '|' || coalesce(p.proacl::text, '') || '|' || md5(p.prosrc), E'\n' ORDER BY p.oid::regprocedure::text)
                FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
               WHERE n.nspname = 'public' AND p.proname <> 'ops_access_alarm_allowed_for'), '')
    || '#' ||
    coalesce((SELECT string_agg(c.relname || '.' || a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || a.attnotnull, ',' ORDER BY c.relname, a.attnum)
                FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_attribute a ON a.attrelid = c.oid
               WHERE n.nspname = 'public' AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped), '')
    || '#' ||
    coalesce((SELECT string_agg(c.relname || ':' || c.relrowsecurity || ':' || c.relforcerowsecurity, ',' ORDER BY c.relname)
                FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r'), '')
    || '#' ||
    coalesce((SELECT string_agg(polname, ',' ORDER BY polname) FROM pg_policy), '')
    || '#' ||
    (SELECT count(*) FROM public.users)::text || (SELECT count(*) FROM public.roles)::text
    || (SELECT count(*) FROM public.user_roles)::text || (SELECT count(*) FROM public.ops_access_members)::text
    || coalesce((SELECT md5(string_agg(m::text, ',' ORDER BY m.id)) FROM public.ops_access_members m), '')
    || coalesce((SELECT md5(string_agg(ur.user_id || ':' || ur.role_id || ':' || coalesce(ur.scope_type, '-') || ':' || coalesce(ur.scope_id::text, '-'), ',' ORDER BY ur.user_id, ur.role_id)) FROM public.user_roles ur), '')
    || coalesce((SELECT md5(string_agg(u::text, ',' ORDER BY u.id)) FROM public.users u), ''));
$$;

-- Source + ACL + flags of the function 515 changes.
CREATE FUNCTION t515.fp_target() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT md5(p.prosrc) || '|' || pg_get_userbyid(p.proowner) || '|' || p.prosecdef || '|' || p.provolatile::text || '|' || p.proparallel::text
         || '|' || p.proisstrict || '|' || p.proleakproof || '|' || coalesce(p.proconfig::text, '') || '|' || coalesce(p.proacl::text, '')
    FROM pg_proc p WHERE p.oid = 'public.ops_access_alarm_allowed_for(uuid)'::regprocedure $$;

-- The access shape of both functions: who may EXECUTE, owner, definer, volatility, search_path.
CREATE FUNCTION t515.check_access_shape(p_phase text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r record; grantees text[];
BEGIN
  SELECT p.* INTO r FROM pg_proc p WHERE p.oid = 'public.ops_access_alarm_allowed_for(uuid)'::regprocedure;
  PERFORM t515.expect(p_phase || ': _for owner is postgres', pg_get_userbyid(r.proowner) = 'postgres');
  PERFORM t515.expect(p_phase || ': _for is SECURITY DEFINER', r.prosecdef);
  PERFORM t515.expect(p_phase || ': _for is STABLE', r.provolatile = 's');
  PERFORM t515.expect(p_phase || ': _for is not STRICT, parallel unsafe-default, not leakproof', NOT r.proisstrict AND r.proparallel = 'u' AND NOT r.proleakproof);
  PERFORM t515.expect(p_phase || ': _for search_path is empty', r.proconfig = ARRAY['search_path=""']);
  PERFORM t515.expect(p_phase || ': _for language sql, returns boolean', (SELECT lanname FROM pg_language WHERE oid = r.prolang) = 'sql' AND r.prorettype = 'boolean'::regtype);
  -- prod: {postgres=X/postgres} and nothing else (not PUBLIC, anon, authenticated, service_role)
  SELECT coalesce(array_agg(g ORDER BY g), '{}') INTO grantees
    FROM (SELECT CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee)::text END AS g
            FROM aclexplode(coalesce(r.proacl, acldefault('f', r.proowner))) a) s;
  PERFORM t515.expect(p_phase || ': _for EXECUTE only for postgres (got ' || grantees::text || ')', grantees = ARRAY['postgres']);
  PERFORM t515.expect(p_phase || ': _for not executable by anon/authenticated/service_role',
    NOT has_function_privilege('anon', r.oid, 'EXECUTE') AND NOT has_function_privilege('authenticated', r.oid, 'EXECUTE')
    AND NOT has_function_privilege('service_role', r.oid, 'EXECUTE'));
  -- the session wrapper 515 does not touch: authenticated (+ service_role default), never anon/PUBLIC
  SELECT p.* INTO r FROM pg_proc p WHERE p.oid = 'public.ops_access_alarm_allowed(uuid)'::regprocedure;
  SELECT coalesce(array_agg(g ORDER BY g), '{}') INTO grantees
    FROM (SELECT CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee)::text END AS g
            FROM aclexplode(coalesce(r.proacl, acldefault('f', r.proowner))) a) s;
  PERFORM t515.expect(p_phase || ': wrapper EXECUTE = authenticated, postgres, service_role (got ' || grantees::text || ')',
    grantees = ARRAY['authenticated', 'postgres', 'service_role']);
END $$;

-- ---- fixtures (all fake) ------------------------------------------------------
INSERT INTO public.roles (id, name) VALUES
  ('00000000-0000-4000-8000-0000000000a1', 'super_admin'),
  ('00000000-0000-4000-8000-0000000000a2', 'admin'),
  ('00000000-0000-4000-8000-0000000000a3', 'access_admin');  -- stand-in for an operations.access.admin holder

INSERT INTO t515.fx (label, id) VALUES
  ('super_active',            '10000000-0000-4000-8000-000000000001'),
  ('super_inactive',          '10000000-0000-4000-8000-000000000002'),
  ('super_scoped',            '10000000-0000-4000-8000-000000000003'),
  ('admin_plain',             '10000000-0000-4000-8000-000000000004'),
  ('access_admin_only',       '10000000-0000-4000-8000-000000000005'),
  ('member_ok',               '10000000-0000-4000-8000-000000000006'),
  ('member_bad_gates',        '10000000-0000-4000-8000-000000000007'),
  ('member_pending',          '10000000-0000-4000-8000-000000000008'),
  ('member_inactive_user',    '10000000-0000-4000-8000-000000000009'),
  ('nobody',                  '10000000-0000-4000-8000-00000000000a'),
  ('super_with_pending_row',  '10000000-0000-4000-8000-00000000000b'),
  ('other_person',            '10000000-0000-4000-8000-00000000000c'),
  ('member_and_super',        '10000000-0000-4000-8000-00000000000d');

INSERT INTO public.users (id, is_active)
SELECT id, label NOT IN ('super_inactive', 'member_inactive_user') FROM t515.fx;

INSERT INTO public.user_roles (user_id, role_id, scope_type, scope_id) VALUES
  (t515.uid('super_active'),           '00000000-0000-4000-8000-0000000000a1', NULL, NULL),
  (t515.uid('super_inactive'),         '00000000-0000-4000-8000-0000000000a1', NULL, NULL),
  (t515.uid('super_scoped'),           '00000000-0000-4000-8000-0000000000a1', 'ministry', '20000000-0000-4000-8000-000000000001'),
  (t515.uid('admin_plain'),            '00000000-0000-4000-8000-0000000000a2', NULL, NULL),
  (t515.uid('access_admin_only'),      '00000000-0000-4000-8000-0000000000a3', NULL, NULL),
  (t515.uid('super_with_pending_row'), '00000000-0000-4000-8000-0000000000a1', NULL, NULL),
  (t515.uid('member_and_super'),       '00000000-0000-4000-8000-0000000000a1', NULL, NULL);

-- Valid gates: signed, walkthrough and face done by ANOTHER person (other_person), nobody holds the self-sign keys.
INSERT INTO public.ops_access_members (user_id, status, signed_at, walkthrough_at, walkthrough_by, face_enrolled_at, face_enrolled_by) VALUES
  (t515.uid('member_ok'),            'active',   now(), now(), t515.uid('other_person'), now(), t515.uid('other_person')),
  (t515.uid('member_bad_gates'),     'active',   now(), now(), t515.uid('member_bad_gates'), now(), t515.uid('other_person')),   -- self walkthrough, no key
  (t515.uid('member_pending'),       'approved', now(), now(), t515.uid('other_person'), now(), t515.uid('other_person')),
  (t515.uid('member_inactive_user'), 'active',   now(), now(), t515.uid('other_person'), now(), t515.uid('other_person')),
  (t515.uid('super_with_pending_row'), 'approved', NULL, NULL, NULL, NULL, NULL),
  (t515.uid('member_and_super'),     'active',   now(), now(), t515.uid('other_person'), now(), t515.uid('other_person'));

-- ============================================================================
-- 0. 486 baseline: nobody but a fully onboarded list member has the alarm
-- ============================================================================
SELECT t515.record('486');
SELECT t515.check_access_shape('486');
INSERT INTO t515.snap VALUES ('fp_other_486', t515.fp_other()), ('fp_target_486', t515.fp_target());
DO $$ BEGIN
  PERFORM t515.expect('486: super admin with no list row has NO alarm (the problem 515 fixes)', NOT t515.allowed('486', 'super_active'));
  PERFORM t515.expect('486: onboarded member has the alarm', t515.allowed('486', 'member_ok'));
  PERFORM t515.expect('486: member_and_super has the alarm via the row', t515.allowed('486', 'member_and_super'));
  PERFORM t515.expect('486: member with bad gates denied', NOT t515.allowed('486', 'member_bad_gates'));
  PERFORM t515.expect('486: only member_ok and member_and_super are allowed',
    (SELECT array_agg(label ORDER BY label) FROM t515.matrix WHERE phase = '486' AND allowed) = ARRAY['member_and_super', 'member_ok']);
END $$;

-- ============================================================================
-- 1. apply 515 twice (re-run safe)
-- ============================================================================
\i supabase/migrations/515_ops_access_alarm_super_admin.sql
INSERT INTO t515.snap VALUES ('fp_target_515_first', t515.fp_target());
\i supabase/migrations/515_ops_access_alarm_super_admin.sql

DO $$ BEGIN
  PERFORM t515.expect('515 applied twice: same function source, owner, ACL and flags as after the first apply',
    t515.fp_target() = (SELECT v FROM t515.snap WHERE k = 'fp_target_515_first'));
  PERFORM t515.expect('515 changed the function (differs from 486)', t515.fp_target() <> (SELECT v FROM t515.snap WHERE k = 'fp_target_486'));
END $$;

SELECT t515.record('515');
SELECT t515.check_access_shape('515');

-- ---- truth table ---------------------------------------------------------------
DO $$ BEGIN
  PERFORM t515.expect('515: active global super admin, NO list row, is allowed', t515.allowed('515', 'super_active'));
  PERFORM t515.expect('515: active global super admin with an un-onboarded (approved, unsigned) row is allowed', t515.allowed('515', 'super_with_pending_row'));
  PERFORM t515.expect('515: super admin who is also an onboarded member is allowed', t515.allowed('515', 'member_and_super'));
  PERFORM t515.expect('515: INACTIVE global super admin is denied', NOT t515.allowed('515', 'super_inactive'));
  PERFORM t515.expect('515: super_admin scoped to a ministry is NOT granted by the new branch', NOT t515.allowed('515', 'super_scoped'));
  PERFORM t515.expect('515: plain admin with no list row is denied', NOT t515.allowed('515', 'admin_plain'));
  PERFORM t515.expect('515: access-admin-only holder is denied', NOT t515.allowed('515', 'access_admin_only'));
  PERFORM t515.expect('515: onboarded list member is still allowed', t515.allowed('515', 'member_ok'));
  PERFORM t515.expect('515: member with bad gates still denied', NOT t515.allowed('515', 'member_bad_gates'));
  PERFORM t515.expect('515: member not yet active (approved) still denied', NOT t515.allowed('515', 'member_pending'));
  PERFORM t515.expect('515: valid row but inactive account still denied', NOT t515.allowed('515', 'member_inactive_user'));
  PERFORM t515.expect('515: non-super-admin without a list row denied', NOT t515.allowed('515', 'nobody') AND NOT t515.allowed('515', 'other_person'));
  PERFORM t515.expect('515: NULL user denied', public.ops_access_alarm_allowed_for(NULL) IS NOT DISTINCT FROM false);
  PERFORM t515.expect('515: unknown user id denied', NOT public.ops_access_alarm_allowed_for('99999999-9999-4999-8999-999999999999'));
  -- existing list-row access unchanged: every fixture that is not an active global super admin answers exactly as under 486
  PERFORM t515.expect('515: answers differ from 486 for exactly super_active and super_with_pending_row',
    (SELECT array_agg(a.label ORDER BY a.label) FROM t515.matrix a JOIN t515.matrix b ON b.label = a.label AND b.phase = '486'
      WHERE a.phase = '515' AND a.allowed IS DISTINCT FROM b.allowed) = ARRAY['super_active', 'super_with_pending_row']);
  PERFORM t515.expect('515: the allowed set is exactly the members plus the two active global super admins',
    (SELECT array_agg(label ORDER BY label) FROM t515.matrix WHERE phase = '515' AND allowed)
      = ARRAY['member_and_super', 'member_ok', 'super_active', 'super_with_pending_row']);
END $$;

-- ---- state changes flip the answer (role/active are read live) --------------------
DO $$
DECLARE su uuid := t515.uid('super_active');
BEGIN
  UPDATE public.users SET is_active = false WHERE id = su;
  PERFORM t515.expect('515: deactivating the super admin switches the alarm off', NOT public.ops_access_alarm_allowed_for(su));
  UPDATE public.users SET is_active = true WHERE id = su;
  PERFORM t515.expect('515: reactivating switches it back on', public.ops_access_alarm_allowed_for(su));
  UPDATE public.user_roles SET scope_type = 'ministry', scope_id = '20000000-0000-4000-8000-000000000001' WHERE user_id = su;
  PERFORM t515.expect('515: narrowing the role to a scope switches the alarm off', NOT public.ops_access_alarm_allowed_for(su));
  UPDATE public.user_roles SET scope_type = NULL, scope_id = NULL WHERE user_id = su;
  PERFORM t515.expect('515: back to a global role switches it on', public.ops_access_alarm_allowed_for(su));
  DELETE FROM public.user_roles WHERE user_id = su;
  PERFORM t515.expect('515: removing the super_admin role switches the alarm off', NOT public.ops_access_alarm_allowed_for(su));
  INSERT INTO public.user_roles (user_id, role_id) VALUES (su, '00000000-0000-4000-8000-0000000000a1');
  PERFORM t515.expect('515: restoring the role switches it on', public.ops_access_alarm_allowed_for(su));
END $$;

-- ---- as the API roles (local only) ------------------------------------------------------
-- The internal rule is not callable by any API role (prod: nobody but postgres).
DO $$
DECLARE r text; denied boolean;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    denied := false;
    BEGIN
      EXECUTE format('SET LOCAL ROLE %I', r);
      PERFORM public.ops_access_alarm_allowed_for(t515.uid('super_active'));
    EXCEPTION WHEN insufficient_privilege THEN denied := true;
    END;
    RESET ROLE;
    PERFORM t515.expect('515: ' || r || ' cannot call ops_access_alarm_allowed_for directly', denied);
  END LOOP;
END $$;

-- The session wrapper answers only for the caller's own id, and for super admins now says yes.
DO $$
DECLARE denied boolean := false; su uuid := t515.uid('super_active'); got boolean;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', su::text, true);
  SET LOCAL ROLE authenticated;
  got := public.ops_access_alarm_allowed(su);
  PERFORM t515.expect('515: wrapper as the signed-in super admin: true', got);
  got := public.ops_access_alarm_allowed(t515.uid('member_ok'));
  PERFORM t515.expect('515: wrapper asked about someone else: false (own id only)', NOT got);
  PERFORM set_config('request.jwt.claim.sub', t515.uid('admin_plain')::text, true);
  got := public.ops_access_alarm_allowed(t515.uid('admin_plain'));
  PERFORM t515.expect('515: wrapper as a plain admin: false', NOT got);
  PERFORM set_config('request.jwt.claim.sub', t515.uid('member_ok')::text, true);
  got := public.ops_access_alarm_allowed(t515.uid('member_ok'));
  PERFORM t515.expect('515: wrapper as an onboarded member: true (unchanged)', got);
  PERFORM set_config('request.jwt.claim.sub', t515.uid('super_inactive')::text, true);
  got := public.ops_access_alarm_allowed(t515.uid('super_inactive'));
  PERFORM t515.expect('515: wrapper as an inactive super admin: false', NOT got);
  RESET ROLE;
  BEGIN
    SET LOCAL ROLE anon;
    PERFORM public.ops_access_alarm_allowed(su);
  EXCEPTION WHEN insufficient_privilege THEN denied := true;
  END;
  RESET ROLE;
  PERFORM t515.expect('515: anon cannot call the wrapper', denied);
END $$;

-- ---- 515 touched nothing else ---------------------------------------------------------------
-- (The data edits above were put back; compare against the 486 fingerprint.)
DO $$ BEGIN
  PERFORM t515.expect('515: no other function, table, column, RLS flag, policy or row changed',
    t515.fp_other() = (SELECT v FROM t515.snap WHERE k = 'fp_other_486'));
END $$;
INSERT INTO t515.snap VALUES ('fp_target_515', t515.fp_target());

-- ============================================================================
-- 2. rollback twice: back to exactly 486
-- ============================================================================
\i supabase/rollbacks/515_ops_access_alarm_super_admin.sql
\i supabase/rollbacks/515_ops_access_alarm_super_admin.sql

SELECT t515.record('rollback');
SELECT t515.check_access_shape('rollback');
DO $$ BEGIN
  PERFORM t515.expect('rollback x2: function source, owner, ACL and flags are byte-identical to 486',
    t515.fp_target() = (SELECT v FROM t515.snap WHERE k = 'fp_target_486'));
  PERFORM t515.expect('rollback x2: every answer equals the 486 answer',
    NOT EXISTS (SELECT 1 FROM t515.matrix a JOIN t515.matrix b ON b.label = a.label AND b.phase = '486'
                 WHERE a.phase = 'rollback' AND a.allowed IS DISTINCT FROM b.allowed));
  PERFORM t515.expect('rollback x2: super admin with no row loses the alarm again', NOT t515.allowed('rollback', 'super_active'));
  PERFORM t515.expect('rollback x2: onboarded member keeps it', t515.allowed('rollback', 'member_ok'));
  PERFORM t515.expect('rollback x2: nothing else changed', t515.fp_other() = (SELECT v FROM t515.snap WHERE k = 'fp_other_486'));
END $$;

-- ============================================================================
-- 3. re-apply after rollback
-- ============================================================================
\i supabase/migrations/515_ops_access_alarm_super_admin.sql
SELECT t515.record('515b');
SELECT t515.check_access_shape('515b');
DO $$ BEGIN
  PERFORM t515.expect('re-apply: identical to the first apply (source, owner, ACL, flags)', t515.fp_target() = (SELECT v FROM t515.snap WHERE k = 'fp_target_515'));
  PERFORM t515.expect('re-apply: every answer equals the first 515 answer',
    NOT EXISTS (SELECT 1 FROM t515.matrix a JOIN t515.matrix b ON b.label = a.label AND b.phase = '515'
                 WHERE a.phase = '515b' AND a.allowed IS DISTINCT FROM b.allowed));
  PERFORM t515.expect('re-apply: super admin allowed again', t515.allowed('515b', 'super_active'));
  PERFORM t515.expect('re-apply: nothing else changed', t515.fp_other() = (SELECT v FROM t515.snap WHERE k = 'fp_other_486'));
END $$;

\echo ALL 515 CHECKS PASSED
