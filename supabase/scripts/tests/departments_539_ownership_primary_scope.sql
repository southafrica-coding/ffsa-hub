-- ============================================================
-- departments_539_ownership_primary_scope.sql
-- Self-contained LOCAL PG 17 verification for
-- supabase/migrations/539_departments_ownership_primary_scope.sql
-- ============================================================
-- LOCAL ONLY. Never run against prod or preview (preview shares the prod DB).
--
-- 100% self-contained: creates the Supabase-style roles and a minimal stub
-- of the parent tables (definitions copied from prod thodakhvkcodfystnkxa on
-- 23 Dec 2026), seeds fixtures, then drives every phase itself with \ir:
--   stub -> seed -> apply 539 (pass 1) -> assertions
--        -> re-apply 539 (pass 2, idempotency) -> assertions
--        -> rollback -> rollback assertions
--        -> re-apply 539 (pass 3) -> assertions
--
-- One command, from the repo root, on a fresh empty database:
--   psql -X -d <fresh_db> -v ON_ERROR_STOP=1 -f supabase/scripts/tests/departments_539_ownership_primary_scope.sql
--
-- Every check prints "PASS <name>" or raises. The last line reports the count.
-- ============================================================

\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned

-- ------------------------------------------------------------
-- 0. Roles and stub schema (only what is missing)
-- ------------------------------------------------------------
DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END
$roles$;

CREATE SCHEMA IF NOT EXISTS t;

CREATE TABLE IF NOT EXISTS t.results (
  n serial PRIMARY KEY,
  phase text NOT NULL,
  name text NOT NULL,
  ok boolean NOT NULL
);

CREATE OR REPLACE FUNCTION t.ok(p_phase text, p_name text, p_cond boolean) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO t.results (phase, name, ok) VALUES (p_phase, p_name, coalesce(p_cond, false));
  IF NOT coalesce(p_cond, false) THEN
    RAISE EXCEPTION 'FAIL [%] %', p_phase, p_name;
  END IF;
  RAISE NOTICE 'PASS [%] %', p_phase, p_name;
END $$;

-- Runs p_sql in its own subtransaction, then forces every deferred
-- constraint trigger to run (what COMMIT would do). Returns
-- 'ok' | 'stmt:<sqlstate>' | 'deferred:<sqlstate>'. Always rolled back.
CREATE OR REPLACE FUNCTION t.try_deferred(p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_stage text := 'stmt';
BEGIN
  BEGIN
    EXECUTE p_sql;
    v_stage := 'deferred';
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION USING ERRCODE = 'T5390', MESSAGE = 'rollback probe';
  EXCEPTION
    WHEN SQLSTATE 'T5390' THEN RETURN 'ok';
    WHEN OTHERS THEN RETURN v_stage || ':' || SQLSTATE;
  END;
END $$;

CREATE TABLE IF NOT EXISTS public.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_title text,
  job_description text,
  is_active boolean DEFAULT true
);

