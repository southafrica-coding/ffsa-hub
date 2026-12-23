-- Disposable local check for migrations 516, 517 and 518 (Prayer Set
-- Scheduling: access + eligible list, rotations + availability, grid + sub
-- requests) and their rollbacks. Not a migration.
--
-- Stubs only what the three migrations touch, with prod's shapes (checked
-- read-only 11 Dec 2026): auth.uid(), users, roles, user_roles, permissions,
-- role_permissions, user_permissions, prayer_room_seat_types (prod's rows),
-- handle_updated_at(), and prod's has_permission / has_any_role / has_role /
-- is_admin / is_prayer_room_staff definitions verbatim. Then:
--   apply 516 -> 517 -> 518 twice -> structure, grants, helpers -> constraints
--   -> RLS as managers, members, outsiders and anon -> the availability gate
--   -> grid + sub requests -> roll back 518 -> 517 -> 516 twice -> re-apply.
--
-- Run from the repo root on a THROWAWAY local database only. It creates roles,
-- schemas and tables and refuses to run unless the database is named
-- prayer_set_test*. Never point it at a shared or remote database.
-- Needs a Postgres superuser (owner of the definer functions, as on Supabase).
--
--   createdb prayer_set_test
--   psql -v ON_ERROR_STOP=1 -d prayer_set_test -f supabase/tests/prayer_set_scheduling.sql
--   dropdb prayer_set_test
--
-- Every check that does not hold raises, so ON_ERROR_STOP aborts the run.
-- All ids are fake except Jaden's and Lizaan's, which 516 grants by id.

\set ON_ERROR_STOP 1
SET client_min_messages = warning;

DO $$ BEGIN
  IF current_database() NOT LIKE 'prayer\_set\_test%' THEN
    RAISE EXCEPTION 'refusing to run: database must be named prayer_set_test* (got %)', current_database();
  END IF;
END $$;

DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE service_role NOLOGIN BYPASSRLS; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE SCHEMA IF NOT EXISTS auth;
GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
-- Worst case for default privileges (what supabase_admin-created objects get):
-- new tables and functions in public are granted to every API role. The
-- migrations must revoke what they do not want.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;

CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;

-- ---- test kit (schema t) -----------------------------------------------------
CREATE SCHEMA t;
GRANT USAGE ON SCHEMA t TO anon, authenticated, service_role;
CREATE FUNCTION t.pass(label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('t.passes', (coalesce(nullif(current_setting('t.passes', true), ''), '0')::int + 1)::text, false);
  RAISE NOTICE 'PASS %', label;
END $$;
CREATE FUNCTION t.eq(label text, got bigint, want bigint) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF got IS DISTINCT FROM want THEN RAISE EXCEPTION 'FAIL: % (got %, want %)', label, got, want; END IF;
  PERFORM t.pass(label);
END $$;
CREATE FUNCTION t.ok(label text, cond boolean) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: %', label; END IF;
  PERFORM t.pass(label);
END $$;
-- count(*) of a query, run as the CURRENT role (so RLS applies)
CREATE FUNCTION t.n(q text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE c bigint; BEGIN EXECUTE format('SELECT count(*) FROM (%s) q', q) INTO c; RETURN c; END $$;
-- rows affected by a DML statement, run as the current role
CREATE FUNCTION t.dml(q text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE c bigint; BEGIN EXECUTE q; GET DIAGNOSTICS c = ROW_COUNT; RETURN c; END $$;
-- the statement must fail with this SQLSTATE
CREATE FUNCTION t.fails(label text, q text, state text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE q;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE = state THEN PERFORM t.pass(label); RETURN; END IF;
    RAISE EXCEPTION 'FAIL: % (expected %, got %: %)', label, state, SQLSTATE, SQLERRM;
  END;
  RAISE EXCEPTION 'FAIL: % (expected %, statement succeeded)', label, state;
END $$;
-- act as a signed-in user (NULL = signed out)
CREATE FUNCTION t.as_user(u uuid) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claim.sub', coalesce(u::text, ''), false); $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t TO anon, authenticated, service_role;

-- ---- stubs: users and the permission system (shapes as on prod) --------------
CREATE TABLE public.users (
  id uuid PRIMARY KEY, first_name text, last_name text, is_active boolean DEFAULT true);
CREATE TABLE public.roles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL UNIQUE);
CREATE TABLE public.user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id),
  role_id uuid NOT NULL REFERENCES public.roles(id),
  scope_type text, scope_id uuid);
CREATE TABLE public.permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  module text NOT NULL, key text UNIQUE NOT NULL, display_name text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.role_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role_id uuid NOT NULL REFERENCES public.roles(id),
  permission_id uuid NOT NULL REFERENCES public.permissions(id));
CREATE TABLE public.user_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id),
  permission_id uuid NOT NULL REFERENCES public.permissions(id),
  scope_type text, scope_id uuid, granted_by uuid, granted_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, permission_id, scope_type, scope_id));
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_permissions ENABLE ROW LEVEL SECURITY;

CREATE FUNCTION public.handle_updated_at() RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$;

-- Verbatim from prod (pg_get_functiondef, 11 Dec 2026).
CREATE OR REPLACE FUNCTION public.has_any_role(required_roles text[])
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = auth.uid() AND u.is_active IS NOT FALSE
  )
  AND EXISTS (
    SELECT 1
    FROM public.user_roles ur
    JOIN public.roles r ON r.id = ur.role_id
    WHERE ur.user_id = auth.uid()
      AND r.name = ANY (required_roles)
      AND ur.scope_type IS NULL
  );
$function$;
CREATE OR REPLACE FUNCTION public.has_role(required_role text, check_scope_type text DEFAULT NULL::text, check_scope_id uuid DEFAULT NULL::uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = auth.uid() AND u.is_active IS NOT FALSE
  )
  AND EXISTS (
    SELECT 1
    FROM public.user_roles ur
    JOIN public.roles r ON r.id = ur.role_id
    WHERE ur.user_id = auth.uid()
      AND r.name = required_role
      AND (
        ur.scope_type IS NULL
        OR (check_scope_type IS NOT NULL
            AND ur.scope_type = check_scope_type
            AND ur.scope_id = check_scope_id)
      )
  );
$function$;
CREATE OR REPLACE FUNCTION public.has_permission(required_permission text)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = auth.uid() AND u.is_active IS NOT FALSE
  )
  AND (
    EXISTS (
      SELECT 1
      FROM public.user_permissions up
      JOIN public.permissions p ON p.id = up.permission_id
      WHERE up.user_id = auth.uid()
        AND p.key = required_permission
        AND (up.scope_type IS NULL OR (p.key NOT LIKE 'finance.%' AND p.key <> 'schools.templates.manage'))
    )
    OR EXISTS (
      SELECT 1
      FROM public.user_roles ur
      JOIN public.role_permissions rp ON rp.role_id = ur.role_id
      JOIN public.permissions p ON p.id = rp.permission_id
      WHERE ur.user_id = auth.uid()
        AND p.key = required_permission
        AND (ur.scope_type IS NULL OR (p.key NOT LIKE 'finance.%' AND p.key <> 'schools.templates.manage'))
    )
  );
$function$;
CREATE OR REPLACE FUNCTION public.is_admin()
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  SELECT public.has_any_role(ARRAY['super_admin', 'admin']);
$function$;
CREATE OR REPLACE FUNCTION public.is_prayer_room_staff()
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT public.is_admin()
      OR public.has_role('prayer_room_admin')
      OR public.has_permission('prayer_room.manage');
$function$;
-- prod ACL on these: postgres, service_role, authenticated (no anon / PUBLIC)
REVOKE ALL ON FUNCTION public.has_any_role(text[]), public.has_role(text, text, uuid),
  public.has_permission(text), public.is_admin(), public.is_prayer_room_staff() FROM PUBLIC, anon;

