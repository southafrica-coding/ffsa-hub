-- ============================================================
-- Self-contained LOCAL PG 17 verification for
--   supabase/migrations/545_base_receipts_budgets_xero.sql
-- ============================================================
-- LOCAL ONLY. Never run against prod or preview (preview shares prod DB).
--
-- 100% self-contained. On a fresh empty database it creates the Supabase
-- roles, auth.uid(), a storage stub, and the parent tables / helpers that
-- 534-537 need (same model as departments_534_537_stub.sql), then applies
-- 534-537 itself. On a database that already has the 534-544 chain it
-- skips the stub and 534-537 and only adds the storage stub if missing.
--
-- One command from the repo root on a fresh empty PG 17 database:
--   psql -X -v ON_ERROR_STOP=1 -f supabase/scripts/tests/base_receipts_budgets_545.sql
--
-- Phases: setup -> apply 545 -> re-apply 545 (idempotency) -> checks ->
-- rollback 545 -> rollback symmetry vs pre-545 snapshot -> re-apply 545 ->
-- checks again.
-- Every check prints "PASS <name>" or raises. The end prints the count.
-- ============================================================

\set ON_ERROR_STOP 1
\pset pager off

SELECT to_regclass('public.department_receipts') IS NULL AS need_parents \gset
SELECT to_regclass('storage.objects') IS NULL AS need_storage \gset

\if :need_parents
DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END
$roles$;
CREATE SCHEMA IF NOT EXISTS auth;
GRANT USAGE ON SCHEMA auth TO authenticated, anon, service_role;
GRANT USAGE ON SCHEMA public TO authenticated, anon, service_role;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated, anon, service_role;

CREATE TABLE public.users (
  id uuid PRIMARY KEY,
  is_active boolean NOT NULL DEFAULT true,
  is_admin_flag boolean NOT NULL DEFAULT false,
  roles text[] NOT NULL DEFAULT '{}'::text[],
  perms text[] NOT NULL DEFAULT '{}'::text[]
);
CREATE TABLE public.staff_ministries (id uuid PRIMARY KEY, slug text NOT NULL UNIQUE, name text NOT NULL, is_active boolean NOT NULL DEFAULT true);
CREATE TABLE public.staff_ministry_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_ministry_id uuid NOT NULL REFERENCES public.staff_ministries(id),
  user_id uuid NOT NULL REFERENCES public.users(id),
  member_role text NOT NULL DEFAULT 'member',
  status text NOT NULL DEFAULT 'active'
);
CREATE TABLE public.department_budget_links (id uuid PRIMARY KEY, staff_ministry_id uuid NOT NULL REFERENCES public.staff_ministries(id));
CREATE TABLE public.l10_teams (id uuid PRIMARY KEY, department_id uuid NOT NULL REFERENCES public.staff_ministries(id), slug text NOT NULL, name text NOT NULL, is_active boolean NOT NULL DEFAULT true);
CREATE TABLE public.l10_team_members (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), team_id uuid NOT NULL REFERENCES public.l10_teams(id), profile_id uuid NOT NULL REFERENCES public.users(id), role text NOT NULL DEFAULT 'member');
CREATE TABLE public.l10_meetings (id uuid PRIMARY KEY, team_id uuid NOT NULL REFERENCES public.l10_teams(id), department_id uuid NOT NULL REFERENCES public.staff_ministries(id), started_at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz, UNIQUE (team_id, id));
CREATE TABLE public.l10_meeting_attendees (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), team_id uuid NOT NULL REFERENCES public.l10_teams(id), meeting_id uuid NOT NULL REFERENCES public.l10_meetings(id), profile_id uuid NOT NULL REFERENCES public.users(id), rating smallint);
CREATE TABLE public.l10_measurables (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), team_id uuid NOT NULL REFERENCES public.l10_teams(id), title text NOT NULL);
CREATE TABLE public.l10_measurable_values (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), team_id uuid NOT NULL REFERENCES public.l10_teams(id), measurable_id uuid NOT NULL REFERENCES public.l10_measurables(id), week_start date NOT NULL, value numeric);
CREATE TABLE public.l10_todos (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), team_id uuid NOT NULL REFERENCES public.l10_teams(id), title text NOT NULL, done boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.rocks (id uuid PRIMARY KEY, staff_ministry_id uuid NOT NULL REFERENCES public.staff_ministries(id), team_id uuid REFERENCES public.l10_teams(id), quarter text NOT NULL, title text NOT NULL, status text NOT NULL DEFAULT 'on_track');

CREATE OR REPLACE FUNCTION public.handle_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END; $$;
CREATE OR REPLACE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.is_admin_flag AND u.is_active IS NOT FALSE); $$;
CREATE OR REPLACE FUNCTION public.has_role(required_role text, check_scope_type text DEFAULT NULL, check_scope_id uuid DEFAULT NULL) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.is_active IS NOT FALSE)
     AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND required_role = ANY(u.roles)); $$;
CREATE OR REPLACE FUNCTION public.dept_holds_unscoped_permission(p_perm text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND p_perm = ANY(u.perms)); $$;
CREATE OR REPLACE FUNCTION public.has_permission(p_perm text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.dept_holds_unscoped_permission(p_perm); $$;
CREATE OR REPLACE FUNCTION public.dept_caller_is_active() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.is_active IS NOT FALSE); $$;
CREATE OR REPLACE FUNCTION public.dept_is_ministry_member(p_ministry_id uuid, p_leaders_only boolean DEFAULT false) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.dept_caller_is_active() AND EXISTS (
    SELECT 1 FROM public.staff_ministry_members mm JOIN public.staff_ministries sm ON sm.id = mm.staff_ministry_id
     WHERE mm.staff_ministry_id = p_ministry_id AND mm.user_id = auth.uid() AND mm.status = 'active' AND sm.is_active
       AND (NOT p_leaders_only OR mm.member_role = 'leader')); $$;