CREATE TABLE IF NOT EXISTS public.staff_ministries (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  slug        text UNIQUE NOT NULL,
  description text,
  is_active   boolean NOT NULL DEFAULT true,
  sort_order  int NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.staff_ministry_members (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_ministry_id  uuid NOT NULL REFERENCES public.staff_ministries (id) ON DELETE CASCADE,
  user_id            uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  member_role        text NOT NULL DEFAULT 'member' CHECK (member_role IN ('member', 'leader')),
  is_point_leader    boolean NOT NULL DEFAULT false,
  status             text NOT NULL DEFAULT 'active' CHECK (status IN ('pending', 'active')),
  added_by           uuid REFERENCES public.users (id),
  approved_by        uuid REFERENCES public.users (id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  role_title         text,
  share_pct          smallint CHECK (share_pct IS NULL OR share_pct BETWEEN 0 AND 100),
  starts_on          date DEFAULT current_date,
  UNIQUE (staff_ministry_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.services (
  service_key  text PRIMARY KEY,
  label        text NOT NULL,
  admin_href   text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.service_owners (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_key        text NOT NULL REFERENCES public.services (service_key) ON DELETE CASCADE,
  staff_ministry_id  uuid REFERENCES public.staff_ministries (id) ON DELETE CASCADE,
  capability         text NOT NULL CHECK (capability IN ('manage', 'use', 'moderate', 'own')),
  member_role        text CHECK (member_role IS NULL OR member_role IN ('member', 'leader')),
  any_point_leader   boolean NOT NULL DEFAULT false,
  open_to_all        boolean NOT NULL DEFAULT false,
  admin_href         text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT service_owners_scope_ck CHECK (
    (staff_ministry_id IS NOT NULL AND NOT any_point_leader AND NOT open_to_all)
    OR (staff_ministry_id IS NULL AND any_point_leader AND NOT open_to_all)
    OR (staff_ministry_id IS NULL AND NOT any_point_leader AND open_to_all)
  ),
  CONSTRAINT service_owners_open_to_all_use_ck CHECK (NOT open_to_all OR capability = 'use')
);
CREATE UNIQUE INDEX IF NOT EXISTS service_owners_ministry_capability_key
  ON public.service_owners (service_key, staff_ministry_id, capability)
  WHERE staff_ministry_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS service_owners_staff_ministry_id_idx
  ON public.service_owners (staff_ministry_id);

CREATE TABLE IF NOT EXISTS public.roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text UNIQUE NOT NULL
);
CREATE TABLE IF NOT EXISTS public.permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text UNIQUE NOT NULL
);
CREATE TABLE IF NOT EXISTS public.user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  role_id uuid NOT NULL REFERENCES public.roles (id) ON DELETE CASCADE,
  scope_type text CHECK (scope_type IS NULL OR scope_type IN ('program', 'team', 'event')),
  scope_id uuid,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  assigned_by uuid REFERENCES public.users (id),
  UNIQUE (user_id, role_id, scope_type, scope_id)
);
CREATE TABLE IF NOT EXISTS public.user_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  permission_id uuid NOT NULL REFERENCES public.permissions (id) ON DELETE CASCADE,
  scope_type text CHECK (scope_type IS NULL OR scope_type IN ('program', 'team', 'event')),
  scope_id uuid,
  granted_at timestamptz NOT NULL DEFAULT now(),
  granted_by uuid REFERENCES public.users (id),
  UNIQUE (user_id, permission_id, scope_type, scope_id)
);

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- ------------------------------------------------------------
-- 1. Seed (before 539). Synthetic ids only.
--    Departments: d1..d4 = ...d1..d4. Users u1..u8 = ...01..08.
-- ------------------------------------------------------------
INSERT INTO public.staff_ministries (id, name, slug) VALUES
  ('d0000000-0000-4000-8000-0000000000d1', 'Dept One', 'd1'),
  ('d0000000-0000-4000-8000-0000000000d2', 'Dept Two', 'd2'),
  ('d0000000-0000-4000-8000-0000000000d3', 'Dept Three', 'd3'),
  ('d0000000-0000-4000-8000-0000000000d4', 'Dept Four (deletable)', 'd4');

INSERT INTO public.users (id) SELECT ('a0000000-0000-4000-8000-00000000000' || g)::uuid FROM generate_series(1, 8) g;

-- Services like prod: single owner, evangelism (2 own), contacts / gear_hire (3 own).
INSERT INTO public.services (service_key, label, admin_href) VALUES
  ('solo', 'Solo', '/a'), ('evangelism', 'Evangelism', '/b'),
  ('contacts', 'Contacts', '/c'), ('gear_hire', 'Gear hire', '/d');
INSERT INTO public.service_owners (service_key, staff_ministry_id, capability) VALUES
  ('solo', 'd0000000-0000-4000-8000-0000000000d1', 'own'),
  ('evangelism', 'd0000000-0000-4000-8000-0000000000d1', 'own'),
  ('evangelism', 'd0000000-0000-4000-8000-0000000000d2', 'own'),
  ('contacts', 'd0000000-0000-4000-8000-0000000000d1', 'own'),
  ('contacts', 'd0000000-0000-4000-8000-0000000000d2', 'own'),
  ('contacts', 'd0000000-0000-4000-8000-0000000000d3', 'own'),
  ('gear_hire', 'd0000000-0000-4000-8000-0000000000d1', 'own'),
  ('gear_hire', 'd0000000-0000-4000-8000-0000000000d2', 'own'),
  ('gear_hire', 'd0000000-0000-4000-8000-0000000000d3', 'own');
INSERT INTO public.service_owners (service_key, staff_ministry_id, capability, open_to_all)
  VALUES ('contacts', NULL, 'use', true);
INSERT INTO public.service_owners (service_key, staff_ministry_id, capability)
  VALUES ('solo', 'd0000000-0000-4000-8000-0000000000d2', 'manage');

-- Memberships. Columns: ministry, user, status, share_pct, starts_on, created_at.
INSERT INTO public.staff_ministry_members (id, staff_ministry_id, user_id, status, share_pct, starts_on, created_at) VALUES
  -- u1: highest share_pct wins (d2 = 60) even though d1 started earlier
  ('b0000000-0000-4000-8000-000000000101', 'd0000000-0000-4000-8000-0000000000d1', 'a0000000-0000-4000-8000-000000000001', 'active', 40, '2025-01-01', '2025-01-01'),
  ('b0000000-0000-4000-8000-000000000102', 'd0000000-0000-4000-8000-0000000000d2', 'a0000000-0000-4000-8000-000000000001', 'active', 60, '2025-06-01', '2025-06-01'),
  -- u2: all share_pct NULL (prod today) -> earliest starts_on wins (d3)
  ('b0000000-0000-4000-8000-000000000201', 'd0000000-0000-4000-8000-0000000000d1', 'a0000000-0000-4000-8000-000000000002', 'active', NULL, '2025-03-01', '2025-03-01'),
  ('b0000000-0000-4000-8000-000000000202', 'd0000000-0000-4000-8000-0000000000d3', 'a0000000-0000-4000-8000-000000000002', 'active', NULL, '2025-02-01', '2025-02-01'),
  -- u3: share ties, starts_on ties -> earliest created_at wins (d2)
  ('b0000000-0000-4000-8000-000000000301', 'd0000000-0000-4000-8000-0000000000d1', 'a0000000-0000-4000-8000-000000000003', 'active', 50, '2025-02-01', '2025-05-01'),
  ('b0000000-0000-4000-8000-000000000302', 'd0000000-0000-4000-8000-0000000000d2', 'a0000000-0000-4000-8000-000000000003', 'active', 50, '2025-02-01', '2025-04-01'),
  -- u4: non-null share beats NULL share (d1 = 10)
  ('b0000000-0000-4000-8000-000000000401', 'd0000000-0000-4000-8000-0000000000d1', 'a0000000-0000-4000-8000-000000000004', 'active', 10, '2025-09-01', '2025-09-01'),
  ('b0000000-0000-4000-8000-000000000402', 'd0000000-0000-4000-8000-0000000000d2', 'a0000000-0000-4000-8000-000000000004', 'active', NULL, '2025-01-01', '2025-01-01'),
  -- u5: pending row in d1 (earlier) is ignored; active d2 wins
  ('b0000000-0000-4000-8000-000000000501', 'd0000000-0000-4000-8000-0000000000d1', 'a0000000-0000-4000-8000-000000000005', 'pending', NULL, '2024-01-01', '2024-01-01'),
  ('b0000000-0000-4000-8000-000000000502', 'd0000000-0000-4000-8000-0000000000d2', 'a0000000-0000-4000-8000-000000000005', 'active', NULL, '2025-01-01', '2025-01-01'),
  -- u6: only pending -> never backfilled
  ('b0000000-0000-4000-8000-000000000601', 'd0000000-0000-4000-8000-0000000000d1', 'a0000000-0000-4000-8000-000000000006', 'pending', NULL, '2025-01-01', '2025-01-01'),
  -- u7: single active
  ('b0000000-0000-4000-8000-000000000701', 'd0000000-0000-4000-8000-0000000000d4', 'a0000000-0000-4000-8000-000000000007', 'active', NULL, '2025-01-01', '2025-01-01'),
  -- u8: starts_on NULL sorts last -> d2 wins
  ('b0000000-0000-4000-8000-000000000801', 'd0000000-0000-4000-8000-0000000000d1', 'a0000000-0000-4000-8000-000000000008', 'active', NULL, NULL, '2024-01-01'),
  ('b0000000-0000-4000-8000-000000000802', 'd0000000-0000-4000-8000-0000000000d2', 'a0000000-0000-4000-8000-000000000008', 'active', NULL, '2025-12-01', '2025-12-01');

INSERT INTO public.roles (id, name) VALUES ('c0000000-0000-4000-8000-000000000001', 'staff');
INSERT INTO public.permissions (id, key) VALUES ('c0000000-0000-4000-8000-000000000002', 'departments.view');
INSERT INTO public.user_roles (user_id, role_id, scope_type, scope_id) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001', NULL, NULL),
  ('a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000001', 'program', 'e0000000-0000-4000-8000-000000000001');
INSERT INTO public.user_permissions (user_id, permission_id, scope_type, scope_id) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000002', 'event', 'e0000000-0000-4000-8000-000000000002');

-- Snapshot helper: primary membership ids per user, for idempotency comparison.
CREATE OR REPLACE FUNCTION t.primary_snapshot() RETURNS text LANGUAGE plpgsql AS $$ BEGIN
  RETURN (SELECT coalesce(string_agg(user_id::text || ':' || id::text || ':' || status, ',' ORDER BY user_id, id), '')
    FROM public.staff_ministry_members WHERE is_primary); END;
$$;

\echo '--- pass 1: apply 539'
\ir ../../migrations/539_departments_ownership_primary_scope.sql

-- ------------------------------------------------------------
-- 2. Assertions after pass 1
-- ------------------------------------------------------------
DO $p1$
DECLARE
  v text;
  r text;
BEGIN
  -- schema: triggers
  PERFORM t.ok('p1', 'services AFTER INSERT constraint trigger is deferrable initially deferred',
    EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'services_require_department_owner' AND tgrelid = 'public.services'::regclass AND tgconstraint <> 0 AND tgdeferrable AND tginitdeferred));
  PERFORM t.ok('p1', 'service_owners AFTER DELETE constraint trigger is deferrable initially deferred',
    EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'service_owners_require_department_owner_del' AND tgrelid = 'public.service_owners'::regclass AND tgconstraint <> 0 AND tgdeferrable AND tginitdeferred));
  PERFORM t.ok('p1', 'service_owners AFTER UPDATE constraint trigger is deferrable initially deferred',
    EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'service_owners_require_department_owner_upd' AND tgrelid = 'public.service_owners'::regclass AND tgconstraint <> 0 AND tgdeferrable AND tginitdeferred));
  PERFORM t.ok('p1', 'trigger functions pin search_path and are SECURITY DEFINER',
    (SELECT count(*) = 4 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname IN ('services_assert_department_owner', 'services_require_department_owner_ins', 'service_owners_require_department_owner_del', 'service_owners_require_department_owner_upd')
        AND p.prosecdef AND EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c IN ('search_path=', 'search_path=""'))));
  PERFORM t.ok('p1', 'anon cannot execute the 539 trigger functions',
    NOT has_function_privilege('anon', 'public.services_assert_department_owner(text)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.services_require_department_owner_ins()', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.service_owners_require_department_owner_del()', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.service_owners_require_department_owner_upd()', 'EXECUTE'));
  PERFORM t.ok('p1', 'PUBLIC cannot execute the 539 trigger functions',
    NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace,
                     LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                 WHERE n.nspname = 'public'
                   AND (p.proname LIKE '%require_department_owner%' OR p.proname = 'services_assert_department_owner')
                   AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'));

  -- ownership behaviour (rolled-back probes; deferred checks forced)
  PERFORM t.ok('p1', 'new service + own row in same tx succeeds',
    t.try_deferred($q$INSERT INTO public.services VALUES ('n1', 'N1', '/n', now());
                      INSERT INTO public.service_owners (service_key, staff_ministry_id, capability) VALUES ('n1', 'd0000000-0000-4000-8000-0000000000d1', 'own')$q$) = 'ok');
  PERFORM t.ok('p1', 'own row inserted before its service in same tx succeeds',
    t.try_deferred($q$SET CONSTRAINTS ALL DEFERRED;
                      INSERT INTO public.services VALUES ('n2', 'N2', '/n', now());
                      INSERT INTO public.service_owners (service_key, staff_ministry_id, capability) VALUES ('n2', 'd0000000-0000-4000-8000-0000000000d2', 'own')$q$) = 'ok');
  PERFORM t.ok('p1', 'orphan service (no owners) fails at deferred check',
    t.try_deferred($q$INSERT INTO public.services VALUES ('n3', 'N3', '/n', now())$q$) = 'deferred:23514');
  PERFORM t.ok('p1', 'service with only manage/use rows fails at deferred check',
    t.try_deferred($q$INSERT INTO public.services VALUES ('n4', 'N4', '/n', now());
                      INSERT INTO public.service_owners (service_key, staff_ministry_id, capability) VALUES ('n4', 'd0000000-0000-4000-8000-0000000000d1', 'manage'), ('n4', 'd0000000-0000-4000-8000-0000000000d1', 'use')$q$) = 'deferred:23514');
  PERFORM t.ok('p1', 'service with only open_to_all use row fails at deferred check',
    t.try_deferred($q$INSERT INTO public.services VALUES ('n5', 'N5', '/n', now());
                      INSERT INTO public.service_owners (service_key, capability, open_to_all) VALUES ('n5', 'use', true)$q$) = 'deferred:23514');
  PERFORM t.ok('p1', 'service with only any_point_leader own row fails (no department owner)',
    t.try_deferred($q$INSERT INTO public.services VALUES ('n6', 'N6', '/n', now());
                      INSERT INTO public.service_owners (service_key, capability, any_point_leader) VALUES ('n6', 'own', true)$q$) = 'deferred:23514');
  PERFORM t.ok('p1', 'multi-owner: deleting one of three contacts owners succeeds',
    t.try_deferred($q$DELETE FROM public.service_owners WHERE service_key = 'contacts' AND staff_ministry_id = 'd0000000-0000-4000-8000-0000000000d3' AND capability = 'own'$q$) = 'ok');
  PERFORM t.ok('p1', 'multi-owner: deleting one of two evangelism owners succeeds',
    t.try_deferred($q$DELETE FROM public.service_owners WHERE service_key = 'evangelism' AND staff_ministry_id = 'd0000000-0000-4000-8000-0000000000d1' AND capability = 'own'$q$) = 'ok');
  PERFORM t.ok('p1', 'deleting the last own row of solo fails at deferred check',
    t.try_deferred($q$DELETE FROM public.service_owners WHERE service_key = 'solo' AND capability = 'own'$q$) = 'deferred:23514');
  PERFORM t.ok('p1', 'downgrading the last own row of solo to manage fails at deferred check',
    t.try_deferred($q$UPDATE public.service_owners SET capability = 'manage' WHERE service_key = 'solo' AND capability = 'own'$q$) = 'deferred:23514');
  PERFORM t.ok('p1', 'moving the last own row of solo to another service fails (OLD key orphaned)',
    t.try_deferred($q$INSERT INTO public.services VALUES ('mv', 'MV', '/m', now());
                      INSERT INTO public.service_owners (service_key, staff_ministry_id, capability) VALUES ('mv', 'd0000000-0000-4000-8000-0000000000d2', 'own');
                      UPDATE public.service_owners SET service_key = 'mv' WHERE service_key = 'solo' AND capability = 'own'$q$) = 'deferred:23514');
  PERFORM t.ok('p1', 'downgrading one of three gear_hire owners to manage succeeds',
    t.try_deferred($q$UPDATE public.service_owners SET capability = 'manage' WHERE service_key = 'gear_hire' AND staff_ministry_id = 'd0000000-0000-4000-8000-0000000000d3' AND capability = 'own'$q$) = 'ok');
  PERFORM t.ok('p1', 'deleting last owner then adding a new owner in same tx succeeds',
    t.try_deferred($q$DELETE FROM public.service_owners WHERE service_key = 'solo' AND capability = 'own';
                      INSERT INTO public.service_owners (service_key, staff_ministry_id, capability) VALUES ('solo', 'd0000000-0000-4000-8000-0000000000d4', 'own')$q$) = 'ok');
  PERFORM t.ok('p1', 'DELETE FROM services cascades owners and succeeds',
    t.try_deferred($q$DELETE FROM public.services WHERE service_key = 'evangelism'$q$) = 'ok');
  PERFORM t.ok('p1', 'DELETE FROM services for multi-owner contacts succeeds',
    t.try_deferred($q$DELETE FROM public.services WHERE service_key = 'contacts'$q$) = 'ok');
  PERFORM t.ok('p1', 'deleting department d1 (cascade removes solo last owner) fails at deferred check',
    t.try_deferred($q$DELETE FROM public.staff_ministries WHERE id = 'd0000000-0000-4000-8000-0000000000d1'$q$) = 'deferred:23514');
  PERFORM t.ok('p1', 'deleting department d3 (cascade removes non-last owners) succeeds',
    t.try_deferred($q$DELETE FROM public.staff_ministries WHERE id = 'd0000000-0000-4000-8000-0000000000d3'$q$) = 'ok');
  PERFORM t.ok('p1', 'seed services all still present after probes',
    (SELECT count(*) = 4 FROM public.services));

  -- is_primary
  PERFORM t.ok('p1', 'is_primary column boolean NOT NULL DEFAULT false',
    EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'staff_ministry_members'
              AND column_name = 'is_primary' AND data_type = 'boolean' AND is_nullable = 'NO' AND column_default = 'false'));
  PERFORM t.ok('p1', 'partial unique index on (user_id) WHERE is_primary AND status = active',
    EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'idx_staff_ministry_members_one_active_primary'
              AND indexdef LIKE 'CREATE UNIQUE INDEX%' AND indexdef LIKE '%(user_id)%' AND indexdef LIKE '%WHERE (is_primary AND (status = ''active''::text))%'));
  PERFORM t.ok('p1', 'u1 backfilled to highest share_pct (d2)',
    (SELECT staff_ministry_id = 'd0000000-0000-4000-8000-0000000000d2' FROM public.staff_ministry_members WHERE user_id = 'a0000000-0000-4000-8000-000000000001' AND is_primary));
  PERFORM t.ok('p1', 'u2 (all share NULL) backfilled to earliest starts_on (d3)',
    (SELECT staff_ministry_id = 'd0000000-0000-4000-8000-0000000000d3' FROM public.staff_ministry_members WHERE user_id = 'a0000000-0000-4000-8000-000000000002' AND is_primary));
  PERFORM t.ok('p1', 'u3 (share and starts_on tie) backfilled to earliest created_at (d2)',
    (SELECT staff_ministry_id = 'd0000000-0000-4000-8000-0000000000d2' FROM public.staff_ministry_members WHERE user_id = 'a0000000-0000-4000-8000-000000000003' AND is_primary));
  PERFORM t.ok('p1', 'u4 non-null share beats NULL share (d1)',
    (SELECT staff_ministry_id = 'd0000000-0000-4000-8000-0000000000d1' FROM public.staff_ministry_members WHERE user_id = 'a0000000-0000-4000-8000-000000000004' AND is_primary));
  PERFORM t.ok('p1', 'u5 pending earlier row ignored; active d2 is primary',
    (SELECT staff_ministry_id = 'd0000000-0000-4000-8000-0000000000d2' FROM public.staff_ministry_members WHERE user_id = 'a0000000-0000-4000-8000-000000000005' AND is_primary));
  PERFORM t.ok('p1', 'u6 pending-only user not backfilled',
    NOT EXISTS (SELECT 1 FROM public.staff_ministry_members WHERE user_id = 'a0000000-0000-4000-8000-000000000006' AND is_primary));
  PERFORM t.ok('p1', 'u7 single active row is primary',
    (SELECT count(*) = 1 FROM public.staff_ministry_members WHERE user_id = 'a0000000-0000-4000-8000-000000000007' AND is_primary));
  PERFORM t.ok('p1', 'u8 NULL starts_on sorts last (d2)',
    (SELECT staff_ministry_id = 'd0000000-0000-4000-8000-0000000000d2' FROM public.staff_ministry_members WHERE user_id = 'a0000000-0000-4000-8000-000000000008' AND is_primary));
  PERFORM t.ok('p1', 'exactly one primary per active user (7 users)',
    (SELECT count(*) = 7 FROM public.staff_ministry_members WHERE is_primary)
    AND NOT EXISTS (SELECT 1 FROM public.staff_ministry_members WHERE is_primary GROUP BY user_id HAVING count(*) > 1));

  -- is_primary constraints
  PERFORM t.ok('p1', 'second active is_primary for u1 is rejected',
    t.try_deferred($q$UPDATE public.staff_ministry_members SET is_primary = true WHERE id = 'b0000000-0000-4000-8000-000000000101'$q$) = 'stmt:23505');
  PERFORM t.ok('p1', 'pending is_primary alongside active is_primary is allowed',
    t.try_deferred($q$UPDATE public.staff_ministry_members SET is_primary = true WHERE id = 'b0000000-0000-4000-8000-000000000501'$q$) = 'ok');
  PERFORM t.ok('p1', 'activating a pending primary while another active primary exists is rejected',
    t.try_deferred($q$UPDATE public.staff_ministry_members SET is_primary = true WHERE id = 'b0000000-0000-4000-8000-000000000501';
                      UPDATE public.staff_ministry_members SET status = 'active' WHERE id = 'b0000000-0000-4000-8000-000000000501'$q$) = 'stmt:23505');
  PERFORM t.ok('p1', 'switching primary (clear old, set new) in one statement pair succeeds',
    t.try_deferred($q$UPDATE public.staff_ministry_members SET is_primary = false WHERE id = 'b0000000-0000-4000-8000-000000000102';
                      UPDATE public.staff_ministry_members SET is_primary = true WHERE id = 'b0000000-0000-4000-8000-000000000101'$q$) = 'ok');

  -- RBAC scope
  FOREACH v IN ARRAY ARRAY['staff_ministry', 'program', 'team', 'event'] LOOP
    PERFORM t.ok('p1', 'user_roles accepts scope_type ' || v,
      t.try_deferred(format($q$INSERT INTO public.user_roles (user_id, role_id, scope_type, scope_id) VALUES ('a0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000001', %L, 'd0000000-0000-4000-8000-0000000000d1')$q$, v)) = 'ok');
    PERFORM t.ok('p1', 'user_permissions accepts scope_type ' || v,
      t.try_deferred(format($q$INSERT INTO public.user_permissions (user_id, permission_id, scope_type, scope_id) VALUES ('a0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000002', %L, 'd0000000-0000-4000-8000-0000000000d1')$q$, v)) = 'ok');
  END LOOP;
  PERFORM t.ok('p1', 'user_roles accepts NULL scope_type',
    t.try_deferred($q$INSERT INTO public.user_roles (user_id, role_id, scope_type) VALUES ('a0000000-0000-4000-8000-000000000004', 'c0000000-0000-4000-8000-000000000001', NULL)$q$) = 'ok');
  PERFORM t.ok('p1', 'user_permissions accepts NULL scope_type',
    t.try_deferred($q$INSERT INTO public.user_permissions (user_id, permission_id, scope_type) VALUES ('a0000000-0000-4000-8000-000000000004', 'c0000000-0000-4000-8000-000000000002', NULL)$q$) = 'ok');
  PERFORM t.ok('p1', 'user_roles rejects invalid scope_type',
    t.try_deferred($q$INSERT INTO public.user_roles (user_id, role_id, scope_type, scope_id) VALUES ('a0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000001', 'department', 'd0000000-0000-4000-8000-0000000000d1')$q$) = 'stmt:23514');
  PERFORM t.ok('p1', 'user_permissions rejects invalid scope_type',
    t.try_deferred($q$INSERT INTO public.user_permissions (user_id, permission_id, scope_type, scope_id) VALUES ('a0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000002', 'ministry', 'd0000000-0000-4000-8000-0000000000d1')$q$) = 'stmt:23514');
  PERFORM t.ok('p1', 'existing scoped rows untouched',
    (SELECT count(*) = 1 FROM public.user_roles WHERE scope_type = 'program') AND (SELECT count(*) = 1 FROM public.user_permissions WHERE scope_type = 'event'));