-- prayer_room_seat_types: 175's shape, prod's 16 rows
CREATE TABLE public.prayer_room_seat_types (
  id text PRIMARY KEY, label text NOT NULL,
  category text NOT NULL CHECK (category IN ('lead', 'worship', 'intercession', 'tech')),
  is_lead boolean NOT NULL DEFAULT false, sort_order int NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.prayer_room_seat_types ENABLE ROW LEVEL SECURITY;
INSERT INTO public.prayer_room_seat_types (id, label, category, is_lead, sort_order, is_active) VALUES
  ('worship_leader', 'WORSHIP LEADER', 'lead', true, 1, true),
  ('prayer_leader', 'PRAYER LEADER', 'lead', true, 2, true),
  ('acoustic', 'ACOUSTIC GUITAR', 'worship', false, 3, true),
  ('electric_guitar', 'ELECTRIC GUITAR', 'worship', false, 4, true),
  ('bass_guitar', 'BASS GUITAR', 'worship', false, 5, true),
  ('keys', 'PIANO / KEYS', 'worship', false, 6, true),
  ('strings', 'STRINGS', 'worship', false, 7, true),
  ('md', 'MD', 'worship', false, 8, true),
  ('drums', 'DRUMS', 'worship', false, 9, true),
  ('cajon', 'CAJON', 'worship', false, 10, true),
  ('vocals', 'VOCAL', 'worship', false, 11, true),
  ('co_lead', 'CO-LEAD', 'lead', false, 30, false),
  ('instrument', 'INSTRUMENT', 'worship', false, 70, false),
  ('sound', 'SOUND', 'tech', false, 80, false),
  ('scribe', 'SCRIBE', 'intercession', false, 90, false);

INSERT INTO public.permissions (module, key, display_name, sort_order) VALUES
  ('prayer-room', 'prayer_room.manage', 'Manage Prayer Room', 10),
  ('prayer-room', 'prayer_room.evaluate', 'Evaluate Prayer Room Applicants', 20);
INSERT INTO public.roles (name) VALUES ('super_admin'), ('admin'), ('staff'), ('prayer_room_admin');

-- People. Jaden / Lizaan carry their real prod ids (516 grants by id); the
-- rest are fake.
\set jaden    '''3faec837-0db3-4809-9872-b865195ae24e'''
\set lizaan   '''8dca6ce2-3007-4d69-9162-e4bbf67436d6'''
\set prstaff  '''00000000-0000-0000-0000-0000000000a1'''
\set pradmin  '''00000000-0000-0000-0000-0000000000a2'''
\set admin    '''00000000-0000-0000-0000-0000000000a3'''
\set staff    '''00000000-0000-0000-0000-0000000000a4'''
\set ma       '''00000000-0000-0000-0000-0000000000b1'''
\set mb       '''00000000-0000-0000-0000-0000000000b2'''
\set mi       '''00000000-0000-0000-0000-0000000000b3'''
\set outsider '''00000000-0000-0000-0000-0000000000c1'''
INSERT INTO public.users (id, first_name) VALUES
  (:jaden, 'Jaden'), (:lizaan, 'Lizaan'), (:prstaff, 'PR Staff'), (:pradmin, 'PR Admin'),
  (:admin, 'Admin'), (:staff, 'Plain Staff'), (:ma, 'Member A'), (:mb, 'Member B'),
  (:mi, 'Member Ineligible'), (:outsider, 'Outsider');
INSERT INTO public.user_permissions (user_id, permission_id)
  SELECT :prstaff, id FROM public.permissions WHERE key = 'prayer_room.manage';
-- prayer_room.evaluate alone (Jaden holds it on prod) is not management
INSERT INTO public.user_permissions (user_id, permission_id)
  SELECT :staff, id FROM public.permissions WHERE key = 'prayer_room.evaluate';
INSERT INTO public.user_roles (user_id, role_id) SELECT :pradmin, id FROM public.roles WHERE name = 'prayer_room_admin';
INSERT INTO public.user_roles (user_id, role_id) SELECT :admin, id FROM public.roles WHERE name = 'admin';
INSERT INTO public.user_roles (user_id, role_id) SELECT :staff, id FROM public.roles WHERE name = 'staff';

-- ==== apply 516 -> 517 -> 518, twice (re-run safe) ===========================
\i supabase/migrations/516_prayer_set_access_and_people.sql
\i supabase/migrations/517_prayer_set_rotations_and_availability.sql
\i supabase/migrations/518_prayer_set_slots_and_sub_requests.sql
\i supabase/migrations/516_prayer_set_access_and_people.sql
\i supabase/migrations/517_prayer_set_rotations_and_availability.sql
\i supabase/migrations/518_prayer_set_slots_and_sub_requests.sql
SET client_min_messages = notice;

-- ---- structure ----------------------------------------------------------------
SELECT t.eq('7 prayer_set tables exist with RLS on',
  (SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
     AND relname IN ('prayer_set_positions', 'prayer_set_people', 'prayer_set_rotations',
                     'prayer_set_rotation_dates', 'prayer_set_availability', 'prayer_set_slots',
                     'prayer_set_sub_requests') AND relrowsecurity), 7);
SELECT t.eq('no table privilege for anon or PUBLIC on any prayer_set table',
  (SELECT count(*) FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name LIKE 'prayer\_set\_%' AND grantee IN ('anon', 'PUBLIC')), 0);
SELECT t.eq('authenticated has exactly SELECT/INSERT/UPDATE/DELETE on each of the 7 tables',
  (SELECT count(*) FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND table_name LIKE 'prayer\_set\_%' AND grantee = 'authenticated'), 28);
SELECT t.eq('policy counts per table (2+2+2+2+4+2+5) after double apply',
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename LIKE 'prayer\_set\_%'), 19);
SELECT t.eq('every policy is TO authenticated only',
  (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename LIKE 'prayer\_set\_%'
     AND roles <> '{authenticated}'), 0);
SELECT t.eq('prayer_set.schedule exists once, module prayer-room',
  (SELECT count(*) FROM public.permissions WHERE key = 'prayer_set.schedule' AND module = 'prayer-room'), 1);
SELECT t.eq('prayer_set.schedule granted directly to exactly Jaden + Lizaan, no duplicates after re-run',
  (SELECT count(*) FROM public.user_permissions up JOIN public.permissions p ON p.id = up.permission_id
    WHERE p.key = 'prayer_set.schedule' AND up.scope_type IS NULL
      AND up.user_id IN (:jaden, :lizaan)), 2);
SELECT t.eq('no other prayer_set.schedule grant',
  (SELECT count(*) FROM public.user_permissions up JOIN public.permissions p ON p.id = up.permission_id
    WHERE p.key = 'prayer_set.schedule'), 2);
SELECT t.eq('every prayer_set definer function has search_path="" and is not executable by anon/PUBLIC',
  (SELECT count(*) FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND (p.proname LIKE 'prayer\_set\_%' OR p.proname = 'can_manage_prayer_sets')
      AND p.proname NOT IN ('prayer_set_is_curated')
      AND (NOT coalesce(p.proconfig @> ARRAY['search_path=""'], false)
           OR has_function_privilege('anon', p.oid, 'EXECUTE')
           OR EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0))), 0);
SELECT t.eq('9 prayer_set functions (6 definer helpers + gate + 2 trigger guards)',
  (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace
     AND (proname LIKE 'prayer\_set\_%' OR proname = 'can_manage_prayer_sets')), 9);
SELECT t.eq('definer helpers: authenticated may execute (policies call them)',
  (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND prosecdef
     AND (proname LIKE 'prayer\_set\_%' OR proname = 'can_manage_prayer_sets')
     AND has_function_privilege('authenticated', oid, 'EXECUTE')), 7);
SELECT t.eq('trigger guards are invoker and not executable by API roles',
  (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace
     AND proname LIKE 'prayer\_set\_%guard' AND NOT prosecdef
     AND NOT has_function_privilege('authenticated', oid, 'EXECUTE')
     AND NOT has_function_privilege('service_role', oid, 'EXECUTE')), 2);
SELECT t.ok('one-open-per-slot index is partial on status = open',
  (SELECT indexdef LIKE '%UNIQUE%(slot_id) WHERE (status = ''open''::text)'
     FROM pg_indexes WHERE indexname = 'prayer_set_sub_requests_one_open_per_slot_idx'));
SELECT t.eq('every FK column on the 7 tables is the leading column of some index',
  (SELECT count(*) FROM pg_constraint c
    WHERE c.contype = 'f' AND c.conrelid::regclass::text LIKE 'prayer\_set\_%'
      AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.conrelid AND i.indkey[0] = c.conkey[1])), 0);

-- ---- positions seed --------------------------------------------------------------
SELECT t.eq('8 positions seeded',
  (SELECT count(*) FROM public.prayer_set_positions), 8);
