-- ============================================================
-- lms_wave_a_540_541.sql
-- Self-contained LOCAL PG 17 verification for
--   supabase/migrations/540_lms_training_department_service.sql
--   supabase/migrations/541_lms_gradebook_and_grading_queue_views.sql
-- ============================================================
-- LOCAL ONLY. Never run against prod or preview (preview shares the prod DB).
--
-- 100% self-contained: creates the Supabase-style roles, auth.uid(), and a
-- minimal stub of the parent tables and of the 305 / 310 LMS schema
-- (columns, helpers, grants and policies copied from prod
-- thodakhvkcodfystnkxa on 23 Dec 2026), seeds synthetic fixtures, then
-- drives every phase itself with \ir:
--   stub -> seed -> baseline snapshot
--        -> apply 540, 541 (pass 1) -> assertions
--        -> re-apply 540, 541 (pass 2, idempotency) -> assertions
--        -> rollback 541, rollback 540 -> rollback assertions
--        -> re-apply 540, 541 (pass 3) -> assertions
--
-- One command, from the repo root, on a fresh empty database:
--   psql -X -d <fresh_db> -v ON_ERROR_STOP=1 -f supabase/scripts/tests/lms_wave_a_540_541.sql
--
-- Every check prints "PASS <name>" or raises. The last line reports the count.
-- ============================================================

\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned

-- ------------------------------------------------------------
-- 0. Roles, auth stub, parent tables (only what is missing)
-- ------------------------------------------------------------
DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END
$roles$;

CREATE SCHEMA IF NOT EXISTS auth;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;

CREATE SCHEMA IF NOT EXISTS t;
GRANT USAGE ON SCHEMA t TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA t GRANT EXECUTE ON FUNCTIONS TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA t GRANT SELECT, INSERT ON TABLES TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA t GRANT USAGE ON SEQUENCES TO anon, authenticated;
CREATE TABLE IF NOT EXISTS t.results (n serial PRIMARY KEY, phase text NOT NULL, name text NOT NULL, ok boolean NOT NULL);
CREATE TABLE IF NOT EXISTS t.snap (k text PRIMARY KEY, v text);

CREATE OR REPLACE FUNCTION t.ok(p_phase text, p_name text, p_cond boolean) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO t.results (phase, name, ok) VALUES (p_phase, p_name, coalesce(p_cond, false));
  IF NOT coalesce(p_cond, false) THEN
    RAISE EXCEPTION 'FAIL [%] %', p_phase, p_name;
  END IF;
  RAISE NOTICE 'PASS [%] %', p_phase, p_name;
END $$;

-- Become a signed-in user (or anon when p_user is null).
CREATE OR REPLACE FUNCTION t.login(p_user uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  RESET ROLE;
  IF p_user IS NULL THEN
    PERFORM set_config('request.jwt.claim.sub', '', false);
    SET ROLE anon;
  ELSE
    PERFORM set_config('request.jwt.claim.sub', p_user::text, false);
    SET ROLE authenticated;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION t.logout() RETURNS void LANGUAGE sql AS $$ RESET ROLE; SELECT set_config('request.jwt.claim.sub', '', false); $$;

-- Count rows; returns -1 when the statement is refused (permission denied).
CREATE OR REPLACE FUNCTION t.cnt(p_sql text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE v bigint;
BEGIN
  EXECUTE 'SELECT count(*) FROM (' || p_sql || ') q' INTO v;
  RETURN v;
EXCEPTION WHEN insufficient_privilege THEN RETURN -1;
END $$;

-- Run DML; returns affected row count, or -1 when refused by privilege or RLS.
CREATE OR REPLACE FUNCTION t.dml(p_sql text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE v bigint;
BEGIN
  EXECUTE p_sql;
  GET DIAGNOSTICS v = ROW_COUNT;
  RETURN v;
EXCEPTION WHEN insufficient_privilege THEN RETURN -1;
END $$;

CREATE TABLE IF NOT EXISTS public.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  is_active boolean DEFAULT true,
  first_name text,
  last_name text,
  preferred_name text
);

CREATE TABLE IF NOT EXISTS public.programs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  code text UNIQUE NOT NULL,
  status text NOT NULL DEFAULT 'active'
);

CREATE TABLE IF NOT EXISTS public.enrollments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  program_id uuid NOT NULL REFERENCES public.programs(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'waiting_for_arrival'
    CHECK (status IN ('waiting_for_arrival', 'arrived', 'dismissed', 'decided_to_leave', 'graduated', 'did_not_graduate')),
  removed_at timestamptz,
  UNIQUE (user_id, program_id)
);

CREATE TABLE IF NOT EXISTS public.program_staff (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  program_id uuid NOT NULL REFERENCES public.programs(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text UNIQUE NOT NULL
);
CREATE TABLE IF NOT EXISTS public.permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  module text NOT NULL,
  key text UNIQUE NOT NULL,
  display_name text NOT NULL,
  sort_order int NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS public.role_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role_id uuid NOT NULL REFERENCES public.roles(id) ON DELETE CASCADE,
  permission_id uuid NOT NULL REFERENCES public.permissions(id) ON DELETE CASCADE
);
-- scope_type CHECKs as on prod today (before 539).
CREATE TABLE IF NOT EXISTS public.user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  role_id uuid NOT NULL REFERENCES public.roles(id) ON DELETE CASCADE,
  scope_type text CHECK (scope_type IS NULL OR scope_type = ANY (ARRAY['program'::text, 'team'::text, 'event'::text])),
  scope_id uuid,
  UNIQUE (user_id, role_id, scope_type, scope_id)
);
CREATE TABLE IF NOT EXISTS public.user_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  permission_id uuid NOT NULL REFERENCES public.permissions(id) ON DELETE CASCADE,
  scope_type text CHECK (scope_type IS NULL OR scope_type = ANY (ARRAY['program'::text, 'team'::text, 'event'::text])),
  scope_id uuid,
  UNIQUE (user_id, permission_id, scope_type, scope_id)
);