END
$p1$;

-- Real COMMIT behaviour, driven from psql so the deferred check runs at a
-- genuine COMMIT. Each case runs in its own transaction.
\set ON_ERROR_STOP 0

BEGIN;
INSERT INTO public.services VALUES ('c_orphan', 'C', '/c', now());
COMMIT;
\set c1 :ERROR
SELECT t.ok('p1', 'real COMMIT of orphan service fails', :'c1' IN ('t', 'true', '1'));
SELECT t.ok('p1', 'orphan service not persisted after failed COMMIT', NOT EXISTS (SELECT 1 FROM public.services WHERE service_key = 'c_orphan'));

BEGIN;
INSERT INTO public.services VALUES ('c_ok', 'C', '/c', now());
INSERT INTO public.service_owners (service_key, staff_ministry_id, capability) VALUES ('c_ok', 'd0000000-0000-4000-8000-0000000000d2', 'own');
COMMIT;
\set c2 :ERROR
SELECT t.ok('p1', 'real COMMIT of service + own row succeeds', :'c2' IN ('f', 'false', '0') AND EXISTS (SELECT 1 FROM public.services WHERE service_key = 'c_ok'));

BEGIN;
DELETE FROM public.service_owners WHERE service_key = 'c_ok' AND capability = 'own';
COMMIT;
\set c3 :ERROR
SELECT t.ok('p1', 'real COMMIT deleting last owner fails', :'c3' IN ('t', 'true', '1'));
SELECT t.ok('p1', 'last owner still present after failed COMMIT', EXISTS (SELECT 1 FROM public.service_owners WHERE service_key = 'c_ok' AND capability = 'own'));