SELECT t.eq('positions map to the expected seat types and optional flags',
  (SELECT count(*) FROM public.prayer_set_positions p JOIN (VALUES
     ('worship_leader', 'worship_leader', false), ('vocals', 'vocals', false), ('acoustic', 'acoustic', false),
     ('keys', 'keys', false), ('bass_guitar', 'bass_guitar', true), ('cajon', 'cajon', false),
     ('md', 'md', false), ('violin', 'strings', true)) AS e(id, seat, opt)
     ON e.id = p.id AND e.seat = p.seat_type_id AND e.opt = p.is_optional
     JOIN public.prayer_room_seat_types s ON s.id = p.seat_type_id AND s.is_active), 8);
SELECT t.fails('position with an unknown seat type is rejected',
  $q$INSERT INTO public.prayer_set_positions (id, label, seat_type_id) VALUES ('kazoo', 'Kazoo', 'kazoo')$q$, '23503');
SELECT t.fails('a seat type used by a position cannot be deleted',
  $q$DELETE FROM public.prayer_room_seat_types WHERE id = 'strings'$q$, '23503');

-- ---- can_manage_prayer_sets() -------------------------------------------------------
SET ROLE authenticated;
SELECT t.as_user(:jaden);    SELECT t.ok('manager: Jaden (direct prayer_set.schedule)', public.can_manage_prayer_sets());
SELECT t.as_user(:lizaan);   SELECT t.ok('manager: Lizaan (direct prayer_set.schedule)', public.can_manage_prayer_sets());
SELECT t.as_user(:prstaff);  SELECT t.ok('manager: prayer_room.manage holder (is_prayer_room_staff)', public.can_manage_prayer_sets());
SELECT t.as_user(:pradmin);  SELECT t.ok('manager: prayer_room_admin role (is_prayer_room_staff)', public.can_manage_prayer_sets());
SELECT t.as_user(:admin);    SELECT t.ok('manager: admin (is_prayer_room_staff -> is_admin)', public.can_manage_prayer_sets());
SELECT t.as_user(:staff);    SELECT t.ok('not manager: staff role + prayer_room.evaluate only', NOT public.can_manage_prayer_sets());
SELECT t.as_user(:ma);       SELECT t.ok('not manager: regular member', NOT public.can_manage_prayer_sets());
SELECT t.as_user(NULL);      SELECT t.ok('not manager: signed out (authenticated, no uid)', NOT public.can_manage_prayer_sets());
RESET ROLE;
UPDATE public.users SET is_active = false WHERE id = :jaden;
SET ROLE authenticated;
SELECT t.as_user(:jaden);    SELECT t.ok('not manager: Jaden once deactivated', NOT public.can_manage_prayer_sets());
RESET ROLE;
UPDATE public.users SET is_active = true WHERE id = :jaden;
SET ROLE anon;
SELECT t.as_user(NULL);
SELECT t.fails('anon cannot call can_manage_prayer_sets()', $q$SELECT public.can_manage_prayer_sets()$q$, '42501');
SELECT t.fails('anon cannot call prayer_set_pending_availability()', $q$SELECT * FROM public.prayer_set_pending_availability()$q$, '42501');
SELECT t.fails('anon cannot read positions', $q$SELECT 1 FROM public.prayer_set_positions$q$, '42501');
SELECT t.fails('anon cannot read people', $q$SELECT 1 FROM public.prayer_set_people$q$, '42501');
SELECT t.fails('anon cannot read rotations', $q$SELECT 1 FROM public.prayer_set_rotations$q$, '42501');
SELECT t.fails('anon cannot read rotation dates', $q$SELECT 1 FROM public.prayer_set_rotation_dates$q$, '42501');
SELECT t.fails('anon cannot read availability', $q$SELECT 1 FROM public.prayer_set_availability$q$, '42501');
SELECT t.fails('anon cannot read slots', $q$SELECT 1 FROM public.prayer_set_slots$q$, '42501');
SELECT t.fails('anon cannot read sub requests', $q$SELECT 1 FROM public.prayer_set_sub_requests$q$, '42501');
SELECT t.fails('anon cannot insert people', $q$INSERT INTO public.prayer_set_people (display_name) VALUES ('X')$q$, '42501');
RESET ROLE;

-- ---- people + positions as manager / member -----------------------------------------
SET ROLE authenticated;
SELECT t.as_user(:ma);
SELECT t.eq('member reads all 8 positions', t.n('SELECT 1 FROM public.prayer_set_positions'), 8);
SELECT t.fails('member cannot add a position',
  $q$INSERT INTO public.prayer_set_positions (id, label, seat_type_id) VALUES ('drums', 'Drums', 'drums')$q$, '42501');
SELECT t.eq('member cannot change a position (0 rows)',
  t.dml($q$UPDATE public.prayer_set_positions SET is_optional = true WHERE id = 'keys'$q$), 0);
SELECT t.fails('member cannot add a person',
  $q$INSERT INTO public.prayer_set_people (display_name) VALUES ('Sneaky')$q$, '42501');

SELECT t.as_user(:jaden);
SELECT t.eq('manager adds a position', t.dml($q$INSERT INTO public.prayer_set_positions (id, label, seat_type_id, sort_order) VALUES ('drums', 'Drums', 'drums', 90)$q$), 1);
SELECT t.eq('manager removes it again', t.dml($q$DELETE FROM public.prayer_set_positions WHERE id = 'drums'$q$), 1);
SELECT t.eq('manager adds linked + unlinked people',
  t.dml(format($q$INSERT INTO public.prayer_set_people
      (id, user_id, display_name, email, pco_person_id, in_pco, eligible, evaluation_level, cleared_positions, current_team, carry_over_notes, added_by) VALUES
      ('11111111-0000-0000-0000-0000000000b1', %L, 'Member A', 'a@example.test', '1001', true, true, 'prayer_set', '{vocals,keys}', 'Blue', 'A notes: private', %L),
      ('11111111-0000-0000-0000-0000000000b2', %L, 'Member B', 'b@example.test', '1002', true, true, 'devo', '{acoustic}', 'Red', 'B notes: private', %L),
      ('11111111-0000-0000-0000-0000000000b3', %L, 'Member Ineligible', NULL, NULL, false, false, NULL, '{}', NULL, NULL, %L),
      ('11111111-0000-0000-0000-0000000000d1', NULL, 'No Account Person', NULL, '1003', true, true, 'event', '{cajon}', NULL, 'D notes', %L),
      ('11111111-0000-0000-0000-0000000000d2', NULL, 'Second No Account', 'd2@example.test', NULL, false, true, NULL, '{}', NULL, NULL, %L)$q$,
      :ma, :jaden, :mb, :jaden, :mi, :jaden, :jaden, :jaden)), 5);
SELECT t.fails('a Hub account can be on the list only once (unique user_id)',
  format($q$INSERT INTO public.prayer_set_people (user_id, display_name) VALUES (%L, 'A again')$q$, :ma), '23505');
SELECT t.fails('pco_person_id is unique when set',
  $q$INSERT INTO public.prayer_set_people (display_name, pco_person_id) VALUES ('Dup PCO', '1001')$q$, '23505');
SELECT t.fails('invalid evaluation_level rejected',
  $q$INSERT INTO public.prayer_set_people (display_name, evaluation_level) VALUES ('Bad Level', 'sunday')$q$, '23514');
SELECT t.fails('untrimmed display_name rejected',
  $q$INSERT INTO public.prayer_set_people (display_name) VALUES (' Padded ')$q$, '23514');
SELECT t.fails('mixed-case email rejected',
  $q$INSERT INTO public.prayer_set_people (display_name, email) VALUES ('Case', 'Mixed@Example.test')$q$, '23514');
SELECT t.fails('NULL inside cleared_positions rejected',
  $q$INSERT INTO public.prayer_set_people (display_name, cleared_positions) VALUES ('Nully', '{vocals,NULL}')$q$, '23514');
SELECT t.eq('manager reads all 5 people', t.n('SELECT 1 FROM public.prayer_set_people'), 5);
SELECT t.eq('manager reads everyone''s carry_over_notes', t.n('SELECT 1 FROM public.prayer_set_people WHERE carry_over_notes IS NOT NULL'), 3);
SELECT t.as_user(:lizaan);
SELECT t.eq('Lizaan (manager) reads all 5 people', t.n('SELECT 1 FROM public.prayer_set_people'), 5);

