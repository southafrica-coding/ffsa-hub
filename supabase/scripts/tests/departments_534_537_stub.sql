-- PG 17 parent-schema stub for supabase/scripts/tests/departments_534_537.sql
-- (migrations 534-537). LOCAL TEST USE ONLY - never apply to any Supabase project.
--
-- Creates the Supabase roles (anon, authenticated, service_role), auth.uid(),
-- the parent tables 534-537 reference, the helper functions their RLS and
-- triggers call (modelled on the production definitions), and the fixture
-- users/departments the suite expects. Apply to a fresh, empty PG 17 database.
-- Reproduction: see the header of departments_534_537.sql.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END;
$$;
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

-- Seed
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
INSERT INTO public.department_budget_links (id, staff_ministry_id) VALUES ('50000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001');
-- Second link owned by Prayer & Worship, for the S4 cross-department budget-link check.
INSERT INTO public.department_budget_links (id, staff_ministry_id) VALUES ('50000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000002');
INSERT INTO public.l10_teams (id, department_id, slug, name) VALUES ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'ops-l10', 'Ops L10');
INSERT INTO public.l10_team_members (team_id, profile_id, role) VALUES
  ('20000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000009', 'member'),
  ('20000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', 'leader');
INSERT INTO public.l10_meetings (id, team_id, department_id) VALUES ('30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001');
INSERT INTO public.rocks (id, staff_ministry_id, team_id, quarter, title) VALUES
  ('40000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', NULL, '2027-Q1', 'Ops Ministry Rock'),
  ('40000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '2027-Q1', 'Ops L10 Team Rock');