BEGIN;
DELETE FROM public.services WHERE service_key = 'c_ok';
COMMIT;
\set c4 :ERROR
SELECT t.ok('p1', 'real COMMIT of DELETE FROM services succeeds (cascade)', :'c4' IN ('f', 'false', '0') AND NOT EXISTS (SELECT 1 FROM public.services WHERE service_key = 'c_ok'));
SELECT t.ok('p1', 'cascade removed c_ok owners', NOT EXISTS (SELECT 1 FROM public.service_owners WHERE service_key = 'c_ok'));

\set ON_ERROR_STOP 1

-- ------------------------------------------------------------
-- 3. Pass 2: re-apply (idempotency)
-- ------------------------------------------------------------
CREATE TABLE t.snap (k text PRIMARY KEY, v text);
INSERT INTO t.snap VALUES ('primary_p1', t.primary_snapshot());

-- A manual primary choice that differs from the backfill pick must survive re-apply.
UPDATE public.staff_ministry_members SET is_primary = false WHERE id = 'b0000000-0000-4000-8000-000000000102';
UPDATE public.staff_ministry_members SET is_primary = true  WHERE id = 'b0000000-0000-4000-8000-000000000101';
-- A user whose active primary was cleared gets re-backfilled.
UPDATE public.staff_ministry_members SET is_primary = false WHERE user_id = 'a0000000-0000-4000-8000-000000000007';
INSERT INTO t.snap VALUES ('primary_before_p2', t.primary_snapshot());