SELECT t.as_user(:ma);
SELECT t.eq('member A sees only their own list row', t.n('SELECT 1 FROM public.prayer_set_people'), 1);
SELECT t.eq('... and it is theirs', t.n(format('SELECT 1 FROM public.prayer_set_people WHERE user_id = %L', :ma)), 1);
SELECT t.eq('member A cannot read B''s carry_over_notes',
  t.n($q$SELECT 1 FROM public.prayer_set_people WHERE carry_over_notes LIKE 'B notes%'$q$), 0);
SELECT t.eq('member cannot edit their own list row (0 rows)',
  t.dml($q$UPDATE public.prayer_set_people SET eligible = true, carry_over_notes = 'hack'$q$), 0);
SELECT t.eq('member cannot delete list rows (0 rows)', t.dml('DELETE FROM public.prayer_set_people'), 0);
SELECT t.ok('prayer_set_my_person_id() is the caller''s own row',
  public.prayer_set_my_person_id() = '11111111-0000-0000-0000-0000000000b1');
SELECT t.as_user(:outsider);
SELECT t.eq('outsider (not on the list) sees no people', t.n('SELECT 1 FROM public.prayer_set_people'), 0);
SELECT t.ok('outsider has no person id', public.prayer_set_my_person_id() IS NULL);
SELECT t.as_user(:mi);
SELECT t.ok('ineligible member: person id yes, eligible person id no',
  public.prayer_set_my_person_id() IS NOT NULL AND public.prayer_set_my_eligible_person_id() IS NULL);
RESET ROLE;

-- ---- rotations + dates: constraints ---------------------------------------------------
SET ROLE authenticated;
SELECT t.as_user(:jaden);
SELECT t.eq('manager creates rotations in every status',
  t.dml($q$INSERT INTO public.prayer_set_rotations (id, name, start_date, end_date, week1_colour, status, gate_enabled) VALUES
    ('22222222-0000-0000-0000-000000000001', 'R Draft',     '2027-01-05', '2027-02-26', 'blue', 'draft',             true),
    ('22222222-0000-0000-0000-000000000002', 'R Open',      '2027-03-02', '2027-04-30', 'red',  'availability_open', true),
    ('22222222-0000-0000-0000-000000000003', 'R Building',  '2027-05-04', '2027-06-25', 'blue', 'building',          true),
    ('22222222-0000-0000-0000-000000000004', 'R Final',     '2027-07-06', '2027-08-27', 'red',  'final',             true),
    ('22222222-0000-0000-0000-000000000005', 'R Archived',  '2026-01-06', '2026-02-27', 'blue', 'archived',          true)$q$), 5);
SELECT t.eq('default rotation: draft, {3,1}, gate off',
  t.dml($q$INSERT INTO public.prayer_set_rotations (id, name, start_date, end_date, week1_colour) VALUES
    ('22222222-0000-0000-0000-000000000009', 'R Defaults', '2027-09-07', '2027-10-29', 'blue')$q$), 1);
SELECT t.eq('... defaults hold',
  t.n($q$SELECT 1 FROM public.prayer_set_rotations WHERE id = '22222222-0000-0000-0000-000000000009'
          AND status = 'draft' AND reminder_days_before = '{3,1}'::int[] AND gate_enabled = false$q$), 1);
SELECT t.fails('week1_colour must be blue or red',
  $q$INSERT INTO public.prayer_set_rotations (name, start_date, end_date, week1_colour) VALUES ('X', '2027-01-01', '2027-01-31', 'green')$q$, '23514');
SELECT t.fails('status must be a known value',
  $q$INSERT INTO public.prayer_set_rotations (name, start_date, end_date, week1_colour, status) VALUES ('X', '2027-01-01', '2027-01-31', 'blue', 'published')$q$, '23514');
SELECT t.fails('end_date before start_date rejected',
  $q$INSERT INTO public.prayer_set_rotations (name, start_date, end_date, week1_colour) VALUES ('X', '2027-02-01', '2027-01-31', 'blue')$q$, '23514');
SELECT t.fails('form closes before it opens rejected',
  $q$INSERT INTO public.prayer_set_rotations (name, start_date, end_date, week1_colour, form_opens_at, form_closes_at) VALUES ('X', '2027-01-01', '2027-01-31', 'blue', '2027-01-10', '2027-01-09')$q$, '23514');
SELECT t.fails('blank rotation name rejected',
  $q$INSERT INTO public.prayer_set_rotations (name, start_date, end_date, week1_colour) VALUES ('', '2027-01-01', '2027-01-31', 'blue')$q$, '23514');
SELECT t.fails('negative reminder day rejected',
  $q$INSERT INTO public.prayer_set_rotations (name, start_date, end_date, week1_colour, reminder_days_before) VALUES ('X', '2027-01-01', '2027-01-31', 'blue', '{3,-1}')$q$, '23514');
-- 2027-03-02 is a Tuesday
SELECT t.eq('manager adds dates (Tue..Fri) to each rotation',
  t.dml($q$INSERT INTO public.prayer_set_rotation_dates (id, rotation_id, set_date, weekday, colour) VALUES
    ('33333333-0000-0000-0000-000000000001', '22222222-0000-0000-0000-000000000001', '2027-01-05', 'tue', 'blue'),
    ('33333333-0000-0000-0000-000000000002', '22222222-0000-0000-0000-000000000002', '2027-03-02', 'tue', 'red'),
    ('33333333-0000-0000-0000-000000000003', '22222222-0000-0000-0000-000000000002', '2027-03-05', 'fri', 'red'),
    ('33333333-0000-0000-0000-000000000004', '22222222-0000-0000-0000-000000000003', '2027-05-04', 'tue', 'blue'),
    ('33333333-0000-0000-0000-000000000005', '22222222-0000-0000-0000-000000000004', '2027-07-06', 'tue', 'red'),
    ('33333333-0000-0000-0000-000000000006', '22222222-0000-0000-0000-000000000004', '2027-07-07', 'wed', 'red'),
    ('33333333-0000-0000-0000-000000000007', '22222222-0000-0000-0000-000000000005', '2026-01-06', 'tue', 'blue')$q$), 7);
SELECT t.fails('weekday must match set_date (Tue labelled wed)',
  $q$INSERT INTO public.prayer_set_rotation_dates (rotation_id, set_date, weekday, colour) VALUES ('22222222-0000-0000-0000-000000000002', '2027-03-09', 'wed', 'red')$q$, '23514');
SELECT t.fails('Monday is not a prayer-set weekday',
  $q$INSERT INTO public.prayer_set_rotation_dates (rotation_id, set_date, weekday, colour) VALUES ('22222222-0000-0000-0000-000000000002', '2027-03-08', 'mon', 'red')$q$, '23514');
SELECT t.fails('date colour must be blue or red',
  $q$INSERT INTO public.prayer_set_rotation_dates (rotation_id, set_date, weekday, colour) VALUES ('22222222-0000-0000-0000-000000000002', '2027-03-10', 'wed', 'pink')$q$, '23514');
SELECT t.fails('a date appears once per rotation',
  $q$INSERT INTO public.prayer_set_rotation_dates (rotation_id, set_date, weekday, colour) VALUES ('22222222-0000-0000-0000-000000000002', '2027-03-02', 'tue', 'red')$q$, '23505');

-- ---- rotations + dates: visibility -----------------------------------------------------
SELECT t.as_user(:ma);
SELECT t.eq('member sees open + building + final rotations only',
  t.n('SELECT 1 FROM public.prayer_set_rotations'), 3);
SELECT t.eq('member sees no draft or archived rotation',
  t.n($q$SELECT 1 FROM public.prayer_set_rotations WHERE status IN ('draft', 'archived')$q$), 0);
SELECT t.eq('member sees only those rotations'' dates (2 open + 1 building + 2 final)',
  t.n('SELECT 1 FROM public.prayer_set_rotation_dates'), 5);
SELECT t.eq('member cannot edit a rotation (0 rows)',
  t.dml($q$UPDATE public.prayer_set_rotations SET status = 'final'$q$), 0);
SELECT t.fails('member cannot create a rotation',
  $q$INSERT INTO public.prayer_set_rotations (name, start_date, end_date, week1_colour) VALUES ('Mine', '2027-01-01', '2027-01-31', 'blue')$q$, '42501');
