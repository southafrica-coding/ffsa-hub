-- Disposable RLS check for migration 485. Not a migration.
-- Stands up a minimal schools/reference schema, installs the 223
-- SELECT policy, applies 485 twice, and checks that a program-scoped
-- view_applications or approve_applications caller can SELECT that
-- program's reference_requests, cannot see another program's, and
-- still cannot INSERT or UPDATE. A manage_enrollments-only grant
-- stays denied. reference_request_access / write policies / grants
-- are left as they were.
--
--   sudo -u postgres dropdb --if-exists reference_requests_staff_select
--   sudo -u postgres createdb reference_requests_staff_select
--   sudo -u postgres psql -v ON_ERROR_STOP=1 -d reference_requests_staff_select \
--     -f supabase/tests/reference_requests_staff_select_rls.sql
--
-- Do not point this at a shared or remote database.

\set ON_ERROR_STOP 1

CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE service_role NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
GRANT USAGE ON SCHEMA auth TO authenticated, anon;
GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated, anon;

CREATE TABLE public.users (
  id uuid PRIMARY KEY,
  is_active boolean NOT NULL DEFAULT true
);

CREATE TABLE public.programs (
  id uuid PRIMARY KEY
);

CREATE TABLE public.program_leaders (
  program_id uuid NOT NULL REFERENCES public.programs(id),
  user_id uuid NOT NULL REFERENCES public.users(id)
);

CREATE TABLE public.permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE
);

CREATE TABLE public.user_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id),
  permission_id uuid NOT NULL REFERENCES public.permissions(id),
  scope_type text,
  scope_id uuid
);

CREATE TABLE public.roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE
);

CREATE TABLE public.user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id),
  role_id uuid NOT NULL REFERENCES public.roles(id),
  scope_type text
);

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_roles ur
    JOIN public.roles r ON r.id = ur.role_id
    WHERE ur.user_id = (SELECT auth.uid())
      AND r.name = ANY (ARRAY['super_admin', 'admin'])
  );
$$;