\echo '--- pass 2: re-apply 539'
\ir ../../migrations/539_departments_ownership_primary_scope.sql

DO $p2$
BEGIN
  PERFORM t.ok('p2', 'manual primary choice for u1 (d1) survives re-apply',
    (SELECT id = 'b0000000-0000-4000-8000-000000000101' FROM public.staff_ministry_members WHERE user_id = 'a0000000-0000-4000-8000-000000000001' AND is_primary AND status = 'active'));
  PERFORM t.ok('p2', 'u7 with no active primary is re-backfilled',
    (SELECT count(*) = 1 FROM public.staff_ministry_members WHERE user_id = 'a0000000-0000-4000-8000-000000000007' AND is_primary AND status = 'active'));
  PERFORM t.ok('p2', 'exactly 4 ownership constraint triggers after re-apply (no duplicates)',
    (SELECT count(*) = 4 FROM pg_trigger WHERE tgname LIKE '%require_department_owner%' AND NOT tgisinternal));
  PERFORM t.ok('p2', 'still exactly one active primary per active user',
    NOT EXISTS (SELECT 1 FROM public.staff_ministry_members WHERE is_primary AND status = 'active' GROUP BY user_id HAVING count(*) > 1)
    AND (SELECT count(DISTINCT user_id) = 7 FROM public.staff_ministry_members WHERE is_primary AND status = 'active'));
  PERFORM t.ok('p2', 'scope checks still allow staff_ministry',
    t.try_deferred($q$INSERT INTO public.user_roles (user_id, role_id, scope_type, scope_id) VALUES ('a0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000001', 'staff_ministry', 'd0000000-0000-4000-8000-0000000000d1')$q$) = 'ok');
  PERFORM t.ok('p2', 'ownership rule still enforced after re-apply',
    t.try_deferred($q$DELETE FROM public.service_owners WHERE service_key = 'solo' AND capability = 'own'$q$) = 'deferred:23514');