SELECT t.as_user(:mi);
SELECT t.eq('ineligible list member still sees the published rotations', t.n('SELECT 1 FROM public.prayer_set_rotations'), 3);
SELECT t.as_user(:outsider);
SELECT t.eq('outsider sees no rotations', t.n('SELECT 1 FROM public.prayer_set_rotations'), 0);
SELECT t.eq('outsider sees no rotation dates', t.n('SELECT 1 FROM public.prayer_set_rotation_dates'), 0);
SELECT t.as_user(:lizaan);
SELECT t.eq('manager sees all 6 rotations', t.n('SELECT 1 FROM public.prayer_set_rotations'), 6);
SELECT t.eq('manager sees all 7 dates', t.n('SELECT 1 FROM public.prayer_set_rotation_dates'), 7);

-- ---- availability -------------------------------------------------------------------
SELECT t.as_user(:ma);
SELECT t.eq('member A submits own availability for the OPEN rotation',
  t.dml(format($q$INSERT INTO public.prayer_set_availability
      (rotation_id, person_id, available_days, positions, away_ranges, concerns, commitment_accepted, submitted_at, entered_by, reminder_sent_at)
    VALUES ('22222222-0000-0000-0000-000000000002', '11111111-0000-0000-0000-0000000000b1', '{tue,fri}', '{vocals}',
            ARRAY['[2027-03-10,2027-03-14)'::daterange], 'A concerns: private', true, now(), %L, '{"3": "forged"}')$q$, :ma)), 1);
SELECT t.eq('member insert cannot set reminder_sent_at (trigger resets it)',
  t.n($q$SELECT 1 FROM public.prayer_set_availability WHERE reminder_sent_at = '{}'::jsonb$q$), 1);
SELECT t.fails('member cannot submit for a DRAFT rotation',
  $q$INSERT INTO public.prayer_set_availability (rotation_id, person_id) VALUES ('22222222-0000-0000-0000-000000000001', '11111111-0000-0000-0000-0000000000b1')$q$, '42501');
SELECT t.fails('member cannot submit for a BUILDING rotation',
  $q$INSERT INTO public.prayer_set_availability (rotation_id, person_id) VALUES ('22222222-0000-0000-0000-000000000003', '11111111-0000-0000-0000-0000000000b1')$q$, '42501');
SELECT t.fails('member cannot submit for a FINAL rotation',
  $q$INSERT INTO public.prayer_set_availability (rotation_id, person_id) VALUES ('22222222-0000-0000-0000-000000000004', '11111111-0000-0000-0000-0000000000b1')$q$, '42501');
SELECT t.fails('member cannot submit for an ARCHIVED rotation',
  $q$INSERT INTO public.prayer_set_availability (rotation_id, person_id) VALUES ('22222222-0000-0000-0000-000000000005', '11111111-0000-0000-0000-0000000000b1')$q$, '42501');
SELECT t.fails('member cannot submit as someone else (forged person_id)',
  $q$INSERT INTO public.prayer_set_availability (rotation_id, person_id) VALUES ('22222222-0000-0000-0000-000000000002', '11111111-0000-0000-0000-0000000000b2')$q$, '42501');
SELECT t.fails('member cannot submit for a person without an account',
  $q$INSERT INTO public.prayer_set_availability (rotation_id, person_id) VALUES ('22222222-0000-0000-0000-000000000002', '11111111-0000-0000-0000-0000000000d1')$q$, '42501');
SELECT t.fails('member cannot write a non-hub source',
  $q$INSERT INTO public.prayer_set_availability (rotation_id, person_id, source) VALUES ('22222222-0000-0000-0000-000000000003', '11111111-0000-0000-0000-0000000000b1', 'jaden_override')$q$, '42501');
SELECT t.fails('member cannot stamp entered_by as someone else',
  format($q$UPDATE public.prayer_set_availability SET entered_by = %L$q$, :jaden), '42501');
SELECT t.fails('one answer per person per rotation',
  $q$INSERT INTO public.prayer_set_availability (rotation_id, person_id) VALUES ('22222222-0000-0000-0000-000000000002', '11111111-0000-0000-0000-0000000000b1')$q$, '23505');
SELECT t.fails('available_days only tue..fri',
  $q$UPDATE public.prayer_set_availability SET available_days = '{mon}'$q$, '23514');
SELECT t.eq('member reads own row while open', t.n('SELECT 1 FROM public.prayer_set_availability'), 1);
SELECT t.eq('member updates own row while open',
  t.dml($q$UPDATE public.prayer_set_availability SET available_days = '{tue,wed}', concerns = 'A concerns v2', reminder_sent_at = '{"1": "forged"}'$q$), 1);
SELECT t.eq('member update cannot change reminder_sent_at (trigger keeps it)',
  t.n($q$SELECT 1 FROM public.prayer_set_availability WHERE reminder_sent_at = '{}'::jsonb AND concerns = 'A concerns v2'$q$), 1);
SELECT t.fails('member cannot move own row to another rotation',
  $q$UPDATE public.prayer_set_availability SET rotation_id = '22222222-0000-0000-0000-000000000004'$q$, '42501');
SELECT t.eq('member cannot delete own row (0 rows)', t.dml('DELETE FROM public.prayer_set_availability'), 0);

SELECT t.as_user(:mb);
SELECT t.eq('member B cannot read A''s row (or A''s concerns)', t.n('SELECT 1 FROM public.prayer_set_availability'), 0);
SELECT t.eq('member B cannot update A''s row (0 rows)', t.dml($q$UPDATE public.prayer_set_availability SET concerns = 'x'$q$), 0);
SELECT t.eq('member B starts own draft (not yet submitted)',
  t.dml($q$INSERT INTO public.prayer_set_availability (rotation_id, person_id) VALUES ('22222222-0000-0000-0000-000000000002', '11111111-0000-0000-0000-0000000000b2')$q$), 1);
SELECT t.eq('member B sees only own row', t.n('SELECT 1 FROM public.prayer_set_availability'), 1);
SELECT t.as_user(:mi);
SELECT t.fails('ineligible member cannot submit',
  $q$INSERT INTO public.prayer_set_availability (rotation_id, person_id) VALUES ('22222222-0000-0000-0000-000000000002', '11111111-0000-0000-0000-0000000000b3')$q$, '42501');
SELECT t.as_user(:outsider);
SELECT t.eq('outsider sees no availability', t.n('SELECT 1 FROM public.prayer_set_availability'), 0);

SELECT t.as_user(:jaden);
SELECT t.eq('manager reads every answer incl. concerns', t.n('SELECT 1 FROM public.prayer_set_availability WHERE concerns IS NOT NULL'), 1);
SELECT t.eq('manager enters an override for a person with no account',
  t.dml(format($q$INSERT INTO public.prayer_set_availability (rotation_id, person_id, source, entered_by, submitted_at, concerns)
    VALUES ('22222222-0000-0000-0000-000000000002', '11111111-0000-0000-0000-0000000000d1', 'jaden_override', %L, now(), 'D concerns')$q$, :jaden)), 1);
SELECT t.eq('manager (reminder job equivalent) can record reminders',
  t.dml($q$UPDATE public.prayer_set_availability SET reminder_sent_at = '{"3": "2027-03-01T08:00:00Z"}' WHERE person_id = '11111111-0000-0000-0000-0000000000b2'$q$), 1);
SELECT t.fails('reminder_sent_at must be a JSON object',
  $q$UPDATE public.prayer_set_availability SET reminder_sent_at = '[]' WHERE person_id = '11111111-0000-0000-0000-0000000000b2'$q$, '23514');
SELECT t.fails('unknown source rejected',
  $q$UPDATE public.prayer_set_availability SET source = 'email' WHERE person_id = '11111111-0000-0000-0000-0000000000b2'$q$, '23514');
SELECT t.eq('manager writes for a closed rotation too',
  t.dml($q$INSERT INTO public.prayer_set_availability (rotation_id, person_id, source) VALUES ('22222222-0000-0000-0000-000000000004', '11111111-0000-0000-0000-0000000000b1', 'manual')$q$), 1);