CREATE OR REPLACE FUNCTION public.has_permission_for(required_permission text, target_program_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = (SELECT auth.uid()) AND u.is_active IS NOT FALSE
  )
  AND EXISTS (
    SELECT 1
    FROM public.user_permissions up
    JOIN public.permissions p ON p.id = up.permission_id
    WHERE up.user_id = (SELECT auth.uid())
      AND p.key = required_permission
      AND (
        up.scope_type IS NULL
        OR (up.scope_type = 'program' AND up.scope_id = target_program_id)
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.is_program_leader(target_program_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.program_leaders
    WHERE program_id = target_program_id AND user_id = (SELECT auth.uid())
  );
$$;

CREATE OR REPLACE FUNCTION public.has_schools_access(target_program_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT public.is_admin()
      OR public.has_permission_for('schools.manage', target_program_id)
      OR public.is_program_leader(target_program_id);
$$;

CREATE OR REPLACE FUNCTION public.program_applications_expired(pid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
AS $$ SELECT false; $$;

CREATE OR REPLACE FUNCTION public.can_access_expired_applications()
RETURNS boolean
LANGUAGE sql
STABLE
AS $$ SELECT false; $$;

CREATE OR REPLACE FUNCTION public.application_gate(pid uuid, normal_access boolean)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT CASE
    WHEN public.program_applications_expired(pid)
      THEN public.can_access_expired_applications()
    ELSE coalesce(normal_access, false)
  END;
$$;

GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_permission_for(text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_program_leader(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_schools_access(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.program_applications_expired(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_access_expired_applications() TO authenticated;
GRANT EXECUTE ON FUNCTION public.application_gate(uuid, boolean) TO authenticated;

CREATE TABLE public.application_responses (
  id uuid PRIMARY KEY,
  program_id uuid NOT NULL REFERENCES public.programs(id),
  user_id uuid REFERENCES public.users(id)
);

CREATE OR REPLACE FUNCTION public.reference_request_access(app_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT coalesce((
    SELECT public.application_gate(ar.program_id, public.has_schools_access(ar.program_id))
    FROM public.application_responses ar
    WHERE ar.id = app_id
  ), false);
$$;

GRANT EXECUTE ON FUNCTION public.reference_request_access(uuid) TO authenticated;

CREATE TABLE public.reference_slots (
  id uuid PRIMARY KEY,
  program_id uuid NOT NULL REFERENCES public.programs(id)
);

CREATE TABLE public.reference_requests (
  id uuid PRIMARY KEY,
  application_id uuid NOT NULL REFERENCES public.application_responses(id),
  slot_id uuid NOT NULL REFERENCES public.reference_slots(id),
  referee_name text NOT NULL,
  referee_email text NOT NULL,
  token text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending',
  relationship text,
  known_duration text,
  reference_text text,
  form_data jsonb,
  submitted_at timestamptz,
  email_sent_at timestamptz,
  reminder_sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.reference_requests ENABLE ROW LEVEL SECURITY;

-- 223 write + pre-485 read policies. The applicant SELECT stays.
CREATE POLICY "Users can read own reference requests"
  ON public.reference_requests
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.application_responses ar
      WHERE ar.id = reference_requests.application_id
        AND ar.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY "Schools managers can read all reference requests"
  ON public.reference_requests
  FOR SELECT
  USING (public.reference_request_access(application_id));

CREATE POLICY "Schools managers can insert reference requests"
  ON public.reference_requests
  FOR INSERT
  WITH CHECK (public.reference_request_access(application_id));

CREATE POLICY "Schools managers can update reference requests"
  ON public.reference_requests
  FOR UPDATE
  USING (public.reference_request_access(application_id))
  WITH CHECK (public.reference_request_access(application_id));

-- Authenticated already has SELECT on application_responses in production
-- (the application review path). The applicant policy and the 485 SELECT
-- policy both consult that table as the current user.
GRANT SELECT ON TABLE public.application_responses TO authenticated;

-- 328-style column grants: authenticated may SELECT everything except token.
GRANT INSERT, UPDATE ON TABLE public.reference_requests TO authenticated;
GRANT SELECT (
  id,
  application_id,
  slot_id,
  referee_name,
  referee_email,
  status,
  relationship,
  known_duration,
  reference_text,
  form_data,
  submitted_at,
  email_sent_at,
  reminder_sent_at,
  created_at,
  updated_at
) ON TABLE public.reference_requests TO authenticated;

-- Fixtures
INSERT INTO public.users (id) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'), -- view_applications on A
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'), -- approve_applications on A
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3'), -- manage_enrollments on A
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4'), -- schools.manage on A
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5'), -- applicant on A
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6'); -- no grants

INSERT INTO public.programs (id) VALUES
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2');

INSERT INTO public.permissions (id, key) VALUES
  ('cccccccc-cccc-4ccc-8ccc-ccccccccccc1', 'schools.view_applications'),
  ('cccccccc-cccc-4ccc-8ccc-ccccccccccc2', 'schools.approve_applications'),
  ('cccccccc-cccc-4ccc-8ccc-ccccccccccc3', 'schools.manage_enrollments'),
  ('cccccccc-cccc-4ccc-8ccc-ccccccccccc4', 'schools.manage');

INSERT INTO public.user_permissions (user_id, permission_id, scope_type, scope_id) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1', 'program', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2', 'program', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3', 'cccccccc-cccc-4ccc-8ccc-ccccccccccc3', 'program', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4', 'cccccccc-cccc-4ccc-8ccc-ccccccccccc4', 'program', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1');

INSERT INTO public.application_responses (id, program_id, user_id) VALUES
  ('dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5'),
  ('dddddddd-dddd-4ddd-8ddd-ddddddddddd2', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6');

INSERT INTO public.reference_slots (id, program_id) VALUES
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'),
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2');

INSERT INTO public.reference_requests (
  id, application_id, slot_id, referee_name, referee_email, token, status, reference_text
) VALUES
  (
    'ffffffff-ffff-4fff-8fff-fffffffffff1',
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
    'Referee A',
    'ref-a@example.test',
    'token-a',
    'submitted',
    'kept private in assertions'
  ),
  (
    'ffffffff-ffff-4fff-8fff-fffffffffff2',
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd2',
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2',
    'Referee B',
    'ref-b@example.test',
    'token-b',
    'submitted',
    'other program text'
  );

CREATE OR REPLACE FUNCTION pg_temp.as_user(uid uuid)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', uid::text, false);
  EXECUTE 'SET ROLE authenticated';
END;
$$;

CREATE OR REPLACE FUNCTION pg_temp.reset_user()
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', '', false);
END;
$$;

-- Before 485, a scoped view_applications user cannot see staff rows.
SELECT pg_temp.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');
DO $$
DECLARE
  n integer;
BEGIN
  SELECT count(*) INTO n FROM public.reference_requests;
  IF n <> 0 THEN
    RAISE EXCEPTION 'pre-485 view_applications already saw % staff rows', n;
  END IF;
END $$;
SELECT pg_temp.reset_user();

\ir ../migrations/485_reference_requests_staff_select.sql
\ir ../migrations/485_reference_requests_staff_select.sql

-- 1. view_applications on A can SELECT A's row and not B's.
SELECT pg_temp.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');
DO $$
DECLARE
  n integer;
  seen_id uuid;
BEGIN
  SELECT count(*) INTO n FROM public.reference_requests;
  IF n <> 1 THEN
    RAISE EXCEPTION 'view_applications saw % rows, expected 1', n;
  END IF;
  SELECT id INTO seen_id FROM public.reference_requests;
  IF seen_id IS DISTINCT FROM 'ffffffff-ffff-4fff-8fff-fffffffffff1'::uuid THEN
    RAISE EXCEPTION 'view_applications saw the wrong row';
  END IF;
  SELECT count(*) INTO n
    FROM public.reference_requests
   WHERE id = 'ffffffff-ffff-4fff-8fff-fffffffffff2';
  IF n <> 0 THEN
    RAISE EXCEPTION 'view_applications saw the other program';
  END IF;
END $$;

-- Still cannot INSERT or UPDATE.
DO $$
BEGIN
  BEGIN
    INSERT INTO public.reference_requests (
      id, application_id, slot_id, referee_name, referee_email, token, status
    ) VALUES (
      'ffffffff-ffff-4fff-8fff-fffffffffff3',
      'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
      'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
      'New referee',
      'new@example.test',
      'token-new',
      'pending'
    );
    RAISE EXCEPTION 'view_applications inserted a reference request';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL;
    WHEN check_violation THEN NULL;
  END;
END $$;

DO $$
DECLARE
  n integer;
BEGIN
  UPDATE public.reference_requests
     SET relationship = 'tampered'
   WHERE id = 'ffffffff-ffff-4fff-8fff-fffffffffff1';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN
    RAISE EXCEPTION 'view_applications updated % reference request(s)', n;
  END IF;
END $$;
SELECT pg_temp.reset_user();

-- 2. approve_applications on A: same SELECT yes, write no, other program no.
SELECT pg_temp.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2');
DO $$
DECLARE
  n integer;
BEGIN
  SELECT count(*) INTO n FROM public.reference_requests;
  IF n <> 1 THEN
    RAISE EXCEPTION 'approve_applications saw % rows, expected 1', n;
  END IF;
  SELECT count(*) INTO n
    FROM public.reference_requests
   WHERE id = 'ffffffff-ffff-4fff-8fff-fffffffffff2';
  IF n <> 0 THEN
    RAISE EXCEPTION 'approve_applications saw the other program';
  END IF;
END $$;

DO $$
BEGIN
  BEGIN
    INSERT INTO public.reference_requests (
      id, application_id, slot_id, referee_name, referee_email, token, status
    ) VALUES (
      'ffffffff-ffff-4fff-8fff-fffffffffff4',
      'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
      'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
      'New referee',
      'new2@example.test',
      'token-new-2',
      'pending'
    );
    RAISE EXCEPTION 'approve_applications inserted a reference request';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL;
    WHEN check_violation THEN NULL;
  END;
END $$;

DO $$
DECLARE
  n integer;
BEGIN
  UPDATE public.reference_requests
     SET relationship = 'tampered'
   WHERE id = 'ffffffff-ffff-4fff-8fff-fffffffffff1';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN
    RAISE EXCEPTION 'approve_applications updated % reference request(s)', n;
  END IF;
END $$;
SELECT pg_temp.reset_user();

-- 3. manage_enrollments-only is still denied (not on the application_responses SELECT policy).
SELECT pg_temp.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3');
DO $$
DECLARE
  n integer;
BEGIN
  SELECT count(*) INTO n FROM public.reference_requests;
  IF n <> 0 THEN
    RAISE EXCEPTION 'manage_enrollments-only saw % staff rows', n;
  END IF;
END $$;

DO $$
BEGIN
  BEGIN
    INSERT INTO public.reference_requests (
      id, application_id, slot_id, referee_name, referee_email, token, status
    ) VALUES (
      'ffffffff-ffff-4fff-8fff-fffffffffff5',
      'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
      'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
      'New referee',
      'new3@example.test',
      'token-new-3',
      'pending'
    );
    RAISE EXCEPTION 'manage_enrollments-only inserted a reference request';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL;
    WHEN check_violation THEN NULL;
  END;
END $$;

DO $$
DECLARE
  n integer;
BEGIN
  UPDATE public.reference_requests
     SET relationship = 'tampered'
   WHERE id = 'ffffffff-ffff-4fff-8fff-fffffffffff1';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN
    RAISE EXCEPTION 'manage_enrollments-only updated % reference request(s)', n;
  END IF;
END $$;
SELECT pg_temp.reset_user();

-- 4. schools.manage on A still reads and writes A's row (regression), not B's.
SELECT pg_temp.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4');
DO $$
DECLARE
  n integer;
BEGIN
  SELECT count(*) INTO n FROM public.reference_requests;
  IF n <> 1 THEN
    RAISE EXCEPTION 'schools.manage saw % rows, expected 1', n;
  END IF;
  SELECT count(*) INTO n
    FROM public.reference_requests
   WHERE id = 'ffffffff-ffff-4fff-8fff-fffffffffff2';
  IF n <> 0 THEN
    RAISE EXCEPTION 'schools.manage saw the other program';
  END IF;
END $$;

DO $$
DECLARE
  n integer;
BEGIN
  UPDATE public.reference_requests
     SET relationship = 'manager-ok'
   WHERE id = 'ffffffff-ffff-4fff-8fff-fffffffffff1';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN
    RAISE EXCEPTION 'schools.manage could not update its program row (count %)', n;
  END IF;
END $$;
SELECT pg_temp.reset_user();

-- Confirm the write happened as the table owner, then restore.
UPDATE public.reference_requests
   SET relationship = NULL
 WHERE id = 'ffffffff-ffff-4fff-8fff-fffffffffff1'
   AND relationship IS DISTINCT FROM 'manager-ok';

DO $$
BEGIN
  IF (SELECT relationship FROM public.reference_requests
       WHERE id = 'ffffffff-ffff-4fff-8fff-fffffffffff1')
     IS DISTINCT FROM 'manager-ok' THEN
    RAISE EXCEPTION 'schools.manage update did not persist';
  END IF;
END $$;

UPDATE public.reference_requests
   SET relationship = NULL
 WHERE id = 'ffffffff-ffff-4fff-8fff-fffffffffff1';

-- 5. The applicant can still read their own row, not the other program.
SELECT pg_temp.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5');
DO $$
DECLARE
  n integer;
BEGIN
  SELECT count(*) INTO n FROM public.reference_requests;
  IF n <> 1 THEN
    RAISE EXCEPTION 'applicant saw % rows, expected 1', n;
  END IF;
  SELECT count(*) INTO n
    FROM public.reference_requests
   WHERE id = 'ffffffff-ffff-4fff-8fff-fffffffffff2';
  IF n <> 0 THEN
    RAISE EXCEPTION 'applicant saw the other program';
  END IF;
END $$;
SELECT pg_temp.reset_user();

-- 6. Rollback restores the 223 SELECT, then 485 can be reapplied.
\ir ../rollbacks/485_reference_requests_staff_select.sql

SELECT pg_temp.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');
DO $$
DECLARE
  n integer;
BEGIN
  SELECT count(*) INTO n FROM public.reference_requests;
  IF n <> 0 THEN
    RAISE EXCEPTION 'after rollback, view_applications still saw % rows', n;
  END IF;
END $$;
SELECT pg_temp.reset_user();

\ir ../migrations/485_reference_requests_staff_select.sql

SELECT pg_temp.as_user('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1');
DO $$
DECLARE
  n integer;
BEGIN
  SELECT count(*) INTO n FROM public.reference_requests;
  IF n <> 1 THEN
    RAISE EXCEPTION 'reapply did not restore view_applications SELECT (got %)', n;
  END IF;
END $$;
SELECT pg_temp.reset_user();

-- reference_request_access body must still be the 223 has_schools_access-only helper.
DO $$
DECLARE
  def text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO def
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname = 'reference_request_access'
     AND pg_get_function_identity_arguments(p.oid) = 'app_id uuid';
  IF def IS NULL THEN
    RAISE EXCEPTION 'reference_request_access(app_id uuid) is missing';
  END IF;
  IF def NOT LIKE '%has_schools_access(ar.program_id)%' THEN
    RAISE EXCEPTION 'reference_request_access no longer uses has_schools_access';
  END IF;
  IF def LIKE '%view_applications%' OR def LIKE '%approve_applications%' THEN
    RAISE EXCEPTION '485 changed reference_request_access()';
  END IF;
END $$;

\echo 'reference_requests staff SELECT RLS checks passed'