CREATE OR REPLACE FUNCTION public.dept_is_ministry_leader(p_ministry_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.dept_is_ministry_member(p_ministry_id, true); $$;
CREATE OR REPLACE FUNCTION public.dept_is_leadership_reader() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.dept_caller_is_active() AND EXISTS (
    SELECT 1 FROM public.staff_ministry_members mm JOIN public.staff_ministries sm ON sm.id = mm.staff_ministry_id
     WHERE sm.slug = 'leadership_team' AND sm.is_active AND mm.user_id = auth.uid() AND mm.status = 'active'); $$;
CREATE OR REPLACE FUNCTION public.dept_can_read_rock(p_ministry_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.dept_caller_is_active() AND (public.is_admin() OR public.dept_is_leadership_reader() OR public.dept_is_ministry_member(p_ministry_id, false)); $$;
CREATE OR REPLACE FUNCTION public.dept_can_write_rock(p_ministry_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.dept_caller_is_active() AND (public.is_admin() OR public.dept_is_ministry_leader(p_ministry_id)); $$;
CREATE OR REPLACE FUNCTION public.dept_can_read_budget(p_ministry_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.dept_caller_is_active() AND (
    public.is_admin() OR public.has_role('finance_admin')
    OR public.dept_holds_unscoped_permission('finance.view') OR public.dept_holds_unscoped_permission('finance.edit')
    OR EXISTS (SELECT 1 FROM public.staff_ministry_members mm JOIN public.staff_ministries sm ON sm.id = mm.staff_ministry_id
                WHERE sm.slug = 'finances_legal' AND mm.user_id = auth.uid() AND mm.status = 'active')
    OR public.dept_is_ministry_leader(p_ministry_id)); $$;
CREATE OR REPLACE FUNCTION public.dept_can_write_budget(p_ministry_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.dept_caller_is_active() AND (public.is_admin() OR public.dept_is_ministry_leader(p_ministry_id)); $$;
CREATE OR REPLACE FUNCTION public.l10_is_team_member(p_team_id uuid, p_leaders_only boolean DEFAULT false) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.dept_caller_is_active() AND EXISTS (SELECT 1 FROM public.l10_team_members m WHERE m.team_id = p_team_id AND m.profile_id = auth.uid() AND (NOT p_leaders_only OR m.role = 'leader')); $$;
CREATE OR REPLACE FUNCTION public.l10_can_oversee_team(p_team_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.dept_caller_is_active() AND (public.is_admin() OR EXISTS (SELECT 1 FROM public.l10_teams t WHERE t.id = p_team_id AND public.dept_is_ministry_leader(t.department_id))); $$;
CREATE OR REPLACE FUNCTION public.l10_can_access_team(p_team_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.l10_is_team_member(p_team_id, false) OR public.l10_can_oversee_team(p_team_id); $$;
CREATE OR REPLACE FUNCTION public.l10_can_manage_team(p_team_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.l10_is_team_member(p_team_id, true) OR public.l10_can_oversee_team(p_team_id); $$;
CREATE OR REPLACE FUNCTION public.is_prayer_room_staff() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin() OR public.has_role('prayer_room_admin') OR public.has_permission('prayer_room.manage'); $$;

GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO authenticated;

INSERT INTO public.users (id, is_active, is_admin_flag, roles) VALUES
  ('00000000-0000-4000-8000-000000000001', true, true, '{}'),
  ('00000000-0000-4000-8000-000000000002', true, false, '{}'),
  ('00000000-0000-4000-8000-000000000003', true, false, '{}'),
  ('00000000-0000-4000-8000-000000000004', true, false, '{}'),
  ('00000000-0000-4000-8000-000000000005', false, false, '{}'),
  ('00000000-0000-4000-8000-000000000006', true, false, '{}'),
  ('00000000-0000-4000-8000-000000000007', true, false, '{finance_admin}'),
  ('00000000-0000-4000-8000-000000000008', true, false, '{prayer_room_admin}'),
  ('00000000-0000-4000-8000-000000000009', true, false, '{}'),
  ('00000000-0000-4000-8000-000000000010', true, false, '{}'),
  ('00000000-0000-4000-8000-000000000011', true, false, '{}');
INSERT INTO public.staff_ministries (id, slug, name) VALUES
  ('10000000-0000-4000-8000-000000000001', 'operations', 'Operations'),
  ('10000000-0000-4000-8000-000000000002', 'prayer_worship', 'Prayer & Worship'),
  ('10000000-0000-4000-8000-000000000003', 'leadership_team', 'Leadership Team'),
  ('10000000-0000-4000-8000-000000000004', 'finances_legal', 'Finances & Legal');
INSERT INTO public.staff_ministry_members (staff_ministry_id, user_id, member_role, status) VALUES
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', 'leader', 'active'),
  ('10000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000003', 'member', 'active'),
  ('10000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000006', 'member', 'active'),
  ('10000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000010', 'member', 'active'),
  ('10000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000011', 'leader', 'active');
INSERT INTO public.department_budget_links (id, staff_ministry_id) VALUES
  ('50000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001'),
  ('50000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000002');
INSERT INTO public.l10_teams (id, department_id, slug, name) VALUES ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'ops-l10', 'Ops L10');

\ir ../../migrations/534_department_requests.sql
\ir ../../migrations/535_l10_v2_milestones_cascading.sql
\ir ../../migrations/536_prayer_burn.sql
\ir ../../migrations/537_department_receipts.sql
\endif

\if :need_storage
CREATE SCHEMA IF NOT EXISTS storage;
GRANT USAGE ON SCHEMA storage TO authenticated, anon, service_role;
CREATE TABLE IF NOT EXISTS storage.buckets (id text PRIMARY KEY, name text NOT NULL, public boolean DEFAULT false, file_size_limit bigint, allowed_mime_types text[], created_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS storage.objects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text REFERENCES storage.buckets(id), name text, owner uuid, owner_id text, created_at timestamptz DEFAULT now());
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO authenticated, service_role;
GRANT SELECT ON storage.buckets TO authenticated, service_role;
\endif

-- Fixtures used by 545 checks (idempotent). Users 001-011 as in the 534-537 stub.
INSERT INTO public.users (id, is_active, is_admin_flag, roles) VALUES
  ('00000000-0000-4000-8000-000000000001', true, true, '{}'),
  ('00000000-0000-4000-8000-000000000002', true, false, '{}'),
  ('00000000-0000-4000-8000-000000000003', true, false, '{}'),
  ('00000000-0000-4000-8000-000000000004', true, false, '{}'),
  ('00000000-0000-4000-8000-000000000005', false, false, '{}'),
  ('00000000-0000-4000-8000-000000000007', true, false, '{finance_admin}'),
  ('00000000-0000-4000-8000-000000000010', true, false, '{}'),
  ('00000000-0000-4000-8000-000000000011', true, false, '{}')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.staff_ministries (id, slug, name) VALUES
  ('10000000-0000-4000-8000-000000000001', 'operations', 'Operations'),
  ('10000000-0000-4000-8000-000000000002', 'prayer_worship', 'Prayer & Worship')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.staff_ministry_members (staff_ministry_id, user_id, member_role, status)
SELECT * FROM (VALUES
  ('10000000-0000-4000-8000-000000000001'::uuid, '00000000-0000-4000-8000-000000000002'::uuid, 'leader', 'active'),
  ('10000000-0000-4000-8000-000000000001'::uuid, '00000000-0000-4000-8000-000000000003'::uuid, 'member', 'active'),
  ('10000000-0000-4000-8000-000000000002'::uuid, '00000000-0000-4000-8000-000000000010'::uuid, 'member', 'active'),
  ('10000000-0000-4000-8000-000000000002'::uuid, '00000000-0000-4000-8000-000000000011'::uuid, 'leader', 'active')
) v(a, b, c, d)
WHERE NOT EXISTS (SELECT 1 FROM public.staff_ministry_members m WHERE m.staff_ministry_id = v.a AND m.user_id = v.b);

-- Pre-545 snapshot of the 537 schema (for rollback symmetry).
CREATE TEMP TABLE _snap_before AS
SELECT 'col' k, table_name a, column_name b, data_type || '|' || is_nullable || '|' || coalesce(column_default, '') c FROM information_schema.columns WHERE table_schema = 'public'
UNION ALL SELECT 'con', conrelid::regclass::text, conname, pg_get_constraintdef(oid) FROM pg_constraint WHERE connamespace = 'public'::regnamespace
UNION ALL SELECT 'pol', schemaname || '.' || tablename, policyname, cmd || '|' || roles::text || '|' || coalesce(qual, '') || '|' || coalesce(with_check, '') FROM pg_policies
UNION ALL SELECT 'trg', tgrelid::regclass::text, tgname, pg_get_triggerdef(oid) FROM pg_trigger WHERE NOT tgisinternal
UNION ALL SELECT 'fn', proname, pg_get_function_identity_arguments(oid), md5(prosrc) || '|' || coalesce(proacl::text, '') || '|' || coalesce(array_to_string(proconfig, ','), '') FROM pg_proc WHERE pronamespace = 'public'::regnamespace
UNION ALL SELECT 'idx', tablename, indexname, indexdef FROM pg_indexes WHERE schemaname IN ('public', 'storage')
UNION ALL SELECT 'acl', relname, relkind::text, coalesce(relacl::text, '') || '|' || relrowsecurity::text FROM pg_class WHERE relnamespace = 'public'::regnamespace
UNION ALL SELECT 'storfn', proname, pg_get_function_identity_arguments(oid), '' FROM pg_proc WHERE pronamespace = 'storage'::regnamespace;

\ir ../../migrations/545_base_receipts_budgets_xero.sql
\ir ../../migrations/545_base_receipts_budgets_xero.sql


DROP TABLE IF EXISTS t545.results;

-- ------------------------------------------------------------
-- Test helpers
-- ------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS t545;
GRANT USAGE ON SCHEMA t545 TO authenticated, anon, service_role;

CREATE TABLE IF NOT EXISTS t545.results (n serial PRIMARY KEY, phase text NOT NULL, name text NOT NULL);
GRANT SELECT, INSERT ON t545.results TO authenticated, anon, service_role;
GRANT USAGE ON SEQUENCE t545.results_n_seq TO authenticated, anon, service_role;

CREATE OR REPLACE FUNCTION t545.phase() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT coalesce(nullif(current_setting('t545.phase', true), ''), 'p1');
$$;

CREATE OR REPLACE FUNCTION t545.ok(p_name text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO t545.results (phase, name) VALUES (t545.phase(), p_name);
$$;

CREATE OR REPLACE FUNCTION t545.as_user(p_role text, p_uid uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('role', p_role, true);
  PERFORM set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), true);
END;
$$;

CREATE OR REPLACE FUNCTION t545.reset() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('role', 'postgres', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
END;
$$;

-- Runs SQL as role/user. Returns NULL on success, SQLSTATE on error.
CREATE OR REPLACE FUNCTION t545.try(p_role text, p_uid uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM t545.as_user(p_role, p_uid);
  EXECUTE p_sql;
  PERFORM t545.reset();
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  PERFORM t545.reset();
  RETURN SQLSTATE;
END;
$$;

-- Runs UPDATE/DELETE as role/user. Returns affected row count, or -1 on error.
CREATE OR REPLACE FUNCTION t545.affect(p_role text, p_uid uuid, p_sql text) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  PERFORM t545.as_user(p_role, p_uid);
  EXECUTE p_sql;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM t545.reset();
  RETURN n;
EXCEPTION WHEN OTHERS THEN
  PERFORM t545.reset();
  RETURN -1;
END;
$$;

CREATE OR REPLACE FUNCTION t545.count_as(p_role text, p_uid uuid, p_sql text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  PERFORM t545.as_user(p_role, p_uid);
  EXECUTE p_sql INTO n;
  PERFORM t545.reset();
  RETURN n;
EXCEPTION WHEN OTHERS THEN
  PERFORM t545.reset();
  RETURN -1;
END;
$$;

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t545 TO authenticated, anon, service_role;

-- ------------------------------------------------------------
-- Checks
-- ------------------------------------------------------------
DO $tests$
DECLARE
  u_admin   uuid := '00000000-0000-4000-8000-000000000001';
  u_leader  uuid := '00000000-0000-4000-8000-000000000002'; -- ops leader
  u_member  uuid := '00000000-0000-4000-8000-000000000003'; -- ops member
  u_other   uuid := '00000000-0000-4000-8000-000000000004'; -- active, no membership
  u_inact   uuid := '00000000-0000-4000-8000-000000000005';
  u_fin     uuid := '00000000-0000-4000-8000-000000000007'; -- finance_admin
  u_pw_mem  uuid := '00000000-0000-4000-8000-000000000010'; -- prayer member
  u_pw_lead uuid := '00000000-0000-4000-8000-000000000011'; -- prayer leader
  d_ops     uuid := '10000000-0000-4000-8000-000000000001';
  d_pw      uuid := '10000000-0000-4000-8000-000000000002';
  b_ops uuid; b_pw uuid;
  l_ops1 uuid; l_ops2 uuid; l_pw1 uuid;
  card_a uuid; card_off uuid;
  r1 uuid; r2 uuid; r3 uuid; r4 uuid; r5 uuid; r6 uuid; r7 uuid; r8 uuid; rs uuid; rs2 uuid;
  v text; n bigint; rc integer;
  rec record;
  victim text;
BEGIN
  -- Clean leftovers from an earlier phase (receipts survive the 545 rollback).
  DELETE FROM public.department_receipts WHERE id::text LIKE '80000000-0000-4000-8000-%';
  DELETE FROM storage.objects WHERE bucket_id = 'department-receipts';
  DELETE FROM public.department_receipts WHERE merchant IN ('Probe', 'Server mismatch', 'Personal', 'S');
  DELETE FROM public.department_budgets WHERE id::text LIKE '70000000-0000-4000-8000-%';
  DELETE FROM public.base_payment_cards WHERE id::text LIKE '60000000-0000-4000-8000-%';
  DELETE FROM public.base_payment_cards WHERE label = 'Sneaky';
  DELETE FROM public.xero_account_cache WHERE code IN ('449', '999');
  DELETE FROM public.xero_tracking_cache WHERE tracking_category_id = 'cat1';
  DELETE FROM public.receipt_category_xero_rules WHERE purchase_kind = 'fuel';
  UPDATE public.finance_receipt_settings SET require_receipt_image_above_cents = 0;

  -- ===== A. Structure, grants, idempotent re-apply =====
  PERFORM t545.ok('A0 migration applied twice without error');

  ASSERT (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN
    ('base_payment_cards','department_budgets','department_budget_lines','xero_account_cache','xero_tracking_cache',
     'receipt_category_xero_rules','department_receipt_splits','finance_receipt_settings','department_receipt_audit_log')) = 9,
    'all 9 new tables exist';
  PERFORM t545.ok('A1 all 9 new tables exist');

  ASSERT (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'department_receipts' AND column_name IN
    ('budget_line_id','payment_method','payment_card_id','reimbursement_owed_to_user_id','purchase_kind','source_channel',
     'slack_channel_id','slack_message_ts','slack_thread_ts','slack_file_id','slack_user_id','xero_account_code',
     'xero_tracking_category','xero_tracking_option','xero_mapping_source','ocr_extracted_json','ocr_status',
     'file_sha256','potential_duplicate_of_id','is_duplicate_dismissed','xero_tax_type','reimbursement_status',
     'reimbursed_at','reimbursed_by','reimbursement_reference')) = 25, '25 new receipt columns';
  PERFORM t545.ok('A2 25 new department_receipts columns exist');

  ASSERT pg_get_constraintdef((SELECT oid FROM pg_constraint WHERE conname = 'department_receipts_status_check')) LIKE '%needs_info%', 'status widened';
  PERFORM t545.ok('A3 status CHECK includes needs_info');

  ASSERT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'department_receipts_slack_dedup_uidx' AND indexdef LIKE 'CREATE UNIQUE INDEX%'), 'slack dedup unique';
  ASSERT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'department_receipts_file_sha256_idx'), 'sha index';
  PERFORM t545.ok('A4 Slack dedup unique index and file_sha256 index exist');

  FOR rec IN SELECT unnest(ARRAY['base_payment_cards','department_budgets','department_budget_lines','xero_account_cache','xero_tracking_cache',
     'receipt_category_xero_rules','department_receipt_splits','finance_receipt_settings','department_receipt_audit_log','department_receipts']) t
  LOOP
    ASSERT NOT has_table_privilege('anon', 'public.' || rec.t, 'SELECT'), 'anon SELECT ' || rec.t;
    ASSERT NOT has_table_privilege('anon', 'public.' || rec.t, 'INSERT'), 'anon INSERT ' || rec.t;
    ASSERT NOT has_table_privilege('authenticated', 'public.' || rec.t, 'TRUNCATE'), 'authenticated TRUNCATE ' || rec.t;
    ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid = ('public.' || rec.t)::regclass), 'RLS on ' || rec.t;
  END LOOP;
  ASSERT NOT has_table_privilege('anon', 'public.v_department_budget_line_actuals', 'SELECT'), 'anon view';
  ASSERT NOT has_table_privilege('anon', 'public.v_department_unbudgeted_receipt_actuals', 'SELECT'), 'anon view2';
  ASSERT has_table_privilege('authenticated', 'public.v_department_budget_line_actuals', 'SELECT'), 'auth view';
  PERFORM t545.ok('A5 anon has no access, RLS enabled, no TRUNCATE for authenticated, views granted');

  ASSERT NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename IN
    ('base_payment_cards','department_budgets','department_budget_lines','xero_account_cache','xero_tracking_cache',
     'receipt_category_xero_rules','department_receipt_splits','finance_receipt_settings','department_receipt_audit_log','department_receipts')
    AND (roles::text[] && ARRAY['anon','public'])), 'no anon/public policies';
  PERFORM t545.ok('A6 every policy is TO authenticated only');

  ASSERT NOT EXISTS (
    SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef
      AND p.proname IN ('dept_is_finance_staff','dept_is_finance_reader','dept_pin_created_by','dept_pin_updated_by',
        'department_budget_lines_guard','department_budgets_guard','department_receipts_intake_guard','department_receipts_review_guard',
        'department_receipts_budget_link_guard','dept_can_read_receipt','dept_can_review_receipt_id','dept_receipt_submitter',
        'dept_receipt_status','dept_receipt_department','department_receipt_splits_guard','department_receipt_splits_sum_check',
        'department_receipts_split_sum_check','finance_receipt_settings_no_delete','department_receipt_audit_log_guard',
        'department_receipt_audit_log_pin_actor','department_receipts_audit','department_receipt_splits_audit',
        'dept_receipt_storage_can_upload','dept_receipt_storage_can_read')
      AND NOT coalesce(array_to_string(p.proconfig, ','), '') LIKE '%search_path=%'), 'definer search_path';
  PERFORM t545.ok('A7 SECURITY DEFINER functions pin search_path');

  FOR rec IN SELECT p.oid::regprocedure f FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN
      ('dept_pin_created_by','dept_pin_updated_by','department_budget_lines_guard','department_budgets_guard',
       'department_receipts_intake_guard','department_receipts_review_guard','department_receipts_budget_link_guard',
       'dept_receipt_submitter','dept_receipt_status','dept_receipt_department','department_receipt_splits_guard',
       'department_receipt_splits_sum_check','department_receipts_split_sum_check','finance_receipt_settings_no_delete',
       'department_receipt_audit_log_guard','department_receipt_audit_log_pin_actor','department_receipts_audit','department_receipt_splits_audit')
  LOOP
    ASSERT NOT has_function_privilege('authenticated', rec.f, 'EXECUTE'), 'internal helper executable by authenticated: ' || rec.f;
    ASSERT NOT has_function_privilege('anon', rec.f, 'EXECUTE'), 'internal helper executable by anon: ' || rec.f;
  END LOOP;
  PERFORM t545.ok('A8 internal trigger/helper functions not executable by authenticated or anon');

  ASSERT (SELECT count(*) FROM public.finance_receipt_settings) = 1
     AND (SELECT auto_approve_enabled FROM public.finance_receipt_settings) = false
     AND (SELECT auto_approve_limit_cents FROM public.finance_receipt_settings) = 50000, 'settings seed';
  PERFORM t545.ok('A9 finance_receipt_settings singleton seeded (auto-approve off, R500 limit)');

  ASSERT (SELECT NOT public FROM storage.buckets WHERE id = 'department-receipts')
     AND (SELECT file_size_limit FROM storage.buckets WHERE id = 'department-receipts') = 20971520, 'bucket';
  ASSERT (SELECT count(*) FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname LIKE 'Department receipts bucket%') = 3, 'storage policies';
  PERFORM t545.ok('A10 private department-receipts bucket (20 MB) and 3 storage policies');

  -- anon denied at runtime
  ASSERT t545.count_as('anon', NULL, 'SELECT count(*) FROM public.base_payment_cards') = -1, 'anon runtime cards';
  ASSERT t545.count_as('anon', NULL, 'SELECT count(*) FROM public.department_budgets') = -1, 'anon runtime budgets';
  ASSERT t545.count_as('anon', NULL, 'SELECT count(*) FROM public.v_department_budget_line_actuals') = -1, 'anon runtime view';
  ASSERT t545.count_as('anon', NULL, 'SELECT count(*) FROM public.department_receipt_audit_log') = -1, 'anon runtime audit';
  PERFORM t545.ok('A11 anon runtime SELECT denied on new tables and views');

  -- ===== B. Cards =====
  v := t545.try('authenticated', u_fin, format($q$INSERT INTO public.base_payment_cards (id, label, last4, bank_name, created_by) VALUES ('60000000-0000-4000-8000-000000000001', 'Ops FNB Card', '1234', 'FNB', %L)$q$, u_member));
  ASSERT v IS NULL, 'finance inserts card: ' || coalesce(v, '');
  ASSERT (SELECT created_by FROM public.base_payment_cards WHERE id = '60000000-0000-4000-8000-000000000001') = u_fin, 'created_by pinned';
  card_a := '60000000-0000-4000-8000-000000000001';
  PERFORM t545.ok('B1 finance creates a card; created_by pinned to auth.uid()');

  v := t545.try('authenticated', u_member, $q$INSERT INTO public.base_payment_cards (label) VALUES ('Sneaky')$q$);
  ASSERT v = '42501', 'member cannot insert card: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_leader, $q$INSERT INTO public.base_payment_cards (label) VALUES ('Leader card')$q$);
  ASSERT v = '42501', 'leader cannot insert card: ' || coalesce(v, 'ok');
  PERFORM t545.ok('B2 non-finance cannot create cards');

  v := t545.try('authenticated', u_fin, $q$INSERT INTO public.base_payment_cards (label, last4) VALUES ('Bad', '12a4')$q$);
  ASSERT v = '23514', 'last4 check: ' || coalesce(v, 'ok');
  PERFORM t545.ok('B3 last4 must be 4 digits');

  INSERT INTO public.base_payment_cards (id, label, is_active) VALUES ('60000000-0000-4000-8000-000000000002', 'Old Card', false);
  card_off := '60000000-0000-4000-8000-000000000002';
  ASSERT t545.count_as('authenticated', u_member, 'SELECT count(*) FROM public.base_payment_cards') = 1, 'member sees active cards only';
  ASSERT t545.count_as('authenticated', u_fin, 'SELECT count(*) FROM public.base_payment_cards') = 2, 'finance sees inactive cards';
  ASSERT t545.count_as('authenticated', u_inact, 'SELECT count(*) FROM public.base_payment_cards') = 0, 'inactive sees none';
  PERFORM t545.ok('B4 staff see active cards, finance sees inactive, inactive user sees none');

  ASSERT t545.affect('authenticated', u_member, format('UPDATE public.base_payment_cards SET label = ''x'' WHERE id = %L', card_a)) = 0, 'member update card';
  ASSERT t545.affect('authenticated', u_fin, format('UPDATE public.base_payment_cards SET bank_name = ''FNB ZA'' WHERE id = %L', card_a)) = 1, 'finance update card';
  PERFORM t545.ok('B5 only finance updates cards');

  -- ===== C. Budgets =====
  v := t545.try('authenticated', u_leader, format($q$INSERT INTO public.department_budgets (id, department_id, name, fiscal_year, period_type, status, created_by) VALUES ('70000000-0000-4000-8000-000000000001', %L, 'Ops 2027', 2027, 'annual', 'active', %L)$q$, d_ops, u_member));
  ASSERT v IS NULL, 'leader creates budget: ' || coalesce(v, '');
  ASSERT (SELECT created_by FROM public.department_budgets WHERE id = '70000000-0000-4000-8000-000000000001') = u_leader, 'budget created_by pinned';
  b_ops := '70000000-0000-4000-8000-000000000001';
  PERFORM t545.ok('C1 department leader creates a budget; created_by pinned');

  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_budgets (department_id, name, fiscal_year, period_type) VALUES (%L, 'Member budget', 2027, 'annual')$q$, d_ops));
  ASSERT v = '42501', 'member cannot create budget: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_pw_lead, format($q$INSERT INTO public.department_budgets (department_id, name, fiscal_year, period_type) VALUES (%L, 'Cross', 2027, 'annual')$q$, d_ops));
  ASSERT v = '42501', 'other leader cannot create budget: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_fin, format($q$INSERT INTO public.department_budgets (id, department_id, name, fiscal_year, period_type, status) VALUES ('70000000-0000-4000-8000-000000000002', %L, 'PW 2027', 2027, 'quarterly', 'active')$q$, d_pw));
  ASSERT v IS NULL, 'finance creates PW budget: ' || coalesce(v, '');
  b_pw := '70000000-0000-4000-8000-000000000002';
  PERFORM t545.ok('C2 members and other-department leaders cannot create budgets; finance can');

  v := t545.try('authenticated', u_leader, format($q$INSERT INTO public.department_budgets (department_id, name, fiscal_year, period_type) VALUES (%L, 'Bad year', 2019, 'annual')$q$, d_ops));
  ASSERT v = '23514', 'fiscal year check';
  v := t545.try('authenticated', u_leader, format($q$INSERT INTO public.department_budgets (department_id, name, fiscal_year, period_type) VALUES (%L, 'Bad period', 2027, 'weekly')$q$, d_ops));
  ASSERT v = '23514', 'period check';
  PERFORM t545.ok('C3 fiscal_year and period_type CHECKs enforced');

  v := t545.try('authenticated', u_leader, format($q$INSERT INTO public.department_budget_lines (id, budget_id, department_id, name, planned_cents, xero_account_code) VALUES ('71000000-0000-4000-8000-000000000001', %L, %L, 'Fuel', 100000, '449')$q$, b_ops, d_ops));
  ASSERT v IS NULL, 'line 1: ' || coalesce(v, '');
  v := t545.try('authenticated', u_leader, format($q$INSERT INTO public.department_budget_lines (id, budget_id, department_id, name, planned_cents) VALUES ('71000000-0000-4000-8000-000000000002', %L, %L, 'Supplies', 50000)$q$, b_ops, d_ops));
  ASSERT v IS NULL, 'line 2: ' || coalesce(v, '');
  v := t545.try('authenticated', u_fin, format($q$INSERT INTO public.department_budget_lines (id, budget_id, department_id, name, planned_cents) VALUES ('71000000-0000-4000-8000-000000000003', %L, %L, 'PW Fuel', 80000)$q$, b_pw, d_pw));
  ASSERT v IS NULL, 'pw line: ' || coalesce(v, '');
  l_ops1 := '71000000-0000-4000-8000-000000000001';
  l_ops2 := '71000000-0000-4000-8000-000000000002';
  l_pw1 := '71000000-0000-4000-8000-000000000003';
  PERFORM t545.ok('C4 leaders/finance create budget lines');

  v := t545.try('authenticated', u_leader, format($q$INSERT INTO public.department_budget_lines (budget_id, department_id, name) VALUES (%L, %L, 'Mismatch')$q$, b_ops, d_pw));
  ASSERT v IN ('23514', '42501'), 'line department mismatch: ' || coalesce(v, 'ok');
  v := t545.try('postgres', NULL, format($q$INSERT INTO public.department_budget_lines (budget_id, department_id, name) VALUES (%L, %L, 'Mismatch su')$q$, b_ops, d_pw));
  ASSERT v = '23514', 'line department mismatch superuser: ' || coalesce(v, 'ok');
  PERFORM t545.ok('C5 budget line department must match its budget department');

  v := t545.try('postgres', NULL, format($q$UPDATE public.department_budget_lines SET budget_id = %L, department_id = %L WHERE id = %L$q$, b_pw, d_pw, l_ops2));
  ASSERT v = '42501', 'reparent line: ' || coalesce(v, 'ok');
  v := t545.try('postgres', NULL, format($q$UPDATE public.department_budgets SET department_id = %L WHERE id = %L$q$, d_pw, b_ops));
  ASSERT v = '42501', 'move budget: ' || coalesce(v, 'ok');
  PERFORM t545.ok('C6 budget lines and budgets cannot be re-parented');

  ASSERT t545.count_as('authenticated', u_member, 'SELECT count(*) FROM public.department_budget_lines') = 2, 'member reads own dept lines';
  ASSERT t545.count_as('authenticated', u_pw_mem, 'SELECT count(*) FROM public.department_budget_lines') = 1, 'pw member reads own dept lines';
  ASSERT t545.count_as('authenticated', u_other, 'SELECT count(*) FROM public.department_budgets') = 0, 'outsider reads no budgets';
  ASSERT t545.count_as('authenticated', u_fin, 'SELECT count(*) FROM public.department_budgets') = 2, 'finance reads all budgets';
  ASSERT t545.count_as('authenticated', u_inact, 'SELECT count(*) FROM public.department_budgets') = 0, 'inactive reads no budgets';
  PERFORM t545.ok('C7 budget read: department members/leaders + finance; outsiders and inactive see none');

  ASSERT t545.affect('authenticated', u_member, format($q$UPDATE public.department_budget_lines SET planned_cents = 1 WHERE id = %L$q$, l_ops1)) = 0, 'member updates line';
  ASSERT t545.affect('authenticated', u_leader, format($q$UPDATE public.department_budget_lines SET planned_cents = 100000 WHERE id = %L$q$, l_ops1)) = 1, 'leader updates line';
  PERFORM t545.ok('C8 members cannot edit budget lines; leaders can');

  -- ===== D. Xero caches and rules =====
  v := t545.try('authenticated', u_fin, $q$INSERT INTO public.xero_account_cache (code, name, type, tax_type) VALUES ('449', 'Motor Vehicle Expenses', 'EXPENSE', 'INPUT2')$q$);
  ASSERT v IS NULL, 'finance cache write: ' || coalesce(v, '');
  v := t545.try('authenticated', u_member, $q$INSERT INTO public.xero_account_cache (code, name) VALUES ('999', 'Hack')$q$);
  ASSERT v = '42501', 'member cache write: ' || coalesce(v, 'ok');
  ASSERT t545.count_as('authenticated', u_member, 'SELECT count(*) FROM public.xero_account_cache') = 1, 'member reads cache';
  ASSERT t545.count_as('authenticated', u_inact, 'SELECT count(*) FROM public.xero_account_cache') = 0, 'inactive reads cache';
  PERFORM t545.ok('D1 xero_account_cache: finance writes, active staff read, inactive blocked');

  v := t545.try('authenticated', u_fin, format($q$INSERT INTO public.xero_tracking_cache (tracking_category_id, category_name, option_id, option_name, department_id) VALUES ('cat1', 'Department', 'opt-ops', 'Operations', %L)$q$, d_ops));
  ASSERT v IS NULL, 'tracking insert: ' || coalesce(v, '');
  v := t545.try('authenticated', u_fin, $q$INSERT INTO public.xero_tracking_cache (tracking_category_id, category_name, option_id, option_name) VALUES ('cat1', 'Department', 'opt-ops', 'Operations dup')$q$);
  ASSERT v = '23505', 'tracking unique: ' || coalesce(v, 'ok');
  PERFORM t545.ok('D2 xero_tracking_cache UNIQUE (tracking_category_id, option_id)');

  v := t545.try('authenticated', u_fin, format($q$INSERT INTO public.receipt_category_xero_rules (department_id, purchase_kind, xero_account_code, updated_by) VALUES (%L, 'fuel', '449', %L)$q$, d_ops, u_member));
  ASSERT v IS NULL, 'rule insert: ' || coalesce(v, '');
  ASSERT (SELECT updated_by FROM public.receipt_category_xero_rules WHERE purchase_kind = 'fuel') = u_fin, 'rule updated_by pinned';
  v := t545.try('authenticated', u_fin, $q$INSERT INTO public.receipt_category_xero_rules (purchase_kind, xero_account_code, confidence) VALUES ('food', '420', 1.5)$q$);
  ASSERT v = '23514', 'confidence check: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_leader, $q$INSERT INTO public.receipt_category_xero_rules (purchase_kind, xero_account_code) VALUES ('food', '420')$q$);
  ASSERT v = '42501', 'leader rule insert: ' || coalesce(v, 'ok');
  ASSERT t545.count_as('authenticated', u_member, 'SELECT count(*) FROM public.receipt_category_xero_rules') = 1, 'member reads rules';
  PERFORM t545.ok('D3 mapping rules: finance writes, updated_by pinned, confidence CHECK, staff read');

  -- ===== E. Receipt intake: payment methods, Slack dedup =====
  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipts (id, department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, payment_method, payment_card_id) VALUES ('80000000-0000-4000-8000-000000000001', %L, %L, 30000, 'Engen', '2026-12-20', %L, 'base_card', %L)$q$, d_ops, u_member, d_ops || '/' || u_member || '/r1.jpg', card_a));
  ASSERT v IS NULL, 'member submits card receipt: ' || coalesce(v, '');
  r1 := '80000000-0000-4000-8000-000000000001';
  PERFORM t545.ok('E1 member submits a base_card receipt with a card');

  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, payment_method, payment_card_id) VALUES (%L, %L, 1000, 'X', '2026-12-20', %L, 'cash', %L)$q$, d_ops, u_member, d_ops || '/' || u_member || '/p.jpg', card_a));
  ASSERT v = '23514', 'card on cash: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, payment_method, reimbursement_owed_to_user_id) VALUES (%L, %L, 1000, 'X', '2026-12-20', %L, 'cash', %L)$q$, d_ops, u_member, d_ops || '/' || u_member || '/p.jpg', u_member));
  ASSERT v = '23514', 'owed_to on cash: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, payment_method) VALUES (%L, %L, 1000, 'X', '2026-12-20', %L, 'crypto')$q$, d_ops, u_member, d_ops || '/' || u_member || '/p.jpg'));
  ASSERT v = '23514', 'bad method: ' || coalesce(v, 'ok');
  PERFORM t545.ok('E2 payment-method consistency CHECKs enforced');

  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipts (id, department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, payment_method) VALUES ('80000000-0000-4000-8000-000000000002', %L, %L, 20000, 'Pick n Pay', '2026-12-21', %L, 'personal_reimbursement')$q$, d_ops, u_member, d_ops || '/' || u_member || '/p2.jpg'));
  ASSERT v IS NULL, 'reimb insert: ' || coalesce(v, '');
  r2 := '80000000-0000-4000-8000-000000000002';
  ASSERT (SELECT reimbursement_status FROM public.department_receipts WHERE id = r2) = 'owed'
     AND (SELECT reimbursement_owed_to_user_id FROM public.department_receipts WHERE id = r2) = u_member, 'owed default';
  ASSERT (SELECT reimbursement_status FROM public.department_receipts WHERE id = r1) = 'not_applicable', 'card not applicable';
  PERFORM t545.ok('E3 personal_reimbursement defaults to owed to the submitter; card receipts not_applicable');

  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, payment_method, reimbursement_status) VALUES (%L, %L, 1000, 'X', '2026-12-20', %L, 'personal_reimbursement', 'paid')$q$, d_ops, u_member, d_ops || '/' || u_member || '/p.jpg'));
  ASSERT v = '42501', 'submitter insert paid: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, is_duplicate_dismissed) VALUES (%L, %L, 1000, 'X', '2026-12-20', %L, true)$q$, d_ops, u_member, d_ops || '/' || u_member || '/p.jpg'));
  ASSERT v = '42501', 'submitter insert dismissed: ' || coalesce(v, 'ok');
  PERFORM t545.ok('E4 submitter cannot insert a receipt already paid or duplicate-dismissed');

  -- Slack intake (service_role session, auth.uid() NULL)
  v := t545.try('postgres', NULL, format($q$INSERT INTO public.department_receipts (id, department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, source_channel, slack_channel_id, slack_message_ts, slack_file_id, slack_user_id) VALUES ('80000000-0000-4000-8000-000000000003', %L, %L, 15000, 'Builders', '2026-12-22', %L, 'slack', 'C08EPVA4T0A', '1766500000.000100', 'F001', 'U123')$q$, d_ops, u_member, 'slack/' || d_ops || '/s1.jpg'));
  ASSERT v IS NULL, 'slack insert: ' || coalesce(v, '');
  r3 := '80000000-0000-4000-8000-000000000003';
  v := t545.try('postgres', NULL, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, source_channel, slack_channel_id, slack_message_ts, slack_file_id) VALUES (%L, %L, 15000, 'Builders', '2026-12-22', %L, 'slack', 'C08EPVA4T0A', '1766500000.000100', 'F001')$q$, d_ops, u_member, 'slack/' || d_ops || '/s1.jpg'));
  ASSERT v = '23505', 'slack retry dedup: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, source_channel, slack_channel_id, slack_message_ts, slack_file_id) VALUES (%L, %L, 100, 'X', '2026-12-22', %L, 'slack', 'C08EPVA4T0A', '1766500000.000200', 'F002')$q$, d_ops, u_member, 'slack/' || d_ops || '/s2.jpg'));
  ASSERT v = '42501', 'client slack insert: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, slack_channel_id) VALUES (%L, %L, 100, 'X', '2026-12-22', %L, 'C08EPVA4T0A')$q$, d_ops, u_member, d_ops || '/' || u_member || '/s3.jpg'));
  ASSERT v = '23514', 'hub row with slack id: ' || coalesce(v, 'ok');
  PERFORM t545.ok('E5 Slack intake idempotent on retry; clients cannot forge Slack receipts');

  -- ===== F. budget_line_id department validation =====
  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, budget_line_id) VALUES (%L, %L, 100, 'X', '2026-12-22', %L, %L)$q$, d_ops, u_member, d_ops || '/' || u_member || '/p.jpg', l_pw1));
  ASSERT v = '23514', 'cross-department budget line on insert: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET budget_line_id = %L WHERE id = %L$q$, l_pw1, r1));
  ASSERT v = '23514', 'cross-department budget line on update: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET budget_line_id = %L, xero_account_code = '449', xero_mapping_source = 'budget_line' WHERE id = %L$q$, l_ops1, r1));
  ASSERT v IS NULL, 'finance assigns own-dept line: ' || coalesce(v, '');
  ASSERT (SELECT budget_line_id FROM public.department_receipts WHERE id = r1) = l_ops1, 'line assigned';
  PERFORM t545.ok('F1 budget_line_id must belong to the receipt department (insert + update); finance can assign');

  -- ===== G. Mapping and 537 M1 guard preservation =====
  v := t545.try('authenticated', u_member, format($q$UPDATE public.department_receipts SET xero_account_code = '999' WHERE id = %L$q$, r1));
  ASSERT coalesce(v, '') <> '' OR (SELECT xero_account_code FROM public.department_receipts WHERE id = r1) = '449', 'submitter recode';
  ASSERT (SELECT xero_account_code FROM public.department_receipts WHERE id = r1) = '449', 'submitter recode unchanged';
  PERFORM t545.ok('G1 submitter cannot change Xero mapping after submit');

  v := t545.try('authenticated', u_leader, format($q$UPDATE public.department_receipts SET amount_cents = 1 WHERE id = %L$q$, r1));
  ASSERT v = '42501', 'leader changes amount: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET payment_method = 'cash', payment_card_id = NULL WHERE id = %L$q$, r1));
  ASSERT v = '42501', 'finance changes payment method: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET storage_path = 'other' WHERE id = %L$q$, r1));
  ASSERT v = '42501', 'finance changes storage path: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET department_id = %L WHERE id = %L$q$, d_pw, r1));
  ASSERT v IN ('42501', '23514'), 'finance changes department: ' || coalesce(v, 'ok');
  PERFORM t545.ok('G2 reviewers cannot mutate submitted details (amount, payment method, file, department)');

  v := t545.try('authenticated', u_leader, format($q$UPDATE public.department_receipts SET status = 'approved', reviewed_by = %L WHERE id = %L$q$, u_fin, r1));
  ASSERT v = '42501', 'forged reviewed_by: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_leader, format($q$UPDATE public.department_receipts SET status = 'approved' WHERE id = %L$q$, r1));
  ASSERT v IS NULL, 'leader approves: ' || coalesce(v, '');
  ASSERT (SELECT status FROM public.department_receipts WHERE id = r1) = 'approved'
     AND (SELECT reviewed_by FROM public.department_receipts WHERE id = r1) = u_leader, 'approved by leader';
  PERFORM t545.ok('G3 reviewer approval works; forged reviewed_by rejected; reviewed_by pinned');

  -- leader submits own receipt then tries to approve
  v := t545.try('authenticated', u_leader, format($q$INSERT INTO public.department_receipts (id, department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path) VALUES ('80000000-0000-4000-8000-000000000004', %L, %L, 5000, 'Own', '2026-12-22', %L)$q$, d_ops, u_leader, d_ops || '/' || u_leader || '/p4.jpg'));
  ASSERT v IS NULL, 'leader submits: ' || coalesce(v, '');
  r4 := '80000000-0000-4000-8000-000000000004';
  v := t545.try('authenticated', u_leader, format($q$UPDATE public.department_receipts SET status = 'approved' WHERE id = %L$q$, r4));
  ASSERT v = '42501', 'self approval: ' || coalesce(v, 'ok');
  PERFORM t545.ok('G4 self-approval blocked for non-admins');

  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET status = 'synced_xero', xero_ref = 'XERO-1', xero_synced_at = now() WHERE id = %L$q$, r1));
  ASSERT v IS NULL, 'finance syncs: ' || coalesce(v, '');
  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET status = 'approved' WHERE id = %L$q$, r1));
  ASSERT v = '42501', 'unsync: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET xero_ref = NULL WHERE id = %L$q$, r1));
  ASSERT v = '42501', 'clear xero_ref: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET xero_account_code = '400' WHERE id = %L$q$, r1));
  ASSERT v = '42501', 'recode synced: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET budget_line_id = %L WHERE id = %L$q$, l_ops2, r1));
  ASSERT v = '42501', 'relink synced: ' || coalesce(v, 'ok');
  ASSERT t545.affect('authenticated', u_fin, format($q$DELETE FROM public.department_receipts WHERE id = %L$q$, r1)) = 0, 'delete synced';
  PERFORM t545.ok('G5 synced_xero locked: no un-sync, no xero_ref clear, no recode/relink, no reviewer delete');

  -- ===== H. needs_info funnel =====
  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET status = 'needs_info', decision_note = 'Please add the card used' WHERE id = %L$q$, r2));
  ASSERT v IS NULL, 'finance needs_info: ' || coalesce(v, '');
  ASSERT (SELECT status FROM public.department_receipts WHERE id = r2) = 'needs_info', 'needs_info set';
  PERFORM t545.ok('H1 finance moves submitted -> needs_info');

  v := t545.try('authenticated', u_member, format($q$UPDATE public.department_receipts SET amount_cents = 25000, notes = 'fixed', status = 'submitted' WHERE id = %L$q$, r2));
  ASSERT v IS NULL, 'submitter resubmits: ' || coalesce(v, '');
  ASSERT (SELECT status FROM public.department_receipts WHERE id = r2) = 'submitted'
     AND (SELECT amount_cents FROM public.department_receipts WHERE id = r2) = 25000, 'resubmitted';
  PERFORM t545.ok('H2 submitter corrects details and re-submits needs_info -> submitted');

  v := t545.try('authenticated', u_member, format($q$UPDATE public.department_receipts SET amount_cents = 1 WHERE id = %L$q$, r2));
  ASSERT coalesce((SELECT amount_cents FROM public.department_receipts WHERE id = r2), 0) = 25000, 'submitter edits after resubmit';
  v := t545.try('authenticated', u_member, format($q$UPDATE public.department_receipts SET status = 'approved' WHERE id = %L$q$, r2));
  ASSERT (SELECT status FROM public.department_receipts WHERE id = r2) = 'submitted', 'submitter approves own';
  PERFORM t545.ok('H3 submitter cannot edit or approve once re-submitted');

  v := t545.try('authenticated', u_other, format($q$UPDATE public.department_receipts SET status = 'needs_info' WHERE id = %L$q$, r2));
  ASSERT (SELECT status FROM public.department_receipts WHERE id = r2) = 'submitted', 'outsider needs_info';
  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET status = 'needs_info' WHERE id = %L$q$, r2));
  ASSERT v IS NULL, 'finance needs_info again: ' || coalesce(v, '');
  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET status = 'approved' WHERE id = %L$q$, r2));
  ASSERT v IS NULL, 'approve from needs_info: ' || coalesce(v, '');
  ASSERT (SELECT status FROM public.department_receipts WHERE id = r2) = 'approved', 'approved from needs_info';
  PERFORM t545.ok('H4 finance approves directly from needs_info; outsiders cannot move status');

  -- ===== I. Duplicates =====
  UPDATE public.department_receipts SET file_sha256 = repeat('a', 64) WHERE id IN (r3, r4);
  v := t545.try('postgres', NULL, format($q$UPDATE public.department_receipts SET file_sha256 = 'XYZ' WHERE id = %L$q$, r3));
  ASSERT v = '23514', 'sha format: ' || coalesce(v, 'ok');
  v := t545.try('postgres', NULL, format($q$UPDATE public.department_receipts SET potential_duplicate_of_id = id WHERE id = %L$q$, r3));
  ASSERT v = '23514', 'dup self: ' || coalesce(v, 'ok');
  PERFORM t545.ok('I1 file_sha256 format and potential_duplicate_of_id <> id enforced');

  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET potential_duplicate_of_id = %L WHERE id = %L$q$, r4, r3));
  ASSERT v IS NULL, 'finance flags dup: ' || coalesce(v, '');
  v := t545.try('authenticated', u_leader, format($q$UPDATE public.department_receipts SET is_duplicate_dismissed = true WHERE id = %L$q$, r3));
  ASSERT v = '42501', 'leader dismisses dup: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET is_duplicate_dismissed = true WHERE id = %L$q$, r3));
  ASSERT v IS NULL, 'finance dismisses dup: ' || coalesce(v, '');
  PERFORM t545.ok('I2 finance flags/dismisses duplicates; department leader cannot dismiss');

  -- ===== J. Reimbursement payout =====
  v := t545.try('authenticated', u_leader, format($q$UPDATE public.department_receipts SET reimbursement_status = 'paid' WHERE id = %L$q$, r2));
  ASSERT v = '42501', 'leader marks paid: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET reimbursement_status = 'paid', reimbursed_by = %L, reimbursed_at = '2000-01-01', reimbursement_reference = 'EFT-77' WHERE id = %L$q$, u_member, r2));
  ASSERT v IS NULL, 'finance marks paid: ' || coalesce(v, '');
  ASSERT (SELECT reimbursed_by FROM public.department_receipts WHERE id = r2) = u_fin
     AND (SELECT reimbursed_at FROM public.department_receipts WHERE id = r2) > now() - interval '5 minutes', 'payout pinned';
  PERFORM t545.ok('J1 only finance marks reimbursement paid; reimbursed_by/at pinned to caller/now()');

  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET reimbursement_status = 'paid' WHERE id = %L$q$, r3));
  ASSERT v = '23514', 'paid on card receipt: ' || coalesce(v, 'ok');
  PERFORM t545.ok('J2 non-reimbursement receipts cannot be marked owed/paid');

  -- ===== K. Splits =====
  INSERT INTO public.department_receipts (id, department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, status)
  VALUES ('80000000-0000-4000-8000-000000000005', d_ops, u_member, 10000, 'Makro', '2026-12-22', 'p5', 'submitted');
  rs := '80000000-0000-4000-8000-000000000005';

  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipt_splits (receipt_id, department_id, budget_line_id, amount_cents) VALUES (%L, %L, %L, 6000), (%L, %L, NULL, 4000)$q$, rs, d_ops, l_ops2, rs, d_pw));
  ASSERT v IS NULL, 'submitter splits: ' || coalesce(v, '');
  PERFORM t545.ok('K1 submitter splits own submitted receipt across departments');

  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipt_splits (receipt_id, department_id, budget_line_id, amount_cents) VALUES (%L, %L, %L, 100)$q$, rs, d_ops, l_pw1));
  ASSERT v = '23514', 'split cross line: ' || coalesce(v, 'ok');
  PERFORM t545.ok('K2 split budget_line_id must belong to the split department');

  v := t545.try('authenticated', u_pw_mem, format($q$INSERT INTO public.department_receipt_splits (receipt_id, department_id, amount_cents) VALUES (%L, %L, 100)$q$, rs, d_pw));
  ASSERT v = '42501', 'other member splits: ' || coalesce(v, 'ok');
  ASSERT t545.count_as('authenticated', u_other, format('SELECT count(*) FROM public.department_receipt_splits WHERE receipt_id = %L', rs)) = 0, 'outsider reads splits';
  ASSERT t545.count_as('authenticated', u_member, format('SELECT count(*) FROM public.department_receipt_splits WHERE receipt_id = %L', rs)) = 2, 'submitter reads splits';
  ASSERT t545.count_as('authenticated', u_pw_lead, format('SELECT count(*) FROM public.department_receipt_splits WHERE receipt_id = %L', rs)) = 1, 'split dept leader reads own split row';
  ASSERT t545.count_as('authenticated', u_leader, format('SELECT count(*) FROM public.department_receipt_splits WHERE receipt_id = %L', rs)) = 2, 'parent dept leader reads splits';
  ASSERT t545.count_as('authenticated', u_fin, format('SELECT count(*) FROM public.department_receipt_splits WHERE receipt_id = %L', rs)) = 2, 'finance reads splits';
  ASSERT t545.count_as('authenticated', u_inact, format('SELECT count(*) FROM public.department_receipt_splits WHERE receipt_id = %L', rs)) = 0, 'inactive reads splits';
  PERFORM t545.ok('K3 splits RLS: submitter, parent/split department leaders, finance read; outsiders blocked');

  -- sum check fires at COMMIT; inside this DO block constraints are deferred to the end,
  -- so check explicitly with SET CONSTRAINTS.
  BEGIN
    INSERT INTO public.department_receipt_splits (receipt_id, department_id, amount_cents) VALUES (rs, d_ops, 1);
    SET CONSTRAINTS public.department_receipt_splits_sum_check_trg IMMEDIATE;
    RAISE EXCEPTION 'sum mismatch accepted';
  EXCEPTION
    WHEN check_violation THEN NULL;
  END;
  SET CONSTRAINTS public.department_receipt_splits_sum_check_trg DEFERRED;
  DELETE FROM public.department_receipt_splits WHERE receipt_id = rs AND amount_cents = 1;
  SET CONSTRAINTS public.department_receipt_splits_sum_check_trg IMMEDIATE;
  SET CONSTRAINTS public.department_receipt_splits_sum_check_trg DEFERRED;
  PERFORM t545.ok('K4 split amounts must add up to the receipt amount');

  v := t545.try('postgres', NULL, format($q$UPDATE public.department_receipt_splits SET receipt_id = %L WHERE receipt_id = %L$q$, r3, rs));
  ASSERT v = '42501', 'reparent split: ' || coalesce(v, 'ok');
  PERFORM t545.ok('K5 splits cannot be moved to another receipt');

  -- approve rs; submitter can no longer change splits, finance can
  UPDATE public.department_receipts SET status = 'approved' WHERE id = rs;
  rc := t545.affect('authenticated', u_member, format($q$UPDATE public.department_receipt_splits SET description = 'x' WHERE receipt_id = %L$q$, rs));
  ASSERT rc = 0, 'submitter edits splits after approval: ' || rc;
  rc := t545.affect('authenticated', u_fin, format($q$UPDATE public.department_receipt_splits SET description = 'finance edit' WHERE receipt_id = %L AND amount_cents = 6000$q$, rs));
  ASSERT rc = 1, 'finance edits splits after approval: ' || rc;
  PERFORM t545.ok('K6 after approval submitter cannot change splits; finance can');

  UPDATE public.department_receipts SET status = 'synced_xero', xero_ref = 'XERO-RS', xero_synced_at = now() WHERE id = rs;
  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipt_splits SET description = 'late' WHERE receipt_id = %L$q$, rs));
  ASSERT v = '42501', 'finance edits synced splits: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_fin, format($q$DELETE FROM public.department_receipt_splits WHERE receipt_id = %L$q$, rs));
  ASSERT v = '42501', 'finance deletes synced splits: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_admin, format($q$UPDATE public.department_receipt_splits SET description = 'admin fix' WHERE receipt_id = %L$q$, rs));
  ASSERT v IS NULL, 'admin edits synced splits: ' || coalesce(v, '');
  PERFORM t545.ok('K7 splits locked once parent is synced_xero (non-admin); admin exempt');

  -- ===== L. Rollup math with splits =====
  -- Fresh receipts for rollup:
  --  r5 ops, line ops1, approved, 30000 (no split)
  --  r6 ops, no line, submitted, 7000 (unbudgeted, no split)
  --  r7 ops, 10000 synced, split 6000 -> ops2, 4000 -> PW unbudgeted  (parent had line ops1: must be ignored)
  --  r8 pw, rejected 99999 (ignored)
  INSERT INTO public.department_receipts (id, department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, status, budget_line_id) VALUES
    ('80000000-0000-4000-8000-000000000006', d_ops, u_member, 30000, 'Fuel', '2026-12-20', 'p6', 'approved', l_ops1),
    ('80000000-0000-4000-8000-000000000007', d_ops, u_member, 7000, 'Misc', '2026-12-20', 'p7', 'submitted', NULL),
    ('80000000-0000-4000-8000-000000000008', d_ops, u_member, 10000, 'Split', '2026-12-20', 'p8', 'submitted', l_ops1),
    ('80000000-0000-4000-8000-000000000009', d_pw, u_pw_mem, 99999, 'Rejected', '2026-12-20', 'p9', 'rejected', NULL);
  r5 := '80000000-0000-4000-8000-000000000006';
  r6 := '80000000-0000-4000-8000-000000000007';
  r7 := '80000000-0000-4000-8000-000000000008';
  INSERT INTO public.department_receipt_splits (receipt_id, department_id, budget_line_id, amount_cents) VALUES
    (r7, d_ops, l_ops2, 6000),
    (r7, d_pw, NULL, 4000);
  UPDATE public.department_receipts SET status = 'approved' WHERE id = r7;
  UPDATE public.department_receipts SET status = 'synced_xero', xero_ref = 'XERO-R7', xero_synced_at = now() WHERE id = r7;

  -- r1 is synced 30000 on ops1 (set in F1/G5), rs synced 10000 split 6000 ops2 + 4000 pw unbudgeted
  SELECT approved_cents, pending_cents, remaining_cents, receipt_count, planned_cents
    INTO rec FROM public.v_department_budget_line_actuals WHERE budget_line_id = l_ops1;
  ASSERT rec.approved_cents = 60000, 'ops1 approved ' || rec.approved_cents;   -- r1 30000 + r5 30000; r7 parent ignored
  ASSERT rec.pending_cents = 0, 'ops1 pending ' || rec.pending_cents;
  ASSERT rec.remaining_cents = 40000, 'ops1 remaining ' || rec.remaining_cents;
  ASSERT rec.receipt_count = 2, 'ops1 count ' || rec.receipt_count;
  PERFORM t545.ok('L1 line actuals: approved sums; split receipt parent budget line ignored (no double count)');

  SELECT approved_cents, pending_cents, receipt_count INTO rec FROM public.v_department_budget_line_actuals WHERE budget_line_id = l_ops2;
  ASSERT rec.approved_cents = 12000, 'ops2 approved ' || rec.approved_cents;  -- rs 6000 + r7 6000
  ASSERT rec.receipt_count = 2, 'ops2 count ' || rec.receipt_count;
  PERFORM t545.ok('L2 line actuals count budgeted splits by split budget_line_id');

  SELECT approved_cents, pending_cents, total_active_cents, receipt_count INTO rec
    FROM public.v_department_unbudgeted_receipt_actuals WHERE department_id = d_ops;
  -- ops unbudgeted: r6 7000 submitted; r3 slack 15000 submitted; r4 leader own 5000 submitted; r2 approved 25000 personal
  ASSERT rec.pending_cents = 27000, 'ops unbudgeted pending ' || rec.pending_cents;
  ASSERT rec.approved_cents = 25000, 'ops unbudgeted approved ' || rec.approved_cents;
  ASSERT rec.total_active_cents = 52000, 'ops unbudgeted total ' || rec.total_active_cents;
  PERFORM t545.ok('L3 unbudgeted actuals per department (pending/approved/total)');

  SELECT approved_cents, pending_cents, receipt_count INTO rec
    FROM public.v_department_unbudgeted_receipt_actuals WHERE department_id = d_pw;
  ASSERT rec.approved_cents = 8000, 'pw unbudgeted approved ' || rec.approved_cents; -- rs 4000 + r7 4000
  ASSERT rec.receipt_count = 2, 'pw unbudgeted count ' || rec.receipt_count;
  PERFORM t545.ok('L4 unbudgeted splits roll up to the split department; rejected receipts ignored');

  ASSERT (SELECT coalesce(sum(approved_cents + pending_cents), 0) FROM public.v_department_budget_line_actuals)
       + (SELECT coalesce(sum(total_active_cents), 0) FROM public.v_department_unbudgeted_receipt_actuals)
       = (SELECT coalesce(sum(amount_cents), 0) FROM public.department_receipts WHERE status IN ('submitted', 'approved', 'synced_xero')),
    'global zero double counting';
  PERFORM t545.ok('L5 budgeted + unbudgeted actuals equal active receipt totals (zero double counting)');

  ASSERT (SELECT reloptions::text FROM pg_class WHERE oid = 'public.v_department_budget_line_actuals'::regclass) LIKE '%security_invoker=true%', 'invoker';
  ASSERT (SELECT reloptions::text FROM pg_class WHERE oid = 'public.v_department_unbudgeted_receipt_actuals'::regclass) LIKE '%security_invoker=true%', 'invoker2';
  PERFORM t545.ok('L6 both rollup views are security_invoker');

  -- ===== M. Settings =====
  ASSERT t545.count_as('authenticated', u_member, 'SELECT count(*) FROM public.finance_receipt_settings') = 1, 'member reads settings';
  ASSERT t545.count_as('authenticated', u_inact, 'SELECT count(*) FROM public.finance_receipt_settings') = 0, 'inactive reads settings';
  ASSERT t545.affect('authenticated', u_member, 'UPDATE public.finance_receipt_settings SET auto_approve_enabled = true') = 0, 'member updates settings';
  ASSERT t545.affect('authenticated', u_fin, format($q$UPDATE public.finance_receipt_settings SET require_receipt_image_above_cents = 10000, updated_by = %L$q$, u_member)) = 1, 'finance updates settings';
  ASSERT (SELECT updated_by FROM public.finance_receipt_settings) = u_fin, 'settings updated_by pinned';
  v := t545.try('authenticated', u_fin, $q$INSERT INTO public.finance_receipt_settings (id) VALUES ('other')$q$);
  ASSERT v IS NOT NULL, 'second settings row';
  v := t545.try('postgres', NULL, $q$DELETE FROM public.finance_receipt_settings$q$);
  ASSERT v = '42501', 'settings delete: ' || coalesce(v, 'ok');
  PERFORM t545.ok('M1 settings: staff read, finance updates with updated_by pinned, singleton, no delete');

  -- ===== N. Audit log =====
  ASSERT EXISTS (SELECT 1 FROM public.department_receipt_audit_log WHERE receipt_id = r1 AND action = 'uploaded'), 'uploaded logged';
  ASSERT EXISTS (SELECT 1 FROM public.department_receipt_audit_log WHERE receipt_id = r1 AND action = 'approved' AND actor_user_id = u_leader), 'approved logged';
  ASSERT EXISTS (SELECT 1 FROM public.department_receipt_audit_log WHERE receipt_id = r1 AND action = 'synced_xero'), 'synced logged';
  ASSERT EXISTS (SELECT 1 FROM public.department_receipt_audit_log WHERE receipt_id = r1 AND action = 'recoded'), 'recoded logged';
  ASSERT EXISTS (SELECT 1 FROM public.department_receipt_audit_log WHERE receipt_id = r2 AND action = 'needs_info_requested'), 'needs_info logged';
  ASSERT EXISTS (SELECT 1 FROM public.department_receipt_audit_log WHERE receipt_id = r2 AND action = 'resubmitted' AND actor_user_id = u_member), 'resubmitted logged';
  ASSERT EXISTS (SELECT 1 FROM public.department_receipt_audit_log WHERE receipt_id = r2 AND action = 'reimbursed'), 'reimbursed logged';
  ASSERT EXISTS (SELECT 1 FROM public.department_receipt_audit_log WHERE receipt_id = r3 AND action = 'duplicate_flagged'), 'dup flag logged';
  ASSERT EXISTS (SELECT 1 FROM public.department_receipt_audit_log WHERE receipt_id = r3 AND action = 'duplicate_dismissed'), 'dup dismiss logged';
  ASSERT EXISTS (SELECT 1 FROM public.department_receipt_audit_log WHERE receipt_id = rs AND action = 'split_updated'), 'split logged';
  PERFORM t545.ok('N1 audit log records upload, recode, approval, sync, needs_info, resubmit, reimbursement, duplicates, splits');

  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipt_audit_log (receipt_id, actor_user_id, action, changes_json) VALUES (%L, %L, 'approved', '{"forged":true}')$q$, r6, u_member));
  ASSERT v = '42501', 'member forges audit approved: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_leader, format($q$INSERT INTO public.department_receipt_audit_log (receipt_id, action) VALUES (%L, 'approved')$q$, r6));
  ASSERT v = '42501', 'leader forges audit approved: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_fin, format($q$INSERT INTO public.department_receipt_audit_log (receipt_id, action) VALUES (%L, 'approved')$q$, r6));
  ASSERT v = '42501', 'finance forges audit approved: ' || coalesce(v, 'ok');
  ASSERT NOT has_table_privilege('authenticated', 'public.department_receipt_audit_log', 'INSERT'), 'authenticated audit INSERT grant';
  ASSERT NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'department_receipt_audit_log' AND cmd = 'INSERT'), 'no audit INSERT policy';
  v := t545.try('service_role', NULL, format($q$INSERT INTO public.department_receipt_audit_log (receipt_id, actor_user_id, action) VALUES (%L, %L, 'updated')$q$, r6, u_fin));
  ASSERT v IS NULL, 'service_role appends audit: ' || coalesce(v, '');
  PERFORM t545.ok('N2 audit insert: authenticated member/leader/finance cannot forge audit rows (42501); service_role can; triggers still log');

  ASSERT NOT has_table_privilege('authenticated', 'public.department_receipt_audit_log', 'UPDATE'), 'audit update grant';
  ASSERT NOT has_table_privilege('authenticated', 'public.department_receipt_audit_log', 'DELETE'), 'audit delete grant';
  v := t545.try('authenticated', u_fin, $q$UPDATE public.department_receipt_audit_log SET action = 'approved'$q$);
  ASSERT v = '42501', 'audit update denied: ' || coalesce(v, 'ok');
  v := t545.try('postgres', NULL, $q$DELETE FROM public.department_receipt_audit_log$q$);
  ASSERT v = '42501', 'audit delete blocked by trigger: ' || coalesce(v, 'ok');
  PERFORM t545.ok('N3 audit log is append-only (no UPDATE/DELETE for authenticated; trigger blocks tampering)');

  ASSERT t545.count_as('authenticated', u_member, format('SELECT count(*) FROM public.department_receipt_audit_log WHERE receipt_id = %L', r6)) > 0, 'submitter reads audit';
  ASSERT t545.count_as('authenticated', u_other, 'SELECT count(*) FROM public.department_receipt_audit_log') = 0, 'outsider reads audit';
  ASSERT t545.count_as('authenticated', u_leader, format('SELECT count(*) FROM public.department_receipt_audit_log WHERE receipt_id = %L', r6)) > 0, 'leader reads audit';
  PERFORM t545.ok('N4 audit read: submitter and department leader; unrelated users see none');

  DELETE FROM public.department_receipts WHERE id = r6;
  ASSERT NOT EXISTS (SELECT 1 FROM public.department_receipt_audit_log WHERE receipt_id = r6), 'cascade';
  PERFORM t545.ok('N5 deleting a receipt cascades its audit rows');

  -- ===== O. Storage =====
  v := t545.try('authenticated', u_member, format($q$INSERT INTO storage.objects (bucket_id, name, owner, owner_id) VALUES ('department-receipts', %L, %L, %L)$q$, d_ops || '/' || u_member || '/a.jpg', u_member, u_member));
  ASSERT v IS NULL, 'member uploads dept path: ' || coalesce(v, '');
  v := t545.try('authenticated', u_member, format($q$INSERT INTO storage.objects (bucket_id, name, owner, owner_id) VALUES ('department-receipts', %L, %L, %L)$q$, u_member || '/personal.jpg', u_member, u_member));
  ASSERT v IS NULL, 'member uploads personal path: ' || coalesce(v, '');
  v := t545.try('authenticated', u_other, format($q$INSERT INTO storage.objects (bucket_id, name, owner, owner_id) VALUES ('department-receipts', %L, %L, %L)$q$, d_ops || '/' || u_other || '/b.jpg', u_other, u_other));
  ASSERT v = '42501', 'non-member dept upload: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_member, format($q$INSERT INTO storage.objects (bucket_id, name, owner, owner_id) VALUES ('department-receipts', %L, %L, %L)$q$, d_ops || '/' || u_leader || '/c.jpg', u_member, u_member));
  ASSERT v = '42501', 'upload into other user folder: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_member, format($q$INSERT INTO storage.objects (bucket_id, name, owner, owner_id) VALUES ('department-receipts', %L, %L, %L)$q$, u_member || '/../' || u_leader || '/d.jpg', u_member, u_member));
  ASSERT v = '42501', 'traversal upload: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_inact, format($q$INSERT INTO storage.objects (bucket_id, name, owner, owner_id) VALUES ('department-receipts', %L, %L, %L)$q$, u_inact || '/e.jpg', u_inact, u_inact));
  ASSERT v = '42501', 'inactive upload: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_fin, format($q$INSERT INTO storage.objects (bucket_id, name, owner, owner_id) VALUES ('department-receipts', %L, %L, %L)$q$, d_pw || '/' || u_fin || '/f.jpg', u_fin, u_fin));
  ASSERT v IS NULL, 'finance uploads dept path: ' || coalesce(v, '');
  PERFORM t545.ok('O1 storage upload: own dept/user prefix or own uid prefix; non-members, other users'' folders, traversal, inactive denied');

  ASSERT t545.count_as('authenticated', u_member, $q$SELECT count(*) FROM storage.objects WHERE bucket_id = 'department-receipts'$q$) = 2, 'uploader reads own';
  ASSERT t545.count_as('authenticated', u_leader, format($q$SELECT count(*) FROM storage.objects WHERE bucket_id = 'department-receipts' AND name = %L$q$, d_ops || '/' || u_member || '/a.jpg')) = 1, 'dept leader reads dept upload';
  ASSERT t545.count_as('authenticated', u_pw_lead, format($q$SELECT count(*) FROM storage.objects WHERE bucket_id = 'department-receipts' AND name = %L$q$, d_ops || '/' || u_member || '/a.jpg')) = 0, 'other leader reads dept upload';
  ASSERT t545.count_as('authenticated', u_other, $q$SELECT count(*) FROM storage.objects WHERE bucket_id = 'department-receipts'$q$) = 0, 'outsider reads storage';
  ASSERT t545.count_as('authenticated', u_fin, $q$SELECT count(*) FROM storage.objects WHERE bucket_id = 'department-receipts'$q$) = 3, 'finance reads all';
  PERFORM t545.ok('O2 storage read: uploader, department leader, finance; others denied');

  ASSERT t545.affect('authenticated', u_member, format($q$DELETE FROM storage.objects WHERE name = %L$q$, u_member || '/personal.jpg')) <= 0, 'uploader deletes';
  ASSERT t545.affect('authenticated', u_leader, format($q$DELETE FROM storage.objects WHERE name = %L$q$, d_ops || '/' || u_member || '/a.jpg')) <= 0, 'leader deletes';
  ASSERT t545.affect('authenticated', u_fin, format($q$DELETE FROM storage.objects WHERE name = %L$q$, u_member || '/personal.jpg')) = 1, 'finance deletes';
  PERFORM t545.ok('O3 storage delete: finance/admin only');

  -- ===== Q. Hub Review #909 regressions: M1, S1, S2 =====
  victim := d_pw || '/' || u_fin || '/f.jpg';
  INSERT INTO storage.objects (bucket_id, name, owner, owner_id)
  VALUES ('department-receipts', victim, u_fin, u_fin::text);

  -- M1 repro step 2: Ops leader cannot see the PW/finance object.
  ASSERT t545.count_as('authenticated', u_leader, format($q$SELECT count(*) FROM storage.objects WHERE bucket_id = 'department-receipts' AND name = %L$q$, victim)) = 0, 'leader sees victim before';
  -- M1 repro step 3: Ops leader files an Ops receipt pointing at the victim path -> rejected.
  v := t545.try('authenticated', u_leader, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path) VALUES (%L, %L, 4200, 'Probe', '2026-12-22', %L)$q$, d_ops, u_leader, victim));
  ASSERT v = '42501', 'leader foreign storage_path insert: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path) VALUES (%L, %L, 4200, 'Probe', '2026-12-22', %L)$q$, d_ops, u_member, u_leader || '/x.jpg'));
  ASSERT v = '42501', 'member foreign personal path insert: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path) VALUES (%L, %L, 4200, 'Probe', '2026-12-22', %L)$q$, d_ops, u_member, d_pw || '/' || u_member || '/x.jpg'));
  ASSERT v = '42501', 'member other department prefix insert: ' || coalesce(v, 'ok');
  -- M1 repro step 4: victim stays hidden.
  ASSERT t545.count_as('authenticated', u_leader, format($q$SELECT count(*) FROM storage.objects WHERE bucket_id = 'department-receipts' AND name = %L$q$, victim)) = 0, 'leader sees victim after';
  PERFORM t545.ok('Q1 M1: leader/member cannot point storage_path at another user''s or department''s file; victim object stays hidden');

  -- Traversal rejected for every writer, including service role and finance.
  FOREACH v IN ARRAY ARRAY[u_member || '/../' || u_fin || '/f.jpg', '/' || u_member || '/a.jpg', u_member || '//a.jpg', u_member || '/a\b.jpg'] LOOP
    ASSERT t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path) VALUES (%L, %L, 4200, 'Probe', '2026-12-22', %L)$q$, d_ops, u_member, v)) = '23514', 'member traversal ' || v;
    ASSERT t545.try('postgres', NULL, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path) VALUES (%L, %L, 4200, 'Probe', '2026-12-22', %L)$q$, d_ops, u_member, v)) = '23514', 'server traversal ' || v;
  END LOOP;
  PERFORM t545.ok('Q2 M1: path traversal (.., leading /, //, backslash) rejected for clients and server');

  -- Even if the server inserted a mismatched path, the read rule does not grant access.
  INSERT INTO public.department_receipts (id, department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path)
  VALUES ('80000000-0000-4000-8000-000000000010', d_ops, u_leader, 4200, 'Server mismatch', '2026-12-22', victim);
  ASSERT t545.count_as('authenticated', u_leader, format($q$SELECT count(*) FROM storage.objects WHERE bucket_id = 'department-receipts' AND name = %L$q$, victim)) = 0, 'leader reads victim via server-inserted mismatched row';
  ASSERT NOT public.dept_receipt_storage_path_owned(victim, d_ops, u_leader, 'hub'), 'owned hub mismatch';
  DELETE FROM public.department_receipts WHERE id = '80000000-0000-4000-8000-000000000010';
  PERFORM t545.ok('Q3 M1: server-inserted receipt with mismatched storage_path grants no storage read');

  -- Legit personal-path upload stays readable by the department leader through the receipt.
  INSERT INTO storage.objects (bucket_id, name, owner, owner_id)
  VALUES ('department-receipts', u_member || '/personal2.jpg', u_member, u_member::text);
  INSERT INTO public.department_receipts (id, department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path)
  VALUES ('80000000-0000-4000-8000-000000000011', d_ops, u_member, 4200, 'Personal', '2026-12-22', u_member || '/personal2.jpg');
  ASSERT t545.count_as('authenticated', u_leader, format($q$SELECT count(*) FROM storage.objects WHERE bucket_id = 'department-receipts' AND name = %L$q$, u_member || '/personal2.jpg')) = 1, 'leader reads member personal upload via receipt';
  ASSERT t545.count_as('authenticated', u_pw_lead, format($q$SELECT count(*) FROM storage.objects WHERE bucket_id = 'department-receipts' AND name = %L$q$, u_member || '/personal2.jpg')) = 0, 'other leader reads personal upload';
  PERFORM t545.ok('Q4 M1: department leader still reads the submitter''s own personal-path upload; other leaders do not');

  -- Submitter cannot re-point storage_path while needs_info.
  UPDATE public.department_receipts SET status = 'needs_info' WHERE id = '80000000-0000-4000-8000-000000000011';
  v := t545.try('authenticated', u_member, format($q$UPDATE public.department_receipts SET storage_path = %L WHERE id = '80000000-0000-4000-8000-000000000011'$q$, victim));
  ASSERT v = '42501', 'needs_info repoint: ' || coalesce(v, 'ok');
  ASSERT (SELECT storage_path FROM public.department_receipts WHERE id = '80000000-0000-4000-8000-000000000011') = u_member || '/personal2.jpg', 'path unchanged';
  PERFORM t545.ok('Q5 M1: submitter cannot re-point storage_path to a foreign file while needs_info');

  -- Slack prefixes.
  v := t545.try('postgres', NULL, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, source_channel, slack_channel_id, slack_message_ts, slack_file_id) VALUES (%L, %L, 100, 'S', '2026-12-22', %L, 'slack', 'C08EPVA4T0A', '1766500000.000900', 'F900')$q$, d_ops, u_member, victim));
  ASSERT v = '23514', 'slack foreign path: ' || coalesce(v, 'ok');
  v := t545.try('postgres', NULL, format($q$INSERT INTO public.department_receipts (id, department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, source_channel, slack_channel_id, slack_message_ts) VALUES ('80000000-0000-4000-8000-000000000012', %L, %L, 100, 'S', '2026-12-22', %L, 'slack', 'C08EPVA4T0A', '1766500000.000901')$q$, d_ops, u_member, 'slack/' || d_ops || '/F901.jpg'));
  ASSERT v IS NULL, 'slack prefix insert: ' || coalesce(v, '');
  INSERT INTO storage.objects (bucket_id, name, owner, owner_id)
  VALUES ('department-receipts', 'slack/' || d_ops || '/F901.jpg', NULL, NULL);
  ASSERT t545.count_as('authenticated', u_leader, format($q$SELECT count(*) FROM storage.objects WHERE bucket_id = 'department-receipts' AND name = %L$q$, 'slack/' || d_ops || '/F901.jpg')) = 1, 'leader reads slack upload';
  ASSERT t545.count_as('authenticated', u_pw_lead, format($q$SELECT count(*) FROM storage.objects WHERE bucket_id = 'department-receipts' AND name = %L$q$, 'slack/' || d_ops || '/F901.jpg')) = 0, 'other leader reads slack upload';
  PERFORM t545.ok('Q6 M1: Slack storage_path must be under <department_id>/ or slack/<department_id>/; Ops leader reads slack/<ops>/ file');

  -- S2
  v := t545.try('postgres', NULL, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, source_channel, slack_channel_id, slack_message_ts) VALUES (%L, %L, 100, 'S', '2026-12-22', %L, 'slack', 'C08EPVA4T0A', '1766500000.000901')$q$, d_ops, u_member, 'slack/' || d_ops || '/F901b.jpg'));
  ASSERT v = '23505', 'slack dup with NULL file id: ' || coalesce(v, 'ok');
  v := t545.try('postgres', NULL, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, source_channel, slack_channel_id, slack_message_ts, slack_file_id) VALUES (%L, %L, 100, 'S', '2026-12-22', %L, 'slack', 'C08EPVA4T0A', '1766500000.000901', 'F902')$q$, d_ops, u_member, 'slack/' || d_ops || '/F902.jpg'));
  ASSERT v IS NULL, 'slack same message different file: ' || coalesce(v, '');
  v := t545.try('postgres', NULL, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, source_channel) VALUES (%L, %L, 100, 'S', '2026-12-22', %L, 'slack')$q$, d_ops, u_member, 'slack/' || d_ops || '/noid.jpg'));
  ASSERT v = '23514', 'slack without ids: ' || coalesce(v, 'ok');
  v := t545.try('postgres', NULL, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, source_channel, slack_channel_id) VALUES (%L, %L, 100, 'S', '2026-12-22', %L, 'slack', 'C08EPVA4T0A')$q$, d_ops, u_member, 'slack/' || d_ops || '/noids2.jpg'));
  ASSERT v = '23514', 'slack without ts: ' || coalesce(v, 'ok');
  ASSERT (SELECT indexdef FROM pg_indexes WHERE indexname = 'department_receipts_slack_dedup_uidx') LIKE '%COALESCE(slack_file_id%', 'dedup index v2';
  PERFORM t545.ok('Q7 S2: duplicate Slack message with NULL slack_file_id rejected; Slack row without channel/ts rejected; different files of one message allowed');

  -- ===== P. Inactive users =====
  ASSERT t545.count_as('authenticated', u_inact, 'SELECT count(*) FROM public.department_receipts') = 0, 'inactive receipts';
  ASSERT t545.count_as('authenticated', u_inact, 'SELECT count(*) FROM public.finance_receipt_settings') = 0, 'inactive settings';
  v := t545.try('authenticated', u_inact, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path) VALUES (%L, %L, 100, 'X', '2026-12-22', %L)$q$, d_ops, u_inact, d_ops || '/' || u_inact || '/p.jpg'));
  ASSERT v = '42501', 'inactive insert: ' || coalesce(v, 'ok');
  PERFORM t545.ok('P1 inactive users cannot read or submit');