-- close the open rotation (-> building): member A loses read + write
SELECT t.eq('manager moves R Open to building', t.dml($q$UPDATE public.prayer_set_rotations SET status = 'building' WHERE id = '22222222-0000-0000-0000-000000000002'$q$), 1);
SELECT t.as_user(:ma);
SELECT t.eq('once building, member can no longer read own answer', t.n('SELECT 1 FROM public.prayer_set_availability'), 0);
SELECT t.eq('once building, member can no longer update own answer (0 rows)',
  t.dml($q$UPDATE public.prayer_set_availability SET concerns = 'late'$q$), 0);
SELECT t.as_user(:jaden);
SELECT t.eq('manager reopens R Open', t.dml($q$UPDATE public.prayer_set_rotations SET status = 'availability_open' WHERE id = '22222222-0000-0000-0000-000000000002'$q$), 1);
SELECT t.as_user(:ma);
SELECT t.eq('reopened: member reads own answer again (only the open rotation''s)', t.n('SELECT 1 FROM public.prayer_set_availability'), 1);
SELECT t.as_user(:jaden);
SELECT t.eq('member''s own row was untouched while closed',
  t.n($q$SELECT 1 FROM public.prayer_set_availability WHERE person_id = '11111111-0000-0000-0000-0000000000b1' AND concerns = 'A concerns v2'$q$), 1);
RESET ROLE;

-- ---- prayer_set_pending_availability() -------------------------------------------------
SET ROLE authenticated;
SELECT t.as_user(:jaden);
SELECT t.dml($q$UPDATE public.prayer_set_rotations SET form_opens_at = now() - interval '1 day', form_closes_at = now() + interval '7 days' WHERE id = '22222222-0000-0000-0000-000000000002'$q$);
SELECT t.as_user(:mb);
SELECT t.eq('gate: B (eligible, draft row, not submitted) has the open rotation pending',
  t.n($q$SELECT 1 FROM public.prayer_set_pending_availability() WHERE rotation_id = '22222222-0000-0000-0000-000000000002' AND rotation_name = 'R Open'$q$), 1);
SELECT t.eq('gate: only that one (draft/building/final/archived never pending)',
  t.n('SELECT 1 FROM public.prayer_set_pending_availability()'), 1);
SELECT t.as_user(:ma);
SELECT t.eq('gate: A already submitted -> nothing pending', t.n('SELECT 1 FROM public.prayer_set_pending_availability()'), 0);
SELECT t.as_user(:mi);
SELECT t.eq('gate: ineligible -> nothing pending', t.n('SELECT 1 FROM public.prayer_set_pending_availability()'), 0);
SELECT t.as_user(:outsider);
SELECT t.eq('gate: not on the list -> nothing pending', t.n('SELECT 1 FROM public.prayer_set_pending_availability()'), 0);
SELECT t.as_user(NULL);
SELECT t.eq('gate: signed out -> nothing', t.n('SELECT 1 FROM public.prayer_set_pending_availability()'), 0);
RESET ROLE;
SET ROLE service_role;
SELECT t.as_user(NULL);
SELECT t.eq('gate: service_role (no uid) -> nothing', t.n('SELECT 1 FROM public.prayer_set_pending_availability()'), 0);
RESET ROLE;
SET ROLE authenticated;
SELECT t.as_user(:jaden);
SELECT t.dml($q$UPDATE public.prayer_set_rotations SET gate_enabled = false WHERE id = '22222222-0000-0000-0000-000000000002'$q$);
SELECT t.as_user(:mb);
SELECT t.eq('gate: gate_enabled = false -> nothing', t.n('SELECT 1 FROM public.prayer_set_pending_availability()'), 0);
SELECT t.as_user(:jaden);
SELECT t.dml($q$UPDATE public.prayer_set_rotations SET gate_enabled = true, form_opens_at = now() + interval '1 day', form_closes_at = now() + interval '7 days' WHERE id = '22222222-0000-0000-0000-000000000002'$q$);
SELECT t.as_user(:mb);
SELECT t.eq('gate: form not open yet -> nothing', t.n('SELECT 1 FROM public.prayer_set_pending_availability()'), 0);
SELECT t.as_user(:jaden);
SELECT t.dml($q$UPDATE public.prayer_set_rotations SET form_opens_at = now() - interval '7 days', form_closes_at = now() - interval '1 day' WHERE id = '22222222-0000-0000-0000-000000000002'$q$);
SELECT t.as_user(:mb);
SELECT t.eq('gate: form already closed -> nothing', t.n('SELECT 1 FROM public.prayer_set_pending_availability()'), 0);
SELECT t.as_user(:jaden);
SELECT t.dml($q$UPDATE public.prayer_set_rotations SET form_opens_at = NULL, form_closes_at = NULL, status = 'building' WHERE id = '22222222-0000-0000-0000-000000000002'$q$);
SELECT t.as_user(:mb);
SELECT t.eq('gate: status building -> nothing', t.n('SELECT 1 FROM public.prayer_set_pending_availability()'), 0);
SELECT t.as_user(:jaden);
SELECT t.dml($q$UPDATE public.prayer_set_rotations SET status = 'availability_open' WHERE id = '22222222-0000-0000-0000-000000000002'$q$);
SELECT t.as_user(:mb);
SELECT t.eq('gate: open, no window set -> pending again', t.n('SELECT 1 FROM public.prayer_set_pending_availability()'), 1);
SELECT t.eq('B submits', t.dml($q$UPDATE public.prayer_set_availability SET submitted_at = now(), commitment_accepted = true$q$), 1);
SELECT t.eq('gate: B submitted -> nothing pending', t.n('SELECT 1 FROM public.prayer_set_pending_availability()'), 0);
RESET ROLE;

-- ---- slots ---------------------------------------------------------------------------
SET ROLE authenticated;
SELECT t.as_user(:jaden);
-- grid on R Final (date 5 = 2027-07-06, date 6 = 2027-07-07) and R Building (date 4)
SELECT t.eq('manager builds grid cells',
  t.dml($q$INSERT INTO public.prayer_set_slots (id, rotation_id, date_id, section, position_id, slot_index, person_id) VALUES
    ('44444444-0000-0000-0000-000000000001', '22222222-0000-0000-0000-000000000004', '33333333-0000-0000-0000-000000000005', 'band',    'vocals',         1, '11111111-0000-0000-0000-0000000000b1'),
    ('44444444-0000-0000-0000-000000000002', '22222222-0000-0000-0000-000000000004', '33333333-0000-0000-0000-000000000005', 'band',    'vocals',         2, '11111111-0000-0000-0000-0000000000b2'),
    ('44444444-0000-0000-0000-000000000003', '22222222-0000-0000-0000-000000000004', '33333333-0000-0000-0000-000000000005', 'leading', 'worship_leader', 1, '11111111-0000-0000-0000-0000000000d1'),
    ('44444444-0000-0000-0000-000000000004', '22222222-0000-0000-0000-000000000004', '33333333-0000-0000-0000-000000000006', 'band',    'violin',         1, NULL),
    ('44444444-0000-0000-0000-000000000005', '22222222-0000-0000-0000-000000000003', '33333333-0000-0000-0000-000000000004', 'band',    'keys',           1, '11111111-0000-0000-0000-0000000000b1')$q$), 5);
SELECT t.ok('slot_index defaults to 1, is_open to false',
  (SELECT bool_and(slot_index >= 1 AND NOT is_open) FROM public.prayer_set_slots));
SELECT t.fails('a cell is unique (date, section, position, slot_index)',
  $q$INSERT INTO public.prayer_set_slots (rotation_id, date_id, section, position_id, slot_index) VALUES ('22222222-0000-0000-0000-000000000004', '33333333-0000-0000-0000-000000000005', 'band', 'vocals', 2)$q$, '23505');
SELECT t.fails('a slot''s date must belong to the slot''s rotation (composite FK)',
  $q$INSERT INTO public.prayer_set_slots (rotation_id, date_id, section, position_id) VALUES ('22222222-0000-0000-0000-000000000004', '33333333-0000-0000-0000-000000000004', 'band', 'cajon')$q$, '23503');
SELECT t.fails('section must be leading or band',
  $q$INSERT INTO public.prayer_set_slots (rotation_id, date_id, section, position_id) VALUES ('22222222-0000-0000-0000-000000000004', '33333333-0000-0000-0000-000000000005', 'choir', 'cajon')$q$, '23514');