CREATE TABLE IF NOT EXISTS public.staff_ministries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text UNIQUE NOT NULL,
  is_active boolean NOT NULL DEFAULT true
);
CREATE TABLE IF NOT EXISTS public.staff_ministry_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_ministry_id uuid NOT NULL REFERENCES public.staff_ministries(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  member_role text NOT NULL DEFAULT 'member' CHECK (member_role IN ('member', 'leader')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('pending', 'active')),
  UNIQUE (staff_ministry_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.services (
  service_key text PRIMARY KEY,
  label text NOT NULL,
  admin_href text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.service_owners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_key text NOT NULL REFERENCES public.services(service_key) ON DELETE CASCADE,
  staff_ministry_id uuid REFERENCES public.staff_ministries(id) ON DELETE CASCADE,
  capability text NOT NULL CHECK (capability IN ('manage', 'use', 'moderate', 'own')),
  member_role text CHECK (member_role IS NULL OR member_role IN ('member', 'leader')),
  any_point_leader boolean NOT NULL DEFAULT false,
  open_to_all boolean NOT NULL DEFAULT false,
  admin_href text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT service_owners_scope_ck CHECK (
    (staff_ministry_id IS NOT NULL AND NOT any_point_leader AND NOT open_to_all)
    OR (staff_ministry_id IS NULL AND any_point_leader AND NOT open_to_all)
    OR (staff_ministry_id IS NULL AND NOT any_point_leader AND open_to_all)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS service_owners_ministry_capability_key
  ON public.service_owners (service_key, staff_ministry_id, capability)
  WHERE staff_ministry_id IS NOT NULL;

-- Existing access helpers (prod definitions).
CREATE OR REPLACE FUNCTION public.has_any_role(role_names text[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles ur JOIN public.roles r ON r.id = ur.role_id
     WHERE ur.user_id = auth.uid() AND r.name = ANY (role_names));
$$;
CREATE OR REPLACE FUNCTION public.is_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.has_any_role(ARRAY['super_admin', 'admin']);
$$;
CREATE OR REPLACE FUNCTION public.has_permission(required_permission text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.is_active IS NOT FALSE)
  AND (
    EXISTS (SELECT 1 FROM public.user_permissions up JOIN public.permissions p ON p.id = up.permission_id
             WHERE up.user_id = auth.uid() AND p.key = required_permission)
    OR EXISTS (SELECT 1 FROM public.user_roles ur
                 JOIN public.role_permissions rp ON rp.role_id = ur.role_id
                 JOIN public.permissions p ON p.id = rp.permission_id
                WHERE ur.user_id = auth.uid() AND p.key = required_permission)
  );
$$;
CREATE OR REPLACE FUNCTION public.has_permission_for(required_permission text, target_program_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.is_active IS NOT FALSE)
  AND (
    EXISTS (SELECT 1 FROM public.user_permissions up JOIN public.permissions p ON p.id = up.permission_id
             WHERE up.user_id = auth.uid() AND p.key = required_permission
               AND (up.scope_type IS NULL OR (up.scope_type = 'program' AND up.scope_id = target_program_id)))
    OR EXISTS (SELECT 1 FROM public.user_roles ur
                 JOIN public.role_permissions rp ON rp.role_id = ur.role_id
                 JOIN public.permissions p ON p.id = rp.permission_id
                WHERE ur.user_id = auth.uid() AND p.key = required_permission
                  AND (ur.scope_type IS NULL OR (ur.scope_type = 'program' AND ur.scope_id = target_program_id)))
  );
$$;
CREATE OR REPLACE FUNCTION public.is_program_leader(target_program_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT false $$;
CREATE OR REPLACE FUNCTION public.has_schools_access(target_program_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.is_admin()
      OR public.has_permission_for('schools.manage', target_program_id)
      OR public.is_program_leader(target_program_id);
$$;
CREATE OR REPLACE FUNCTION public.is_program_staff(target_program_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM public.program_staff WHERE program_id = target_program_id AND user_id = auth.uid());
$$;
CREATE OR REPLACE FUNCTION public.handle_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;

-- ------------------------------------------------------------
-- 1. LMS schema from 305 / 310 (tables, helpers, grants, policies)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.lms_courses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  program_id uuid NOT NULL REFERENCES public.programs(id) ON DELETE CASCADE,
  title text NOT NULL,
  description text,
  sort_order int NOT NULL DEFAULT 0,
  published boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.lms_modules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id uuid NOT NULL REFERENCES public.lms_courses(id) ON DELETE CASCADE,
  title text NOT NULL,
  sort_order int NOT NULL DEFAULT 0,
  published boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.lms_lessons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  module_id uuid NOT NULL REFERENCES public.lms_modules(id) ON DELETE CASCADE,
  title text NOT NULL,
  content_type text NOT NULL CHECK (content_type IN ('rich_text', 'link')),
  body text,
  link_url text,
  sort_order int NOT NULL DEFAULT 0,
  published boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.lms_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id uuid NOT NULL REFERENCES public.lms_courses(id) ON DELETE CASCADE,
  lesson_id uuid REFERENCES public.lms_lessons(id) ON DELETE SET NULL,
  title text NOT NULL CHECK (length(btrim(title)) > 0),
  instructions text,
  due_at timestamptz,
  allow_late boolean NOT NULL DEFAULT true,
  submission_types text[] NOT NULL DEFAULT ARRAY['text']::text[],
  max_points numeric NOT NULL CHECK (max_points > 0),
  published boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.lms_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assignment_id uuid NOT NULL REFERENCES public.lms_assignments(id) ON DELETE CASCADE,
  enrollment_id uuid NOT NULL REFERENCES public.enrollments(id) ON DELETE RESTRICT,
  attempt_no int NOT NULL,
  body_text text,
  link_url text,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted')),
  submitted_at timestamptz,
  is_late boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lms_submissions_attempt_unique UNIQUE (assignment_id, enrollment_id, attempt_no),
  CONSTRAINT lms_submissions_submitted_at_check CHECK (
    (status = 'draft' AND submitted_at IS NULL) OR (status = 'submitted' AND submitted_at IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS public.lms_submission_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL REFERENCES public.lms_submissions(id) ON DELETE CASCADE,
  storage_path text NOT NULL UNIQUE,
  file_name text NOT NULL,
  mime text NOT NULL,
  size_bytes bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.lms_grades (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL UNIQUE REFERENCES public.lms_submissions(id) ON DELETE RESTRICT,
  points numeric NOT NULL,
  feedback text,
  graded_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  graded_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz,
  released_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 305 / 310 helpers
CREATE OR REPLACE FUNCTION public.lms_can_edit(target_program_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.has_schools_access(target_program_id)
      OR public.has_permission_for('schools.approve_applications', target_program_id)
      OR public.has_permission_for('schools.manage_enrollments', target_program_id)
      OR EXISTS (
        SELECT 1 FROM public.user_roles ur JOIN public.roles r ON r.id = ur.role_id
         WHERE ur.user_id = auth.uid() AND r.name = 'program_leader'
           AND (ur.scope_type IS NULL OR (ur.scope_type = 'program' AND ur.scope_id = target_program_id)));
$$;
CREATE OR REPLACE FUNCTION public.lms_is_enrolled(target_program_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.enrollments e
     WHERE e.program_id = target_program_id AND e.user_id = auth.uid()
       AND e.removed_at IS NULL AND e.status NOT IN ('dismissed', 'decided_to_leave'));
$$;
CREATE OR REPLACE FUNCTION public.lms_can_read_published(target_program_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.is_program_staff(target_program_id) OR public.lms_is_enrolled(target_program_id);
$$;
CREATE OR REPLACE FUNCTION public.lms_course_editable(target_course_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.lms_courses c WHERE c.id = target_course_id AND public.lms_can_edit(c.program_id));
$$;
CREATE OR REPLACE FUNCTION public.lms_course_published_readable(target_course_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.lms_courses c
     WHERE c.id = target_course_id AND c.published AND public.lms_can_read_published(c.program_id));
$$;
CREATE OR REPLACE FUNCTION public.lms_module_editable(target_module_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.lms_modules m JOIN public.lms_courses c ON c.id = m.course_id
     WHERE m.id = target_module_id AND public.lms_can_edit(c.program_id));
$$;
CREATE OR REPLACE FUNCTION public.lms_module_published_readable(target_module_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.lms_modules m JOIN public.lms_courses c ON c.id = m.course_id
     WHERE m.id = target_module_id AND m.published AND c.published AND public.lms_can_read_published(c.program_id));
$$;
CREATE OR REPLACE FUNCTION public.lms_can_grade(target_program_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.lms_can_edit(target_program_id) OR public.is_program_staff(target_program_id);
$$;
CREATE OR REPLACE FUNCTION public.lms_assignment_program(target_assignment_id uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT c.program_id FROM public.lms_assignments a JOIN public.lms_courses c ON c.id = a.course_id
   WHERE a.id = target_assignment_id;
$$;
CREATE OR REPLACE FUNCTION public.lms_enrollment_is_mine(target_enrollment_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.enrollments e WHERE e.id = target_enrollment_id AND e.user_id = auth.uid());
$$;
CREATE OR REPLACE FUNCTION public.lms_submission_is_mine(target_submission_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.lms_submissions s JOIN public.enrollments e ON e.id = s.enrollment_id
     WHERE s.id = target_submission_id AND e.user_id = auth.uid());
$$;
CREATE OR REPLACE FUNCTION public.lms_submission_gradeable(target_submission_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.lms_submissions s
     WHERE s.id = target_submission_id AND s.status = 'submitted'
       AND public.lms_can_grade(public.lms_assignment_program(s.assignment_id)));
$$;

DO $g$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'lms_can_edit(uuid)', 'lms_is_enrolled(uuid)', 'lms_can_read_published(uuid)', 'lms_course_editable(uuid)',
    'lms_course_published_readable(uuid)', 'lms_module_editable(uuid)', 'lms_module_published_readable(uuid)',
    'lms_can_grade(uuid)', 'lms_assignment_program(uuid)', 'lms_enrollment_is_mine(uuid)',
    'lms_submission_is_mine(uuid)', 'lms_submission_gradeable(uuid)']
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f);
  END LOOP;
END
$g$;

CREATE OR REPLACE VIEW public.lms_current_submissions WITH (security_invoker = true) AS
SELECT DISTINCT ON (s.assignment_id, s.enrollment_id) s.*
  FROM public.lms_submissions s
 WHERE s.status = 'submitted'
 ORDER BY s.assignment_id, s.enrollment_id, s.attempt_no DESC;

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT SELECT ON public.users, public.programs, public.enrollments, public.program_staff,
  public.roles, public.permissions, public.role_permissions, public.user_roles, public.user_permissions,
  public.staff_ministries, public.staff_ministry_members, public.services, public.service_owners
  TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.lms_courses, public.lms_modules, public.lms_lessons,
  public.lms_assignments, public.lms_submissions, public.lms_grades TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.lms_submission_files TO authenticated;
GRANT SELECT ON public.lms_current_submissions TO authenticated;
GRANT ALL ON public.lms_courses, public.lms_modules, public.lms_lessons, public.lms_assignments,
  public.lms_submissions, public.lms_submission_files, public.lms_grades TO service_role;

ALTER TABLE public.enrollments ENABLE ROW LEVEL SECURITY;
-- Prod: a student reads only their own enrolment; schools managers read all.
DROP POLICY IF EXISTS "Users can read own enrollments" ON public.enrollments;
CREATE POLICY "Users can read own enrollments" ON public.enrollments FOR SELECT USING (user_id = auth.uid());
DROP POLICY IF EXISTS "Schools managers can read all enrollments" ON public.enrollments;
CREATE POLICY "Schools managers can read all enrollments" ON public.enrollments FOR SELECT
  USING (public.has_schools_access(program_id));

ALTER TABLE public.lms_courses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lms_modules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lms_lessons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lms_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lms_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lms_submission_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lms_grades ENABLE ROW LEVEL SECURITY;

-- 305 / 310 policies, verbatim (same text the 540 rollback restores)
-- Courses
DROP POLICY IF EXISTS "LMS courses: editors read all, others read published" ON public.lms_courses;
CREATE POLICY "LMS courses: editors read all, others read published"
  ON public.lms_courses FOR SELECT TO authenticated
  USING (
    public.lms_can_edit(program_id)
    OR (published AND public.lms_can_read_published(program_id))
  );

DROP POLICY IF EXISTS "LMS courses: editors insert" ON public.lms_courses;
CREATE POLICY "LMS courses: editors insert"
  ON public.lms_courses FOR INSERT TO authenticated
  WITH CHECK (public.lms_can_edit(program_id));

DROP POLICY IF EXISTS "LMS courses: editors update" ON public.lms_courses;
CREATE POLICY "LMS courses: editors update"
  ON public.lms_courses FOR UPDATE TO authenticated
  USING (public.lms_can_edit(program_id))
  WITH CHECK (public.lms_can_edit(program_id));

DROP POLICY IF EXISTS "LMS courses: editors delete" ON public.lms_courses;
CREATE POLICY "LMS courses: editors delete"
  ON public.lms_courses FOR DELETE TO authenticated
  USING (public.lms_can_edit(program_id));

-- Modules
DROP POLICY IF EXISTS "LMS modules: editors read all, others read published" ON public.lms_modules;
CREATE POLICY "LMS modules: editors read all, others read published"
  ON public.lms_modules FOR SELECT TO authenticated
  USING (
    public.lms_course_editable(course_id)
    OR (published AND public.lms_course_published_readable(course_id))
  );

DROP POLICY IF EXISTS "LMS modules: editors insert" ON public.lms_modules;
CREATE POLICY "LMS modules: editors insert"
  ON public.lms_modules FOR INSERT TO authenticated
  WITH CHECK (public.lms_course_editable(course_id));

DROP POLICY IF EXISTS "LMS modules: editors update" ON public.lms_modules;
CREATE POLICY "LMS modules: editors update"
  ON public.lms_modules FOR UPDATE TO authenticated
  USING (public.lms_course_editable(course_id))
  WITH CHECK (public.lms_course_editable(course_id));

DROP POLICY IF EXISTS "LMS modules: editors delete" ON public.lms_modules;
CREATE POLICY "LMS modules: editors delete"
  ON public.lms_modules FOR DELETE TO authenticated
  USING (public.lms_course_editable(course_id));

-- Lessons
DROP POLICY IF EXISTS "LMS lessons: editors read all, others read published" ON public.lms_lessons;
CREATE POLICY "LMS lessons: editors read all, others read published"
  ON public.lms_lessons FOR SELECT TO authenticated
  USING (
    public.lms_module_editable(module_id)
    OR (published AND public.lms_module_published_readable(module_id))
  );

DROP POLICY IF EXISTS "LMS lessons: editors insert" ON public.lms_lessons;
CREATE POLICY "LMS lessons: editors insert"
  ON public.lms_lessons FOR INSERT TO authenticated
  WITH CHECK (public.lms_module_editable(module_id));

DROP POLICY IF EXISTS "LMS lessons: editors update" ON public.lms_lessons;
CREATE POLICY "LMS lessons: editors update"
  ON public.lms_lessons FOR UPDATE TO authenticated
  USING (public.lms_module_editable(module_id))
  WITH CHECK (public.lms_module_editable(module_id));

DROP POLICY IF EXISTS "LMS lessons: editors delete" ON public.lms_lessons;
CREATE POLICY "LMS lessons: editors delete"
  ON public.lms_lessons FOR DELETE TO authenticated
  USING (public.lms_module_editable(module_id));

-- Assignments
DROP POLICY IF EXISTS "LMS assignments: editors all, staff and students published" ON public.lms_assignments;
CREATE POLICY "LMS assignments: editors all, staff and students published"
  ON public.lms_assignments FOR SELECT TO authenticated
  USING (
    public.lms_course_editable(course_id)
    OR (published AND public.lms_course_published_readable(course_id))
  );

DROP POLICY IF EXISTS "LMS assignments: editors insert" ON public.lms_assignments;
CREATE POLICY "LMS assignments: editors insert"
  ON public.lms_assignments FOR INSERT TO authenticated
  WITH CHECK (public.lms_course_editable(course_id));

DROP POLICY IF EXISTS "LMS assignments: editors update" ON public.lms_assignments;
CREATE POLICY "LMS assignments: editors update"
  ON public.lms_assignments FOR UPDATE TO authenticated
  USING (public.lms_course_editable(course_id))
  WITH CHECK (public.lms_course_editable(course_id));

DROP POLICY IF EXISTS "LMS assignments: editors delete" ON public.lms_assignments;
CREATE POLICY "LMS assignments: editors delete"
  ON public.lms_assignments FOR DELETE TO authenticated
  USING (public.lms_course_editable(course_id));

-- Submissions
DROP POLICY IF EXISTS "LMS submissions: graders read submitted, students read own" ON public.lms_submissions;
CREATE POLICY "LMS submissions: graders read submitted, students read own"
  ON public.lms_submissions FOR SELECT TO authenticated
  USING (
    (status = 'submitted' AND public.lms_can_grade(public.lms_assignment_program(assignment_id)))
    OR public.lms_enrollment_is_mine(enrollment_id)
  );

-- Submission files
DROP POLICY IF EXISTS "LMS submission files: graders and owner read" ON public.lms_submission_files;
CREATE POLICY "LMS submission files: graders and owner read"
  ON public.lms_submission_files FOR SELECT TO authenticated
  USING (
    public.lms_submission_gradeable(submission_id)
    OR public.lms_submission_is_mine(submission_id)
  );

-- Grades
DROP POLICY IF EXISTS "LMS grades: graders read, students read released own" ON public.lms_grades;
CREATE POLICY "LMS grades: graders read, students read released own"
  ON public.lms_grades FOR SELECT TO authenticated
  USING (
    public.lms_submission_gradeable(submission_id)
    OR (released_at IS NOT NULL AND public.lms_submission_is_mine(submission_id))
  );

DROP POLICY IF EXISTS "LMS grades: graders insert" ON public.lms_grades;
CREATE POLICY "LMS grades: graders insert"
  ON public.lms_grades FOR INSERT TO authenticated
  WITH CHECK (
    public.lms_submission_gradeable(submission_id)
    AND NOT public.lms_submission_is_mine(submission_id)
  );

DROP POLICY IF EXISTS "LMS grades: graders update" ON public.lms_grades;
CREATE POLICY "LMS grades: graders update"
  ON public.lms_grades FOR UPDATE TO authenticated
  USING (
    public.lms_submission_gradeable(submission_id)
    AND NOT public.lms_submission_is_mine(submission_id)
  )
  WITH CHECK (
    public.lms_submission_gradeable(submission_id)
    AND NOT public.lms_submission_is_mine(submission_id)
  );

DROP POLICY IF EXISTS "LMS grades: editors delete" ON public.lms_grades;
CREATE POLICY "LMS grades: editors delete"
  ON public.lms_grades FOR DELETE TO authenticated
  USING (
    NOT public.lms_submission_is_mine(submission_id)
    AND EXISTS (
      SELECT 1 FROM public.lms_submissions s
       WHERE s.id = submission_id
         AND public.lms_can_edit(public.lms_assignment_program(s.assignment_id))
    )
  );


-- ------------------------------------------------------------
-- 2. Seed. Synthetic ids only.
--   Schools: A = ...a1, B = ...b1
--   Users:  01 admin          02 schools manager     03 program staff A
--           04 student A1     05 student A2          06 student B1
--           07 Training member 08 Training pending   09 Media staff (plain)
--           10 cross-dept role scoped to Training    11 lms.view unscoped
--           12 lms.manage unscoped                   13 deactivated Training member
--           14 role scoped to Media                  15 program_leader of A
-- ------------------------------------------------------------
INSERT INTO public.users (id, is_active, first_name, last_name) VALUES
  ('10000000-0000-4000-8000-000000000001', true,  'Ada',   'Admin'),
  ('10000000-0000-4000-8000-000000000002', true,  'Sam',   'Manager'),
  ('10000000-0000-4000-8000-000000000003', true,  'Pat',   'StaffA'),
  ('10000000-0000-4000-8000-000000000004', true,  'Sipho', 'Alpha'),
  ('10000000-0000-4000-8000-000000000005', true,  'Thandi','Bravo'),
  ('10000000-0000-4000-8000-000000000006', true,  'Lerato','Charlie'),
  ('10000000-0000-4000-8000-000000000007', true,  'Tina',  'Training'),
  ('10000000-0000-4000-8000-000000000008', true,  'Penny', 'Pending'),
  ('10000000-0000-4000-8000-000000000009', true,  'Mike',  'Media'),
  ('10000000-0000-4000-8000-000000000010', true,  'Cross', 'Dept'),
  ('10000000-0000-4000-8000-000000000011', true,  'Vera',  'Viewer'),
  ('10000000-0000-4000-8000-000000000012', true,  'Manny', 'Manager'),
  ('10000000-0000-4000-8000-000000000013', false, 'Dee',   'Deactivated'),
  ('10000000-0000-4000-8000-000000000014', true,  'Otto',  'Other'),
  ('10000000-0000-4000-8000-000000000015', true,  'Leah',  'LeaderA'),
  ('10000000-0000-4000-8000-000000000016', true,  'Naledi','Delta');

INSERT INTO public.programs (id, name, code) VALUES
  ('20000000-0000-4000-8000-0000000000a1', 'School A', 'A'),
  ('20000000-0000-4000-8000-0000000000b1', 'School B', 'B');

INSERT INTO public.program_staff (program_id, user_id) VALUES
  ('20000000-0000-4000-8000-0000000000a1', '10000000-0000-4000-8000-000000000003');

INSERT INTO public.enrollments (id, user_id, program_id, status) VALUES
  ('30000000-0000-4000-8000-0000000000a1', '10000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-0000000000a1', 'arrived'),
  ('30000000-0000-4000-8000-0000000000a2', '10000000-0000-4000-8000-000000000005', '20000000-0000-4000-8000-0000000000a1', 'arrived'),
  ('30000000-0000-4000-8000-0000000000b1', '10000000-0000-4000-8000-000000000006', '20000000-0000-4000-8000-0000000000b1', 'arrived'),
  -- A3 never submitted anything: X (past due) is missing, Y (future) and Z (no due) are not.
  ('30000000-0000-4000-8000-0000000000a3', '10000000-0000-4000-8000-000000000016', '20000000-0000-4000-8000-0000000000a1', 'arrived');

INSERT INTO public.roles (id, name) VALUES
  ('40000000-0000-4000-8000-000000000001', 'admin'),
  ('40000000-0000-4000-8000-000000000002', 'staff'),
  ('40000000-0000-4000-8000-000000000003', 'program_leader');
INSERT INTO public.permissions (id, module, key, display_name) VALUES
  ('50000000-0000-4000-8000-000000000001', 'schools', 'schools.manage', 'Full Schools Management');

INSERT INTO public.user_roles (user_id, role_id) VALUES
  ('10000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001');
INSERT INTO public.user_roles (user_id, role_id, scope_type, scope_id) VALUES
  ('10000000-0000-4000-8000-000000000015', '40000000-0000-4000-8000-000000000003', 'program', '20000000-0000-4000-8000-0000000000a1');
INSERT INTO public.user_permissions (user_id, permission_id) VALUES
  ('10000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000001');

INSERT INTO public.staff_ministries (id, name, slug) VALUES
  ('60000000-0000-4000-8000-000000000001', 'Training', 'training'),
  ('60000000-0000-4000-8000-000000000002', 'Media', 'media');
INSERT INTO public.staff_ministry_members (staff_ministry_id, user_id, status) VALUES
  ('60000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000007', 'active'),
  ('60000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000008', 'pending'),
  ('60000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000013', 'active'),
  ('60000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000009', 'active'),
  ('60000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000014', 'active');

INSERT INTO public.services (service_key, label, admin_href) VALUES ('brand_kit', 'Brand kit', '/brand-kit');
INSERT INTO public.service_owners (service_key, staff_ministry_id, capability, member_role, admin_href) VALUES
  ('brand_kit', '60000000-0000-4000-8000-000000000002', 'own', 'member', '/brand-kit');

-- Classroom content.
INSERT INTO public.lms_courses (id, program_id, title, published) VALUES
  ('70000000-0000-4000-8000-0000000000a1', '20000000-0000-4000-8000-0000000000a1', 'A published course', true),
  ('70000000-0000-4000-8000-0000000000a2', '20000000-0000-4000-8000-0000000000a1', 'A draft course', false),
  ('70000000-0000-4000-8000-0000000000b1', '20000000-0000-4000-8000-0000000000b1', 'B published course', true);
INSERT INTO public.lms_modules (id, course_id, title, published) VALUES
  ('71000000-0000-4000-8000-0000000000a1', '70000000-0000-4000-8000-0000000000a1', 'A module', true),
  ('71000000-0000-4000-8000-0000000000a2', '70000000-0000-4000-8000-0000000000a2', 'A draft-course module', true),
  ('71000000-0000-4000-8000-0000000000b1', '70000000-0000-4000-8000-0000000000b1', 'B module', true);
INSERT INTO public.lms_lessons (id, module_id, title, content_type, body, published) VALUES
  ('72000000-0000-4000-8000-0000000000a1', '71000000-0000-4000-8000-0000000000a1', 'A lesson', 'rich_text', 'hello', true),
  ('72000000-0000-4000-8000-0000000000a2', '71000000-0000-4000-8000-0000000000a1', 'A draft lesson', 'rich_text', 'draft', false),
  ('72000000-0000-4000-8000-0000000000b1', '71000000-0000-4000-8000-0000000000b1', 'B lesson', 'rich_text', 'hello', true);

-- Assignments in course A (published): X 10 pts past due, Y 20 pts future due, Z 10 pts no due.
-- W unpublished. Course B: one published assignment, 50 pts.
INSERT INTO public.lms_assignments (id, course_id, title, due_at, max_points, published) VALUES
  ('73000000-0000-4000-8000-0000000000a1', '70000000-0000-4000-8000-0000000000a1', 'X', now() - interval '5 days', 10, true),
  ('73000000-0000-4000-8000-0000000000a2', '70000000-0000-4000-8000-0000000000a1', 'Y', now() + interval '5 days', 20, true),
  ('73000000-0000-4000-8000-0000000000a3', '70000000-0000-4000-8000-0000000000a1', 'Z', NULL, 10, true),
  ('73000000-0000-4000-8000-0000000000a4', '70000000-0000-4000-8000-0000000000a1', 'W draft', NULL, 5, false),
  ('73000000-0000-4000-8000-0000000000b1', '70000000-0000-4000-8000-0000000000b1', 'B1', now() - interval '1 day', 50, true);

-- Submissions.
--  A1 / X: attempt 1 submitted 4 days ago, graded 8 released; attempt 2 submitted 3 days ago, ungraded (resubmission).
--  A1 / Y: attempt 1 submitted 2 days ago, graded 15 NOT released.
--  A1 / Z: draft only.
--  A2 / X: attempt 1 submitted late 1 day ago, ungraded.
--  A2 / Y: nothing (not yet due -> not missing).
--  A2 / Z: nothing, no due -> not missing.
--  B1 / B1: attempt 1 submitted 6 days ago, ungraded.
INSERT INTO public.lms_submissions (id, assignment_id, enrollment_id, attempt_no, body_text, status, submitted_at, is_late) VALUES
  ('74000000-0000-4000-8000-000000000001', '73000000-0000-4000-8000-0000000000a1', '30000000-0000-4000-8000-0000000000a1', 1, 'x1', 'submitted', now() - interval '4 days', false),
  ('74000000-0000-4000-8000-000000000002', '73000000-0000-4000-8000-0000000000a1', '30000000-0000-4000-8000-0000000000a1', 2, 'x2', 'submitted', now() - interval '3 days', false),
  ('74000000-0000-4000-8000-000000000003', '73000000-0000-4000-8000-0000000000a2', '30000000-0000-4000-8000-0000000000a1', 1, 'y1', 'submitted', now() - interval '2 days', false),
  ('74000000-0000-4000-8000-000000000004', '73000000-0000-4000-8000-0000000000a3', '30000000-0000-4000-8000-0000000000a1', 1, 'draft', 'draft', NULL, false),
  ('74000000-0000-4000-8000-000000000005', '73000000-0000-4000-8000-0000000000a1', '30000000-0000-4000-8000-0000000000a2', 1, 'x', 'submitted', now() - interval '1 day', true),
  ('74000000-0000-4000-8000-000000000006', '73000000-0000-4000-8000-0000000000b1', '30000000-0000-4000-8000-0000000000b1', 1, 'b', 'submitted', now() - interval '6 days', true);
INSERT INTO public.lms_submission_files (submission_id, storage_path, file_name, mime, size_bytes) VALUES
  ('74000000-0000-4000-8000-000000000002', 'a/x/2/f.pdf', 'f.pdf', 'application/pdf', 10),
  ('74000000-0000-4000-8000-000000000004', 'a/z/1/d.pdf', 'd.pdf', 'application/pdf', 10);
INSERT INTO public.lms_grades (submission_id, points, released_at) VALUES
  ('74000000-0000-4000-8000-000000000001', 8, now() - interval '3 days'),
  ('74000000-0000-4000-8000-000000000003', 15, NULL);

-- Cross-department grants. staff_ministry scope needs 539's widened CHECK;
-- simulate 539 having landed.
ALTER TABLE public.user_roles DROP CONSTRAINT user_roles_scope_type_check;
ALTER TABLE public.user_roles ADD CONSTRAINT user_roles_scope_type_check
  CHECK (scope_type IS NULL OR scope_type = ANY (ARRAY['program'::text, 'team'::text, 'event'::text, 'staff_ministry'::text]));
INSERT INTO public.user_roles (user_id, role_id, scope_type, scope_id) VALUES
  ('10000000-0000-4000-8000-000000000010', '40000000-0000-4000-8000-000000000002', 'staff_ministry', '60000000-0000-4000-8000-000000000001'),
  ('10000000-0000-4000-8000-000000000014', '40000000-0000-4000-8000-000000000002', 'staff_ministry', '60000000-0000-4000-8000-000000000002');

-- Snapshot helpers
CREATE OR REPLACE FUNCTION t.policy_snapshot() RETURNS text LANGUAGE sql AS $$
  SELECT md5(coalesce(string_agg(tablename || '|' || policyname || '|' || cmd || '|' || roles::text || '|' ||
         coalesce(qual, '') || '|' || coalesce(with_check, ''), E'\n' ORDER BY tablename, policyname), ''))
    FROM pg_policies WHERE schemaname = 'public' AND tablename LIKE 'lms\_%';
$$;
CREATE OR REPLACE FUNCTION t.schema_snapshot() RETURNS text LANGUAGE sql AS $$
  SELECT md5(
    coalesce((SELECT string_agg(p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)), ',' ORDER BY 1)
                FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
               WHERE n.nspname = 'public' AND p.proname LIKE 'lms\_%'), '')
    || coalesce((SELECT string_agg(service_key || ':' || capability || ':' || coalesce(staff_ministry_id::text, ''), ',' ORDER BY 1)
                   FROM public.service_owners), '')
    || coalesce((SELECT string_agg(service_key || ':' || label || ':' || admin_href, ',' ORDER BY 1) FROM public.services), '')
    || coalesce((SELECT string_agg(indexname || ':' || indexdef, ',' ORDER BY 1) FROM pg_indexes WHERE schemaname = 'public'), '')
    || coalesce((SELECT string_agg(relname || ':' || coalesce(reloptions::text, ''), ',' ORDER BY 1) FROM pg_class WHERE relkind = 'v'), '')
    || t.policy_snapshot());
$$;

INSERT INTO t.snap VALUES ('policies_before', t.policy_snapshot());

-- Baseline visibility before 540, per user, for preservation checks.
CREATE OR REPLACE FUNCTION t.visibility() RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  u uuid;
  out text := '';
BEGIN
  FOREACH u IN ARRAY ARRAY[
    '10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000003',
    '10000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000006',
    '10000000-0000-4000-8000-000000000015']::uuid[]
  LOOP
    PERFORM t.login(u);
    out := out || u::text
      || ' c' || t.cnt('SELECT 1 FROM public.lms_courses')
      || ' m' || t.cnt('SELECT 1 FROM public.lms_modules')
      || ' l' || t.cnt('SELECT 1 FROM public.lms_lessons')
      || ' a' || t.cnt('SELECT 1 FROM public.lms_assignments')
      || ' s' || t.cnt('SELECT 1 FROM public.lms_submissions')
      || ' f' || t.cnt('SELECT 1 FROM public.lms_submission_files')
      || ' g' || t.cnt('SELECT 1 FROM public.lms_grades') || ';';
  END LOOP;
  PERFORM t.logout();
  RETURN out;
END $$;
INSERT INTO t.snap VALUES ('visibility_before', t.visibility());

-- ============================================================
-- Pass 1: apply 540 then 541
-- ============================================================
\ir ../../migrations/540_lms_training_department_service.sql
\ir ../../migrations/541_lms_gradebook_and_grading_queue_views.sql

-- Permission grants for the explicit-permission users (keys exist only after 540).
INSERT INTO public.user_permissions (user_id, permission_id)
SELECT '10000000-0000-4000-8000-000000000011', id FROM public.permissions WHERE key = 'lms.view'
ON CONFLICT DO NOTHING;
INSERT INTO public.user_permissions (user_id, permission_id)
SELECT '10000000-0000-4000-8000-000000000012', id FROM public.permissions WHERE key = 'lms.manage'
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION t.assert_applied(ph text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v text;
  n bigint;
  admin_u  uuid := '10000000-0000-4000-8000-000000000001';
  mgr      uuid := '10000000-0000-4000-8000-000000000002';
  staff_a  uuid := '10000000-0000-4000-8000-000000000003';
  stu_a1   uuid := '10000000-0000-4000-8000-000000000004';
  stu_a2   uuid := '10000000-0000-4000-8000-000000000005';
  stu_b1   uuid := '10000000-0000-4000-8000-000000000006';
  train    uuid := '10000000-0000-4000-8000-000000000007';
  pending  uuid := '10000000-0000-4000-8000-000000000008';
  media    uuid := '10000000-0000-4000-8000-000000000009';
  cross_t  uuid := '10000000-0000-4000-8000-000000000010';
  viewer   uuid := '10000000-0000-4000-8000-000000000011';
  lmanage  uuid := '10000000-0000-4000-8000-000000000012';
  deact    uuid := '10000000-0000-4000-8000-000000000013';
  cross_m  uuid := '10000000-0000-4000-8000-000000000014';
  leader_a uuid := '10000000-0000-4000-8000-000000000015';
BEGIN
  -- ---- registration ----
  PERFORM t.ok(ph, 'service lms registered', (SELECT count(*) = 1 FROM public.services WHERE service_key = 'lms'));
  PERFORM t.ok(ph, 'Training owns lms (own + manage, member)',
    (SELECT count(*) = 2 AND bool_and(so.member_role = 'member')
       FROM public.service_owners so JOIN public.staff_ministries m ON m.id = so.staff_ministry_id
      WHERE so.service_key = 'lms' AND m.slug = 'training' AND so.capability IN ('own', 'manage')));
  PERFORM t.ok(ph, 'lms has exactly the two Training owner rows',
    (SELECT count(*) = 2 FROM public.service_owners WHERE service_key = 'lms'));
  PERFORM t.ok(ph, 'other services untouched',
    (SELECT count(*) = 1 FROM public.service_owners WHERE service_key = 'brand_kit'));
  PERFORM t.ok(ph, 'lms.manage and lms.view permission keys exist',
    (SELECT count(*) = 2 FROM public.permissions WHERE key IN ('lms.manage', 'lms.view')));

  -- ---- helper privileges ----
  PERFORM t.ok(ph, 'anon cannot execute helpers',
    NOT has_function_privilege('anon', 'public.lms_is_training_department_staff()', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.lms_has_cross_dept_access(text)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.lms_can_manage_course(uuid)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.lms_can_view_course(uuid)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.lms_gradebook_rows(uuid,uuid)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.lms_needs_grading_rows(uuid,uuid)', 'EXECUTE'));
  PERFORM t.ok(ph, 'authenticated can execute helpers',
    has_function_privilege('authenticated', 'public.lms_can_manage_course(uuid)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.lms_gradebook_rows(uuid,uuid)', 'EXECUTE'));
  PERFORM t.ok(ph, 'helpers are SECURITY DEFINER with empty search_path',
    (SELECT bool_and(p.prosecdef AND 'search_path=""' = ANY (p.proconfig))
       FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
      WHERE ns.nspname = 'public' AND p.proname IN ('lms_training_ministry_id', 'lms_caller_is_active',
        'lms_is_training_department_staff', 'lms_has_cross_dept_access', 'lms_training_can_manage',
        'lms_training_can_view', 'lms_can_manage_program', 'lms_can_view_program', 'lms_can_manage_course',
        'lms_can_view_course', 'lms_submission_is_submitted', 'lms_gradebook_rows', 'lms_needs_grading_rows')));
  PERFORM t.ok(ph, 'views are security_invoker',
    (SELECT count(*) = 2 FROM pg_class WHERE relname IN ('lms_gradebook_summary', 'lms_needs_grading_queue')
       AND 'security_invoker=true' = ANY (reloptions)));
  PERFORM t.ok(ph, 'anon has no grant on views',
    NOT has_table_privilege('anon', 'public.lms_gradebook_summary', 'SELECT')
    AND NOT has_table_privilege('anon', 'public.lms_needs_grading_queue', 'SELECT'));
  PERFORM t.ok(ph, 'read-path indexes exist',
    (SELECT count(*) = 2 FROM pg_indexes WHERE schemaname = 'public'
      AND indexname IN ('lms_submissions_submitted_assignment_idx', 'lms_assignments_course_published_due_idx')));
  PERFORM t.ok(ph, 'all LMS policies are TO authenticated only',
    NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename LIKE 'lms\_%'
                 AND roles <> '{authenticated}'));

  -- ---- anon ----
  PERFORM t.login(NULL);
  PERFORM t.ok(ph, 'anon denied lms_courses', t.cnt('SELECT 1 FROM public.lms_courses') = -1);
  PERFORM t.ok(ph, 'anon denied gradebook view', t.cnt('SELECT 1 FROM public.lms_gradebook_summary') = -1);
  PERFORM t.ok(ph, 'anon denied needs-grading view', t.cnt('SELECT 1 FROM public.lms_needs_grading_queue') = -1);
  PERFORM t.ok(ph, 'anon denied gradebook RPC', t.cnt('SELECT 1 FROM public.lms_gradebook_rows()') = -1);

  -- ---- helper answers ----
  PERFORM t.login(train);
  PERFORM t.ok(ph, 'Training member: is_training_department_staff', public.lms_is_training_department_staff());
  PERFORM t.ok(ph, 'Training member: can manage course B', public.lms_can_manage_course('70000000-0000-4000-8000-0000000000b1'));
  PERFORM t.login(cross_t);
  PERFORM t.ok(ph, 'Training-scoped role holder: cross-dept manage', public.lms_has_cross_dept_access('manage'));
  PERFORM t.ok(ph, 'Training-scoped role holder is not Training staff', NOT public.lms_is_training_department_staff());
  PERFORM t.login(cross_m);
  PERFORM t.ok(ph, 'Media-scoped role holder: no cross-dept access', NOT public.lms_has_cross_dept_access('view'));
  PERFORM t.login(viewer);
  PERFORM t.ok(ph, 'lms.view holder: view yes, manage no',
    public.lms_has_cross_dept_access('view') AND NOT public.lms_has_cross_dept_access('manage'));
  PERFORM t.ok(ph, 'lms.view holder: can view but not manage course A draft',
    public.lms_can_view_course('70000000-0000-4000-8000-0000000000a2')
    AND NOT public.lms_can_manage_course('70000000-0000-4000-8000-0000000000a2'));
  PERFORM t.login(pending);
  PERFORM t.ok(ph, 'pending Training member: not Training staff', NOT public.lms_is_training_department_staff());
  PERFORM t.login(deact);
  PERFORM t.ok(ph, 'deactivated Training member: not Training staff', NOT public.lms_is_training_department_staff());
  PERFORM t.login(media);
  PERFORM t.ok(ph, 'plain Media staff: no Training access',
    NOT public.lms_is_training_department_staff() AND NOT public.lms_training_can_view());
  PERFORM t.login(stu_a1);
  PERFORM t.ok(ph, 'student: can view own published course, not draft course',
    public.lms_can_view_course('70000000-0000-4000-8000-0000000000a1')
    AND NOT public.lms_can_view_course('70000000-0000-4000-8000-0000000000a2'));
  PERFORM t.ok(ph, 'student: cannot view other school course',
    NOT public.lms_can_view_course('70000000-0000-4000-8000-0000000000b1'));

  -- ---- existing access preserved ----
  PERFORM t.logout();
  PERFORM t.ok(ph, 'existing users see exactly what they saw before 540',
    t.visibility() = (SELECT s.v FROM t.snap s WHERE s.k = 'visibility_before'));

  -- ---- Training staff across schools ----
  PERFORM t.login(train);
  PERFORM t.ok(ph, 'Training staff reads all courses incl. drafts, both schools', t.cnt('SELECT 1 FROM public.lms_courses') = 3);
  PERFORM t.ok(ph, 'Training staff reads all modules', t.cnt('SELECT 1 FROM public.lms_modules') = 3);
  PERFORM t.ok(ph, 'Training staff reads all lessons incl. drafts', t.cnt('SELECT 1 FROM public.lms_lessons') = 3);
  PERFORM t.ok(ph, 'Training staff reads all assignments incl. drafts', t.cnt('SELECT 1 FROM public.lms_assignments') = 5);
  PERFORM t.ok(ph, 'Training staff reads submitted attempts only (not drafts)',
    t.cnt('SELECT 1 FROM public.lms_submissions') = 5
    AND t.cnt('SELECT 1 FROM public.lms_submissions WHERE status = ''draft''') = 0);
  PERFORM t.ok(ph, 'Training staff reads files of submitted attempts only',
    t.cnt('SELECT 1 FROM public.lms_submission_files') = 1);
  PERFORM t.ok(ph, 'Training staff reads all grades incl. unreleased', t.cnt('SELECT 1 FROM public.lms_grades') = 2);
  PERFORM t.ok(ph, 'Training staff can edit a course in school B',
    t.dml('UPDATE public.lms_courses SET description = ''t'' WHERE id = ''70000000-0000-4000-8000-0000000000b1''') = 1);
  PERFORM t.ok(ph, 'Training staff can create a module in school B',
    t.dml('INSERT INTO public.lms_modules (course_id, title) VALUES (''70000000-0000-4000-8000-0000000000b1'', ''new'')') = 1);
  PERFORM t.logout();
  DELETE FROM public.lms_modules WHERE title = 'new';
  PERFORM t.login(train);
  PERFORM t.ok(ph, 'Training staff can grade an ungraded attempt in school B',
    t.dml('INSERT INTO public.lms_grades (submission_id, points) VALUES (''74000000-0000-4000-8000-000000000006'', 40)') = 1);
  PERFORM t.logout();
  DELETE FROM public.lms_grades WHERE submission_id = '74000000-0000-4000-8000-000000000006';

  -- ---- cross-dept Training-scoped RBAC holder ----
  PERFORM t.login(cross_t);
  PERFORM t.ok(ph, 'Training-scoped RBAC holder reads all courses', t.cnt('SELECT 1 FROM public.lms_courses') = 3);
  PERFORM t.ok(ph, 'Training-scoped RBAC holder reads submitted attempts across schools',
    t.cnt('SELECT 1 FROM public.lms_submissions') = 5);
  PERFORM t.ok(ph, 'Training-scoped RBAC holder can edit school A draft course',
    t.dml('UPDATE public.lms_courses SET description = ''x'' WHERE id = ''70000000-0000-4000-8000-0000000000a2''') = 1);
  PERFORM t.ok(ph, 'Training-scoped RBAC holder sees cross-school grading queue',
    t.cnt('SELECT 1 FROM public.lms_needs_grading_queue') = 3);

  -- ---- explicit lms.manage ----
  PERFORM t.login(lmanage);
  PERFORM t.ok(ph, 'lms.manage holder reads all courses', t.cnt('SELECT 1 FROM public.lms_courses') = 3);
  PERFORM t.ok(ph, 'lms.manage holder can edit school B',
    t.dml('UPDATE public.lms_courses SET description = ''m'' WHERE id = ''70000000-0000-4000-8000-0000000000b1''') = 1);

  -- ---- lms.view: read, no write ----
  PERFORM t.login(viewer);
  PERFORM t.ok(ph, 'lms.view holder reads all courses incl. drafts', t.cnt('SELECT 1 FROM public.lms_courses') = 3);
  PERFORM t.ok(ph, 'lms.view holder reads submitted attempts', t.cnt('SELECT 1 FROM public.lms_submissions') = 5);
  PERFORM t.ok(ph, 'lms.view holder cannot edit',
    t.dml('UPDATE public.lms_courses SET description = ''v'' WHERE id = ''70000000-0000-4000-8000-0000000000b1''') = 0);
  PERFORM t.ok(ph, 'lms.view holder cannot grade',
    t.dml('INSERT INTO public.lms_grades (submission_id, points) VALUES (''74000000-0000-4000-8000-000000000006'', 40)') IN (-1, 0));
  PERFORM t.ok(ph, 'lms.view holder sees grading queue (read only)',
    t.cnt('SELECT 1 FROM public.lms_needs_grading_queue') = 3);

  -- ---- denied users ----
  PERFORM t.login(media);
  PERFORM t.ok(ph, 'plain non-Training staff reads no courses', t.cnt('SELECT 1 FROM public.lms_courses') = 0);
  PERFORM t.ok(ph, 'plain non-Training staff reads no submissions', t.cnt('SELECT 1 FROM public.lms_submissions') = 0);
  PERFORM t.ok(ph, 'plain non-Training staff: grading queue empty', t.cnt('SELECT 1 FROM public.lms_needs_grading_queue') = 0);
  PERFORM t.ok(ph, 'plain non-Training staff: gradebook empty', t.cnt('SELECT 1 FROM public.lms_gradebook_summary') = 0);
  PERFORM t.login(pending);
  PERFORM t.ok(ph, 'pending Training member reads no courses', t.cnt('SELECT 1 FROM public.lms_courses') = 0);
  PERFORM t.login(deact);
  PERFORM t.ok(ph, 'deactivated Training member reads no courses', t.cnt('SELECT 1 FROM public.lms_courses') = 0);
  PERFORM t.login(cross_m);
  PERFORM t.ok(ph, 'Media-scoped role holder reads no courses', t.cnt('SELECT 1 FROM public.lms_courses') = 0);
  PERFORM t.ok(ph, 'Media-scoped role holder: grading queue empty', t.cnt('SELECT 1 FROM public.lms_needs_grading_queue') = 0);

  -- ---- school scope not widened ----
  PERFORM t.login(staff_a);
  PERFORM t.ok(ph, 'program staff A sees only school A published course', t.cnt('SELECT 1 FROM public.lms_courses') = 1);
  PERFORM t.ok(ph, 'program staff A queue only school A',
    t.cnt('SELECT 1 FROM public.lms_needs_grading_queue WHERE program_id <> ''20000000-0000-4000-8000-0000000000a1''') = 0
    AND t.cnt('SELECT 1 FROM public.lms_needs_grading_queue') = 2);
  PERFORM t.ok(ph, 'program staff A gradebook only school A (all three students)',
    t.cnt('SELECT 1 FROM public.lms_gradebook_summary') = 3);
  PERFORM t.login(leader_a);
  PERFORM t.ok(ph, 'program leader A sees school A courses incl draft, not B',
    t.cnt('SELECT 1 FROM public.lms_courses') = 2
    AND t.cnt('SELECT 1 FROM public.lms_courses WHERE program_id = ''20000000-0000-4000-8000-0000000000b1''') = 0);

  -- ---- students ----
  PERFORM t.login(stu_a1);
  PERFORM t.ok(ph, 'student A1 sees only own school published course', t.cnt('SELECT 1 FROM public.lms_courses') = 1);
  PERFORM t.ok(ph, 'student A1 sees only own attempts (incl own draft)',
    t.cnt('SELECT 1 FROM public.lms_submissions') = 4
    AND t.cnt('SELECT 1 FROM public.lms_submissions WHERE enrollment_id <> ''30000000-0000-4000-8000-0000000000a1''') = 0);
  PERFORM t.ok(ph, 'student A1 sees only own released grade', t.cnt('SELECT 1 FROM public.lms_grades') = 1);
  PERFORM t.ok(ph, 'student A1 gradebook: own row only, student role',
    t.cnt('SELECT 1 FROM public.lms_gradebook_summary') = 1
    AND t.cnt('SELECT 1 FROM public.lms_gradebook_summary WHERE viewer_role = ''student'' AND enrollment_id = ''30000000-0000-4000-8000-0000000000a1''') = 1);
  PERFORM t.ok(ph, 'student A1 needs-grading queue empty', t.cnt('SELECT 1 FROM public.lms_needs_grading_queue') = 0);
  PERFORM t.ok(ph, 'student A1 cannot grade',
    t.dml('INSERT INTO public.lms_grades (submission_id, points) VALUES (''74000000-0000-4000-8000-000000000005'', 5)') IN (-1, 0));
  PERFORM t.login(stu_b1);
  PERFORM t.ok(ph, 'student B1 gradebook: own row only',
    t.cnt('SELECT 1 FROM public.lms_gradebook_summary') = 1
    AND t.cnt('SELECT 1 FROM public.lms_gradebook_summary WHERE enrollment_id = ''30000000-0000-4000-8000-0000000000b1''') = 1);

  -- ---- gradebook math (staff view) ----
  PERFORM t.login(train);
  PERFORM t.ok(ph, 'Training gradebook covers both schools, 4 active enrolments',
    t.cnt('SELECT 1 FROM public.lms_gradebook_summary') = 4);
  -- A3: nothing submitted; X past due -> missing 1. 3/0/0/0/1/0/40/0.00
  SELECT format('%s/%s/%s/%s/%s/%s/%s/%s', total_assignments, submitted_count, graded_count, late_count, missing_count,
                earned_points, possible_points, percentage)
    INTO v FROM public.lms_gradebook_summary WHERE enrollment_id = '30000000-0000-4000-8000-0000000000a3';
  PERFORM t.ok(ph, 'gradebook A3 missing math = 3/0/0/0/1/0/40/0.00 (got ' || coalesce(v, 'null') || ')', v = '3/0/0/0/1/0/40/0.00');
  -- A1: X resubmitted (current ungraded), Y graded unreleased 15, Z draft only.
  -- staff: total 3, submitted 2, graded 1 (Y, held counts for staff), late 0, missing 0 (Z no due), earned 15, possible 40, 37.50
  SELECT format('%s/%s/%s/%s/%s/%s/%s/%s', total_assignments, submitted_count, graded_count, late_count, missing_count,
                earned_points, possible_points, percentage)
    INTO v FROM public.lms_gradebook_summary WHERE enrollment_id = '30000000-0000-4000-8000-0000000000a1';
  PERFORM t.ok(ph, 'gradebook A1 staff math = 3/2/1/0/0/15/40/37.50 (got ' || coalesce(v, 'null') || ')', v = '3/2/1/0/0/15/40/37.50');
  -- A2: X late ungraded; Y not submitted but not due; Z no due. submitted 1, graded 0, late 1, missing 0 (X submitted), earned 0, possible 40
  SELECT format('%s/%s/%s/%s/%s/%s/%s/%s', total_assignments, submitted_count, graded_count, late_count, missing_count,
                earned_points, possible_points, percentage)
    INTO v FROM public.lms_gradebook_summary WHERE enrollment_id = '30000000-0000-4000-8000-0000000000a2';
  PERFORM t.ok(ph, 'gradebook A2 staff math = 3/1/0/1/0/0/40/0.00 (got ' || coalesce(v, 'null') || ')', v = '3/1/0/1/0/0/40/0.00');
  -- B1: one assignment, submitted late, ungraded. 1/1/0/1/0/0/50/0.00
  SELECT format('%s/%s/%s/%s/%s/%s/%s/%s', total_assignments, submitted_count, graded_count, late_count, missing_count,
                earned_points, possible_points, percentage)
    INTO v FROM public.lms_gradebook_summary WHERE enrollment_id = '30000000-0000-4000-8000-0000000000b1';
  PERFORM t.ok(ph, 'gradebook B1 staff math = 1/1/0/1/0/0/50/0.00 (got ' || coalesce(v, 'null') || ')', v = '1/1/0/1/0/0/50/0.00');

  -- student view: A1 sees released grades only, so Y (held) not graded: graded 0, earned 0
  PERFORM t.login(stu_a1);
  SELECT format('%s/%s/%s/%s', submitted_count, graded_count, earned_points, percentage)
    INTO v FROM public.lms_gradebook_summary;
  PERFORM t.ok(ph, 'gradebook A1 student view hides held grade = 2/0/0/0.00 (got ' || coalesce(v, 'null') || ')', v = '2/0/0/0.00');

  -- filters
  PERFORM t.login(train);
  PERFORM t.ok(ph, 'gradebook filter by course', t.cnt('SELECT 1 FROM public.lms_gradebook_rows(NULL, ''70000000-0000-4000-8000-0000000000b1'')') = 1);
  PERFORM t.ok(ph, 'gradebook filter by program', t.cnt('SELECT 1 FROM public.lms_gradebook_rows(''20000000-0000-4000-8000-0000000000a1'', NULL)') = 3);

  -- ---- needs grading ordering ----
  -- queue: B1 (6 days ago), A1 X attempt 2 resubmission (3 days ago), A2 X (1 day ago). Y is graded.
  SELECT string_agg(submission_id::text, ',' ORDER BY submitted_at, due_at NULLS LAST, submission_id) INTO v
    FROM public.lms_needs_grading_queue;
  PERFORM t.ok(ph, 'needs-grading queue oldest first across schools (got ' || coalesce(v, 'null') || ')',
    (SELECT array_agg(submission_id ORDER BY submitted_at, due_at NULLS LAST, submission_id)
       FROM public.lms_needs_grading_queue)
    = ARRAY['74000000-0000-4000-8000-000000000006','74000000-0000-4000-8000-000000000002','74000000-0000-4000-8000-000000000005']::uuid[]);
  PERFORM t.ok(ph, 'resubmission flagged',
    (SELECT is_resubmission FROM public.lms_needs_grading_queue WHERE submission_id = '74000000-0000-4000-8000-000000000002')
    AND NOT (SELECT is_resubmission FROM public.lms_needs_grading_queue WHERE submission_id = '74000000-0000-4000-8000-000000000005'));
  PERFORM t.ok(ph, 'superseded graded attempt 1 not queued',
    t.cnt('SELECT 1 FROM public.lms_needs_grading_queue WHERE submission_id = ''74000000-0000-4000-8000-000000000001''') = 0);
  PERFORM t.login(admin_u);
  PERFORM t.ok(ph, 'admin cross-school queue', t.cnt('SELECT 1 FROM public.lms_needs_grading_queue') = 3);
  PERFORM t.login(mgr);
  PERFORM t.ok(ph, 'schools manager cross-school queue', t.cnt('SELECT 1 FROM public.lms_needs_grading_queue') = 3);
  PERFORM t.logout();
END $$;

SELECT t.assert_applied('p1');
INSERT INTO t.snap VALUES ('schema_p1', t.schema_snapshot());

-- ============================================================
-- Pass 2: idempotent re-apply
-- ============================================================
\ir ../../migrations/540_lms_training_department_service.sql
\ir ../../migrations/541_lms_gradebook_and_grading_queue_views.sql
SELECT t.ok('p2', 're-apply leaves schema, policies, services and owners identical',
  t.schema_snapshot() = (SELECT v FROM t.snap WHERE k = 'schema_p1'));
SELECT t.assert_applied('p2');

-- ============================================================
-- Rollback 541 then 540 (twice each, idempotent)
-- ============================================================
\ir ../../rollbacks/541_lms_gradebook_and_grading_queue_views.sql
\ir ../../rollbacks/541_lms_gradebook_and_grading_queue_views.sql
SELECT t.ok('rb', '541 rollback drops views, RPCs and indexes',
  to_regclass('public.lms_gradebook_summary') IS NULL
  AND to_regclass('public.lms_needs_grading_queue') IS NULL
  AND to_regprocedure('public.lms_gradebook_rows(uuid,uuid)') IS NULL
  AND to_regprocedure('public.lms_needs_grading_rows(uuid,uuid)') IS NULL
  AND NOT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname IN ('lms_submissions_submitted_assignment_idx', 'lms_assignments_course_published_due_idx')));
SELECT t.ok('rb', '541 rollback leaves 540 in place', to_regprocedure('public.lms_training_can_view()') IS NOT NULL);

\ir ../../rollbacks/540_lms_training_department_service.sql
\ir ../../rollbacks/540_lms_training_department_service.sql
SELECT t.ok('rb', '540 rollback restores 305/310 policies exactly',
  t.policy_snapshot() = (SELECT v FROM t.snap WHERE k = 'policies_before'));
SELECT t.ok('rb', '540 rollback drops its helpers',
  to_regprocedure('public.lms_is_training_department_staff()') IS NULL
  AND to_regprocedure('public.lms_can_manage_course(uuid)') IS NULL
  AND to_regprocedure('public.lms_submission_is_submitted(uuid)') IS NULL);
SELECT t.ok('rb', '540 rollback removes lms service and owners',
  NOT EXISTS (SELECT 1 FROM public.services WHERE service_key = 'lms')
  AND NOT EXISTS (SELECT 1 FROM public.service_owners WHERE service_key = 'lms'));
SELECT t.ok('rb', '540 rollback keeps lms permission keys still granted to users',
  (SELECT count(*) = 2 FROM public.permissions WHERE key IN ('lms.manage', 'lms.view')));
SELECT t.ok('rb', 'existing users see exactly what they saw before 540 after rollback',
  t.visibility() = (SELECT v FROM t.snap WHERE k = 'visibility_before'));
SELECT t.login('10000000-0000-4000-8000-000000000007');
SELECT t.ok('rb', 'Training staff loses cross-school access after rollback', t.cnt('SELECT 1 FROM public.lms_courses') = 0);
SELECT t.logout();
SELECT t.ok('rb', 'classroom data untouched by rollback',
  (SELECT count(*) = 6 FROM public.lms_submissions) AND (SELECT count(*) = 2 FROM public.lms_grades));

-- ============================================================
-- Pass 3: re-apply after rollback
-- ============================================================
\ir ../../migrations/540_lms_training_department_service.sql
\ir ../../migrations/541_lms_gradebook_and_grading_queue_views.sql
SELECT t.ok('p3', 're-apply after rollback restores identical schema',
  t.schema_snapshot() = (SELECT v FROM t.snap WHERE k = 'schema_p1'));
SELECT t.assert_applied('p3');

SELECT t.logout();
SELECT format('ALL PASS: %s checks (%s)', count(*), string_agg(DISTINCT phase, ', ' ORDER BY phase)) FROM t.results WHERE ok;