END
$p2$;

INSERT INTO t.snap VALUES ('primary_p2', t.primary_snapshot());

\echo '--- pass 2b: re-apply 539 again (pure idempotency)'
\ir ../../migrations/539_departments_ownership_primary_scope.sql

SELECT t.ok('p2', 'third apply leaves primary flags byte-identical',
  (SELECT v FROM t.snap WHERE k = 'primary_p2') = t.primary_snapshot());

-- ------------------------------------------------------------
-- 4. Rollback
-- ------------------------------------------------------------
-- Rollback refuses while staff_ministry-scoped grants exist.
INSERT INTO public.user_permissions (user_id, permission_id, scope_type, scope_id)
  VALUES ('a0000000-0000-4000-8000-000000000005', 'c0000000-0000-4000-8000-000000000002', 'staff_ministry', 'd0000000-0000-4000-8000-0000000000d2');

\set ON_ERROR_STOP 0
\echo '--- rollback attempt with staff_ministry grants present (expect refusal)'
\ir ../../rollbacks/539_departments_ownership_primary_scope_rollback.sql
\set rb_refused :ERROR
\set ON_ERROR_STOP 1

SELECT t.ok('rb', 'rollback refuses while staff_ministry scoped rows exist', :'rb_refused' = 't' OR :'rb_refused' = 'true' OR :'rb_refused' = '1');
SELECT t.ok('rb', 'refused rollback changed nothing (is_primary still present)',
  EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'staff_ministry_members' AND column_name = 'is_primary'));