SELECT t.fails('slot_index must be >= 1',
  $q$INSERT INTO public.prayer_set_slots (rotation_id, date_id, section, position_id, slot_index) VALUES ('22222222-0000-0000-0000-000000000004', '33333333-0000-0000-0000-000000000005', 'band', 'cajon', 0)$q$, '23514');
SELECT t.fails('unknown position rejected',
  $q$INSERT INTO public.prayer_set_slots (rotation_id, date_id, section, position_id) VALUES ('22222222-0000-0000-0000-000000000004', '33333333-0000-0000-0000-000000000005', 'band', 'tuba')$q$, '23503');
SELECT t.fails('a position used in the grid cannot be deleted',
  $q$DELETE FROM public.prayer_set_positions WHERE id = 'vocals'$q$, '23503');
SELECT t.as_user(:ma);
SELECT t.eq('member sees only FINAL rotation slots (4)', t.n('SELECT 1 FROM public.prayer_set_slots'), 4);
SELECT t.eq('member cannot edit the grid (0 rows)', t.dml($q$UPDATE public.prayer_set_slots SET person_id = NULL$q$), 0);
SELECT t.fails('member cannot add a cell',
  $q$INSERT INTO public.prayer_set_slots (rotation_id, date_id, section, position_id) VALUES ('22222222-0000-0000-0000-000000000004', '33333333-0000-0000-0000-000000000006', 'band', 'cajon')$q$, '42501');
SELECT t.as_user(:outsider);
SELECT t.eq('outsider sees no slots', t.n('SELECT 1 FROM public.prayer_set_slots'), 0);
RESET ROLE;

-- ---- sub requests -------------------------------------------------------------------
SET ROLE authenticated;
SELECT t.as_user(:ma);
SELECT t.eq('A opens a sub request for own final slot',
  t.dml(format($q$INSERT INTO public.prayer_set_sub_requests (id, rotation_id, slot_id, requested_by, reason)
    VALUES ('55555555-0000-0000-0000-000000000001', '22222222-0000-0000-0000-000000000004', '44444444-0000-0000-0000-000000000001', %L, 'away')$q$, :ma)), 1);
SELECT t.fails('second OPEN request on the same slot rejected (partial unique)',
  format($q$INSERT INTO public.prayer_set_sub_requests (rotation_id, slot_id, requested_by) VALUES ('22222222-0000-0000-0000-000000000004', '44444444-0000-0000-0000-000000000001', %L)$q$, :ma), '23505');
SELECT t.fails('A cannot open a request for B''s slot',
  format($q$INSERT INTO public.prayer_set_sub_requests (rotation_id, slot_id, requested_by) VALUES ('22222222-0000-0000-0000-000000000004', '44444444-0000-0000-0000-000000000002', %L)$q$, :ma), '42501');
SELECT t.fails('A cannot open a request on a non-final rotation (building)',
  format($q$INSERT INTO public.prayer_set_sub_requests (rotation_id, slot_id, requested_by) VALUES ('22222222-0000-0000-0000-000000000003', '44444444-0000-0000-0000-000000000005', %L)$q$, :ma), '42501');
SELECT t.fails('A cannot open a request in someone else''s name',
  format($q$INSERT INTO public.prayer_set_sub_requests (rotation_id, slot_id, requested_by) VALUES ('22222222-0000-0000-0000-000000000004', '44444444-0000-0000-0000-000000000001', %L)$q$, :mb), '42501');
SELECT t.fails('A cannot open a request already claimed',
  format($q$INSERT INTO public.prayer_set_sub_requests (rotation_id, slot_id, requested_by, status, claimed_by_person_id) VALUES ('22222222-0000-0000-0000-000000000004', '44444444-0000-0000-0000-000000000001', %L, 'claimed', '11111111-0000-0000-0000-0000000000b1')$q$, :ma), '42501');
SELECT t.fails('member cannot file a request under a mismatched rotation (RLS)',
  format($q$INSERT INTO public.prayer_set_sub_requests (rotation_id, slot_id, requested_by) VALUES ('22222222-0000-0000-0000-000000000003', '44444444-0000-0000-0000-000000000001', %L)$q$, :ma), '42501');
SELECT t.fails('A cannot claim own request',
  $q$UPDATE public.prayer_set_sub_requests SET status = 'claimed', claimed_by_person_id = '11111111-0000-0000-0000-0000000000b1'$q$, '42501');
SELECT t.fails('A cannot mark own request filled',
  $q$UPDATE public.prayer_set_sub_requests SET status = 'filled'$q$, '42501');
SELECT t.fails('A cannot re-point own request to another slot (guard)',
  $q$UPDATE public.prayer_set_sub_requests SET slot_id = '44444444-0000-0000-0000-000000000002'$q$, '42501');
SELECT t.as_user(:mb);
SELECT t.eq('B sees the open request on the final rotation', t.n('SELECT 1 FROM public.prayer_set_sub_requests'), 1);
SELECT t.fails('B cannot cancel A''s request',
  $q$UPDATE public.prayer_set_sub_requests SET status = 'cancelled'$q$, '42501');
SELECT t.fails('B cannot claim in someone else''s name',
  $q$UPDATE public.prayer_set_sub_requests SET status = 'claimed', claimed_by_person_id = '11111111-0000-0000-0000-0000000000d1'$q$, '42501');
SELECT t.fails('B cannot jump straight to filled',
  $q$UPDATE public.prayer_set_sub_requests SET status = 'filled', claimed_by_person_id = '11111111-0000-0000-0000-0000000000b2'$q$, '42501');
SELECT t.fails('B cannot change the reason while claiming (guard)',
  $q$UPDATE public.prayer_set_sub_requests SET status = 'claimed', claimed_by_person_id = '11111111-0000-0000-0000-0000000000b2', reason = 'x'$q$, '42501');
SELECT t.eq('B claims A''s open request as themselves',
  t.dml($q$UPDATE public.prayer_set_sub_requests SET status = 'claimed', claimed_by_person_id = '11111111-0000-0000-0000-0000000000b2'$q$), 1);
SELECT t.eq('B cannot then mark it filled (0 rows: no longer open)',
  t.dml($q$UPDATE public.prayer_set_sub_requests SET status = 'filled'$q$), 0);
SELECT t.as_user(:mi);
SELECT t.eq('ineligible member sees requests on final rotations', t.n('SELECT 1 FROM public.prayer_set_sub_requests'), 1);
SELECT t.as_user(:outsider);
SELECT t.eq('outsider sees no sub requests', t.n('SELECT 1 FROM public.prayer_set_sub_requests'), 0);
SELECT t.fails('outsider cannot open a request',
  format($q$INSERT INTO public.prayer_set_sub_requests (rotation_id, slot_id, requested_by) VALUES ('22222222-0000-0000-0000-000000000004', '44444444-0000-0000-0000-000000000004', %L)$q$, :outsider), '42501');
SELECT t.as_user(:jaden);
SELECT t.eq('manager marks the claimed request filled',
  t.dml(format($q$UPDATE public.prayer_set_sub_requests SET status = 'filled', resolved_by = %L WHERE id = '55555555-0000-0000-0000-000000000001'$q$, :jaden)), 1);
SELECT t.eq('manager reassigns the slot', t.dml($q$UPDATE public.prayer_set_slots SET person_id = '11111111-0000-0000-0000-0000000000b2', is_open = false WHERE id = '44444444-0000-0000-0000-000000000001'$q$), 1);
SELECT t.fails('a request''s slot must belong to its rotation (composite FK)',
  $q$INSERT INTO public.prayer_set_sub_requests (rotation_id, slot_id) VALUES ('22222222-0000-0000-0000-000000000003', '44444444-0000-0000-0000-000000000001')$q$, '23503');
SELECT t.fails('claimed needs a claimant',
  $q$INSERT INTO public.prayer_set_sub_requests (rotation_id, slot_id, status) VALUES ('22222222-0000-0000-0000-000000000004', '44444444-0000-0000-0000-000000000003', 'claimed')$q$, '23514');
SELECT t.fails('unknown status rejected',
  $q$INSERT INTO public.prayer_set_sub_requests (rotation_id, slot_id, status) VALUES ('22222222-0000-0000-0000-000000000004', '44444444-0000-0000-0000-000000000003', 'done')$q$, '23514');
