-- ============================================================
-- Self-Contained PG 17 Test Suite: LMS Wave B (542–544)
-- ============================================================
-- Run from repo root against any fresh Postgres 17 database:
--   psql -v ON_ERROR_STOP=1 -f supabase/scripts/tests/lms_wave_b_542_544.sql
--
-- Covers:
--   1. Minimal parent schema & Wave A helper stubs
--   2. Apply 542 -> 543 -> 544 + idempotent re-apply
--   3. 542 positive & negative security / anti-cheat / anti-forgery /
--      M1 show_answers_after_submit / M2 auto-grade clobber / S1 helper
--      revocation / S4 inactive / S5 due_at+time_limit+timestamps / S6 lock
--   4. 543 lesson progress integrity, S4 inactive, S5 timestamps, RLS & RPC
--   5. 544 attachment S2 bucket/path, S3 embed_url, S7 immutable parent, RLS
--   6. Rollback 544 -> 543 -> 542 + clean-drop verification
--   7. Clean re-apply 542 -> 543 -> 544
-- ============================================================

\set ON_ERROR_STOP on
\pset pager off

-- ------------------------------------------------------------
-- 0. Roles, auth schema, and minimal parent stubs (305/310/540)
-- ------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
  END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS auth;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION auth.uid()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TABLE IF NOT EXISTS public.users (
  id             uuid PRIMARY KEY,
  first_name     text NOT NULL,
  last_name      text NOT NULL,
  preferred_name text,
  is_active      boolean NOT NULL DEFAULT true,
  is_admin_flag  boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS public.programs (
  id   uuid PRIMARY KEY,
  name text NOT NULL
);

CREATE TABLE IF NOT EXISTS public.enrollments (
  id         uuid PRIMARY KEY,
  program_id uuid NOT NULL REFERENCES public.programs(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  status     text NOT NULL DEFAULT 'enrolled',
  removed_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.lms_courses (
  id         uuid PRIMARY KEY,
  program_id uuid NOT NULL REFERENCES public.programs(id) ON DELETE CASCADE,
  title      text NOT NULL,
  published  boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS public.lms_modules (
  id        uuid PRIMARY KEY,
  course_id uuid NOT NULL REFERENCES public.lms_courses(id) ON DELETE CASCADE,
  title     text NOT NULL,
  published boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS public.lms_lessons (
  id        uuid PRIMARY KEY,
  module_id uuid NOT NULL REFERENCES public.lms_modules(id) ON DELETE CASCADE,
  title     text NOT NULL,
  published boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS public._test_acl (
  user_id    uuid NOT NULL,
  program_id uuid,
  cap        text NOT NULL
);

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE((SELECT u.is_admin_flag FROM public.users u WHERE u.id = auth.uid()), false);
$$;

CREATE OR REPLACE FUNCTION public.lms_caller_is_active()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users u
     WHERE u.id = auth.uid()
       AND u.is_active IS NOT FALSE
  );
$$;

CREATE OR REPLACE FUNCTION public.lms_enrollment_is_mine(target_enrollment_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.enrollments e
     WHERE e.id = target_enrollment_id
       AND e.user_id = auth.uid()
  );
$$;

-- Deliberately matches 305 lms_can_read_published (does NOT check is_active)
-- so S4 tests prove 542/543/544 enforce lms_caller_is_active() themselves.
CREATE OR REPLACE FUNCTION public.lms_can_read_published(target_program_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.enrollments e
     WHERE e.program_id = target_program_id
       AND e.user_id = auth.uid()
       AND e.removed_at IS NULL
       AND e.status NOT IN ('dismissed', 'decided_to_leave')
  )
  OR EXISTS (
    SELECT 1 FROM public._test_acl a
     WHERE a.user_id = auth.uid()
       AND (a.program_id = target_program_id OR a.program_id IS NULL)
       AND a.cap IN ('manage', 'grade', 'view', 'training_manage', 'training_view')
  );
$$;

CREATE OR REPLACE FUNCTION public.lms_can_manage_program(target_program_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.lms_caller_is_active() AND EXISTS (
    SELECT 1 FROM public._test_acl a
     WHERE a.user_id = auth.uid()
       AND (a.program_id = target_program_id OR a.program_id IS NULL)
       AND a.cap IN ('manage', 'training_manage')
  );
$$;

CREATE OR REPLACE FUNCTION public.lms_can_view_program(target_program_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.lms_caller_is_active() AND EXISTS (
    SELECT 1 FROM public._test_acl a
     WHERE a.user_id = auth.uid()
       AND (a.program_id = target_program_id OR a.program_id IS NULL)
       AND a.cap IN ('manage', 'grade', 'view', 'training_manage', 'training_view')
  );
$$;

CREATE OR REPLACE FUNCTION public.lms_can_grade_program(target_program_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.lms_caller_is_active() AND EXISTS (
    SELECT 1 FROM public._test_acl a
     WHERE a.user_id = auth.uid()
       AND (a.program_id = target_program_id OR a.program_id IS NULL)
       AND a.cap IN ('manage', 'grade', 'training_manage')
  );
$$;

CREATE OR REPLACE FUNCTION public.lms_can_read_submissions_program(target_program_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.lms_caller_is_active() AND EXISTS (
    SELECT 1 FROM public._test_acl a
     WHERE a.user_id = auth.uid()
       AND (a.program_id = target_program_id OR a.program_id IS NULL)
       AND a.cap IN ('manage', 'grade', 'training_manage', 'training_view')
  );
$$;

CREATE OR REPLACE FUNCTION public.lms_can_manage_course(target_course_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.lms_courses c
     WHERE c.id = target_course_id
       AND public.lms_can_manage_program(c.program_id)
  );
$$;

CREATE OR REPLACE FUNCTION public.lms_can_view_course(target_course_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.lms_courses c
     WHERE c.id = target_course_id
       AND (
         public.lms_can_view_program(c.program_id)
         OR (c.published AND public.lms_can_read_published(c.program_id))
       )
  );
$$;

GRANT EXECUTE ON FUNCTION
  public.is_admin(),
  public.lms_caller_is_active(),
  public.lms_enrollment_is_mine(uuid),
  public.lms_can_read_published(uuid),
  public.lms_can_manage_program(uuid),
  public.lms_can_view_program(uuid),
  public.lms_can_grade_program(uuid),
  public.lms_can_read_submissions_program(uuid),
  public.lms_can_manage_course(uuid),
  public.lms_can_view_course(uuid)
TO authenticated, service_role;

-- ------------------------------------------------------------
-- 1. Apply 542 -> 543 -> 544 and re-apply for idempotency
-- ------------------------------------------------------------
\i supabase/migrations/542_lms_quizzes_questions_attempts.sql
\i supabase/migrations/543_lms_lesson_progress.sql
\i supabase/migrations/544_lms_lesson_media_attachments.sql

-- Idempotent re-apply
\i supabase/migrations/542_lms_quizzes_questions_attempts.sql
\i supabase/migrations/543_lms_lesson_progress.sql
\i supabase/migrations/544_lms_lesson_media_attachments.sql

-- ------------------------------------------------------------
-- 2. Seed fixtures
-- ------------------------------------------------------------
INSERT INTO public.users (id, first_name, last_name, preferred_name, is_active, is_admin_flag) VALUES
  ('10000000-0000-0000-0000-000000000001', 'Admin',    'User',    NULL,  true,  true),
  ('10000000-0000-0000-0000-000000000002', 'Training', 'Manager', NULL,  true,  false),
  ('10000000-0000-0000-0000-000000000003', 'School',   'Grader',  NULL,  true,  false),
  ('10000000-0000-0000-0000-000000000004', 'Training', 'Viewer',  NULL,  true,  false),
  ('10000000-0000-0000-0000-000000000005', 'Student',  'Alpha',   'Al',  true,  false),
  ('10000000-0000-0000-0000-000000000006', 'Student',  'Beta',    NULL,  true,  false),
  ('10000000-0000-0000-0000-000000000007', 'Outsider', 'User',    NULL,  true,  false),
  ('10000000-0000-0000-0000-000000000008', 'Inactive', 'Student', NULL,  false, false)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.programs (id, name) VALUES
  ('20000000-0000-0000-0000-000000000001', 'DTS 2026'),
  ('20000000-0000-0000-0000-000000000002', 'SBS 2026')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public._test_acl (user_id, program_id, cap) VALUES
  ('10000000-0000-0000-0000-000000000001', NULL,                                   'training_manage'),
  ('10000000-0000-0000-0000-000000000002', NULL,                                   'training_manage'),
  ('10000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000001', 'grade'),
  ('10000000-0000-0000-0000-000000000004', NULL,                                   'training_view');

INSERT INTO public.enrollments (id, program_id, user_id, status, removed_at) VALUES
  ('30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000005', 'enrolled',  NULL),
  ('30000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000006', 'enrolled',  NULL),
  ('30000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000006', 'enrolled',  NULL),
  ('30000000-0000-0000-0000-000000000004', '20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000008', 'enrolled',  NULL),
  ('30000000-0000-0000-0000-000000000005', '20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000003', 'enrolled',  NULL)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.lms_courses (id, program_id, title, published) VALUES
  ('40000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'DTS Foundations', true),
  ('40000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000002', 'SBS Hermeneutics', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.lms_modules (id, course_id, title, published) VALUES
  ('50000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000001', 'Week 1', true),
  ('50000000-0000-0000-0000-000000000002', '40000000-0000-0000-0000-000000000002', 'SBS Mod 1', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.lms_lessons (id, module_id, title, published) VALUES
  ('60000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001', 'Lesson 1 (Published)', true),
  ('60000000-0000-0000-0000-000000000002', '50000000-0000-0000-0000-000000000001', 'Lesson 2 (Published)', true),
  ('60000000-0000-0000-0000-000000000003', '50000000-0000-0000-0000-000000000001', 'Lesson 3 (Draft)',     false),
  ('60000000-0000-0000-0000-000000000004', '50000000-0000-0000-0000-000000000002', 'SBS Lesson 1',         true)
ON CONFLICT (id) DO NOTHING;

-- ------------------------------------------------------------
-- 3. Assertion harness
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public._test_results (
  seq   serial PRIMARY KEY,
  name  text NOT NULL,
  ok    boolean NOT NULL,
  note  text
);

CREATE OR REPLACE PROCEDURE public._assert(p_name text, p_cond boolean, p_note text DEFAULT NULL)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public._test_results (name, ok, note) VALUES (p_name, COALESCE(p_cond, false), p_note);
  IF NOT COALESCE(p_cond, false) THEN
    RAISE EXCEPTION 'ASSERT FAILED: % (%)', p_name, COALESCE(p_note, 'false');
  END IF;
END;
$$;

-- ------------------------------------------------------------
-- 4. Test Suite Execution
-- ------------------------------------------------------------
DO $$
DECLARE
  u_admin    constant uuid := '10000000-0000-0000-0000-000000000001';
  u_mgr      constant uuid := '10000000-0000-0000-0000-000000000002';
  u_grader   constant uuid := '10000000-0000-0000-0000-000000000003';
  u_viewer   constant uuid := '10000000-0000-0000-0000-000000000004';
  u_stu_a    constant uuid := '10000000-0000-0000-0000-000000000005';
  u_stu_b    constant uuid := '10000000-0000-0000-0000-000000000006';
  u_outsider constant uuid := '10000000-0000-0000-0000-000000000007';
  u_inactive constant uuid := '10000000-0000-0000-0000-000000000008';

  e_stu_a    constant uuid := '30000000-0000-0000-0000-000000000001';
  e_stu_b    constant uuid := '30000000-0000-0000-0000-000000000002';
  e_stu_b_c2 constant uuid := '30000000-0000-0000-0000-000000000003';
  e_inactive constant uuid := '30000000-0000-0000-0000-000000000004';
  e_grader   constant uuid := '30000000-0000-0000-0000-000000000005';

  c1         constant uuid := '40000000-0000-0000-0000-000000000001';
  c2         constant uuid := '40000000-0000-0000-0000-000000000002';
  m1         constant uuid := '50000000-0000-0000-0000-000000000001';
  m2         constant uuid := '50000000-0000-0000-0000-000000000002';
  l1         constant uuid := '60000000-0000-0000-0000-000000000001';
  l2         constant uuid := '60000000-0000-0000-0000-000000000002';
  l3_draft   constant uuid := '60000000-0000-0000-0000-000000000003';
  l4_c2      constant uuid := '60000000-0000-0000-0000-000000000004';

  v_quiz_pub   uuid;
  v_quiz_draft uuid;
  v_quiz_obj   uuid;
  v_quiz_past  uuid;
  v_quiz_timed uuid;
  v_q_mc       uuid;
  v_q_ms       uuid;
  v_q_tf       uuid;
  v_q_sa       uuid;
  v_q_obj_mc   uuid;
  v_att_a1     uuid;
  v_att_obj    uuid;
  v_att_timed  uuid;
  v_att_grader uuid;
  v_ans_mc     uuid;
  v_ans_tf     uuid;
  v_ans_sa     uuid;
  v_attach_vid uuid;
  v_attach_fil uuid;
  v_attach_drf uuid;
  v_cnt        integer;
  v_res        jsonb;
  v_rec        record;
  v_threw      boolean;
  v_created_by uuid;
  v_bool       boolean;
BEGIN
  -- ==========================================================
  -- A. Privilege checks: anon zero access + S1 internal helpers
  -- ==========================================================
  CALL public._assert('anon_no_select_lms_quizzes', NOT has_table_privilege('anon', 'public.lms_quizzes', 'SELECT'));
  CALL public._assert('anon_no_select_lms_quiz_questions', NOT has_table_privilege('anon', 'public.lms_quiz_questions', 'SELECT'));
  CALL public._assert('anon_no_select_lms_quiz_question_keys', NOT has_table_privilege('anon', 'public.lms_quiz_question_keys', 'SELECT'));
  CALL public._assert('anon_no_select_lms_quiz_attempts', NOT has_table_privilege('anon', 'public.lms_quiz_attempts', 'SELECT'));
  CALL public._assert('anon_no_select_lms_quiz_answers', NOT has_table_privilege('anon', 'public.lms_quiz_answers', 'SELECT'));
  CALL public._assert('anon_no_select_lms_quiz_answers_view', NOT has_table_privilege('anon', 'public.lms_quiz_answers_view', 'SELECT'));
  CALL public._assert('anon_no_select_lms_lesson_progress', NOT has_table_privilege('anon', 'public.lms_lesson_progress', 'SELECT'));
  CALL public._assert('anon_no_select_lms_course_progress_summary', NOT has_table_privilege('anon', 'public.lms_course_progress_summary', 'SELECT'));
  CALL public._assert('anon_no_select_lms_lesson_attachments', NOT has_table_privilege('anon', 'public.lms_lesson_attachments', 'SELECT'));
  CALL public._assert('anon_no_select_autograde_tx', NOT has_table_privilege('anon', 'public._lms_autograde_tx', 'SELECT'));
  CALL public._assert('auth_no_insert_autograde_tx', NOT has_table_privilege('authenticated', 'public._lms_autograde_tx', 'INSERT'));
  CALL public._assert('anon_no_exec_autograde', NOT has_function_privilege('anon', 'public.lms_auto_grade_quiz_attempt(uuid)', 'EXECUTE'));
  CALL public._assert('anon_no_exec_answer_results', NOT has_function_privilege('anon', 'public.lms_quiz_answer_results(uuid)', 'EXECUTE'));
  CALL public._assert('anon_no_exec_progress_rows', NOT has_function_privilege('anon', 'public.lms_course_progress_rows(uuid)', 'EXECUTE'));

  -- S1: internal SECURITY DEFINER context helpers MUST NOT be executable by authenticated
  CALL public._assert('S1_auth_no_exec_quiz_attempt_context', NOT has_function_privilege('authenticated', 'public.lms_quiz_attempt_context(uuid, uuid)', 'EXECUTE'));
  CALL public._assert('S1_auth_no_exec_quiz_answer_context', NOT has_function_privilege('authenticated', 'public.lms_quiz_answer_context(uuid, uuid)', 'EXECUTE'));
  CALL public._assert('S1_auth_no_exec_quiz_validate_module_lesson', NOT has_function_privilege('authenticated', 'public.lms_quiz_validate_module_lesson(uuid, uuid, uuid)', 'EXECUTE'));
  CALL public._assert('S1_auth_no_exec_quiz_program_id', NOT has_function_privilege('authenticated', 'public.lms_quiz_program_id(uuid)', 'EXECUTE'));
  CALL public._assert('S1_auth_no_exec_lesson_progress_context', NOT has_function_privilege('authenticated', 'public.lms_lesson_progress_context(uuid, uuid, uuid)', 'EXECUTE'));
  CALL public._assert('S1_auth_no_exec_lesson_belongs_to_course', NOT has_function_privilege('authenticated', 'public.lms_lesson_belongs_to_course(uuid, uuid)', 'EXECUTE'));

  -- M1: direct column SELECT on grading columns of lms_quiz_answers revoked from authenticated
  CALL public._assert('M1_auth_no_col_select_is_correct', NOT has_column_privilege('authenticated', 'public.lms_quiz_answers', 'is_correct', 'SELECT'));
  CALL public._assert('M1_auth_no_col_select_points_awarded', NOT has_column_privilege('authenticated', 'public.lms_quiz_answers', 'points_awarded', 'SELECT'));
  CALL public._assert('M1_auth_no_col_select_feedback', NOT has_column_privilege('authenticated', 'public.lms_quiz_answers', 'feedback', 'SELECT'));

  -- ==========================================================
  -- B. 542: Quizzes, Questions & Staff-Only Answer Keys
  -- ==========================================================
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', u_mgr::text, true);

  -- B1: Published quiz with show_answers_after_submit = false (default)
  INSERT INTO public.lms_quizzes (course_id, module_id, lesson_id, title, status, max_attempts, passing_score_pct, show_answers_after_submit)
  VALUES (c1, m1, l1, 'Week 1 Quiz', 'published', 1, 70, false)
  RETURNING id, created_by INTO v_quiz_pub, v_created_by;
  CALL public._assert('542_quiz_created_by_autofill', v_created_by = u_mgr);

  -- B2: Draft quiz
  INSERT INTO public.lms_quizzes (course_id, title, status)
  VALUES (c1, 'Draft Quiz', 'draft')
  RETURNING id INTO v_quiz_draft;

  -- B3: Objective-only quiz with show_answers_after_submit = true
  INSERT INTO public.lms_quizzes (course_id, title, status, max_attempts, passing_score_pct, show_answers_after_submit)
  VALUES (c1, 'Objective Quiz', 'published', 2, 50, true)
  RETURNING id INTO v_quiz_obj;

  -- B3b: Past-due quiz & timed quiz for S5 tests
  INSERT INTO public.lms_quizzes (course_id, title, status, due_at)
  VALUES (c1, 'Past Due Quiz', 'published', now() - interval '2 days')
  RETURNING id INTO v_quiz_past;

  INSERT INTO public.lms_quizzes (course_id, title, status, time_limit_minutes)
  VALUES (c1, 'Timed Quiz', 'published', 15)
  RETURNING id INTO v_quiz_timed;

  -- B4: Forging created_by on quiz INSERT must fail
  v_threw := false;
  BEGIN
    INSERT INTO public.lms_quizzes (course_id, title, status, created_by)
    VALUES (c1, 'Forged Quiz', 'draft', u_admin);
  EXCEPTION WHEN insufficient_privilege THEN
    v_threw := true;
  END;
  CALL public._assert('542_quiz_created_by_forgery_blocked', v_threw);

  -- B5: Cross-course module_id on quiz INSERT must fail
  v_threw := false;
  BEGIN
    INSERT INTO public.lms_quizzes (course_id, module_id, title, status)
    VALUES (c1, m2, 'Bad Module Quiz', 'draft');
  EXCEPTION WHEN check_violation THEN
    v_threw := true;
  END;
  CALL public._assert('542_quiz_cross_course_module_blocked', v_threw);

  -- B6: Cross-course lesson_id on quiz INSERT must fail
  v_threw := false;
  BEGIN
    INSERT INTO public.lms_quizzes (course_id, lesson_id, title, status)
    VALUES (c1, l4_c2, 'Bad Lesson Quiz', 'draft');
  EXCEPTION WHEN check_violation THEN
    v_threw := true;
  END;
  CALL public._assert('542_quiz_cross_course_lesson_blocked', v_threw);

  -- B7: Manager adds MC, MS, TF, SA questions + staff-only keys
  INSERT INTO public.lms_quiz_questions (quiz_id, question_type, prompt, options_json, points, sort_order)
  VALUES (v_quiz_pub, 'multiple_choice', 'Capital of SA?', '["Pretoria","London","Paris"]'::jsonb, 2, 1)
  RETURNING id, created_by INTO v_q_mc, v_created_by;
  CALL public._assert('542_question_created_by_autofill', v_created_by = u_mgr);

  INSERT INTO public.lms_quiz_questions (quiz_id, question_type, prompt, options_json, points, sort_order)
  VALUES (v_quiz_pub, 'multi_select', 'Select Gospels', '["Matthew","Mark","Acts"]'::jsonb, 4, 2)
  RETURNING id INTO v_q_ms;

  INSERT INTO public.lms_quiz_questions (quiz_id, question_type, prompt, points, sort_order)
  VALUES (v_quiz_pub, 'true_false', 'Genesis is the first book.', 2, 3)
  RETURNING id INTO v_q_tf;

  INSERT INTO public.lms_quiz_questions (quiz_id, question_type, prompt, points, sort_order)
  VALUES (v_quiz_pub, 'short_answer', 'Summarize grace.', 2, 4)
  RETURNING id INTO v_q_sa;

  INSERT INTO public.lms_quiz_questions (quiz_id, question_type, prompt, options_json, points, sort_order)
  VALUES (v_quiz_obj, 'multiple_choice', '2+2?', '["3","4"]'::jsonb, 5, 1)
  RETURNING id INTO v_q_obj_mc;

  -- B8: Invalid MC question with < 2 options must fail CHECK
  v_threw := false;
  BEGIN
    INSERT INTO public.lms_quiz_questions (quiz_id, question_type, prompt, options_json, points)
    VALUES (v_quiz_pub, 'multiple_choice', 'One option only', '["Only"]'::jsonb, 1);
  EXCEPTION WHEN check_violation THEN
    v_threw := true;
  END;
  CALL public._assert('542_mc_min_2_options_enforced', v_threw);

  -- B9: Manager inserts answer keys in staff-only table
  INSERT INTO public.lms_quiz_question_keys (question_id, correct_answer_json, explanation) VALUES
    (v_q_mc,     '"Pretoria"'::jsonb,          'Administrative capital'),
    (v_q_ms,     '["Matthew","Mark"]'::jsonb,  'Two synoptic gospels'),
    (v_q_tf,     'true'::jsonb,                'Genesis 1:1'),
    (v_q_obj_mc, '"4"'::jsonb,                 'Basic math');

  -- B10: Student Alpha visibility checks
  PERFORM set_config('request.jwt.claim.sub', u_stu_a::text, true);

  SELECT count(*) INTO v_cnt FROM public.lms_quizzes;
  CALL public._assert('542_student_sees_only_published_quizzes', v_cnt = 4, format('got %s', v_cnt));

  SELECT count(*) INTO v_cnt FROM public.lms_quiz_questions WHERE quiz_id = v_quiz_pub;
  CALL public._assert('542_student_sees_published_quiz_questions', v_cnt = 4);

  SELECT count(*) INTO v_cnt FROM public.lms_quiz_question_keys;
  CALL public._assert('542_student_cannot_read_answer_keys', v_cnt = 0, format('leaked %s keys', v_cnt));

  -- Outsider sees zero quizzes
  PERFORM set_config('request.jwt.claim.sub', u_outsider::text, true);
  SELECT count(*) INTO v_cnt FROM public.lms_quizzes;
  CALL public._assert('542_outsider_sees_zero_quizzes', v_cnt = 0);

  -- Grader CAN read answer keys
  PERFORM set_config('request.jwt.claim.sub', u_grader::text, true);
  SELECT count(*) INTO v_cnt FROM public.lms_quiz_question_keys;
  CALL public._assert('542_grader_can_read_answer_keys', v_cnt = 4);

  -- Training viewer CANNOT read answer keys
  PERFORM set_config('request.jwt.claim.sub', u_viewer::text, true);
  SELECT count(*) INTO v_cnt FROM public.lms_quiz_question_keys;
  CALL public._assert('542_viewer_cannot_read_answer_keys', v_cnt = 0);

  -- ==========================================================
  -- C. 542: Attempts, Answers, Anti-Cheat, M1, M2, S4, S5, S6
  -- ==========================================================
  PERFORM set_config('request.jwt.claim.sub', u_stu_a::text, true);

  -- C1: Student cannot start attempt on draft quiz
  v_threw := false;
  BEGIN
    INSERT INTO public.lms_quiz_attempts (quiz_id, enrollment_id, student_user_id)
    VALUES (v_quiz_draft, e_stu_a, u_stu_a);
  EXCEPTION WHEN insufficient_privilege THEN
    v_threw := true;
  END;
  CALL public._assert('542_student_blocked_from_draft_quiz_attempt', v_threw);

  -- S5: Student cannot start attempt after quiz due_at
  v_threw := false;
  BEGIN
    INSERT INTO public.lms_quiz_attempts (quiz_id, enrollment_id, student_user_id)
    VALUES (v_quiz_past, e_stu_a, u_stu_a);
  EXCEPTION WHEN check_violation THEN
    v_threw := true;
  END;
  CALL public._assert('S5_542_past_due_quiz_attempt_blocked', v_threw);

  -- C2: Student cannot forge score/status on INSERT
  v_threw := false;
  BEGIN
    INSERT INTO public.lms_quiz_attempts (quiz_id, enrollment_id, student_user_id, score_points)
    VALUES (v_quiz_pub, e_stu_a, u_stu_a, 100);
  EXCEPTION WHEN insufficient_privilege THEN
    v_threw := true;
  END;
  CALL public._assert('542_student_cannot_forge_score_on_insert', v_threw);

  -- C3: Student cannot create attempt for another student's enrollment
  v_threw := false;
  BEGIN
    INSERT INTO public.lms_quiz_attempts (quiz_id, enrollment_id, student_user_id)
    VALUES (v_quiz_pub, e_stu_b, u_stu_a);
  EXCEPTION WHEN check_violation OR insufficient_privilege THEN
    v_threw := true;
  END;
  CALL public._assert('542_student_cannot_use_other_enrollment', v_threw);

  -- S5: Student attempting to forge started_at = '2030-01-01' gets pinned to server now()
  INSERT INTO public.lms_quiz_attempts (quiz_id, enrollment_id, student_user_id, attempt_no, started_at)
  VALUES (v_quiz_pub, e_stu_a, u_stu_a, 1, '2030-01-01 00:00:00+00'::timestamptz)
  RETURNING id INTO v_att_a1;
  SELECT * INTO v_rec FROM public.lms_quiz_attempts WHERE id = v_att_a1;
  CALL public._assert('S5_542_student_started_at_pinned_to_now', abs(extract(epoch FROM (now() - v_rec.started_at))) < 10, v_rec.started_at::text);

  -- C5 / S6: Second attempt blocked by max_attempts = 1 (serialized via advisory xact lock)
  v_threw := false;
  BEGIN
    INSERT INTO public.lms_quiz_attempts (quiz_id, enrollment_id, student_user_id, attempt_no)
    VALUES (v_quiz_pub, e_stu_a, u_stu_a, 2);
  EXCEPTION WHEN check_violation THEN
    v_threw := true;
  END;
  CALL public._assert('542_max_attempts_enforced', v_threw);

  -- C6: Student cannot insert answer for question from another quiz
  v_threw := false;
  BEGIN
    INSERT INTO public.lms_quiz_answers (attempt_id, question_id, answer_json)
    VALUES (v_att_a1, v_q_obj_mc, '"4"'::jsonb);
  EXCEPTION WHEN check_violation THEN
    v_threw := true;
  END;
  CALL public._assert('542_cross_quiz_answer_question_blocked', v_threw);

  -- C7: Student cannot forge points_awarded on answer INSERT
  v_threw := false;
  BEGIN
    INSERT INTO public.lms_quiz_answers (attempt_id, question_id, answer_json, points_awarded)
    VALUES (v_att_a1, v_q_mc, '"Pretoria"'::jsonb, 2);
  EXCEPTION WHEN insufficient_privilege THEN
    v_threw := true;
  END;
  CALL public._assert('542_student_cannot_forge_answer_points_on_insert', v_threw);

  -- C8: Student inserts valid answers (multi_select in reverse order)
  INSERT INTO public.lms_quiz_answers (attempt_id, question_id, answer_json)
  VALUES (v_att_a1, v_q_mc, '"Pretoria"'::jsonb) RETURNING id INTO v_ans_mc;
  INSERT INTO public.lms_quiz_answers (attempt_id, question_id, answer_json)
  VALUES (v_att_a1, v_q_ms, '["Mark","Matthew"]'::jsonb);
  INSERT INTO public.lms_quiz_answers (attempt_id, question_id, answer_json)
  VALUES (v_att_a1, v_q_tf, 'false'::jsonb) RETURNING id INTO v_ans_tf;
  INSERT INTO public.lms_quiz_answers (attempt_id, question_id, answer_json)
  VALUES (v_att_a1, v_q_sa, '"Unmerited favor"'::jsonb) RETURNING id INTO v_ans_sa;

  -- C9: Auto-grade BEFORE submit must fail
  v_threw := false;
  BEGIN
    PERFORM public.lms_auto_grade_quiz_attempt(v_att_a1);
  EXCEPTION WHEN invalid_parameter_value THEN
    v_threw := true;
  END;
  CALL public._assert('542_autograde_before_submit_blocked', v_threw);

  -- C10: Student cannot forge score while submitting
  v_threw := false;
  BEGIN
    UPDATE public.lms_quiz_attempts
       SET status = 'submitted', score_points = 10
     WHERE id = v_att_a1;
  EXCEPTION WHEN insufficient_privilege THEN
    v_threw := true;
  END;
  CALL public._assert('542_student_cannot_forge_score_on_submit', v_threw);

  -- C11 / S5: Student submits attempt (backdated submitted_at pinned to server now())
  UPDATE public.lms_quiz_attempts
     SET status = 'submitted', submitted_at = '2020-01-01 00:00:00+00'::timestamptz
   WHERE id = v_att_a1;
  SELECT * INTO v_rec FROM public.lms_quiz_attempts WHERE id = v_att_a1;
  CALL public._assert('S5_542_student_submitted_at_pinned_to_now', v_rec.status = 'submitted' AND abs(extract(epoch FROM (now() - v_rec.submitted_at))) < 10);

  -- C12: Student cannot edit answer after submit
  UPDATE public.lms_quiz_answers
     SET answer_json = '"Hacked"'::jsonb
   WHERE id = v_ans_mc;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  CALL public._assert('542_student_cannot_edit_answer_after_submit', v_cnt = 0);

  -- C13: Student cannot revert attempt status after submit
  UPDATE public.lms_quiz_attempts
     SET status = 'in_progress', submitted_at = NULL
   WHERE id = v_att_a1;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  CALL public._assert('542_student_cannot_revert_attempt_after_submit', v_cnt = 0);

  -- C14: Student cannot delete own attempt to bypass max_attempts
  DELETE FROM public.lms_quiz_attempts WHERE id = v_att_a1;
  GET DIAGNOSTICS v_cnt = ROW_COUNT;
  CALL public._assert('542_student_cannot_delete_attempt', v_cnt = 0);

  -- C15: Student B cannot see Student A's attempt or auto-grade it
  PERFORM set_config('request.jwt.claim.sub', u_stu_b::text, true);
  SELECT count(*) INTO v_cnt FROM public.lms_quiz_attempts WHERE id = v_att_a1;
  CALL public._assert('542_student_b_cannot_read_student_a_attempt', v_cnt = 0);
  v_threw := false;
  BEGIN
    PERFORM public.lms_auto_grade_quiz_attempt(v_att_a1);
  EXCEPTION WHEN insufficient_privilege THEN
    v_threw := true;
  END;
  CALL public._assert('542_student_b_cannot_autograde_student_a', v_threw);

  -- C16: Student A calls auto-grade ONCE on mixed quiz (show_answers_after_submit = false)
  PERFORM set_config('request.jwt.claim.sub', u_stu_a::text, true);
  v_res := public.lms_auto_grade_quiz_attempt(v_att_a1);
  CALL public._assert(
    '542_autograde_mixed_quiz_scores_objective_leaves_sa',
    (v_res->>'status') = 'submitted'
    AND (v_res->>'score_points')::numeric = 6
    AND (v_res->>'max_points')::numeric = 10
    AND (v_res->>'auto_graded_count')::int = 3
    AND (v_res->>'pending_manual_count')::int = 1
    AND (v_res->'passed') = 'null'::jsonb,
    v_res::text
  );

  -- M1 REGRESSION: Direct SELECT on lms_quiz_answers.is_correct MUST fail with 42501
  v_threw := false;
  BEGIN
    EXECUTE 'SELECT is_correct FROM public.lms_quiz_answers LIMIT 1' INTO v_bool;
  EXCEPTION WHEN insufficient_privilege THEN
    v_threw := true;
  END;
  CALL public._assert('M1_direct_select_is_correct_denied', v_threw);

  -- M1 REGRESSION: lms_quiz_answers_view hides is_correct/points_awarded/feedback when show_answers_after_submit = false
  SELECT * INTO v_rec FROM public.lms_quiz_answers_view WHERE id = v_ans_mc;
  CALL public._assert(
    'M1_view_hides_grading_cols_when_show_answers_false',
    v_rec.id = v_ans_mc
    AND v_rec.answer_json = '"Pretoria"'::jsonb
    AND v_rec.is_correct IS NULL
    AND v_rec.points_awarded IS NULL
    AND v_rec.feedback IS NULL
  );

  -- M2 REGRESSION: Student CANNOT re-run auto-grade a second time after objective answers were already graded
  v_threw := false;
  BEGIN
    PERFORM public.lms_auto_grade_quiz_attempt(v_att_a1);
  EXCEPTION WHEN insufficient_privilege THEN
    v_threw := true;
  END;
  CALL public._assert('M2_student_cannot_rerun_autograde', v_threw);

  -- C17 + M1 positive: Objective-only quiz with show_answers_after_submit = true reveals grading cols in view
  INSERT INTO public.lms_quiz_attempts (quiz_id, enrollment_id, student_user_id)
  VALUES (v_quiz_obj, e_stu_a, u_stu_a) RETURNING id INTO v_att_obj;
  INSERT INTO public.lms_quiz_answers (attempt_id, question_id, answer_json)
  VALUES (v_att_obj, v_q_obj_mc, '"4"'::jsonb);
  UPDATE public.lms_quiz_attempts SET status = 'submitted' WHERE id = v_att_obj;
  v_res := public.lms_auto_grade_quiz_attempt(v_att_obj);
  CALL public._assert(
    '542_autograde_objective_only_completes_and_passes',
    (v_res->>'status') = 'graded'
    AND (v_res->>'percentage')::numeric = 100
    AND (v_res->>'passed')::boolean = true,
    v_res::text
  );
  SELECT * INTO v_rec FROM public.lms_quiz_answer_results(v_att_obj) LIMIT 1;
  CALL public._assert(
    'M1_view_shows_grading_cols_when_show_answers_true',
    v_rec.is_correct = true AND v_rec.points_awarded = 5
  );

  -- S5: time_limit_minutes enforcement on submit
  INSERT INTO public.lms_quiz_attempts (quiz_id, enrollment_id, student_user_id)
  VALUES (v_quiz_timed, e_stu_a, u_stu_a) RETURNING id INTO v_att_timed;
  RESET ROLE;
  UPDATE public.lms_quiz_attempts SET started_at = now() - interval '30 minutes' WHERE id = v_att_timed;
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claim.sub', u_stu_a::text, true);
  v_threw := false;
  BEGIN
    UPDATE public.lms_quiz_attempts SET status = 'submitted' WHERE id = v_att_timed;
  EXCEPTION WHEN check_violation THEN
    v_threw := true;
  END;
  CALL public._assert('S5_542_time_limit_exceeded_blocks_submit', v_threw);

  -- S4: Deactivated student cannot start a quiz attempt
  PERFORM set_config('request.jwt.claim.sub', u_inactive::text, true);
  v_threw := false;
  BEGIN
    INSERT INTO public.lms_quiz_attempts (quiz_id, enrollment_id, student_user_id)
    VALUES (v_quiz_obj, e_inactive, u_inactive);
  EXCEPTION WHEN insufficient_privilege THEN
    v_threw := true;
  END;
  CALL public._assert('S4_542_inactive_student_blocked_from_attempt', v_threw);

  -- C18..C22 + M2 appeal regression: Grader grades short_answer & accepts TF appeal
  PERFORM set_config('request.jwt.claim.sub', u_grader::text, true);
  v_threw := false;
  BEGIN
    UPDATE public.lms_quiz_answers
       SET answer_json = '"Tampered"'::jsonb, points_awarded = 2
     WHERE id = v_ans_sa;
  EXCEPTION WHEN insufficient_privilege THEN
    v_threw := true;
  END;
  CALL public._assert('542_grader_cannot_mutate_student_answer_json', v_threw);

  v_threw := false;
  BEGIN
    UPDATE public.lms_quiz_answers
       SET points_awarded = 2, is_correct = true, graded_by = u_admin
     WHERE id = v_ans_sa;
  EXCEPTION WHEN insufficient_privilege THEN
    v_threw := true;
  END;
  CALL public._assert('542_grader_cannot_forge_graded_by', v_threw);

  -- Grader grades SA and accepts appeal on TF
  UPDATE public.lms_quiz_answers
     SET points_awarded = 2, is_correct = true, feedback = 'Well said'
   WHERE id = v_ans_sa;
  UPDATE public.lms_quiz_answers
     SET points_awarded = 2, is_correct = true, feedback = 'Accepted on appeal'
   WHERE id = v_ans_tf;

  -- Grader reads grading cols cleanly via lms_quiz_answers_view even when show_answers_after_submit = false
  SELECT * INTO v_rec FROM public.lms_quiz_answers_view WHERE id = v_ans_sa;
  CALL public._assert('M1_grader_sees_grading_cols_in_view', v_rec.graded_by = u_grader AND v_rec.points_awarded = 2 AND v_rec.feedback = 'Well said');

  v_threw := false;
  BEGIN
    UPDATE public.lms_quiz_attempts
       SET status = 'in_progress', submitted_at = NULL
     WHERE id = v_att_a1;
  EXCEPTION WHEN insufficient_privilege THEN
    v_threw := true;
  END;
  CALL public._assert('542_grader_cannot_revert_submitted_attempt', v_threw);

  UPDATE public.lms_quiz_attempts
     SET status = 'graded', score_points = 10, max_points = 10, percentage = 100, passed = true
   WHERE id = v_att_a1;
  SELECT * INTO v_rec FROM public.lms_quiz_attempts WHERE id = v_att_a1;
  CALL public._assert('542_grader_finalizes_attempt_pins_graded_by', v_rec.status = 'graded' AND v_rec.graded_by = u_grader);

  -- M2 REGRESSION: Student CANNOT undo grader's appeal by calling lms_auto_grade_quiz_attempt
  PERFORM set_config('request.jwt.claim.sub', u_stu_a::text, true);
  v_threw := false;
  BEGIN
    PERFORM public.lms_auto_grade_quiz_attempt(v_att_a1);
  EXCEPTION WHEN insufficient_privilege THEN
    v_threw := true;
  END;
  CALL public._assert('M2_student_cannot_undo_grader_appeal', v_threw);

  -- M2 REGRESSION: Even if grader re-runs auto-grade, manually graded appeal on TF is preserved (10/10)
  PERFORM set_config('request.jwt.claim.sub', u_grader::text, true);
  v_res := public.lms_auto_grade_quiz_attempt(v_att_a1);
  CALL public._assert(
    'M2_grader_rerun_preserves_manual_appeal',
    (v_res->>'status') = 'graded' AND (v_res->>'score_points')::numeric = 10,
    v_res::text
  );

  -- Non-admin grader cannot grade their OWN quiz attempt
  INSERT INTO public.lms_quiz_attempts (quiz_id, enrollment_id, student_user_id)
  VALUES (v_quiz_obj, e_grader, u_grader) RETURNING id INTO v_att_grader;
  UPDATE public.lms_quiz_attempts SET status = 'submitted' WHERE id = v_att_grader;
  v_threw := false;
  BEGIN
    UPDATE public.lms_quiz_attempts
       SET status = 'graded', score_points = 5, max_points = 5, percentage = 100, passed = true
     WHERE id = v_att_grader;
  EXCEPTION WHEN insufficient_privilege THEN
    v_threw := true;
  END;
  CALL public._assert('542_grader_cannot_self_grade', v_threw);

  -- ==========================================================
  -- D. 543: Lesson Progress Tracking, Integrity, S4, S5, RLS
  -- ==========================================================
  PERFORM set_config('request.jwt.claim.sub', u_stu_a::text, true);

  -- D1 / S5: Student forging started_at = '1999-01-01' gets pinned to server now()
  INSERT INTO public.lms_lesson_progress (enrollment_id, lesson_id, course_id, student_user_id, status, progress_pct, last_position_seconds, started_at)
  VALUES (e_stu_a, l1, c1, u_stu_a, 'in_progress', 40, 120, '1999-01-01 00:00:00+00'::timestamptz);
  SELECT * INTO v_rec FROM public.lms_lesson_progress WHERE enrollment_id = e_stu_a AND lesson_id = l1;
  CALL public._assert('S5_543_student_started_at_pinned_to_now', abs(extract(epoch FROM (now() - v_rec.started_at))) < 10 AND v_rec.completed_at IS NULL);

  -- D2 / S5: Student marking completed with forged completed_at = '1999-01-01' gets pinned to server now()
  UPDATE public.lms_lesson_progress
     SET status = 'completed', last_position_seconds = 300, completed_at = '1999-01-01 00:00:00+00'::timestamptz
   WHERE enrollment_id = e_stu_a AND lesson_id = l1;
  SELECT * INTO v_rec FROM public.lms_lesson_progress WHERE enrollment_id = e_stu_a AND lesson_id = l1;
  CALL public._assert('S5_543_completed_at_pinned_to_now_and_pct_100', v_rec.progress_pct = 100 AND abs(extract(epoch FROM (now() - v_rec.completed_at))) < 10);

  -- S4 REGRESSION: Deactivated enrolled student CANNOT insert lesson progress
  PERFORM set_config('request.jwt.claim.sub', u_inactive::text, true);
  v_threw := false;
  BEGIN
    INSERT INTO public.lms_lesson_progress (enrollment_id, lesson_id, course_id, student_user_id, status)
    VALUES (e_inactive, l1, c1, u_inactive, 'completed');
  EXCEPTION WHEN insufficient_privilege THEN
    v_threw := true;
  END;
  CALL public._assert('S4_543_inactive_student_blocked_from_progress_insert', v_threw);

  -- D3: Student cannot insert progress on draft lesson
  PERFORM set_config('request.jwt.claim.sub', u_stu_a::text, true);
  v_threw := false;
  BEGIN
    INSERT INTO public.lms_lesson_progress (enrollment_id, lesson_id, course_id, student_user_id, status)
    VALUES (e_stu_a, l3_draft, c1, u_stu_a, 'in_progress');
  EXCEPTION WHEN insufficient_privilege THEN
    v_threw := true;
  END;
  CALL public._assert('543_student_blocked_from_draft_lesson_progress', v_threw);

  -- D4: Cross-course lesson_id/course_id mismatch blocked
  v_threw := false;
  BEGIN
    INSERT INTO public.lms_lesson_progress (enrollment_id, lesson_id, course_id, student_user_id, status)
    VALUES (e_stu_a, l4_c2, c1, u_stu_a, 'in_progress');
  EXCEPTION WHEN check_violation OR insufficient_privilege THEN
    v_threw := true;
  END;
  CALL public._assert('543_lesson_course_mismatch_blocked', v_threw);

  -- D5: Student B cannot see Student A's progress
  PERFORM set_config('request.jwt.claim.sub', u_stu_b::text, true);
  SELECT count(*) INTO v_cnt FROM public.lms_lesson_progress WHERE student_user_id = u_stu_a;
  CALL public._assert('543_student_b_cannot_see_student_a_progress', v_cnt = 0);

  -- D6: Enrollment program mismatch blocked
  v_threw := false;
  BEGIN
    INSERT INTO public.lms_lesson_progress (enrollment_id, lesson_id, course_id, student_user_id, status)
    VALUES (e_stu_b_c2, l1, c1, u_stu_b, 'in_progress');
  EXCEPTION WHEN check_violation OR insufficient_privilege THEN
    v_threw := true;
  END;
  CALL public._assert('543_enrollment_program_mismatch_blocked', v_threw);

  -- D7..D10: Course progress summary RPC & view
  PERFORM set_config('request.jwt.claim.sub', u_stu_a::text, true);
  SELECT count(*) INTO v_cnt FROM public.lms_course_progress_summary;
  CALL public._assert('543_student_summary_only_own_row', v_cnt = 1);
  SELECT * INTO v_rec FROM public.lms_course_progress_rows(c1);
  CALL public._assert(
    '543_student_summary_counts_accurate',
    v_rec.viewer_role = 'student'
    AND v_rec.total_lessons = 2
    AND v_rec.completed_lessons = 1
    AND v_rec.not_started_lessons = 1
    AND v_rec.completion_pct = 50.00
  );

  PERFORM set_config('request.jwt.claim.sub', u_viewer::text, true);
  SELECT count(*) INTO v_cnt FROM public.lms_course_progress_rows(c1);
  CALL public._assert('543_training_viewer_sees_all_active_students', v_cnt >= 3);
  SELECT count(*) INTO v_cnt FROM public.lms_lesson_progress WHERE course_id = c1;
  CALL public._assert('543_training_viewer_reads_progress_table', v_cnt = 1);

  PERFORM set_config('request.jwt.claim.sub', u_inactive::text, true);
  SELECT count(*) INTO v_cnt FROM public.lms_course_progress_summary;
  CALL public._assert('543_inactive_user_sees_zero_summary_rows', v_cnt = 0);

  -- ==========================================================
  -- E. 544: Lesson Embedded Video & File Attachments (S2, S3, S7)
  -- ==========================================================
  PERFORM set_config('request.jwt.claim.sub', u_mgr::text, true);

  -- E1: Valid video_embed attachment
  INSERT INTO public.lms_lesson_attachments (lesson_id, course_id, kind, title, provider, embed_url, duration_seconds, caption)
  VALUES (l1, c1, 'video_embed', 'Intro Video', 'youtube', 'https://www.youtube.com/embed/abc123', 420, 'Watch before class')
  RETURNING id, created_by INTO v_attach_vid, v_created_by;
  CALL public._assert('544_video_embed_created_by_autofill', v_created_by = u_mgr);

  -- E2: Valid file attachment in allowlisted bucket
  INSERT INTO public.lms_lesson_attachments (lesson_id, course_id, kind, title, storage_bucket, storage_path, file_name, mime_type, file_size_bytes)
  VALUES (l1, c1, 'file', 'Study Guide PDF', 'lms-materials', 'c1/l1/guide.pdf', 'guide.pdf', 'application/pdf', 204800)
  RETURNING id INTO v_attach_fil;
  CALL public._assert('544_file_attachment_created', v_attach_fil IS NOT NULL);

  -- E3: Attachment on draft lesson
  INSERT INTO public.lms_lesson_attachments (lesson_id, course_id, kind, title, provider, embed_url)
  VALUES (l3_draft, c1, 'video_embed', 'Draft Video', 'vimeo', 'https://player.vimeo.com/video/999')
  RETURNING id INTO v_attach_drf;

  -- S2 REGRESSION: Non-allowlisted bucket ('receipts') rejected
  v_threw := false;
  BEGIN
    INSERT INTO public.lms_lesson_attachments (lesson_id, course_id, kind, title, storage_bucket, storage_path, file_name, file_size_bytes)
    VALUES (l1, c1, 'file', 'Wrong Bucket', 'receipts', 'c1/l1/payroll.pdf', 'payroll.pdf', 1024);
  EXCEPTION WHEN check_violation THEN
    v_threw := true;
  END;
  CALL public._assert('S2_544_non_allowlisted_bucket_rejected', v_threw);

  -- S2 REGRESSION: Path traversal ('../../secrets/payroll.pdf') rejected
  v_threw := false;
  BEGIN
    INSERT INTO public.lms_lesson_attachments (lesson_id, course_id, kind, title, storage_bucket, storage_path, file_name, file_size_bytes)
    VALUES (l1, c1, 'file', 'Traversal', 'lms-materials', '../../secrets/payroll.pdf', 'payroll.pdf', 1024);
  EXCEPTION WHEN check_violation THEN
    v_threw := true;
  END;
  CALL public._assert('S2_544_path_traversal_rejected', v_threw);

  -- S2 REGRESSION: Leading slash path rejected
  v_threw := false;
  BEGIN
    INSERT INTO public.lms_lesson_attachments (lesson_id, course_id, kind, title, storage_bucket, storage_path, file_name, file_size_bytes)
    VALUES (l1, c1, 'file', 'Leading Slash', 'lms-materials', '/etc/passwd', 'passwd', 1024);
  EXCEPTION WHEN check_violation THEN
    v_threw := true;
  END;
  CALL public._assert('S2_544_leading_slash_path_rejected', v_threw);

  -- S3 REGRESSION: XSS/quote injection in embed_url rejected
  v_threw := false;
  BEGIN
    INSERT INTO public.lms_lesson_attachments (lesson_id, course_id, kind, title, provider, embed_url)
    VALUES (l1, c1, 'video_embed', 'XSS Probe', 'custom', 'https://evil.example/x" onload="alert(1)');
  EXCEPTION WHEN check_violation THEN
    v_threw := true;
  END;
  CALL public._assert('S3_544_embed_url_xss_quotes_rejected', v_threw);

  -- S3 REGRESSION: Provider/host mismatch (youtube with evil.example) rejected
  v_threw := false;
  BEGIN
    INSERT INTO public.lms_lesson_attachments (lesson_id, course_id, kind, title, provider, embed_url)
    VALUES (l1, c1, 'video_embed', 'Host Mismatch', 'youtube', 'https://evil.example/embed/abc');
  EXCEPTION WHEN check_violation THEN
    v_threw := true;
  END;
  CALL public._assert('S3_544_provider_host_mismatch_rejected', v_threw);

  -- S7 REGRESSION: Re-parenting attachment lesson_id on UPDATE rejected
  v_threw := false;
  BEGIN
    UPDATE public.lms_lesson_attachments
       SET lesson_id = l2
     WHERE id = v_attach_vid;
  EXCEPTION WHEN insufficient_privilege THEN
    v_threw := true;
  END;
  CALL public._assert('S7_544_reparent_lesson_id_rejected', v_threw);

  -- E4..E8: Other CHECK & trigger invariants
  v_threw := false;
  BEGIN
    INSERT INTO public.lms_lesson_attachments (lesson_id, course_id, kind, title, provider, embed_url)
    VALUES (l1, c1, 'video_embed', 'Insecure', 'youtube', 'http://youtube.com/watch?v=1');
  EXCEPTION WHEN check_violation THEN
    v_threw := true;
  END;
  CALL public._assert('544_non_https_embed_url_rejected', v_threw);

  v_threw := false;
  BEGIN
    INSERT INTO public.lms_lesson_attachments (lesson_id, course_id, kind, title, provider, embed_url, file_name)
    VALUES (l1, c1, 'video_embed', 'Mixed', 'loom', 'https://www.loom.com/embed/1', 'bad.pdf');
  EXCEPTION WHEN check_violation THEN
    v_threw := true;
  END;
  CALL public._assert('544_mixed_video_and_file_cols_rejected', v_threw);

  v_threw := false;
  BEGIN
    INSERT INTO public.lms_lesson_attachments (lesson_id, course_id, kind, title, storage_bucket, storage_path, file_name, file_size_bytes)
    VALUES (l1, c1, 'file', 'Empty', 'lms-materials', 'a/b', 'b.txt', 0);
  EXCEPTION WHEN check_violation THEN
    v_threw := true;
  END;
  CALL public._assert('544_zero_byte_file_rejected', v_threw);

  v_threw := false;
  BEGIN
    INSERT INTO public.lms_lesson_attachments (lesson_id, course_id, kind, title, provider, embed_url)
    VALUES (l4_c2, c1, 'video_embed', 'Wrong Course', 'youtube', 'https://www.youtube.com/embed/xyz');
  EXCEPTION WHEN check_violation THEN
    v_threw := true;
  END;
  CALL public._assert('544_lesson_course_mismatch_rejected', v_threw);

  v_threw := false;
  BEGIN
    INSERT INTO public.lms_lesson_attachments (lesson_id, course_id, kind, title, provider, embed_url, created_by)
    VALUES (l1, c1, 'video_embed', 'Forged', 'custom', 'https://cdn.example.com/v.mp4', u_admin);
  EXCEPTION WHEN insufficient_privilege THEN
    v_threw := true;
  END;
  CALL public._assert('544_created_by_forgery_rejected', v_threw);

  -- E9..E12: Visibility checks
  PERFORM set_config('request.jwt.claim.sub', u_stu_a::text, true);
  SELECT count(*) INTO v_cnt FROM public.lms_lesson_attachments;
  CALL public._assert('544_student_sees_only_published_attachments', v_cnt = 2);

  v_threw := false;
  BEGIN
    INSERT INTO public.lms_lesson_attachments (lesson_id, course_id, kind, title, provider, embed_url)
    VALUES (l1, c1, 'video_embed', 'Student Upload', 'youtube', 'https://www.youtube.com/embed/hack');
  EXCEPTION WHEN insufficient_privilege THEN
    v_threw := true;
  END;
  CALL public._assert('544_student_cannot_insert_attachment', v_threw);

  PERFORM set_config('request.jwt.claim.sub', u_outsider::text, true);
  SELECT count(*) INTO v_cnt FROM public.lms_lesson_attachments;
  CALL public._assert('544_outsider_sees_zero_attachments', v_cnt = 0);

  PERFORM set_config('request.jwt.claim.sub', u_viewer::text, true);
  SELECT count(*) INTO v_cnt FROM public.lms_lesson_attachments;
  CALL public._assert('544_training_viewer_sees_all_attachments', v_cnt = 3);

  RESET ROLE;
END $$;

-- ------------------------------------------------------------
-- 5. Rollback 544 -> 543 -> 542 and verify clean removal
-- ------------------------------------------------------------
\i supabase/rollbacks/544_lms_lesson_media_attachments.sql
\i supabase/rollbacks/543_lms_lesson_progress.sql
\i supabase/rollbacks/542_lms_quizzes_questions_attempts.sql

-- Idempotent re-rollback
\i supabase/rollbacks/544_lms_lesson_media_attachments.sql
\i supabase/rollbacks/543_lms_lesson_progress.sql
\i supabase/rollbacks/542_lms_quizzes_questions_attempts.sql

DO $$
DECLARE
  v_leftover integer;
BEGIN
  SELECT count(*) INTO v_leftover
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public'
     AND c.relname IN (
       'lms_quizzes', 'lms_quiz_questions', 'lms_quiz_question_keys',
       'lms_quiz_attempts', 'lms_quiz_answers', 'lms_quiz_answers_view',
       '_lms_autograde_tx',
       'lms_lesson_progress', 'lms_course_progress_summary',
       'lms_lesson_attachments'
     );
  CALL public._assert('rollback_all_tables_and_views_dropped', v_leftover = 0, format('%s leftover', v_leftover));

  SELECT count(*) INTO v_leftover
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname IN (
       'lms_auto_grade_quiz_attempt', 'lms_quiz_answer_results',
       'lms_quiz_program_id', 'lms_quiz_can_manage',
       'lms_quiz_can_grade', 'lms_course_staff_can_view_quiz',
       'lms_quiz_target_published_for_student',
       'lms_quiz_staff_can_view', 'lms_quiz_is_published_for_student',
       'lms_quiz_question_can_manage', 'lms_quiz_question_can_grade',
       'lms_quiz_validate_module_lesson', 'lms_quiz_attempt_context', 'lms_quiz_answer_context',
       'lms_quizzes_guard', 'lms_quiz_questions_guard', 'lms_quiz_question_keys_guard',
       'lms_quiz_attempts_guard', 'lms_quiz_answers_guard',
       'lms_course_progress_rows', 'lms_course_staff_can_view',
       'lms_lesson_published_for_enrollment', 'lms_lesson_progress_context', 'lms_lesson_progress_guard',
       'lms_lesson_belongs_to_course', 'lms_lesson_attachment_readable', 'lms_lesson_attachments_guard'
     );
  CALL public._assert('rollback_all_functions_dropped', v_leftover = 0, format('%s leftover', v_leftover));
END $$;

-- ------------------------------------------------------------
-- 6. Re-apply 542 -> 543 -> 544 after rollback
-- ------------------------------------------------------------
\i supabase/migrations/542_lms_quizzes_questions_attempts.sql
\i supabase/migrations/543_lms_lesson_progress.sql
\i supabase/migrations/544_lms_lesson_media_attachments.sql

DO $$
DECLARE
  v_reapplied integer;
BEGIN
  SELECT count(*) INTO v_reapplied
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public'
     AND c.relname IN (
       'lms_quizzes', 'lms_quiz_questions', 'lms_quiz_question_keys',
       'lms_quiz_attempts', 'lms_quiz_answers', 'lms_quiz_answers_view',
       '_lms_autograde_tx',
       'lms_lesson_progress', 'lms_course_progress_summary',
       'lms_lesson_attachments'
     );
  CALL public._assert('reapply_after_rollback_all_10_relations_present', v_reapplied = 10, format('got %s', v_reapplied));
END $$;

-- Summary
SELECT count(*) AS total_checks,
       count(*) FILTER (WHERE ok) AS passed,
       count(*) FILTER (WHERE NOT ok) AS failed
  FROM public._test_results;