DELETE FROM public.user_permissions WHERE scope_type = 'staff_ministry';
DELETE FROM public.user_roles WHERE scope_type = 'staff_ministry';

\echo '--- rollback 539'
\ir ../../rollbacks/539_departments_ownership_primary_scope_rollback.sql

DO $rb$
BEGIN
  PERFORM t.ok('rb', 'ownership triggers removed',
    NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE '%require_department_owner%' AND NOT tgisinternal));
  PERFORM t.ok('rb', 'ownership functions removed',
    NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public'
                 AND p.proname IN ('services_assert_department_owner', 'services_require_department_owner_ins', 'service_owners_require_department_owner_del', 'service_owners_require_department_owner_upd')));
  PERFORM t.ok('rb', 'is_primary column removed',
    NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'staff_ministry_members' AND column_name = 'is_primary'));
  PERFORM t.ok('rb', 'partial unique index removed',
    NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'idx_staff_ministry_members_one_active_primary'));
  PERFORM t.ok('rb', 'user_roles scope check restored to prod definition',
    (SELECT pg_get_constraintdef(oid) = 'CHECK (((scope_type IS NULL) OR (scope_type = ANY (ARRAY[''program''::text, ''team''::text, ''event''::text]))))' FROM pg_constraint WHERE conname = 'user_roles_scope_type_check'));
  PERFORM t.ok('rb', 'user_permissions scope check restored to prod definition',
    (SELECT pg_get_constraintdef(oid) = 'CHECK (((scope_type IS NULL) OR (scope_type = ANY (ARRAY[''program''::text, ''team''::text, ''event''::text]))))' FROM pg_constraint WHERE conname = 'user_permissions_scope_type_check'));
  PERFORM t.ok('rb', 'staff_ministry scope rejected again',
    t.try_deferred($q$INSERT INTO public.user_roles (user_id, role_id, scope_type, scope_id) VALUES ('a0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000001', 'staff_ministry', 'd0000000-0000-4000-8000-0000000000d1')$q$) = 'stmt:23514');
  PERFORM t.ok('rb', 'orphan service allowed again (pre-539 behaviour)',
    t.try_deferred($q$INSERT INTO public.services VALUES ('rb_orphan', 'R', '/r', now())$q$) = 'ok');
  PERFORM t.ok('rb', 'seed data intact',
    (SELECT count(*) = 4 FROM public.services) AND (SELECT count(*) = 14 FROM public.staff_ministry_members));