END
$tests$;

SELECT phase, count(*) AS checks FROM t545.results GROUP BY phase ORDER BY phase;

\ir ../../rollbacks/545_base_receipts_budgets_xero.sql

CREATE TEMP TABLE _snap_after AS
SELECT 'col' k, table_name a, column_name b, data_type || '|' || is_nullable || '|' || coalesce(column_default, '') c FROM information_schema.columns WHERE table_schema = 'public'
UNION ALL SELECT 'con', conrelid::regclass::text, conname, pg_get_constraintdef(oid) FROM pg_constraint WHERE connamespace = 'public'::regnamespace
UNION ALL SELECT 'pol', schemaname || '.' || tablename, policyname, cmd || '|' || roles::text || '|' || coalesce(qual, '') || '|' || coalesce(with_check, '') FROM pg_policies
UNION ALL SELECT 'trg', tgrelid::regclass::text, tgname, pg_get_triggerdef(oid) FROM pg_trigger WHERE NOT tgisinternal
UNION ALL SELECT 'fn', proname, pg_get_function_identity_arguments(oid), md5(prosrc) || '|' || coalesce(proacl::text, '') || '|' || coalesce(array_to_string(proconfig, ','), '') FROM pg_proc WHERE pronamespace = 'public'::regnamespace
UNION ALL SELECT 'idx', tablename, indexname, indexdef FROM pg_indexes WHERE schemaname IN ('public', 'storage')
UNION ALL SELECT 'acl', relname, relkind::text, coalesce(relacl::text, '') || '|' || relrowsecurity::text FROM pg_class WHERE relnamespace = 'public'::regnamespace
UNION ALL SELECT 'storfn', proname, pg_get_function_identity_arguments(oid), '' FROM pg_proc WHERE pronamespace = 'storage'::regnamespace;