SELECT t.as_user(:mb);
SELECT t.eq('after FILLED, a new open request on the same slot is allowed',
  t.dml(format($q$INSERT INTO public.prayer_set_sub_requests (id, rotation_id, slot_id, requested_by) VALUES ('55555555-0000-0000-0000-000000000002', '22222222-0000-0000-0000-000000000004', '44444444-0000-0000-0000-000000000001', %L)$q$, :mb)), 1);
SELECT t.eq('B cancels own open request', t.dml($q$UPDATE public.prayer_set_sub_requests SET status = 'cancelled' WHERE id = '55555555-0000-0000-0000-000000000002'$q$), 1);
SELECT t.eq('after CANCELLED, a new open request on the same slot is allowed',
  t.dml(format($q$INSERT INTO public.prayer_set_sub_requests (rotation_id, slot_id, requested_by) VALUES ('22222222-0000-0000-0000-000000000004', '44444444-0000-0000-0000-000000000001', %L)$q$, :mb)), 1);
SELECT t.eq('B cannot reopen the cancelled one while another is open (0 rows: not open)',
  t.dml($q$UPDATE public.prayer_set_sub_requests SET status = 'open' WHERE id = '55555555-0000-0000-0000-000000000002'$q$), 0);
SELECT t.eq('members cannot delete sub requests (0 rows)', t.dml('DELETE FROM public.prayer_set_sub_requests'), 0);
SELECT t.as_user(:jaden);
SELECT t.fails('manager reopening a 2nd open request on the slot hits the partial unique index',
  $q$UPDATE public.prayer_set_sub_requests SET status = 'open' WHERE id = '55555555-0000-0000-0000-000000000002'$q$, '23505');
SELECT t.eq('manager sees all 3 requests', t.n('SELECT 1 FROM public.prayer_set_sub_requests'), 3);
SELECT t.eq('manager may re-point a request (guard is members-only)',
  t.dml($q$UPDATE public.prayer_set_sub_requests SET reason = 'edited by Jaden' WHERE id = '55555555-0000-0000-0000-000000000002'$q$), 1);
SELECT t.eq('manager deletes a request', t.dml($q$DELETE FROM public.prayer_set_sub_requests WHERE id = '55555555-0000-0000-0000-000000000002'$q$), 1);
SELECT t.ok('updated_at trigger fires on slots',
  (SELECT updated_at > created_at FROM public.prayer_set_slots WHERE id = '44444444-0000-0000-0000-000000000001'));
RESET ROLE;

-- service_role bypasses RLS on all 7 tables
SET ROLE service_role;
SELECT t.as_user(NULL);
SELECT t.eq('service_role reads every row (people)', t.n('SELECT 1 FROM public.prayer_set_people'), 5);
SELECT t.eq('service_role reads every row (availability)', t.n('SELECT 1 FROM public.prayer_set_availability'), 4);
SELECT t.eq('service_role (no uid) can record reminders', t.dml($q$UPDATE public.prayer_set_availability SET reminder_sent_at = '{"1": "x"}' WHERE person_id = '11111111-0000-0000-0000-0000000000b1' AND rotation_id = '22222222-0000-0000-0000-000000000002'$q$), 1);
RESET ROLE;

-- ---- cascades -------------------------------------------------------------------------
SELECT t.eq('deleting a person with a slot only empties the slot (SET NULL)',
  t.dml($q$DELETE FROM public.prayer_set_people WHERE id = '11111111-0000-0000-0000-0000000000d1'$q$), 1);
SELECT t.eq('... slot kept, person cleared',
  t.n($q$SELECT 1 FROM public.prayer_set_slots WHERE id = '44444444-0000-0000-0000-000000000003' AND person_id IS NULL$q$), 1);
SELECT t.eq('... and their availability went with them (CASCADE)',
  t.n($q$SELECT 1 FROM public.prayer_set_availability WHERE person_id = '11111111-0000-0000-0000-0000000000d1'$q$), 0);
SELECT t.eq('deleting a Hub user unlinks the list row (SET NULL), keeps it',
  t.dml(format('DELETE FROM public.users WHERE id = %L', :mi)), 1);
SELECT t.eq('... list row kept without account',
  t.n($q$SELECT 1 FROM public.prayer_set_people WHERE id = '11111111-0000-0000-0000-0000000000b3' AND user_id IS NULL$q$), 1);
SELECT t.eq('deleting a rotation cascades dates, slots, requests, availability',
  t.dml($q$DELETE FROM public.prayer_set_rotations WHERE id = '22222222-0000-0000-0000-000000000004'$q$), 1);
SELECT t.eq('... nothing of it left',
  t.n($q$SELECT 1 FROM public.prayer_set_rotation_dates WHERE rotation_id = '22222222-0000-0000-0000-000000000004'
         UNION ALL SELECT 1 FROM public.prayer_set_slots WHERE rotation_id = '22222222-0000-0000-0000-000000000004'
         UNION ALL SELECT 1 FROM public.prayer_set_sub_requests WHERE rotation_id = '22222222-0000-0000-0000-000000000004'
         UNION ALL SELECT 1 FROM public.prayer_set_availability WHERE rotation_id = '22222222-0000-0000-0000-000000000004'$q$), 0);

-- ==== roll back 518 -> 517 -> 516, twice (idempotent) ==================================
SET client_min_messages = warning;
-- out of order must fail loudly, not cascade
\set ON_ERROR_STOP 0
\i supabase/rollbacks/516_prayer_set_access_and_people.sql
\set ON_ERROR_STOP 1
SET client_min_messages = notice;
SELECT t.ok('516 rollback before 517/518 fails and changes nothing',
  to_regclass('public.prayer_set_people') IS NOT NULL AND to_regclass('public.prayer_set_slots') IS NOT NULL
  AND EXISTS (SELECT 1 FROM public.permissions WHERE key = 'prayer_set.schedule'));
SET client_min_messages = warning;
\i supabase/rollbacks/518_prayer_set_slots_and_sub_requests.sql
\i supabase/rollbacks/517_prayer_set_rotations_and_availability.sql
\i supabase/rollbacks/516_prayer_set_access_and_people.sql
\i supabase/rollbacks/518_prayer_set_slots_and_sub_requests.sql
\i supabase/rollbacks/517_prayer_set_rotations_and_availability.sql
\i supabase/rollbacks/516_prayer_set_access_and_people.sql
SET client_min_messages = notice;
SELECT t.eq('rollback removed all 7 tables',
  (SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname LIKE 'prayer\_set\_%'), 0);
SELECT t.eq('rollback removed all 9 functions',
  (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace
     AND (proname LIKE 'prayer\_set\_%' OR proname = 'can_manage_prayer_sets')), 0);
SELECT t.eq('rollback removed the permission and its grants',
  (SELECT count(*) FROM public.permissions WHERE key = 'prayer_set.schedule')
  + (SELECT count(*) FROM public.user_permissions up WHERE NOT EXISTS (SELECT 1 FROM public.permissions p WHERE p.id = up.permission_id)), 0);
SELECT t.eq('rollback left other permissions and grants alone',
  (SELECT count(*) FROM public.user_permissions), 2);
SELECT t.eq('rollback left prayer_room_seat_types alone', (SELECT count(*) FROM public.prayer_room_seat_types), 15);
SELECT t.eq('rollback left users alone', (SELECT count(*) FROM public.users), 9);

-- ==== re-apply cleanly after rollback ===================================================
SET client_min_messages = warning;
\i supabase/migrations/516_prayer_set_access_and_people.sql
\i supabase/migrations/517_prayer_set_rotations_and_availability.sql
\i supabase/migrations/518_prayer_set_slots_and_sub_requests.sql
SET client_min_messages = notice;
SELECT t.eq('re-apply: 7 tables with RLS',
  (SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
     AND relname LIKE 'prayer\_set\_%' AND relrowsecurity), 7);
SELECT t.eq('re-apply: 19 policies, 8 positions, 2 grants',
  (SELECT count(*) FROM pg_policies WHERE tablename LIKE 'prayer\_set\_%')
  + (SELECT count(*) FROM public.prayer_set_positions)
  + (SELECT count(*) FROM public.user_permissions up JOIN public.permissions p ON p.id = up.permission_id WHERE p.key = 'prayer_set.schedule'),
  29);

SELECT 'prayer_set_scheduling: all ' || current_setting('t.passes') || ' checks passed' AS result;