END
$rb$;

\echo '--- rollback again (idempotent)'
\ir ../../rollbacks/539_departments_ownership_primary_scope_rollback.sql
SELECT t.ok('rb', 'rollback is idempotent',
  NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname LIKE '%require_department_owner%' AND NOT tgisinternal));

-- ------------------------------------------------------------
-- 5. Pass 3: re-apply after rollback
-- ------------------------------------------------------------
\echo '--- pass 3: re-apply 539 after rollback'
\ir ../../migrations/539_departments_ownership_primary_scope.sql

DO $p3$
BEGIN
  PERFORM t.ok('p3', 'ownership triggers restored (4)',
    (SELECT count(*) = 4 FROM pg_trigger WHERE tgname LIKE '%require_department_owner%' AND NOT tgisinternal AND tgdeferrable AND tginitdeferred));
  PERFORM t.ok('p3', 'backfill reproduced pass 1 result',
    t.primary_snapshot() = (SELECT v FROM t.snap WHERE k = 'primary_p1'));
  PERFORM t.ok('p3', 'orphan service rejected again',
    t.try_deferred($q$INSERT INTO public.services VALUES ('p3_orphan', 'P', '/p', now())$q$) = 'deferred:23514');
  PERFORM t.ok('p3', 'staff_ministry scope accepted again',
    t.try_deferred($q$INSERT INTO public.user_permissions (user_id, permission_id, scope_type, scope_id) VALUES ('a0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000002', 'staff_ministry', 'd0000000-0000-4000-8000-0000000000d1')$q$) = 'ok');
END
$p3$;

\pset tuples_only off
\set QUIET 0
SELECT phase, count(*) FILTER (WHERE ok) AS passed, count(*) AS total FROM t.results GROUP BY ROLLUP (phase) ORDER BY phase NULLS LAST;
DO $done$
BEGIN
  IF EXISTS (SELECT 1 FROM t.results WHERE NOT ok) THEN
    RAISE EXCEPTION '539 test suite: failures present';
  END IF;
  RAISE NOTICE '539 test suite: ALL % CHECKS PASSED', (SELECT count(*) FROM t.results);
END
$done$;