DO $sym$
DECLARE d text;
BEGIN
  SELECT string_agg(format('%s %s %s %s', k, a, b, c), E'\n') INTO d FROM (
    (SELECT * FROM _snap_before EXCEPT SELECT * FROM _snap_after)
    UNION ALL
    (SELECT * FROM _snap_after EXCEPT SELECT * FROM _snap_before)) x;
  IF d IS NOT NULL THEN
    RAISE EXCEPTION 'rollback symmetry failed: %', d;
  END IF;
  RAISE NOTICE 'PASS rollback restores the pre-545 schema exactly';
END
$sym$;

-- Clean re-apply and re-run checks in phase p2
\ir ../../migrations/545_base_receipts_budgets_xero.sql

SET t545.phase = 'p2';

-- ------------------------------------------------------------
-- Test helpers
-- ------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS t545;
GRANT USAGE ON SCHEMA t545 TO authenticated, anon, service_role;

CREATE TABLE IF NOT EXISTS t545.results (n serial PRIMARY KEY, phase text NOT NULL, name text NOT NULL);
GRANT SELECT, INSERT ON t545.results TO authenticated, anon, service_role;
GRANT USAGE ON SEQUENCE t545.results_n_seq TO authenticated, anon, service_role;

CREATE OR REPLACE FUNCTION t545.phase() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT coalesce(nullif(current_setting('t545.phase', true), ''), 'p1');
$$;

CREATE OR REPLACE FUNCTION t545.ok(p_name text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO t545.results (phase, name) VALUES (t545.phase(), p_name);
$$;

CREATE OR REPLACE FUNCTION t545.as_user(p_role text, p_uid uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('role', p_role, true);
  PERFORM set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), true);
END;
$$;

CREATE OR REPLACE FUNCTION t545.reset() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('role', 'postgres', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
END;
$$;

-- Runs SQL as role/user. Returns NULL on success, SQLSTATE on error.
CREATE OR REPLACE FUNCTION t545.try(p_role text, p_uid uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM t545.as_user(p_role, p_uid);
  EXECUTE p_sql;
  PERFORM t545.reset();
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  PERFORM t545.reset();
  RETURN SQLSTATE;
END;
$$;

-- Runs UPDATE/DELETE as role/user. Returns affected row count, or -1 on error.
CREATE OR REPLACE FUNCTION t545.affect(p_role text, p_uid uuid, p_sql text) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  PERFORM t545.as_user(p_role, p_uid);
  EXECUTE p_sql;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM t545.reset();
  RETURN n;
EXCEPTION WHEN OTHERS THEN
  PERFORM t545.reset();
  RETURN -1;
END;
$$;

CREATE OR REPLACE FUNCTION t545.count_as(p_role text, p_uid uuid, p_sql text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
  PERFORM t545.as_user(p_role, p_uid);
  EXECUTE p_sql INTO n;
  PERFORM t545.reset();
  RETURN n;
EXCEPTION WHEN OTHERS THEN
  PERFORM t545.reset();
  RETURN -1;
END;
$$;

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t545 TO authenticated, anon, service_role;

-- ------------------------------------------------------------
-- Checks
-- ------------------------------------------------------------
DO $tests$
DECLARE
  u_admin   uuid := '00000000-0000-4000-8000-000000000001';
  u_leader  uuid := '00000000-0000-4000-8000-000000000002'; -- ops leader
  u_member  uuid := '00000000-0000-4000-8000-000000000003'; -- ops member
  u_other   uuid := '00000000-0000-4000-8000-000000000004'; -- active, no membership
  u_inact   uuid := '00000000-0000-4000-8000-000000000005';
  u_fin     uuid := '00000000-0000-4000-8000-000000000007'; -- finance_admin
  u_pw_mem  uuid := '00000000-0000-4000-8000-000000000010'; -- prayer member
  u_pw_lead uuid := '00000000-0000-4000-8000-000000000011'; -- prayer leader
  d_ops     uuid := '10000000-0000-4000-8000-000000000001';
  d_pw      uuid := '10000000-0000-4000-8000-000000000002';
  b_ops uuid; b_pw uuid;
  l_ops1 uuid; l_ops2 uuid; l_pw1 uuid;
  card_a uuid; card_off uuid;
  r1 uuid; r2 uuid; r3 uuid; r4 uuid; r5 uuid; r6 uuid; r7 uuid; r8 uuid; rs uuid; rs2 uuid;
  v text; n bigint; rc integer;
  rec record;
  victim text;
BEGIN
  -- Clean leftovers from an earlier phase (receipts survive the 545 rollback).
  DELETE FROM public.department_receipts WHERE id::text LIKE '80000000-0000-4000-8000-%';
  DELETE FROM storage.objects WHERE bucket_id = 'department-receipts';
  DELETE FROM public.department_receipts WHERE merchant IN ('Probe', 'Server mismatch', 'Personal', 'S');
  DELETE FROM public.department_budgets WHERE id::text LIKE '70000000-0000-4000-8000-%';
  DELETE FROM public.base_payment_cards WHERE id::text LIKE '60000000-0000-4000-8000-%';
  DELETE FROM public.base_payment_cards WHERE label = 'Sneaky';
  DELETE FROM public.xero_account_cache WHERE code IN ('449', '999');
  DELETE FROM public.xero_tracking_cache WHERE tracking_category_id = 'cat1';
  DELETE FROM public.receipt_category_xero_rules WHERE purchase_kind = 'fuel';
  UPDATE public.finance_receipt_settings SET require_receipt_image_above_cents = 0;

  -- ===== A. Structure, grants, idempotent re-apply =====
  PERFORM t545.ok('A0 migration applied twice without error');

  ASSERT (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN
    ('base_payment_cards','department_budgets','department_budget_lines','xero_account_cache','xero_tracking_cache',
     'receipt_category_xero_rules','department_receipt_splits','finance_receipt_settings','department_receipt_audit_log')) = 9,
    'all 9 new tables exist';
  PERFORM t545.ok('A1 all 9 new tables exist');

  ASSERT (SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'department_receipts' AND column_name IN
    ('budget_line_id','payment_method','payment_card_id','reimbursement_owed_to_user_id','purchase_kind','source_channel',
     'slack_channel_id','slack_message_ts','slack_thread_ts','slack_file_id','slack_user_id','xero_account_code',
     'xero_tracking_category','xero_tracking_option','xero_mapping_source','ocr_extracted_json','ocr_status',
     'file_sha256','potential_duplicate_of_id','is_duplicate_dismissed','xero_tax_type','reimbursement_status',
     'reimbursed_at','reimbursed_by','reimbursement_reference')) = 25, '25 new receipt columns';
  PERFORM t545.ok('A2 25 new department_receipts columns exist');

  ASSERT pg_get_constraintdef((SELECT oid FROM pg_constraint WHERE conname = 'department_receipts_status_check')) LIKE '%needs_info%', 'status widened';
  PERFORM t545.ok('A3 status CHECK includes needs_info');

  ASSERT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'department_receipts_slack_dedup_uidx' AND indexdef LIKE 'CREATE UNIQUE INDEX%'), 'slack dedup unique';
  ASSERT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'department_receipts_file_sha256_idx'), 'sha index';
  PERFORM t545.ok('A4 Slack dedup unique index and file_sha256 index exist');

  FOR rec IN SELECT unnest(ARRAY['base_payment_cards','department_budgets','department_budget_lines','xero_account_cache','xero_tracking_cache',
     'receipt_category_xero_rules','department_receipt_splits','finance_receipt_settings','department_receipt_audit_log','department_receipts']) t
  LOOP
    ASSERT NOT has_table_privilege('anon', 'public.' || rec.t, 'SELECT'), 'anon SELECT ' || rec.t;
    ASSERT NOT has_table_privilege('anon', 'public.' || rec.t, 'INSERT'), 'anon INSERT ' || rec.t;
    ASSERT NOT has_table_privilege('authenticated', 'public.' || rec.t, 'TRUNCATE'), 'authenticated TRUNCATE ' || rec.t;
    ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid = ('public.' || rec.t)::regclass), 'RLS on ' || rec.t;
  END LOOP;
  ASSERT NOT has_table_privilege('anon', 'public.v_department_budget_line_actuals', 'SELECT'), 'anon view';
  ASSERT NOT has_table_privilege('anon', 'public.v_department_unbudgeted_receipt_actuals', 'SELECT'), 'anon view2';
  ASSERT has_table_privilege('authenticated', 'public.v_department_budget_line_actuals', 'SELECT'), 'auth view';
  PERFORM t545.ok('A5 anon has no access, RLS enabled, no TRUNCATE for authenticated, views granted');

  ASSERT NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename IN
    ('base_payment_cards','department_budgets','department_budget_lines','xero_account_cache','xero_tracking_cache',
     'receipt_category_xero_rules','department_receipt_splits','finance_receipt_settings','department_receipt_audit_log','department_receipts')
    AND (roles::text[] && ARRAY['anon','public'])), 'no anon/public policies';
  PERFORM t545.ok('A6 every policy is TO authenticated only');

  ASSERT NOT EXISTS (
    SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef
      AND p.proname IN ('dept_is_finance_staff','dept_is_finance_reader','dept_pin_created_by','dept_pin_updated_by',
        'department_budget_lines_guard','department_budgets_guard','department_receipts_intake_guard','department_receipts_review_guard',
        'department_receipts_budget_link_guard','dept_can_read_receipt','dept_can_review_receipt_id','dept_receipt_submitter',
        'dept_receipt_status','dept_receipt_department','department_receipt_splits_guard','department_receipt_splits_sum_check',
        'department_receipts_split_sum_check','finance_receipt_settings_no_delete','department_receipt_audit_log_guard',
        'department_receipt_audit_log_pin_actor','department_receipts_audit','department_receipt_splits_audit',
        'dept_receipt_storage_can_upload','dept_receipt_storage_can_read')
      AND NOT coalesce(array_to_string(p.proconfig, ','), '') LIKE '%search_path=%'), 'definer search_path';
  PERFORM t545.ok('A7 SECURITY DEFINER functions pin search_path');

  FOR rec IN SELECT p.oid::regprocedure f FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN
      ('dept_pin_created_by','dept_pin_updated_by','department_budget_lines_guard','department_budgets_guard',
       'department_receipts_intake_guard','department_receipts_review_guard','department_receipts_budget_link_guard',
       'dept_receipt_submitter','dept_receipt_status','dept_receipt_department','department_receipt_splits_guard',
       'department_receipt_splits_sum_check','department_receipts_split_sum_check','finance_receipt_settings_no_delete',
       'department_receipt_audit_log_guard','department_receipt_audit_log_pin_actor','department_receipts_audit','department_receipt_splits_audit')
  LOOP
    ASSERT NOT has_function_privilege('authenticated', rec.f, 'EXECUTE'), 'internal helper executable by authenticated: ' || rec.f;
    ASSERT NOT has_function_privilege('anon', rec.f, 'EXECUTE'), 'internal helper executable by anon: ' || rec.f;
  END LOOP;
  PERFORM t545.ok('A8 internal trigger/helper functions not executable by authenticated or anon');

  ASSERT (SELECT count(*) FROM public.finance_receipt_settings) = 1
     AND (SELECT auto_approve_enabled FROM public.finance_receipt_settings) = false
     AND (SELECT auto_approve_limit_cents FROM public.finance_receipt_settings) = 50000, 'settings seed';
  PERFORM t545.ok('A9 finance_receipt_settings singleton seeded (auto-approve off, R500 limit)');

  ASSERT (SELECT NOT public FROM storage.buckets WHERE id = 'department-receipts')
     AND (SELECT file_size_limit FROM storage.buckets WHERE id = 'department-receipts') = 20971520, 'bucket';
  ASSERT (SELECT count(*) FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname LIKE 'Department receipts bucket%') = 3, 'storage policies';
  PERFORM t545.ok('A10 private department-receipts bucket (20 MB) and 3 storage policies');

  -- anon denied at runtime
  ASSERT t545.count_as('anon', NULL, 'SELECT count(*) FROM public.base_payment_cards') = -1, 'anon runtime cards';
  ASSERT t545.count_as('anon', NULL, 'SELECT count(*) FROM public.department_budgets') = -1, 'anon runtime budgets';
  ASSERT t545.count_as('anon', NULL, 'SELECT count(*) FROM public.v_department_budget_line_actuals') = -1, 'anon runtime view';
  ASSERT t545.count_as('anon', NULL, 'SELECT count(*) FROM public.department_receipt_audit_log') = -1, 'anon runtime audit';
  PERFORM t545.ok('A11 anon runtime SELECT denied on new tables and views');

  -- ===== B. Cards =====
  v := t545.try('authenticated', u_fin, format($q$INSERT INTO public.base_payment_cards (id, label, last4, bank_name, created_by) VALUES ('60000000-0000-4000-8000-000000000001', 'Ops FNB Card', '1234', 'FNB', %L)$q$, u_member));
  ASSERT v IS NULL, 'finance inserts card: ' || coalesce(v, '');
  ASSERT (SELECT created_by FROM public.base_payment_cards WHERE id = '60000000-0000-4000-8000-000000000001') = u_fin, 'created_by pinned';
  card_a := '60000000-0000-4000-8000-000000000001';
  PERFORM t545.ok('B1 finance creates a card; created_by pinned to auth.uid()');

  v := t545.try('authenticated', u_member, $q$INSERT INTO public.base_payment_cards (label) VALUES ('Sneaky')$q$);
  ASSERT v = '42501', 'member cannot insert card: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_leader, $q$INSERT INTO public.base_payment_cards (label) VALUES ('Leader card')$q$);
  ASSERT v = '42501', 'leader cannot insert card: ' || coalesce(v, 'ok');
  PERFORM t545.ok('B2 non-finance cannot create cards');

  v := t545.try('authenticated', u_fin, $q$INSERT INTO public.base_payment_cards (label, last4) VALUES ('Bad', '12a4')$q$);
  ASSERT v = '23514', 'last4 check: ' || coalesce(v, 'ok');
  PERFORM t545.ok('B3 last4 must be 4 digits');

  INSERT INTO public.base_payment_cards (id, label, is_active) VALUES ('60000000-0000-4000-8000-000000000002', 'Old Card', false);
  card_off := '60000000-0000-4000-8000-000000000002';
  ASSERT t545.count_as('authenticated', u_member, 'SELECT count(*) FROM public.base_payment_cards') = 1, 'member sees active cards only';
  ASSERT t545.count_as('authenticated', u_fin, 'SELECT count(*) FROM public.base_payment_cards') = 2, 'finance sees inactive cards';
  ASSERT t545.count_as('authenticated', u_inact, 'SELECT count(*) FROM public.base_payment_cards') = 0, 'inactive sees none';
  PERFORM t545.ok('B4 staff see active cards, finance sees inactive, inactive user sees none');

  ASSERT t545.affect('authenticated', u_member, format('UPDATE public.base_payment_cards SET label = ''x'' WHERE id = %L', card_a)) = 0, 'member update card';
  ASSERT t545.affect('authenticated', u_fin, format('UPDATE public.base_payment_cards SET bank_name = ''FNB ZA'' WHERE id = %L', card_a)) = 1, 'finance update card';
  PERFORM t545.ok('B5 only finance updates cards');

  -- ===== C. Budgets =====
  v := t545.try('authenticated', u_leader, format($q$INSERT INTO public.department_budgets (id, department_id, name, fiscal_year, period_type, status, created_by) VALUES ('70000000-0000-4000-8000-000000000001', %L, 'Ops 2027', 2027, 'annual', 'active', %L)$q$, d_ops, u_member));
  ASSERT v IS NULL, 'leader creates budget: ' || coalesce(v, '');
  ASSERT (SELECT created_by FROM public.department_budgets WHERE id = '70000000-0000-4000-8000-000000000001') = u_leader, 'budget created_by pinned';
  b_ops := '70000000-0000-4000-8000-000000000001';
  PERFORM t545.ok('C1 department leader creates a budget; created_by pinned');

  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_budgets (department_id, name, fiscal_year, period_type) VALUES (%L, 'Member budget', 2027, 'annual')$q$, d_ops));
  ASSERT v = '42501', 'member cannot create budget: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_pw_lead, format($q$INSERT INTO public.department_budgets (department_id, name, fiscal_year, period_type) VALUES (%L, 'Cross', 2027, 'annual')$q$, d_ops));
  ASSERT v = '42501', 'other leader cannot create budget: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_fin, format($q$INSERT INTO public.department_budgets (id, department_id, name, fiscal_year, period_type, status) VALUES ('70000000-0000-4000-8000-000000000002', %L, 'PW 2027', 2027, 'quarterly', 'active')$q$, d_pw));
  ASSERT v IS NULL, 'finance creates PW budget: ' || coalesce(v, '');
  b_pw := '70000000-0000-4000-8000-000000000002';
  PERFORM t545.ok('C2 members and other-department leaders cannot create budgets; finance can');

  v := t545.try('authenticated', u_leader, format($q$INSERT INTO public.department_budgets (department_id, name, fiscal_year, period_type) VALUES (%L, 'Bad year', 2019, 'annual')$q$, d_ops));
  ASSERT v = '23514', 'fiscal year check';
  v := t545.try('authenticated', u_leader, format($q$INSERT INTO public.department_budgets (department_id, name, fiscal_year, period_type) VALUES (%L, 'Bad period', 2027, 'weekly')$q$, d_ops));
  ASSERT v = '23514', 'period check';
  PERFORM t545.ok('C3 fiscal_year and period_type CHECKs enforced');

  v := t545.try('authenticated', u_leader, format($q$INSERT INTO public.department_budget_lines (id, budget_id, department_id, name, planned_cents, xero_account_code) VALUES ('71000000-0000-4000-8000-000000000001', %L, %L, 'Fuel', 100000, '449')$q$, b_ops, d_ops));
  ASSERT v IS NULL, 'line 1: ' || coalesce(v, '');
  v := t545.try('authenticated', u_leader, format($q$INSERT INTO public.department_budget_lines (id, budget_id, department_id, name, planned_cents) VALUES ('71000000-0000-4000-8000-000000000002', %L, %L, 'Supplies', 50000)$q$, b_ops, d_ops));
  ASSERT v IS NULL, 'line 2: ' || coalesce(v, '');
  v := t545.try('authenticated', u_fin, format($q$INSERT INTO public.department_budget_lines (id, budget_id, department_id, name, planned_cents) VALUES ('71000000-0000-4000-8000-000000000003', %L, %L, 'PW Fuel', 80000)$q$, b_pw, d_pw));
  ASSERT v IS NULL, 'pw line: ' || coalesce(v, '');
  l_ops1 := '71000000-0000-4000-8000-000000000001';
  l_ops2 := '71000000-0000-4000-8000-000000000002';
  l_pw1 := '71000000-0000-4000-8000-000000000003';
  PERFORM t545.ok('C4 leaders/finance create budget lines');

  v := t545.try('authenticated', u_leader, format($q$INSERT INTO public.department_budget_lines (budget_id, department_id, name) VALUES (%L, %L, 'Mismatch')$q$, b_ops, d_pw));
  ASSERT v IN ('23514', '42501'), 'line department mismatch: ' || coalesce(v, 'ok');
  v := t545.try('postgres', NULL, format($q$INSERT INTO public.department_budget_lines (budget_id, department_id, name) VALUES (%L, %L, 'Mismatch su')$q$, b_ops, d_pw));
  ASSERT v = '23514', 'line department mismatch superuser: ' || coalesce(v, 'ok');
  PERFORM t545.ok('C5 budget line department must match its budget department');

  v := t545.try('postgres', NULL, format($q$UPDATE public.department_budget_lines SET budget_id = %L, department_id = %L WHERE id = %L$q$, b_pw, d_pw, l_ops2));
  ASSERT v = '42501', 'reparent line: ' || coalesce(v, 'ok');
  v := t545.try('postgres', NULL, format($q$UPDATE public.department_budgets SET department_id = %L WHERE id = %L$q$, d_pw, b_ops));
  ASSERT v = '42501', 'move budget: ' || coalesce(v, 'ok');
  PERFORM t545.ok('C6 budget lines and budgets cannot be re-parented');

  ASSERT t545.count_as('authenticated', u_member, 'SELECT count(*) FROM public.department_budget_lines') = 2, 'member reads own dept lines';
  ASSERT t545.count_as('authenticated', u_pw_mem, 'SELECT count(*) FROM public.department_budget_lines') = 1, 'pw member reads own dept lines';
  ASSERT t545.count_as('authenticated', u_other, 'SELECT count(*) FROM public.department_budgets') = 0, 'outsider reads no budgets';
  ASSERT t545.count_as('authenticated', u_fin, 'SELECT count(*) FROM public.department_budgets') = 2, 'finance reads all budgets';
  ASSERT t545.count_as('authenticated', u_inact, 'SELECT count(*) FROM public.department_budgets') = 0, 'inactive reads no budgets';
  PERFORM t545.ok('C7 budget read: department members/leaders + finance; outsiders and inactive see none');

  ASSERT t545.affect('authenticated', u_member, format($q$UPDATE public.department_budget_lines SET planned_cents = 1 WHERE id = %L$q$, l_ops1)) = 0, 'member updates line';
  ASSERT t545.affect('authenticated', u_leader, format($q$UPDATE public.department_budget_lines SET planned_cents = 100000 WHERE id = %L$q$, l_ops1)) = 1, 'leader updates line';
  PERFORM t545.ok('C8 members cannot edit budget lines; leaders can');

  -- ===== D. Xero caches and rules =====
  v := t545.try('authenticated', u_fin, $q$INSERT INTO public.xero_account_cache (code, name, type, tax_type) VALUES ('449', 'Motor Vehicle Expenses', 'EXPENSE', 'INPUT2')$q$);
  ASSERT v IS NULL, 'finance cache write: ' || coalesce(v, '');
  v := t545.try('authenticated', u_member, $q$INSERT INTO public.xero_account_cache (code, name) VALUES ('999', 'Hack')$q$);
  ASSERT v = '42501', 'member cache write: ' || coalesce(v, 'ok');
  ASSERT t545.count_as('authenticated', u_member, 'SELECT count(*) FROM public.xero_account_cache') = 1, 'member reads cache';
  ASSERT t545.count_as('authenticated', u_inact, 'SELECT count(*) FROM public.xero_account_cache') = 0, 'inactive reads cache';
  PERFORM t545.ok('D1 xero_account_cache: finance writes, active staff read, inactive blocked');

  v := t545.try('authenticated', u_fin, format($q$INSERT INTO public.xero_tracking_cache (tracking_category_id, category_name, option_id, option_name, department_id) VALUES ('cat1', 'Department', 'opt-ops', 'Operations', %L)$q$, d_ops));
  ASSERT v IS NULL, 'tracking insert: ' || coalesce(v, '');
  v := t545.try('authenticated', u_fin, $q$INSERT INTO public.xero_tracking_cache (tracking_category_id, category_name, option_id, option_name) VALUES ('cat1', 'Department', 'opt-ops', 'Operations dup')$q$);
  ASSERT v = '23505', 'tracking unique: ' || coalesce(v, 'ok');
  PERFORM t545.ok('D2 xero_tracking_cache UNIQUE (tracking_category_id, option_id)');

  v := t545.try('authenticated', u_fin, format($q$INSERT INTO public.receipt_category_xero_rules (department_id, purchase_kind, xero_account_code, updated_by) VALUES (%L, 'fuel', '449', %L)$q$, d_ops, u_member));
  ASSERT v IS NULL, 'rule insert: ' || coalesce(v, '');
  ASSERT (SELECT updated_by FROM public.receipt_category_xero_rules WHERE purchase_kind = 'fuel') = u_fin, 'rule updated_by pinned';
  v := t545.try('authenticated', u_fin, $q$INSERT INTO public.receipt_category_xero_rules (purchase_kind, xero_account_code, confidence) VALUES ('food', '420', 1.5)$q$);
  ASSERT v = '23514', 'confidence check: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_leader, $q$INSERT INTO public.receipt_category_xero_rules (purchase_kind, xero_account_code) VALUES ('food', '420')$q$);
  ASSERT v = '42501', 'leader rule insert: ' || coalesce(v, 'ok');
  ASSERT t545.count_as('authenticated', u_member, 'SELECT count(*) FROM public.receipt_category_xero_rules') = 1, 'member reads rules';
  PERFORM t545.ok('D3 mapping rules: finance writes, updated_by pinned, confidence CHECK, staff read');

  -- ===== E. Receipt intake: payment methods, Slack dedup =====
  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipts (id, department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, payment_method, payment_card_id) VALUES ('80000000-0000-4000-8000-000000000001', %L, %L, 30000, 'Engen', '2026-12-20', %L, 'base_card', %L)$q$, d_ops, u_member, d_ops || '/' || u_member || '/r1.jpg', card_a));
  ASSERT v IS NULL, 'member submits card receipt: ' || coalesce(v, '');
  r1 := '80000000-0000-4000-8000-000000000001';
  PERFORM t545.ok('E1 member submits a base_card receipt with a card');

  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, payment_method, payment_card_id) VALUES (%L, %L, 1000, 'X', '2026-12-20', %L, 'cash', %L)$q$, d_ops, u_member, d_ops || '/' || u_member || '/p.jpg', card_a));
  ASSERT v = '23514', 'card on cash: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, payment_method, reimbursement_owed_to_user_id) VALUES (%L, %L, 1000, 'X', '2026-12-20', %L, 'cash', %L)$q$, d_ops, u_member, d_ops || '/' || u_member || '/p.jpg', u_member));
  ASSERT v = '23514', 'owed_to on cash: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, payment_method) VALUES (%L, %L, 1000, 'X', '2026-12-20', %L, 'crypto')$q$, d_ops, u_member, d_ops || '/' || u_member || '/p.jpg'));
  ASSERT v = '23514', 'bad method: ' || coalesce(v, 'ok');
  PERFORM t545.ok('E2 payment-method consistency CHECKs enforced');

  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipts (id, department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, payment_method) VALUES ('80000000-0000-4000-8000-000000000002', %L, %L, 20000, 'Pick n Pay', '2026-12-21', %L, 'personal_reimbursement')$q$, d_ops, u_member, d_ops || '/' || u_member || '/p2.jpg'));
  ASSERT v IS NULL, 'reimb insert: ' || coalesce(v, '');
  r2 := '80000000-0000-4000-8000-000000000002';
  ASSERT (SELECT reimbursement_status FROM public.department_receipts WHERE id = r2) = 'owed'
     AND (SELECT reimbursement_owed_to_user_id FROM public.department_receipts WHERE id = r2) = u_member, 'owed default';
  ASSERT (SELECT reimbursement_status FROM public.department_receipts WHERE id = r1) = 'not_applicable', 'card not applicable';
  PERFORM t545.ok('E3 personal_reimbursement defaults to owed to the submitter; card receipts not_applicable');

  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, payment_method, reimbursement_status) VALUES (%L, %L, 1000, 'X', '2026-12-20', %L, 'personal_reimbursement', 'paid')$q$, d_ops, u_member, d_ops || '/' || u_member || '/p.jpg'));
  ASSERT v = '42501', 'submitter insert paid: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, is_duplicate_dismissed) VALUES (%L, %L, 1000, 'X', '2026-12-20', %L, true)$q$, d_ops, u_member, d_ops || '/' || u_member || '/p.jpg'));
  ASSERT v = '42501', 'submitter insert dismissed: ' || coalesce(v, 'ok');
  PERFORM t545.ok('E4 submitter cannot insert a receipt already paid or duplicate-dismissed');

  -- Slack intake (service_role session, auth.uid() NULL)
  v := t545.try('postgres', NULL, format($q$INSERT INTO public.department_receipts (id, department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, source_channel, slack_channel_id, slack_message_ts, slack_file_id, slack_user_id) VALUES ('80000000-0000-4000-8000-000000000003', %L, %L, 15000, 'Builders', '2026-12-22', %L, 'slack', 'C08EPVA4T0A', '1766500000.000100', 'F001', 'U123')$q$, d_ops, u_member, 'slack/' || d_ops || '/s1.jpg'));
  ASSERT v IS NULL, 'slack insert: ' || coalesce(v, '');
  r3 := '80000000-0000-4000-8000-000000000003';
  v := t545.try('postgres', NULL, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, source_channel, slack_channel_id, slack_message_ts, slack_file_id) VALUES (%L, %L, 15000, 'Builders', '2026-12-22', %L, 'slack', 'C08EPVA4T0A', '1766500000.000100', 'F001')$q$, d_ops, u_member, 'slack/' || d_ops || '/s1.jpg'));
  ASSERT v = '23505', 'slack retry dedup: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, source_channel, slack_channel_id, slack_message_ts, slack_file_id) VALUES (%L, %L, 100, 'X', '2026-12-22', %L, 'slack', 'C08EPVA4T0A', '1766500000.000200', 'F002')$q$, d_ops, u_member, 'slack/' || d_ops || '/s2.jpg'));
  ASSERT v = '42501', 'client slack insert: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, slack_channel_id) VALUES (%L, %L, 100, 'X', '2026-12-22', %L, 'C08EPVA4T0A')$q$, d_ops, u_member, d_ops || '/' || u_member || '/s3.jpg'));
  ASSERT v = '23514', 'hub row with slack id: ' || coalesce(v, 'ok');
  PERFORM t545.ok('E5 Slack intake idempotent on retry; clients cannot forge Slack receipts');

  -- ===== F. budget_line_id department validation =====
  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, budget_line_id) VALUES (%L, %L, 100, 'X', '2026-12-22', %L, %L)$q$, d_ops, u_member, d_ops || '/' || u_member || '/p.jpg', l_pw1));
  ASSERT v = '23514', 'cross-department budget line on insert: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET budget_line_id = %L WHERE id = %L$q$, l_pw1, r1));
  ASSERT v = '23514', 'cross-department budget line on update: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET budget_line_id = %L, xero_account_code = '449', xero_mapping_source = 'budget_line' WHERE id = %L$q$, l_ops1, r1));
  ASSERT v IS NULL, 'finance assigns own-dept line: ' || coalesce(v, '');
  ASSERT (SELECT budget_line_id FROM public.department_receipts WHERE id = r1) = l_ops1, 'line assigned';
  PERFORM t545.ok('F1 budget_line_id must belong to the receipt department (insert + update); finance can assign');

  -- ===== G. Mapping and 537 M1 guard preservation =====
  v := t545.try('authenticated', u_member, format($q$UPDATE public.department_receipts SET xero_account_code = '999' WHERE id = %L$q$, r1));
  ASSERT coalesce(v, '') <> '' OR (SELECT xero_account_code FROM public.department_receipts WHERE id = r1) = '449', 'submitter recode';
  ASSERT (SELECT xero_account_code FROM public.department_receipts WHERE id = r1) = '449', 'submitter recode unchanged';
  PERFORM t545.ok('G1 submitter cannot change Xero mapping after submit');

  v := t545.try('authenticated', u_leader, format($q$UPDATE public.department_receipts SET amount_cents = 1 WHERE id = %L$q$, r1));
  ASSERT v = '42501', 'leader changes amount: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET payment_method = 'cash', payment_card_id = NULL WHERE id = %L$q$, r1));
  ASSERT v = '42501', 'finance changes payment method: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET storage_path = 'other' WHERE id = %L$q$, r1));
  ASSERT v = '42501', 'finance changes storage path: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET department_id = %L WHERE id = %L$q$, d_pw, r1));
  ASSERT v IN ('42501', '23514'), 'finance changes department: ' || coalesce(v, 'ok');
  PERFORM t545.ok('G2 reviewers cannot mutate submitted details (amount, payment method, file, department)');

  v := t545.try('authenticated', u_leader, format($q$UPDATE public.department_receipts SET status = 'approved', reviewed_by = %L WHERE id = %L$q$, u_fin, r1));
  ASSERT v = '42501', 'forged reviewed_by: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_leader, format($q$UPDATE public.department_receipts SET status = 'approved' WHERE id = %L$q$, r1));
  ASSERT v IS NULL, 'leader approves: ' || coalesce(v, '');
  ASSERT (SELECT status FROM public.department_receipts WHERE id = r1) = 'approved'
     AND (SELECT reviewed_by FROM public.department_receipts WHERE id = r1) = u_leader, 'approved by leader';
  PERFORM t545.ok('G3 reviewer approval works; forged reviewed_by rejected; reviewed_by pinned');

  -- leader submits own receipt then tries to approve
  v := t545.try('authenticated', u_leader, format($q$INSERT INTO public.department_receipts (id, department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path) VALUES ('80000000-0000-4000-8000-000000000004', %L, %L, 5000, 'Own', '2026-12-22', %L)$q$, d_ops, u_leader, d_ops || '/' || u_leader || '/p4.jpg'));
  ASSERT v IS NULL, 'leader submits: ' || coalesce(v, '');
  r4 := '80000000-0000-4000-8000-000000000004';
  v := t545.try('authenticated', u_leader, format($q$UPDATE public.department_receipts SET status = 'approved' WHERE id = %L$q$, r4));
  ASSERT v = '42501', 'self approval: ' || coalesce(v, 'ok');
  PERFORM t545.ok('G4 self-approval blocked for non-admins');

  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET status = 'synced_xero', xero_ref = 'XERO-1', xero_synced_at = now() WHERE id = %L$q$, r1));
  ASSERT v IS NULL, 'finance syncs: ' || coalesce(v, '');
  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET status = 'approved' WHERE id = %L$q$, r1));
  ASSERT v = '42501', 'unsync: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET xero_ref = NULL WHERE id = %L$q$, r1));
  ASSERT v = '42501', 'clear xero_ref: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET xero_account_code = '400' WHERE id = %L$q$, r1));
  ASSERT v = '42501', 'recode synced: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET budget_line_id = %L WHERE id = %L$q$, l_ops2, r1));
  ASSERT v = '42501', 'relink synced: ' || coalesce(v, 'ok');
  ASSERT t545.affect('authenticated', u_fin, format($q$DELETE FROM public.department_receipts WHERE id = %L$q$, r1)) = 0, 'delete synced';
  PERFORM t545.ok('G5 synced_xero locked: no un-sync, no xero_ref clear, no recode/relink, no reviewer delete');

  -- ===== H. needs_info funnel =====
  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET status = 'needs_info', decision_note = 'Please add the card used' WHERE id = %L$q$, r2));
  ASSERT v IS NULL, 'finance needs_info: ' || coalesce(v, '');
  ASSERT (SELECT status FROM public.department_receipts WHERE id = r2) = 'needs_info', 'needs_info set';
  PERFORM t545.ok('H1 finance moves submitted -> needs_info');

  v := t545.try('authenticated', u_member, format($q$UPDATE public.department_receipts SET amount_cents = 25000, notes = 'fixed', status = 'submitted' WHERE id = %L$q$, r2));
  ASSERT v IS NULL, 'submitter resubmits: ' || coalesce(v, '');
  ASSERT (SELECT status FROM public.department_receipts WHERE id = r2) = 'submitted'
     AND (SELECT amount_cents FROM public.department_receipts WHERE id = r2) = 25000, 'resubmitted';
  PERFORM t545.ok('H2 submitter corrects details and re-submits needs_info -> submitted');

  v := t545.try('authenticated', u_member, format($q$UPDATE public.department_receipts SET amount_cents = 1 WHERE id = %L$q$, r2));
  ASSERT coalesce((SELECT amount_cents FROM public.department_receipts WHERE id = r2), 0) = 25000, 'submitter edits after resubmit';
  v := t545.try('authenticated', u_member, format($q$UPDATE public.department_receipts SET status = 'approved' WHERE id = %L$q$, r2));
  ASSERT (SELECT status FROM public.department_receipts WHERE id = r2) = 'submitted', 'submitter approves own';
  PERFORM t545.ok('H3 submitter cannot edit or approve once re-submitted');

  v := t545.try('authenticated', u_other, format($q$UPDATE public.department_receipts SET status = 'needs_info' WHERE id = %L$q$, r2));
  ASSERT (SELECT status FROM public.department_receipts WHERE id = r2) = 'submitted', 'outsider needs_info';
  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET status = 'needs_info' WHERE id = %L$q$, r2));
  ASSERT v IS NULL, 'finance needs_info again: ' || coalesce(v, '');
  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET status = 'approved' WHERE id = %L$q$, r2));
  ASSERT v IS NULL, 'approve from needs_info: ' || coalesce(v, '');
  ASSERT (SELECT status FROM public.department_receipts WHERE id = r2) = 'approved', 'approved from needs_info';
  PERFORM t545.ok('H4 finance approves directly from needs_info; outsiders cannot move status');

  -- ===== I. Duplicates =====
  UPDATE public.department_receipts SET file_sha256 = repeat('a', 64) WHERE id IN (r3, r4);
  v := t545.try('postgres', NULL, format($q$UPDATE public.department_receipts SET file_sha256 = 'XYZ' WHERE id = %L$q$, r3));
  ASSERT v = '23514', 'sha format: ' || coalesce(v, 'ok');
  v := t545.try('postgres', NULL, format($q$UPDATE public.department_receipts SET potential_duplicate_of_id = id WHERE id = %L$q$, r3));
  ASSERT v = '23514', 'dup self: ' || coalesce(v, 'ok');
  PERFORM t545.ok('I1 file_sha256 format and potential_duplicate_of_id <> id enforced');

  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET potential_duplicate_of_id = %L WHERE id = %L$q$, r4, r3));
  ASSERT v IS NULL, 'finance flags dup: ' || coalesce(v, '');
  v := t545.try('authenticated', u_leader, format($q$UPDATE public.department_receipts SET is_duplicate_dismissed = true WHERE id = %L$q$, r3));
  ASSERT v = '42501', 'leader dismisses dup: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET is_duplicate_dismissed = true WHERE id = %L$q$, r3));
  ASSERT v IS NULL, 'finance dismisses dup: ' || coalesce(v, '');
  PERFORM t545.ok('I2 finance flags/dismisses duplicates; department leader cannot dismiss');

  -- ===== J. Reimbursement payout =====
  v := t545.try('authenticated', u_leader, format($q$UPDATE public.department_receipts SET reimbursement_status = 'paid' WHERE id = %L$q$, r2));
  ASSERT v = '42501', 'leader marks paid: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET reimbursement_status = 'paid', reimbursed_by = %L, reimbursed_at = '2000-01-01', reimbursement_reference = 'EFT-77' WHERE id = %L$q$, u_member, r2));
  ASSERT v IS NULL, 'finance marks paid: ' || coalesce(v, '');
  ASSERT (SELECT reimbursed_by FROM public.department_receipts WHERE id = r2) = u_fin
     AND (SELECT reimbursed_at FROM public.department_receipts WHERE id = r2) > now() - interval '5 minutes', 'payout pinned';
  PERFORM t545.ok('J1 only finance marks reimbursement paid; reimbursed_by/at pinned to caller/now()');

  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipts SET reimbursement_status = 'paid' WHERE id = %L$q$, r3));
  ASSERT v = '23514', 'paid on card receipt: ' || coalesce(v, 'ok');
  PERFORM t545.ok('J2 non-reimbursement receipts cannot be marked owed/paid');

  -- ===== K. Splits =====
  INSERT INTO public.department_receipts (id, department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, status)
  VALUES ('80000000-0000-4000-8000-000000000005', d_ops, u_member, 10000, 'Makro', '2026-12-22', 'p5', 'submitted');
  rs := '80000000-0000-4000-8000-000000000005';

  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipt_splits (receipt_id, department_id, budget_line_id, amount_cents) VALUES (%L, %L, %L, 6000), (%L, %L, NULL, 4000)$q$, rs, d_ops, l_ops2, rs, d_pw));
  ASSERT v IS NULL, 'submitter splits: ' || coalesce(v, '');
  PERFORM t545.ok('K1 submitter splits own submitted receipt across departments');

  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipt_splits (receipt_id, department_id, budget_line_id, amount_cents) VALUES (%L, %L, %L, 100)$q$, rs, d_ops, l_pw1));
  ASSERT v = '23514', 'split cross line: ' || coalesce(v, 'ok');
  PERFORM t545.ok('K2 split budget_line_id must belong to the split department');

  v := t545.try('authenticated', u_pw_mem, format($q$INSERT INTO public.department_receipt_splits (receipt_id, department_id, amount_cents) VALUES (%L, %L, 100)$q$, rs, d_pw));
  ASSERT v = '42501', 'other member splits: ' || coalesce(v, 'ok');
  ASSERT t545.count_as('authenticated', u_other, format('SELECT count(*) FROM public.department_receipt_splits WHERE receipt_id = %L', rs)) = 0, 'outsider reads splits';
  ASSERT t545.count_as('authenticated', u_member, format('SELECT count(*) FROM public.department_receipt_splits WHERE receipt_id = %L', rs)) = 2, 'submitter reads splits';
  ASSERT t545.count_as('authenticated', u_pw_lead, format('SELECT count(*) FROM public.department_receipt_splits WHERE receipt_id = %L', rs)) = 1, 'split dept leader reads own split row';
  ASSERT t545.count_as('authenticated', u_leader, format('SELECT count(*) FROM public.department_receipt_splits WHERE receipt_id = %L', rs)) = 2, 'parent dept leader reads splits';
  ASSERT t545.count_as('authenticated', u_fin, format('SELECT count(*) FROM public.department_receipt_splits WHERE receipt_id = %L', rs)) = 2, 'finance reads splits';
  ASSERT t545.count_as('authenticated', u_inact, format('SELECT count(*) FROM public.department_receipt_splits WHERE receipt_id = %L', rs)) = 0, 'inactive reads splits';
  PERFORM t545.ok('K3 splits RLS: submitter, parent/split department leaders, finance read; outsiders blocked');

  -- sum check fires at COMMIT; inside this DO block constraints are deferred to the end,
  -- so check explicitly with SET CONSTRAINTS.
  BEGIN
    INSERT INTO public.department_receipt_splits (receipt_id, department_id, amount_cents) VALUES (rs, d_ops, 1);
    SET CONSTRAINTS public.department_receipt_splits_sum_check_trg IMMEDIATE;
    RAISE EXCEPTION 'sum mismatch accepted';
  EXCEPTION
    WHEN check_violation THEN NULL;
  END;
  SET CONSTRAINTS public.department_receipt_splits_sum_check_trg DEFERRED;
  DELETE FROM public.department_receipt_splits WHERE receipt_id = rs AND amount_cents = 1;
  SET CONSTRAINTS public.department_receipt_splits_sum_check_trg IMMEDIATE;
  SET CONSTRAINTS public.department_receipt_splits_sum_check_trg DEFERRED;
  PERFORM t545.ok('K4 split amounts must add up to the receipt amount');

  v := t545.try('postgres', NULL, format($q$UPDATE public.department_receipt_splits SET receipt_id = %L WHERE receipt_id = %L$q$, r3, rs));
  ASSERT v = '42501', 'reparent split: ' || coalesce(v, 'ok');
  PERFORM t545.ok('K5 splits cannot be moved to another receipt');

  -- approve rs; submitter can no longer change splits, finance can
  UPDATE public.department_receipts SET status = 'approved' WHERE id = rs;
  rc := t545.affect('authenticated', u_member, format($q$UPDATE public.department_receipt_splits SET description = 'x' WHERE receipt_id = %L$q$, rs));
  ASSERT rc = 0, 'submitter edits splits after approval: ' || rc;
  rc := t545.affect('authenticated', u_fin, format($q$UPDATE public.department_receipt_splits SET description = 'finance edit' WHERE receipt_id = %L AND amount_cents = 6000$q$, rs));
  ASSERT rc = 1, 'finance edits splits after approval: ' || rc;
  PERFORM t545.ok('K6 after approval submitter cannot change splits; finance can');

  UPDATE public.department_receipts SET status = 'synced_xero', xero_ref = 'XERO-RS', xero_synced_at = now() WHERE id = rs;
  v := t545.try('authenticated', u_fin, format($q$UPDATE public.department_receipt_splits SET description = 'late' WHERE receipt_id = %L$q$, rs));
  ASSERT v = '42501', 'finance edits synced splits: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_fin, format($q$DELETE FROM public.department_receipt_splits WHERE receipt_id = %L$q$, rs));
  ASSERT v = '42501', 'finance deletes synced splits: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_admin, format($q$UPDATE public.department_receipt_splits SET description = 'admin fix' WHERE receipt_id = %L$q$, rs));
  ASSERT v IS NULL, 'admin edits synced splits: ' || coalesce(v, '');
  PERFORM t545.ok('K7 splits locked once parent is synced_xero (non-admin); admin exempt');

  -- ===== L. Rollup math with splits =====
  -- Fresh receipts for rollup:
  --  r5 ops, line ops1, approved, 30000 (no split)
  --  r6 ops, no line, submitted, 7000 (unbudgeted, no split)
  --  r7 ops, 10000 synced, split 6000 -> ops2, 4000 -> PW unbudgeted  (parent had line ops1: must be ignored)
  --  r8 pw, rejected 99999 (ignored)
  INSERT INTO public.department_receipts (id, department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, status, budget_line_id) VALUES
    ('80000000-0000-4000-8000-000000000006', d_ops, u_member, 30000, 'Fuel', '2026-12-20', 'p6', 'approved', l_ops1),
    ('80000000-0000-4000-8000-000000000007', d_ops, u_member, 7000, 'Misc', '2026-12-20', 'p7', 'submitted', NULL),
    ('80000000-0000-4000-8000-000000000008', d_ops, u_member, 10000, 'Split', '2026-12-20', 'p8', 'submitted', l_ops1),
    ('80000000-0000-4000-8000-000000000009', d_pw, u_pw_mem, 99999, 'Rejected', '2026-12-20', 'p9', 'rejected', NULL);
  r5 := '80000000-0000-4000-8000-000000000006';
  r6 := '80000000-0000-4000-8000-000000000007';
  r7 := '80000000-0000-4000-8000-000000000008';
  INSERT INTO public.department_receipt_splits (receipt_id, department_id, budget_line_id, amount_cents) VALUES
    (r7, d_ops, l_ops2, 6000),
    (r7, d_pw, NULL, 4000);
  UPDATE public.department_receipts SET status = 'approved' WHERE id = r7;
  UPDATE public.department_receipts SET status = 'synced_xero', xero_ref = 'XERO-R7', xero_synced_at = now() WHERE id = r7;

  -- r1 is synced 30000 on ops1 (set in F1/G5), rs synced 10000 split 6000 ops2 + 4000 pw unbudgeted
  SELECT approved_cents, pending_cents, remaining_cents, receipt_count, planned_cents
    INTO rec FROM public.v_department_budget_line_actuals WHERE budget_line_id = l_ops1;
  ASSERT rec.approved_cents = 60000, 'ops1 approved ' || rec.approved_cents;   -- r1 30000 + r5 30000; r7 parent ignored
  ASSERT rec.pending_cents = 0, 'ops1 pending ' || rec.pending_cents;
  ASSERT rec.remaining_cents = 40000, 'ops1 remaining ' || rec.remaining_cents;
  ASSERT rec.receipt_count = 2, 'ops1 count ' || rec.receipt_count;
  PERFORM t545.ok('L1 line actuals: approved sums; split receipt parent budget line ignored (no double count)');

  SELECT approved_cents, pending_cents, receipt_count INTO rec FROM public.v_department_budget_line_actuals WHERE budget_line_id = l_ops2;
  ASSERT rec.approved_cents = 12000, 'ops2 approved ' || rec.approved_cents;  -- rs 6000 + r7 6000
  ASSERT rec.receipt_count = 2, 'ops2 count ' || rec.receipt_count;
  PERFORM t545.ok('L2 line actuals count budgeted splits by split budget_line_id');

  SELECT approved_cents, pending_cents, total_active_cents, receipt_count INTO rec
    FROM public.v_department_unbudgeted_receipt_actuals WHERE department_id = d_ops;
  -- ops unbudgeted: r6 7000 submitted; r3 slack 15000 submitted; r4 leader own 5000 submitted; r2 approved 25000 personal
  ASSERT rec.pending_cents = 27000, 'ops unbudgeted pending ' || rec.pending_cents;
  ASSERT rec.approved_cents = 25000, 'ops unbudgeted approved ' || rec.approved_cents;
  ASSERT rec.total_active_cents = 52000, 'ops unbudgeted total ' || rec.total_active_cents;
  PERFORM t545.ok('L3 unbudgeted actuals per department (pending/approved/total)');

  SELECT approved_cents, pending_cents, receipt_count INTO rec
    FROM public.v_department_unbudgeted_receipt_actuals WHERE department_id = d_pw;
  ASSERT rec.approved_cents = 8000, 'pw unbudgeted approved ' || rec.approved_cents; -- rs 4000 + r7 4000
  ASSERT rec.receipt_count = 2, 'pw unbudgeted count ' || rec.receipt_count;
  PERFORM t545.ok('L4 unbudgeted splits roll up to the split department; rejected receipts ignored');

  ASSERT (SELECT coalesce(sum(approved_cents + pending_cents), 0) FROM public.v_department_budget_line_actuals)
       + (SELECT coalesce(sum(total_active_cents), 0) FROM public.v_department_unbudgeted_receipt_actuals)
       = (SELECT coalesce(sum(amount_cents), 0) FROM public.department_receipts WHERE status IN ('submitted', 'approved', 'synced_xero')),
    'global zero double counting';
  PERFORM t545.ok('L5 budgeted + unbudgeted actuals equal active receipt totals (zero double counting)');

  ASSERT (SELECT reloptions::text FROM pg_class WHERE oid = 'public.v_department_budget_line_actuals'::regclass) LIKE '%security_invoker=true%', 'invoker';
  ASSERT (SELECT reloptions::text FROM pg_class WHERE oid = 'public.v_department_unbudgeted_receipt_actuals'::regclass) LIKE '%security_invoker=true%', 'invoker2';
  PERFORM t545.ok('L6 both rollup views are security_invoker');

  -- ===== M. Settings =====
  ASSERT t545.count_as('authenticated', u_member, 'SELECT count(*) FROM public.finance_receipt_settings') = 1, 'member reads settings';
  ASSERT t545.count_as('authenticated', u_inact, 'SELECT count(*) FROM public.finance_receipt_settings') = 0, 'inactive reads settings';
  ASSERT t545.affect('authenticated', u_member, 'UPDATE public.finance_receipt_settings SET auto_approve_enabled = true') = 0, 'member updates settings';
  ASSERT t545.affect('authenticated', u_fin, format($q$UPDATE public.finance_receipt_settings SET require_receipt_image_above_cents = 10000, updated_by = %L$q$, u_member)) = 1, 'finance updates settings';
  ASSERT (SELECT updated_by FROM public.finance_receipt_settings) = u_fin, 'settings updated_by pinned';
  v := t545.try('authenticated', u_fin, $q$INSERT INTO public.finance_receipt_settings (id) VALUES ('other')$q$);
  ASSERT v IS NOT NULL, 'second settings row';
  v := t545.try('postgres', NULL, $q$DELETE FROM public.finance_receipt_settings$q$);
  ASSERT v = '42501', 'settings delete: ' || coalesce(v, 'ok');
  PERFORM t545.ok('M1 settings: staff read, finance updates with updated_by pinned, singleton, no delete');

  -- ===== N. Audit log =====
  ASSERT EXISTS (SELECT 1 FROM public.department_receipt_audit_log WHERE receipt_id = r1 AND action = 'uploaded'), 'uploaded logged';
  ASSERT EXISTS (SELECT 1 FROM public.department_receipt_audit_log WHERE receipt_id = r1 AND action = 'approved' AND actor_user_id = u_leader), 'approved logged';
  ASSERT EXISTS (SELECT 1 FROM public.department_receipt_audit_log WHERE receipt_id = r1 AND action = 'synced_xero'), 'synced logged';
  ASSERT EXISTS (SELECT 1 FROM public.department_receipt_audit_log WHERE receipt_id = r1 AND action = 'recoded'), 'recoded logged';
  ASSERT EXISTS (SELECT 1 FROM public.department_receipt_audit_log WHERE receipt_id = r2 AND action = 'needs_info_requested'), 'needs_info logged';
  ASSERT EXISTS (SELECT 1 FROM public.department_receipt_audit_log WHERE receipt_id = r2 AND action = 'resubmitted' AND actor_user_id = u_member), 'resubmitted logged';
  ASSERT EXISTS (SELECT 1 FROM public.department_receipt_audit_log WHERE receipt_id = r2 AND action = 'reimbursed'), 'reimbursed logged';
  ASSERT EXISTS (SELECT 1 FROM public.department_receipt_audit_log WHERE receipt_id = r3 AND action = 'duplicate_flagged'), 'dup flag logged';
  ASSERT EXISTS (SELECT 1 FROM public.department_receipt_audit_log WHERE receipt_id = r3 AND action = 'duplicate_dismissed'), 'dup dismiss logged';
  ASSERT EXISTS (SELECT 1 FROM public.department_receipt_audit_log WHERE receipt_id = rs AND action = 'split_updated'), 'split logged';
  PERFORM t545.ok('N1 audit log records upload, recode, approval, sync, needs_info, resubmit, reimbursement, duplicates, splits');

  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipt_audit_log (receipt_id, actor_user_id, action, changes_json) VALUES (%L, %L, 'approved', '{"forged":true}')$q$, r6, u_member));
  ASSERT v = '42501', 'member forges audit approved: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_leader, format($q$INSERT INTO public.department_receipt_audit_log (receipt_id, action) VALUES (%L, 'approved')$q$, r6));
  ASSERT v = '42501', 'leader forges audit approved: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_fin, format($q$INSERT INTO public.department_receipt_audit_log (receipt_id, action) VALUES (%L, 'approved')$q$, r6));
  ASSERT v = '42501', 'finance forges audit approved: ' || coalesce(v, 'ok');
  ASSERT NOT has_table_privilege('authenticated', 'public.department_receipt_audit_log', 'INSERT'), 'authenticated audit INSERT grant';
  ASSERT NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'department_receipt_audit_log' AND cmd = 'INSERT'), 'no audit INSERT policy';
  v := t545.try('service_role', NULL, format($q$INSERT INTO public.department_receipt_audit_log (receipt_id, actor_user_id, action) VALUES (%L, %L, 'updated')$q$, r6, u_fin));
  ASSERT v IS NULL, 'service_role appends audit: ' || coalesce(v, '');
  PERFORM t545.ok('N2 audit insert: authenticated member/leader/finance cannot forge audit rows (42501); service_role can; triggers still log');

  ASSERT NOT has_table_privilege('authenticated', 'public.department_receipt_audit_log', 'UPDATE'), 'audit update grant';
  ASSERT NOT has_table_privilege('authenticated', 'public.department_receipt_audit_log', 'DELETE'), 'audit delete grant';
  v := t545.try('authenticated', u_fin, $q$UPDATE public.department_receipt_audit_log SET action = 'approved'$q$);
  ASSERT v = '42501', 'audit update denied: ' || coalesce(v, 'ok');
  v := t545.try('postgres', NULL, $q$DELETE FROM public.department_receipt_audit_log$q$);
  ASSERT v = '42501', 'audit delete blocked by trigger: ' || coalesce(v, 'ok');
  PERFORM t545.ok('N3 audit log is append-only (no UPDATE/DELETE for authenticated; trigger blocks tampering)');

  ASSERT t545.count_as('authenticated', u_member, format('SELECT count(*) FROM public.department_receipt_audit_log WHERE receipt_id = %L', r6)) > 0, 'submitter reads audit';
  ASSERT t545.count_as('authenticated', u_other, 'SELECT count(*) FROM public.department_receipt_audit_log') = 0, 'outsider reads audit';
  ASSERT t545.count_as('authenticated', u_leader, format('SELECT count(*) FROM public.department_receipt_audit_log WHERE receipt_id = %L', r6)) > 0, 'leader reads audit';
  PERFORM t545.ok('N4 audit read: submitter and department leader; unrelated users see none');

  DELETE FROM public.department_receipts WHERE id = r6;
  ASSERT NOT EXISTS (SELECT 1 FROM public.department_receipt_audit_log WHERE receipt_id = r6), 'cascade';
  PERFORM t545.ok('N5 deleting a receipt cascades its audit rows');

  -- ===== O. Storage =====
  v := t545.try('authenticated', u_member, format($q$INSERT INTO storage.objects (bucket_id, name, owner, owner_id) VALUES ('department-receipts', %L, %L, %L)$q$, d_ops || '/' || u_member || '/a.jpg', u_member, u_member));
  ASSERT v IS NULL, 'member uploads dept path: ' || coalesce(v, '');
  v := t545.try('authenticated', u_member, format($q$INSERT INTO storage.objects (bucket_id, name, owner, owner_id) VALUES ('department-receipts', %L, %L, %L)$q$, u_member || '/personal.jpg', u_member, u_member));
  ASSERT v IS NULL, 'member uploads personal path: ' || coalesce(v, '');
  v := t545.try('authenticated', u_other, format($q$INSERT INTO storage.objects (bucket_id, name, owner, owner_id) VALUES ('department-receipts', %L, %L, %L)$q$, d_ops || '/' || u_other || '/b.jpg', u_other, u_other));
  ASSERT v = '42501', 'non-member dept upload: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_member, format($q$INSERT INTO storage.objects (bucket_id, name, owner, owner_id) VALUES ('department-receipts', %L, %L, %L)$q$, d_ops || '/' || u_leader || '/c.jpg', u_member, u_member));
  ASSERT v = '42501', 'upload into other user folder: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_member, format($q$INSERT INTO storage.objects (bucket_id, name, owner, owner_id) VALUES ('department-receipts', %L, %L, %L)$q$, u_member || '/../' || u_leader || '/d.jpg', u_member, u_member));
  ASSERT v = '42501', 'traversal upload: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_inact, format($q$INSERT INTO storage.objects (bucket_id, name, owner, owner_id) VALUES ('department-receipts', %L, %L, %L)$q$, u_inact || '/e.jpg', u_inact, u_inact));
  ASSERT v = '42501', 'inactive upload: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_fin, format($q$INSERT INTO storage.objects (bucket_id, name, owner, owner_id) VALUES ('department-receipts', %L, %L, %L)$q$, d_pw || '/' || u_fin || '/f.jpg', u_fin, u_fin));
  ASSERT v IS NULL, 'finance uploads dept path: ' || coalesce(v, '');
  PERFORM t545.ok('O1 storage upload: own dept/user prefix or own uid prefix; non-members, other users'' folders, traversal, inactive denied');

  ASSERT t545.count_as('authenticated', u_member, $q$SELECT count(*) FROM storage.objects WHERE bucket_id = 'department-receipts'$q$) = 2, 'uploader reads own';
  ASSERT t545.count_as('authenticated', u_leader, format($q$SELECT count(*) FROM storage.objects WHERE bucket_id = 'department-receipts' AND name = %L$q$, d_ops || '/' || u_member || '/a.jpg')) = 1, 'dept leader reads dept upload';
  ASSERT t545.count_as('authenticated', u_pw_lead, format($q$SELECT count(*) FROM storage.objects WHERE bucket_id = 'department-receipts' AND name = %L$q$, d_ops || '/' || u_member || '/a.jpg')) = 0, 'other leader reads dept upload';
  ASSERT t545.count_as('authenticated', u_other, $q$SELECT count(*) FROM storage.objects WHERE bucket_id = 'department-receipts'$q$) = 0, 'outsider reads storage';
  ASSERT t545.count_as('authenticated', u_fin, $q$SELECT count(*) FROM storage.objects WHERE bucket_id = 'department-receipts'$q$) = 3, 'finance reads all';
  PERFORM t545.ok('O2 storage read: uploader, department leader, finance; others denied');

  ASSERT t545.affect('authenticated', u_member, format($q$DELETE FROM storage.objects WHERE name = %L$q$, u_member || '/personal.jpg')) <= 0, 'uploader deletes';
  ASSERT t545.affect('authenticated', u_leader, format($q$DELETE FROM storage.objects WHERE name = %L$q$, d_ops || '/' || u_member || '/a.jpg')) <= 0, 'leader deletes';
  ASSERT t545.affect('authenticated', u_fin, format($q$DELETE FROM storage.objects WHERE name = %L$q$, u_member || '/personal.jpg')) = 1, 'finance deletes';
  PERFORM t545.ok('O3 storage delete: finance/admin only');

  -- ===== Q. Hub Review #909 regressions: M1, S1, S2 =====
  victim := d_pw || '/' || u_fin || '/f.jpg';
  INSERT INTO storage.objects (bucket_id, name, owner, owner_id)
  VALUES ('department-receipts', victim, u_fin, u_fin::text);

  -- M1 repro step 2: Ops leader cannot see the PW/finance object.
  ASSERT t545.count_as('authenticated', u_leader, format($q$SELECT count(*) FROM storage.objects WHERE bucket_id = 'department-receipts' AND name = %L$q$, victim)) = 0, 'leader sees victim before';
  -- M1 repro step 3: Ops leader files an Ops receipt pointing at the victim path -> rejected.
  v := t545.try('authenticated', u_leader, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path) VALUES (%L, %L, 4200, 'Probe', '2026-12-22', %L)$q$, d_ops, u_leader, victim));
  ASSERT v = '42501', 'leader foreign storage_path insert: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path) VALUES (%L, %L, 4200, 'Probe', '2026-12-22', %L)$q$, d_ops, u_member, u_leader || '/x.jpg'));
  ASSERT v = '42501', 'member foreign personal path insert: ' || coalesce(v, 'ok');
  v := t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path) VALUES (%L, %L, 4200, 'Probe', '2026-12-22', %L)$q$, d_ops, u_member, d_pw || '/' || u_member || '/x.jpg'));
  ASSERT v = '42501', 'member other department prefix insert: ' || coalesce(v, 'ok');
  -- M1 repro step 4: victim stays hidden.
  ASSERT t545.count_as('authenticated', u_leader, format($q$SELECT count(*) FROM storage.objects WHERE bucket_id = 'department-receipts' AND name = %L$q$, victim)) = 0, 'leader sees victim after';
  PERFORM t545.ok('Q1 M1: leader/member cannot point storage_path at another user''s or department''s file; victim object stays hidden');

  -- Traversal rejected for every writer, including service role and finance.
  FOREACH v IN ARRAY ARRAY[u_member || '/../' || u_fin || '/f.jpg', '/' || u_member || '/a.jpg', u_member || '//a.jpg', u_member || '/a\b.jpg'] LOOP
    ASSERT t545.try('authenticated', u_member, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path) VALUES (%L, %L, 4200, 'Probe', '2026-12-22', %L)$q$, d_ops, u_member, v)) = '23514', 'member traversal ' || v;
    ASSERT t545.try('postgres', NULL, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path) VALUES (%L, %L, 4200, 'Probe', '2026-12-22', %L)$q$, d_ops, u_member, v)) = '23514', 'server traversal ' || v;
  END LOOP;
  PERFORM t545.ok('Q2 M1: path traversal (.., leading /, //, backslash) rejected for clients and server');

  -- Even if the server inserted a mismatched path, the read rule does not grant access.
  INSERT INTO public.department_receipts (id, department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path)
  VALUES ('80000000-0000-4000-8000-000000000010', d_ops, u_leader, 4200, 'Server mismatch', '2026-12-22', victim);
  ASSERT t545.count_as('authenticated', u_leader, format($q$SELECT count(*) FROM storage.objects WHERE bucket_id = 'department-receipts' AND name = %L$q$, victim)) = 0, 'leader reads victim via server-inserted mismatched row';
  ASSERT NOT public.dept_receipt_storage_path_owned(victim, d_ops, u_leader, 'hub'), 'owned hub mismatch';
  DELETE FROM public.department_receipts WHERE id = '80000000-0000-4000-8000-000000000010';
  PERFORM t545.ok('Q3 M1: server-inserted receipt with mismatched storage_path grants no storage read');

  -- Legit personal-path upload stays readable by the department leader through the receipt.
  INSERT INTO storage.objects (bucket_id, name, owner, owner_id)
  VALUES ('department-receipts', u_member || '/personal2.jpg', u_member, u_member::text);
  INSERT INTO public.department_receipts (id, department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path)
  VALUES ('80000000-0000-4000-8000-000000000011', d_ops, u_member, 4200, 'Personal', '2026-12-22', u_member || '/personal2.jpg');
  ASSERT t545.count_as('authenticated', u_leader, format($q$SELECT count(*) FROM storage.objects WHERE bucket_id = 'department-receipts' AND name = %L$q$, u_member || '/personal2.jpg')) = 1, 'leader reads member personal upload via receipt';
  ASSERT t545.count_as('authenticated', u_pw_lead, format($q$SELECT count(*) FROM storage.objects WHERE bucket_id = 'department-receipts' AND name = %L$q$, u_member || '/personal2.jpg')) = 0, 'other leader reads personal upload';
  PERFORM t545.ok('Q4 M1: department leader still reads the submitter''s own personal-path upload; other leaders do not');

  -- Submitter cannot re-point storage_path while needs_info.
  UPDATE public.department_receipts SET status = 'needs_info' WHERE id = '80000000-0000-4000-8000-000000000011';
  v := t545.try('authenticated', u_member, format($q$UPDATE public.department_receipts SET storage_path = %L WHERE id = '80000000-0000-4000-8000-000000000011'$q$, victim));
  ASSERT v = '42501', 'needs_info repoint: ' || coalesce(v, 'ok');
  ASSERT (SELECT storage_path FROM public.department_receipts WHERE id = '80000000-0000-4000-8000-000000000011') = u_member || '/personal2.jpg', 'path unchanged';
  PERFORM t545.ok('Q5 M1: submitter cannot re-point storage_path to a foreign file while needs_info');

  -- Slack prefixes.
  v := t545.try('postgres', NULL, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, source_channel, slack_channel_id, slack_message_ts, slack_file_id) VALUES (%L, %L, 100, 'S', '2026-12-22', %L, 'slack', 'C08EPVA4T0A', '1766500000.000900', 'F900')$q$, d_ops, u_member, victim));
  ASSERT v = '23514', 'slack foreign path: ' || coalesce(v, 'ok');
  v := t545.try('postgres', NULL, format($q$INSERT INTO public.department_receipts (id, department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, source_channel, slack_channel_id, slack_message_ts) VALUES ('80000000-0000-4000-8000-000000000012', %L, %L, 100, 'S', '2026-12-22', %L, 'slack', 'C08EPVA4T0A', '1766500000.000901')$q$, d_ops, u_member, 'slack/' || d_ops || '/F901.jpg'));
  ASSERT v IS NULL, 'slack prefix insert: ' || coalesce(v, '');
  INSERT INTO storage.objects (bucket_id, name, owner, owner_id)
  VALUES ('department-receipts', 'slack/' || d_ops || '/F901.jpg', NULL, NULL);
  ASSERT t545.count_as('authenticated', u_leader, format($q$SELECT count(*) FROM storage.objects WHERE bucket_id = 'department-receipts' AND name = %L$q$, 'slack/' || d_ops || '/F901.jpg')) = 1, 'leader reads slack upload';
  ASSERT t545.count_as('authenticated', u_pw_lead, format($q$SELECT count(*) FROM storage.objects WHERE bucket_id = 'department-receipts' AND name = %L$q$, 'slack/' || d_ops || '/F901.jpg')) = 0, 'other leader reads slack upload';
  PERFORM t545.ok('Q6 M1: Slack storage_path must be under <department_id>/ or slack/<department_id>/; Ops leader reads slack/<ops>/ file');

  -- S2
  v := t545.try('postgres', NULL, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, source_channel, slack_channel_id, slack_message_ts) VALUES (%L, %L, 100, 'S', '2026-12-22', %L, 'slack', 'C08EPVA4T0A', '1766500000.000901')$q$, d_ops, u_member, 'slack/' || d_ops || '/F901b.jpg'));
  ASSERT v = '23505', 'slack dup with NULL file id: ' || coalesce(v, 'ok');
  v := t545.try('postgres', NULL, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, source_channel, slack_channel_id, slack_message_ts, slack_file_id) VALUES (%L, %L, 100, 'S', '2026-12-22', %L, 'slack', 'C08EPVA4T0A', '1766500000.000901', 'F902')$q$, d_ops, u_member, 'slack/' || d_ops || '/F902.jpg'));
  ASSERT v IS NULL, 'slack same message different file: ' || coalesce(v, '');
  v := t545.try('postgres', NULL, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, source_channel) VALUES (%L, %L, 100, 'S', '2026-12-22', %L, 'slack')$q$, d_ops, u_member, 'slack/' || d_ops || '/noid.jpg'));
  ASSERT v = '23514', 'slack without ids: ' || coalesce(v, 'ok');
  v := t545.try('postgres', NULL, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path, source_channel, slack_channel_id) VALUES (%L, %L, 100, 'S', '2026-12-22', %L, 'slack', 'C08EPVA4T0A')$q$, d_ops, u_member, 'slack/' || d_ops || '/noids2.jpg'));
  ASSERT v = '23514', 'slack without ts: ' || coalesce(v, 'ok');
  ASSERT (SELECT indexdef FROM pg_indexes WHERE indexname = 'department_receipts_slack_dedup_uidx') LIKE '%COALESCE(slack_file_id%', 'dedup index v2';
  PERFORM t545.ok('Q7 S2: duplicate Slack message with NULL slack_file_id rejected; Slack row without channel/ts rejected; different files of one message allowed');

  -- ===== P. Inactive users =====
  ASSERT t545.count_as('authenticated', u_inact, 'SELECT count(*) FROM public.department_receipts') = 0, 'inactive receipts';
  ASSERT t545.count_as('authenticated', u_inact, 'SELECT count(*) FROM public.finance_receipt_settings') = 0, 'inactive settings';
  v := t545.try('authenticated', u_inact, format($q$INSERT INTO public.department_receipts (department_id, submitted_by, amount_cents, merchant, receipt_date, storage_path) VALUES (%L, %L, 100, 'X', '2026-12-22', %L)$q$, d_ops, u_inact, d_ops || '/' || u_inact || '/p.jpg'));
  ASSERT v = '42501', 'inactive insert: ' || coalesce(v, 'ok');
  PERFORM t545.ok('P1 inactive users cannot read or submit');
END
$tests$;

SELECT phase, count(*) AS checks FROM t545.results GROUP BY phase ORDER BY phase;


DO $end$
DECLARE a int; b int; BEGIN
  SELECT count(*) INTO a FROM t545.results WHERE phase='p1';
  SELECT count(*) INTO b FROM t545.results WHERE phase='p2';
  IF a <> b THEN RAISE EXCEPTION 'phase counts differ % vs %', a, b; END IF;
  RAISE NOTICE 'ALL % CHECKS PASSED (phase 1: %, phase 2 after rollback + re-apply: %); rollback symmetry verified', a + b + 1, a, b;
END
$end$;
