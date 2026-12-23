-- ============================================================
-- FFSA Hub — Migration 542: LMS quizzes, questions, answer keys,
--                           attempts & answers (Wave B)
-- ============================================================
-- DO NOT APPLY until Jack says so. Draft only; not applied to prod or
-- any shared Supabase project (previews share the prod database).
--
-- Requires 305 (lms_courses / lms_modules / lms_lessons), 310 (LMS
-- enrollment/grading helpers), and 540 (Training department LMS
-- helpers: lms_can_manage_course, lms_can_view_course,
-- lms_can_view_program, lms_can_grade_program, lms_caller_is_active).
--
-- Key security invariants:
--   1. Answer keys live in a dedicated staff-only table
--      (public.lms_quiz_question_keys, 1:1 PK/FK on question_id) so
--      PostgREST SELECT * on public.lms_quiz_questions can NEVER leak
--      correct answers to students.
--   2. Per-answer grading columns (is_correct, points_awarded,
--      feedback, graded_by, graded_at) are revoked from direct
--      authenticated SELECT on public.lms_quiz_answers and exposed ONLY
--      through public.lms_quiz_answer_results(p_attempt_id) /
--      public.lms_quiz_answers_view, which NULL them for students when
--      lms_quizzes.show_answers_after_submit = false (or unsubmitted).
--   3. Every policy is TO authenticated, uses (select auth.uid()), and
--      revokes all privileges from PUBLIC and anon. All internal
--      context helpers have EXECUTE revoked from authenticated as well.
--   4. SECURITY DEFINER BEFORE INSERT/UPDATE guard triggers enforce:
--      - created_by = auth.uid() on INSERT for quizzes & questions
--        (autofilled when NULL; immutable on UPDATE for non-service-role).
--      - Cross-entity integrity (module_id/lesson_id belong to course_id;
--        answer.question_id belongs to attempt.quiz_id; enrollment belongs
--        to student_user_id and matches course's program_id).
--      - Active account check (lms_caller_is_active()) on all student
--        writes; server-pinned started_at / submitted_at; due_at and
--        time_limit_minutes enforcement; pg_advisory_xact_lock
--        serialization for max_attempts.
--      - Students cannot forge student_user_id / enrollment_id / score /
--        grade columns, and cannot edit answers or revert status once
--        submitted_at IS NOT NULL.
--      - Graders can grade submitted attempts & answers without mutating
--        student answer_json or student_user_id; graded_by is pinned to
--        auth.uid() for non-admins and self-grading is blocked for
--        non-admins.
--      - Auto-grade guard bypass uses a private postgres-only table
--        (public._lms_autograde_tx, zero grants to authenticated/anon)
--        keyed by pg_current_xact_id() — never a user-settable GUC.
--      - Students can call lms_auto_grade_quiz_attempt at most once on an
--        ungraded submitted attempt; never after manual grading or once
--        already graded/auto-graded.
--
-- Idempotent. No bare BEGIN/COMMIT.
-- Rollback: supabase/rollbacks/542_lms_quizzes_questions_attempts.sql
-- Contract: docs/contracts/lms-wave-b-542-544.md
-- ============================================================

SET lock_timeout = '5s';

-- ------------------------------------------------------------
-- 1. Tables
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.lms_quizzes (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id                 uuid NOT NULL REFERENCES public.lms_courses(id) ON DELETE CASCADE,
  module_id                 uuid REFERENCES public.lms_modules(id) ON DELETE SET NULL,
  lesson_id                 uuid REFERENCES public.lms_lessons(id) ON DELETE SET NULL,
  title                     text NOT NULL CHECK (length(btrim(title)) > 0),
  instructions              text,
  status                    text NOT NULL DEFAULT 'draft'
                              CHECK (status IN ('draft', 'published', 'archived')),
  time_limit_minutes        integer CHECK (time_limit_minutes IS NULL OR time_limit_minutes > 0),
  max_attempts              integer CHECK (max_attempts IS NULL OR max_attempts > 0),
  passing_score_pct         numeric(5,2)
                              CHECK (passing_score_pct IS NULL OR (passing_score_pct >= 0 AND passing_score_pct <= 100)),
  shuffle_questions         boolean NOT NULL DEFAULT false,
  show_answers_after_submit boolean NOT NULL DEFAULT false,
  due_at                    timestamptz,
  created_by                uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.lms_quiz_questions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quiz_id       uuid NOT NULL REFERENCES public.lms_quizzes(id) ON DELETE CASCADE,
  question_type text NOT NULL
                  CHECK (question_type IN ('multiple_choice', 'multi_select', 'true_false', 'short_answer')),
  prompt        text NOT NULL CHECK (length(btrim(prompt)) > 0),
  options_json  jsonb,
  points        numeric(8,2) NOT NULL DEFAULT 1 CHECK (points > 0),
  sort_order    integer NOT NULL DEFAULT 0,
  created_by    uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lms_quiz_questions_options_check CHECK (
    (question_type IN ('multiple_choice', 'multi_select')
       AND options_json IS NOT NULL
       AND jsonb_typeof(options_json) = 'array'
       AND jsonb_array_length(options_json) >= 2)
    OR (question_type IN ('true_false', 'short_answer')
       AND (options_json IS NULL OR jsonb_typeof(options_json) = 'array'))
  )
);

-- Staff-only 1:1 table for answer keys (never exposed to students).
CREATE TABLE IF NOT EXISTS public.lms_quiz_question_keys (
  question_id         uuid PRIMARY KEY REFERENCES public.lms_quiz_questions(id) ON DELETE CASCADE,
  correct_answer_json jsonb NOT NULL,
  explanation         text,
  updated_by          uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.lms_quiz_attempts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quiz_id         uuid NOT NULL REFERENCES public.lms_quizzes(id) ON DELETE CASCADE,
  enrollment_id   uuid NOT NULL REFERENCES public.enrollments(id) ON DELETE CASCADE,
  student_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  attempt_no      integer NOT NULL DEFAULT 1 CHECK (attempt_no >= 1),
  status          text NOT NULL DEFAULT 'in_progress'
                    CHECK (status IN ('in_progress', 'submitted', 'graded')),
  started_at      timestamptz NOT NULL DEFAULT now(),
  submitted_at    timestamptz,
  score_points    numeric(8,2) CHECK (score_points IS NULL OR score_points >= 0),
  max_points      numeric(8,2) CHECK (max_points IS NULL OR max_points >= 0),
  percentage      numeric(5,2) CHECK (percentage IS NULL OR (percentage >= 0 AND percentage <= 100)),
  passed          boolean,
  graded_by       uuid REFERENCES public.users(id) ON DELETE SET NULL,
  graded_at       timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lms_quiz_attempts_unique_no UNIQUE (quiz_id, enrollment_id, attempt_no),
  CONSTRAINT lms_quiz_attempts_status_timestamps_check CHECK (
    (status = 'in_progress' AND submitted_at IS NULL AND graded_at IS NULL)
    OR (status = 'submitted' AND submitted_at IS NOT NULL)
    OR (status = 'graded' AND submitted_at IS NOT NULL AND graded_at IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS public.lms_quiz_answers (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id     uuid NOT NULL REFERENCES public.lms_quiz_attempts(id) ON DELETE CASCADE,
  question_id    uuid NOT NULL REFERENCES public.lms_quiz_questions(id) ON DELETE CASCADE,
  answer_json    jsonb,
  is_correct     boolean,
  points_awarded numeric(8,2) CHECK (points_awarded IS NULL OR points_awarded >= 0),
  feedback       text,
  graded_by      uuid REFERENCES public.users(id) ON DELETE SET NULL,
  graded_at      timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lms_quiz_answers_unique_question UNIQUE (attempt_id, question_id)
);

-- Private unspoofable marker table used exclusively by SECURITY DEFINER
-- lms_auto_grade_quiz_attempt() to authorize its own updates through the
-- SECURITY DEFINER guard triggers. Zero grants to PUBLIC/anon/authenticated.
CREATE TABLE IF NOT EXISTS public._lms_autograde_tx (
  xid xid8 PRIMARY KEY
);
REVOKE ALL ON public._lms_autograde_tx FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE public._lms_autograde_tx ENABLE ROW LEVEL SECURITY;

-- ------------------------------------------------------------
-- 2. Indexes (all FKs and hot read paths)
-- ------------------------------------------------------------
CREATE INDEX IF NOT EXISTS lms_quizzes_course_status_idx
  ON public.lms_quizzes (course_id, status, due_at);
CREATE INDEX IF NOT EXISTS lms_quizzes_module_id_idx
  ON public.lms_quizzes (module_id) WHERE module_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS lms_quizzes_lesson_id_idx
  ON public.lms_quizzes (lesson_id) WHERE lesson_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS lms_quizzes_created_by_idx
  ON public.lms_quizzes (created_by) WHERE created_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS lms_quiz_questions_quiz_sort_idx
  ON public.lms_quiz_questions (quiz_id, sort_order, id);
CREATE INDEX IF NOT EXISTS lms_quiz_questions_created_by_idx
  ON public.lms_quiz_questions (created_by) WHERE created_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS lms_quiz_question_keys_updated_by_idx
  ON public.lms_quiz_question_keys (updated_by) WHERE updated_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS lms_quiz_attempts_quiz_status_idx
  ON public.lms_quiz_attempts (quiz_id, status, submitted_at);
CREATE INDEX IF NOT EXISTS lms_quiz_attempts_enrollment_idx
  ON public.lms_quiz_attempts (enrollment_id, quiz_id);
CREATE INDEX IF NOT EXISTS lms_quiz_attempts_student_idx
  ON public.lms_quiz_attempts (student_user_id, quiz_id);
CREATE INDEX IF NOT EXISTS lms_quiz_attempts_graded_by_idx
  ON public.lms_quiz_attempts (graded_by) WHERE graded_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS lms_quiz_answers_attempt_idx
  ON public.lms_quiz_answers (attempt_id);
CREATE INDEX IF NOT EXISTS lms_quiz_answers_question_idx
  ON public.lms_quiz_answers (question_id);
CREATE INDEX IF NOT EXISTS lms_quiz_answers_graded_by_idx
  ON public.lms_quiz_answers (graded_by) WHERE graded_by IS NOT NULL;

RESET lock_timeout;

-- ------------------------------------------------------------
-- 3. updated_at triggers
-- ------------------------------------------------------------
DROP TRIGGER IF EXISTS set_updated_at ON public.lms_quizzes;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.lms_quizzes
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

DROP TRIGGER IF EXISTS set_updated_at ON public.lms_quiz_questions;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.lms_quiz_questions
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

DROP TRIGGER IF EXISTS set_updated_at ON public.lms_quiz_question_keys;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.lms_quiz_question_keys
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

DROP TRIGGER IF EXISTS set_updated_at ON public.lms_quiz_attempts;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.lms_quiz_attempts
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

DROP TRIGGER IF EXISTS set_updated_at ON public.lms_quiz_answers;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.lms_quiz_answers
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ------------------------------------------------------------
-- 4. Access & lookup helpers (SECURITY DEFINER, search_path = '')
-- ------------------------------------------------------------
-- Policy-facing boolean helpers (callable by authenticated)
CREATE OR REPLACE FUNCTION public.lms_quiz_can_manage(target_quiz_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.lms_quizzes q
     WHERE q.id = target_quiz_id
       AND public.lms_can_manage_course(q.course_id)
  );
$$;

CREATE OR REPLACE FUNCTION public.lms_quiz_can_grade(target_quiz_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.lms_quizzes q
      JOIN public.lms_courses c ON c.id = q.course_id
     WHERE q.id = target_quiz_id
       AND (
         public.lms_can_grade_program(c.program_id)
         OR public.lms_can_manage_course(q.course_id)
       )
  );
$$;

CREATE OR REPLACE FUNCTION public.lms_course_staff_can_view_quiz(target_course_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.lms_courses c
     WHERE c.id = target_course_id
       AND (
         public.lms_can_view_program(c.program_id)
         OR public.lms_can_read_submissions_program(c.program_id)
       )
  );
$$;

CREATE OR REPLACE FUNCTION public.lms_quiz_target_published_for_student(
  p_course_id uuid,
  p_module_id uuid,
  p_lesson_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.lms_caller_is_active()
     AND EXISTS (
       SELECT 1
         FROM public.lms_courses c
         LEFT JOIN public.lms_modules m ON m.id = p_module_id
         LEFT JOIN public.lms_lessons l ON l.id = p_lesson_id
         LEFT JOIN public.lms_modules lm ON lm.id = l.module_id
        WHERE c.id = p_course_id
          AND c.published = true
          AND (p_module_id IS NULL OR m.published = true)
          AND (p_lesson_id IS NULL OR (l.published = true AND lm.published = true))
          AND public.lms_can_read_published(c.program_id)
     );
$$;

CREATE OR REPLACE FUNCTION public.lms_quiz_staff_can_view(target_quiz_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.lms_quizzes q
      JOIN public.lms_courses c ON c.id = q.course_id
     WHERE q.id = target_quiz_id
       AND (
         public.lms_can_view_program(c.program_id)
         OR public.lms_can_read_submissions_program(c.program_id)
       )
  );
$$;

-- Published visibility for students: active account, published quiz,
-- published course, and any linked module/lesson must also be published.
CREATE OR REPLACE FUNCTION public.lms_quiz_is_published_for_student(target_quiz_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.lms_caller_is_active()
     AND EXISTS (
       SELECT 1
         FROM public.lms_quizzes q
         JOIN public.lms_courses c ON c.id = q.course_id
         LEFT JOIN public.lms_modules m ON m.id = q.module_id
         LEFT JOIN public.lms_lessons l ON l.id = q.lesson_id
         LEFT JOIN public.lms_modules lm ON lm.id = l.module_id
        WHERE q.id = target_quiz_id
          AND q.status = 'published'
          AND c.published = true
          AND (q.module_id IS NULL OR m.published = true)
          AND (q.lesson_id IS NULL OR (l.published = true AND lm.published = true))
          AND public.lms_can_read_published(c.program_id)
     );
$$;

CREATE OR REPLACE FUNCTION public.lms_quiz_question_can_manage(target_question_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.lms_quiz_questions qq
     WHERE qq.id = target_question_id
       AND public.lms_quiz_can_manage(qq.quiz_id)
  );
$$;

CREATE OR REPLACE FUNCTION public.lms_quiz_question_can_grade(target_question_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.lms_quiz_questions qq
     WHERE qq.id = target_question_id
       AND public.lms_quiz_can_grade(qq.quiz_id)
  );
$$;

-- Internal helpers (EXECUTE revoked from PUBLIC, anon, AND authenticated!)
CREATE OR REPLACE FUNCTION public.lms_quiz_program_id(target_quiz_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT c.program_id
    FROM public.lms_quizzes q
    JOIN public.lms_courses c ON c.id = q.course_id
   WHERE q.id = target_quiz_id;
$$;

CREATE OR REPLACE FUNCTION public.lms_quiz_validate_module_lesson(
  p_course_id uuid,
  p_module_id uuid,
  p_lesson_id uuid
)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_mod_course uuid;
  v_les_module uuid;
  v_les_course uuid;
BEGIN
  IF p_module_id IS NOT NULL THEN
    SELECT m.course_id INTO v_mod_course
      FROM public.lms_modules m
     WHERE m.id = p_module_id;
    IF v_mod_course IS NULL OR v_mod_course <> p_course_id THEN
      RETURN 'module_id does not belong to course_id';
    END IF;
  END IF;

  IF p_lesson_id IS NOT NULL THEN
    SELECT l.module_id, m.course_id
      INTO v_les_module, v_les_course
      FROM public.lms_lessons l
      JOIN public.lms_modules m ON m.id = l.module_id
     WHERE l.id = p_lesson_id;
    IF v_les_course IS NULL OR v_les_course <> p_course_id THEN
      RETURN 'lesson_id does not belong to course_id';
    END IF;
    IF p_module_id IS NOT NULL AND v_les_module <> p_module_id THEN
      RETURN 'lesson_id does not belong to module_id';
    END IF;
  END IF;

  RETURN NULL;
END;
$$;

DROP FUNCTION IF EXISTS public.lms_quiz_attempt_context(uuid, uuid);
CREATE OR REPLACE FUNCTION public.lms_quiz_attempt_context(
  p_quiz_id       uuid,
  p_enrollment_id uuid
)
RETURNS TABLE (
  quiz_status        text,
  course_published   boolean,
  module_published   boolean,
  lesson_published   boolean,
  max_attempts       integer,
  due_at             timestamptz,
  time_limit_minutes integer,
  course_program_id  uuid,
  enrollment_user_id uuid,
  enrollment_prog_id uuid,
  enrollment_active  boolean,
  existing_attempts  integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    q.status,
    c.published,
    COALESCE(m.published, true),
    COALESCE(l.published AND lm.published, true),
    q.max_attempts,
    q.due_at,
    q.time_limit_minutes,
    c.program_id,
    e.user_id,
    e.program_id,
    (e.id IS NOT NULL AND e.removed_at IS NULL AND e.status NOT IN ('dismissed', 'decided_to_leave')),
    (SELECT count(*)::integer
       FROM public.lms_quiz_attempts a
      WHERE a.quiz_id = q.id
        AND a.enrollment_id = p_enrollment_id)
  FROM public.lms_quizzes q
  JOIN public.lms_courses c ON c.id = q.course_id
  LEFT JOIN public.lms_modules m ON m.id = q.module_id
  LEFT JOIN public.lms_lessons l ON l.id = q.lesson_id
  LEFT JOIN public.lms_modules lm ON lm.id = l.module_id
  LEFT JOIN public.enrollments e ON e.id = p_enrollment_id
  WHERE q.id = p_quiz_id;
$$;

CREATE OR REPLACE FUNCTION public.lms_quiz_answer_context(
  p_attempt_id  uuid,
  p_question_id uuid
)
RETURNS TABLE (
  attempt_quiz_id         uuid,
  attempt_student_user_id uuid,
  attempt_status          text,
  attempt_submitted_at    timestamptz,
  question_quiz_id        uuid
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    a.quiz_id,
    a.student_user_id,
    a.status,
    a.submitted_at,
    qq.quiz_id
  FROM public.lms_quiz_attempts a
  LEFT JOIN public.lms_quiz_questions qq ON qq.id = p_question_id
  WHERE a.id = p_attempt_id;
$$;

-- Policy-facing helpers: authenticated + service_role
REVOKE ALL ON FUNCTION public.lms_quiz_can_manage(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lms_quiz_can_grade(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lms_course_staff_can_view_quiz(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lms_quiz_target_published_for_student(uuid, uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lms_quiz_staff_can_view(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lms_quiz_is_published_for_student(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lms_quiz_question_can_manage(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lms_quiz_question_can_grade(uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.lms_quiz_can_manage(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lms_quiz_can_grade(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lms_course_staff_can_view_quiz(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lms_quiz_target_published_for_student(uuid, uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lms_quiz_staff_can_view(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lms_quiz_is_published_for_student(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lms_quiz_question_can_manage(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lms_quiz_question_can_grade(uuid) TO authenticated, service_role;

-- Internal helpers: ZERO authenticated/anon access (service_role / owner only)
REVOKE ALL ON FUNCTION public.lms_quiz_program_id(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lms_quiz_validate_module_lesson(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lms_quiz_attempt_context(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lms_quiz_answer_context(uuid, uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.lms_quiz_program_id(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.lms_quiz_validate_module_lesson(uuid, uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.lms_quiz_attempt_context(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.lms_quiz_answer_context(uuid, uuid) TO service_role;

-- ------------------------------------------------------------
-- 5. Integrity & anti-cheat / anti-forgery guard triggers
--    (SECURITY DEFINER so internal context helpers stay revoked
--     from authenticated; role check uses Postgres built-in
--     current_setting('role', true) + private _lms_autograde_tx.)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.lms_quizzes_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_err  text;
  v_uid  uuid;
  v_role text;
BEGIN
  v_err := public.lms_quiz_validate_module_lesson(NEW.course_id, NEW.module_id, NEW.lesson_id);
  IF v_err IS NOT NULL THEN
    RAISE EXCEPTION '%', v_err USING ERRCODE = '23514';
  END IF;

  v_role := COALESCE(NULLIF(current_setting('role', true), ''), 'none');
  IF v_role IN ('service_role', 'postgres', 'supabase_admin')
     OR (v_role = 'none' AND session_user IN ('postgres', 'supabase_admin')) THEN
    RETURN NEW;
  END IF;

  v_uid := (SELECT auth.uid());
  IF TG_OP = 'INSERT' THEN
    IF v_uid IS NULL THEN
      RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501';
    END IF;
    IF NEW.created_by IS NULL THEN
      NEW.created_by := v_uid;
    ELSIF NEW.created_by <> v_uid THEN
      RAISE EXCEPTION 'created_by must match authenticated user' USING ERRCODE = '42501';
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.course_id IS DISTINCT FROM OLD.course_id THEN
      RAISE EXCEPTION 'course_id cannot be changed on an existing quiz' USING ERRCODE = '42501';
    END IF;
    IF NEW.created_by IS DISTINCT FROM OLD.created_by THEN
      RAISE EXCEPTION 'created_by is immutable' USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.lms_quiz_questions_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid  uuid;
  v_role text;
BEGIN
  v_role := COALESCE(NULLIF(current_setting('role', true), ''), 'none');
  IF v_role IN ('service_role', 'postgres', 'supabase_admin')
     OR (v_role = 'none' AND session_user IN ('postgres', 'supabase_admin')) THEN
    RETURN NEW;
  END IF;

  v_uid := (SELECT auth.uid());
  IF TG_OP = 'INSERT' THEN
    IF v_uid IS NULL THEN
      RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501';
    END IF;
    IF NEW.created_by IS NULL THEN
      NEW.created_by := v_uid;
    ELSIF NEW.created_by <> v_uid THEN
      RAISE EXCEPTION 'created_by must match authenticated user' USING ERRCODE = '42501';
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.quiz_id IS DISTINCT FROM OLD.quiz_id THEN
      RAISE EXCEPTION 'quiz_id cannot be changed on an existing question' USING ERRCODE = '42501';
    END IF;
    IF NEW.created_by IS DISTINCT FROM OLD.created_by THEN
      RAISE EXCEPTION 'created_by is immutable' USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.lms_quiz_question_keys_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid  uuid;
  v_role text;
BEGIN
  v_role := COALESCE(NULLIF(current_setting('role', true), ''), 'none');
  IF v_role IN ('service_role', 'postgres', 'supabase_admin')
     OR (v_role = 'none' AND session_user IN ('postgres', 'supabase_admin')) THEN
    RETURN NEW;
  END IF;

  v_uid := (SELECT auth.uid());
  IF v_uid IS NOT NULL THEN
    NEW.updated_by := v_uid;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.lms_quiz_attempts_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid          uuid;
  v_role         text;
  v_is_autograde boolean;
  v_ctx          record;
  v_is_grader    boolean;
  v_is_student   boolean;
  v_is_admin     boolean;
  v_grade_chg    boolean;
  v_time_limit   integer;
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Serialize concurrent inserts per (quiz_id, enrollment_id) to prevent max_attempts race
    PERFORM pg_advisory_xact_lock(
      hashtextextended(NEW.quiz_id::text || ':' || NEW.enrollment_id::text, 0)
    );

    SELECT * INTO v_ctx FROM public.lms_quiz_attempt_context(NEW.quiz_id, NEW.enrollment_id);
    IF NOT FOUND THEN
      RAISE EXCEPTION 'quiz not found' USING ERRCODE = '23503';
    END IF;
    IF v_ctx.enrollment_user_id IS NULL THEN
      RAISE EXCEPTION 'enrollment not found' USING ERRCODE = '23503';
    END IF;
    IF v_ctx.enrollment_user_id <> NEW.student_user_id THEN
      RAISE EXCEPTION 'enrollment_id does not belong to student_user_id' USING ERRCODE = '23514';
    END IF;
    IF v_ctx.enrollment_prog_id <> v_ctx.course_program_id THEN
      RAISE EXCEPTION 'enrollment program does not match quiz course program' USING ERRCODE = '23514';
    END IF;
  END IF;

  v_role := COALESCE(NULLIF(current_setting('role', true), ''), 'none');
  v_is_autograde := EXISTS (
    SELECT 1 FROM public._lms_autograde_tx WHERE xid = pg_current_xact_id()
  );

  IF v_is_autograde
     OR v_role IN ('service_role', 'postgres', 'supabase_admin')
     OR (v_role = 'none' AND session_user IN ('postgres', 'supabase_admin')) THEN
    RETURN NEW;
  END IF;

  v_uid := (SELECT auth.uid());
  IF v_uid IS NULL OR NOT public.lms_caller_is_active() THEN
    RAISE EXCEPTION 'active authentication required' USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.student_user_id <> v_uid THEN
      RAISE EXCEPTION 'student_user_id must match authenticated user' USING ERRCODE = '42501';
    END IF;
    IF NOT v_ctx.enrollment_active THEN
      RAISE EXCEPTION 'enrollment is not active' USING ERRCODE = '42501';
    END IF;
    IF v_ctx.quiz_status <> 'published'
       OR NOT v_ctx.course_published
       OR NOT v_ctx.module_published
       OR NOT v_ctx.lesson_published THEN
      RAISE EXCEPTION 'quiz is not published' USING ERRCODE = '42501';
    END IF;
    IF v_ctx.due_at IS NOT NULL AND now() > v_ctx.due_at THEN
      RAISE EXCEPTION 'quiz due date has passed' USING ERRCODE = '23514';
    END IF;
    IF v_ctx.max_attempts IS NOT NULL
       AND (v_ctx.existing_attempts >= v_ctx.max_attempts OR NEW.attempt_no > v_ctx.max_attempts) THEN
      RAISE EXCEPTION 'maximum attempts reached for this quiz' USING ERRCODE = '23514';
    END IF;
    IF NEW.status <> 'in_progress'
       OR NEW.submitted_at IS NOT NULL
       OR NEW.score_points IS NOT NULL
       OR NEW.max_points IS NOT NULL
       OR NEW.percentage IS NOT NULL
       OR NEW.passed IS NOT NULL
       OR NEW.graded_by IS NOT NULL
       OR NEW.graded_at IS NOT NULL THEN
      RAISE EXCEPTION 'new quiz attempts must start in_progress with no grade fields set' USING ERRCODE = '42501';
    END IF;
    -- Pin started_at to server time (students cannot forge or backdate)
    NEW.started_at := now();
    RETURN NEW;
  END IF;

  -- TG_OP = 'UPDATE'
  IF NEW.quiz_id IS DISTINCT FROM OLD.quiz_id
     OR NEW.enrollment_id IS DISTINCT FROM OLD.enrollment_id
     OR NEW.student_user_id IS DISTINCT FROM OLD.student_user_id
     OR NEW.attempt_no IS DISTINCT FROM OLD.attempt_no
     OR NEW.started_at IS DISTINCT FROM OLD.started_at THEN
    RAISE EXCEPTION 'attempt identity fields are immutable' USING ERRCODE = '42501';
  END IF;

  v_is_grader  := public.lms_quiz_can_grade(OLD.quiz_id);
  v_is_student := (OLD.student_user_id = v_uid);
  v_is_admin   := public.is_admin();

  v_grade_chg := (
    NEW.score_points IS DISTINCT FROM OLD.score_points
    OR NEW.max_points IS DISTINCT FROM OLD.max_points
    OR NEW.percentage IS DISTINCT FROM OLD.percentage
    OR NEW.passed IS DISTINCT FROM OLD.passed
    OR NEW.graded_by IS DISTINCT FROM OLD.graded_by
    OR NEW.graded_at IS DISTINCT FROM OLD.graded_at
  );

  -- Student submission path (non-grader, or grader submitting own in-progress attempt)
  IF (NOT v_is_grader) OR (OLD.status = 'in_progress' AND v_is_student AND NOT v_grade_chg AND NEW.status IN ('in_progress', 'submitted')) THEN
    IF NOT v_is_student THEN
      RAISE EXCEPTION 'only the attempt owner can submit this attempt' USING ERRCODE = '42501';
    END IF;
    IF OLD.submitted_at IS NOT NULL OR OLD.status <> 'in_progress' THEN
      RAISE EXCEPTION 'submitted attempt cannot be modified by student' USING ERRCODE = '42501';
    END IF;
    IF v_grade_chg THEN
      RAISE EXCEPTION 'students cannot modify grading fields' USING ERRCODE = '42501';
    END IF;
    IF NEW.status NOT IN ('in_progress', 'submitted') THEN
      RAISE EXCEPTION 'students can only transition attempt to submitted' USING ERRCODE = '42501';
    END IF;
    IF NEW.status = 'submitted' THEN
      SELECT q.time_limit_minutes INTO v_time_limit
        FROM public.lms_quizzes q
       WHERE q.id = OLD.quiz_id;
      IF v_time_limit IS NOT NULL AND now() > OLD.started_at + make_interval(mins => v_time_limit) THEN
        RAISE EXCEPTION 'quiz time limit exceeded' USING ERRCODE = '23514';
      END IF;
      -- Pin submitted_at to server time
      NEW.submitted_at := now();
    ELSE
      NEW.submitted_at := NULL;
    END IF;
    RETURN NEW;
  END IF;

  -- Grader path
  IF OLD.submitted_at IS NULL OR OLD.status = 'in_progress' THEN
    RAISE EXCEPTION 'cannot grade an unsubmitted attempt' USING ERRCODE = '42501';
  END IF;
  IF NEW.status = 'in_progress' OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at THEN
    RAISE EXCEPTION 'cannot revert submitted attempt back to in_progress or alter submitted_at' USING ERRCODE = '42501';
  END IF;
  IF NOT v_is_admin AND OLD.student_user_id = v_uid THEN
    RAISE EXCEPTION 'graders cannot grade their own quiz attempt' USING ERRCODE = '42501';
  END IF;

  IF NEW.status = 'graded' OR v_grade_chg THEN
    IF NOT v_is_admin THEN
      IF NEW.graded_by IS NULL THEN
        NEW.graded_by := v_uid;
      ELSIF NEW.graded_by <> v_uid THEN
        RAISE EXCEPTION 'graded_by must match authenticated grader' USING ERRCODE = '42501';
      END IF;
    ELSIF NEW.graded_by IS NULL THEN
      NEW.graded_by := v_uid;
    END IF;
    IF NEW.status = 'graded' AND NEW.graded_at IS NULL THEN
      NEW.graded_at := now();
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.lms_quiz_answers_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid          uuid;
  v_role         text;
  v_is_autograde boolean;
  v_ctx          record;
  v_is_grader    boolean;
  v_is_student   boolean;
  v_is_admin     boolean;
  v_grade_chg    boolean;
BEGIN
  SELECT * INTO v_ctx FROM public.lms_quiz_answer_context(NEW.attempt_id, NEW.question_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'attempt not found' USING ERRCODE = '23503';
  END IF;
  IF v_ctx.question_quiz_id IS NULL OR v_ctx.question_quiz_id <> v_ctx.attempt_quiz_id THEN
    RAISE EXCEPTION 'question_id does not belong to attempt quiz' USING ERRCODE = '23514';
  END IF;

  v_role := COALESCE(NULLIF(current_setting('role', true), ''), 'none');
  v_is_autograde := EXISTS (
    SELECT 1 FROM public._lms_autograde_tx WHERE xid = pg_current_xact_id()
  );

  IF v_is_autograde
     OR v_role IN ('service_role', 'postgres', 'supabase_admin')
     OR (v_role = 'none' AND session_user IN ('postgres', 'supabase_admin')) THEN
    RETURN NEW;
  END IF;

  v_uid := (SELECT auth.uid());
  IF v_uid IS NULL OR NOT public.lms_caller_is_active() THEN
    RAISE EXCEPTION 'active authentication required' USING ERRCODE = '42501';
  END IF;

  v_is_student := (v_ctx.attempt_student_user_id = v_uid);
  v_is_grader  := public.lms_quiz_can_grade(v_ctx.attempt_quiz_id);
  v_is_admin   := public.is_admin();

  IF TG_OP = 'INSERT' THEN
    IF NOT v_is_student THEN
      RAISE EXCEPTION 'only the attempt student can insert answers' USING ERRCODE = '42501';
    END IF;
    IF v_ctx.attempt_status <> 'in_progress' OR v_ctx.attempt_submitted_at IS NOT NULL THEN
      RAISE EXCEPTION 'cannot add answers after attempt submission' USING ERRCODE = '42501';
    END IF;
    IF NEW.is_correct IS NOT NULL
       OR NEW.points_awarded IS NOT NULL
       OR NEW.feedback IS NOT NULL
       OR NEW.graded_by IS NOT NULL
       OR NEW.graded_at IS NOT NULL THEN
      RAISE EXCEPTION 'students cannot set grading fields on answers' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- TG_OP = 'UPDATE'
  IF NEW.attempt_id IS DISTINCT FROM OLD.attempt_id
     OR NEW.question_id IS DISTINCT FROM OLD.question_id THEN
    RAISE EXCEPTION 'answer identity fields are immutable' USING ERRCODE = '42501';
  END IF;

  v_grade_chg := (
    NEW.is_correct IS DISTINCT FROM OLD.is_correct
    OR NEW.points_awarded IS DISTINCT FROM OLD.points_awarded
    OR NEW.feedback IS DISTINCT FROM OLD.feedback
    OR NEW.graded_by IS DISTINCT FROM OLD.graded_by
    OR NEW.graded_at IS DISTINCT FROM OLD.graded_at
  );

  -- Student editing own in-progress answer
  IF (NOT v_is_grader) OR (v_ctx.attempt_status = 'in_progress' AND v_is_student AND NOT v_grade_chg) THEN
    IF NOT v_is_student THEN
      RAISE EXCEPTION 'only the attempt student can edit answers' USING ERRCODE = '42501';
    END IF;
    IF v_ctx.attempt_status <> 'in_progress' OR v_ctx.attempt_submitted_at IS NOT NULL THEN
      RAISE EXCEPTION 'cannot edit answers after attempt submission' USING ERRCODE = '42501';
    END IF;
    IF v_grade_chg THEN
      RAISE EXCEPTION 'students cannot modify grading fields on answers' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- Grader path
  IF v_ctx.attempt_submitted_at IS NULL OR v_ctx.attempt_status = 'in_progress' THEN
    RAISE EXCEPTION 'cannot grade answers on an unsubmitted attempt' USING ERRCODE = '42501';
  END IF;
  IF NEW.answer_json IS DISTINCT FROM OLD.answer_json THEN
    RAISE EXCEPTION 'graders cannot mutate student answer_json' USING ERRCODE = '42501';
  END IF;
  IF NOT v_is_admin AND v_ctx.attempt_student_user_id = v_uid THEN
    RAISE EXCEPTION 'graders cannot grade their own quiz answers' USING ERRCODE = '42501';
  END IF;

  IF v_grade_chg THEN
    IF NOT v_is_admin THEN
      IF NEW.graded_by IS NULL THEN
        NEW.graded_by := v_uid;
      ELSIF NEW.graded_by <> v_uid THEN
        RAISE EXCEPTION 'graded_by must match authenticated grader' USING ERRCODE = '42501';
      END IF;
    ELSIF NEW.graded_by IS NULL THEN
      NEW.graded_by := v_uid;
    END IF;
    IF NEW.graded_at IS NULL THEN
      NEW.graded_at := now();
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS lms_quizzes_guard_trg ON public.lms_quizzes;
CREATE TRIGGER lms_quizzes_guard_trg
  BEFORE INSERT OR UPDATE ON public.lms_quizzes
  FOR EACH ROW EXECUTE FUNCTION public.lms_quizzes_guard();

DROP TRIGGER IF EXISTS lms_quiz_questions_guard_trg ON public.lms_quiz_questions;
CREATE TRIGGER lms_quiz_questions_guard_trg
  BEFORE INSERT OR UPDATE ON public.lms_quiz_questions
  FOR EACH ROW EXECUTE FUNCTION public.lms_quiz_questions_guard();

DROP TRIGGER IF EXISTS lms_quiz_question_keys_guard_trg ON public.lms_quiz_question_keys;
CREATE TRIGGER lms_quiz_question_keys_guard_trg
  BEFORE INSERT OR UPDATE ON public.lms_quiz_question_keys
  FOR EACH ROW EXECUTE FUNCTION public.lms_quiz_question_keys_guard();

DROP TRIGGER IF EXISTS lms_quiz_attempts_guard_trg ON public.lms_quiz_attempts;
CREATE TRIGGER lms_quiz_attempts_guard_trg
  BEFORE INSERT OR UPDATE ON public.lms_quiz_attempts
  FOR EACH ROW EXECUTE FUNCTION public.lms_quiz_attempts_guard();

DROP TRIGGER IF EXISTS lms_quiz_answers_guard_trg ON public.lms_quiz_answers;
CREATE TRIGGER lms_quiz_answers_guard_trg
  BEFORE INSERT OR UPDATE ON public.lms_quiz_answers
  FOR EACH ROW EXECUTE FUNCTION public.lms_quiz_answers_guard();

-- ------------------------------------------------------------
-- 6. Auto-grading RPC (SECURITY DEFINER, search_path = '')
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.lms_auto_grade_quiz_attempt(p_attempt_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid               uuid;
  v_attempt           public.lms_quiz_attempts%ROWTYPE;
  v_quiz              public.lms_quizzes%ROWTYPE;
  v_is_grader         boolean;
  v_is_student        boolean;
  v_has_prior_grading boolean;
  v_q                 record;
  v_correct           boolean;
  v_auto_graded       integer := 0;
  v_pending_manual    integer := 0;
  v_score_points      numeric(8,2) := 0;
  v_max_points        numeric(8,2) := 0;
  v_percentage        numeric(5,2) := 0;
  v_passed            boolean;
  v_final_status      text;
  v_grader_uid        uuid;
BEGIN
  v_uid := (SELECT auth.uid());
  IF v_uid IS NULL OR NOT public.lms_caller_is_active() THEN
    RAISE EXCEPTION 'active authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_attempt
    FROM public.lms_quiz_attempts
   WHERE id = p_attempt_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'quiz attempt not found' USING ERRCODE = 'P0002';
  END IF;

  v_is_student := (v_attempt.student_user_id = v_uid);
  v_is_grader  := public.lms_quiz_can_grade(v_attempt.quiz_id);

  IF NOT v_is_student AND NOT v_is_grader THEN
    RAISE EXCEPTION 'not authorized to auto-grade this attempt' USING ERRCODE = '42501';
  END IF;

  IF v_attempt.submitted_at IS NULL OR v_attempt.status = 'in_progress' THEN
    RAISE EXCEPTION 'attempt must be submitted before auto-grading' USING ERRCODE = '22023';
  END IF;

  -- M2 guard: students may run auto-grade at most once on an ungraded
  -- submitted attempt; never after manual grading or once already graded.
  IF NOT v_is_grader THEN
    SELECT EXISTS (
      SELECT 1
        FROM public.lms_quiz_answers qa
       WHERE qa.attempt_id = v_attempt.id
         AND (qa.graded_by IS NOT NULL OR qa.graded_at IS NOT NULL)
    ) INTO v_has_prior_grading;

    IF v_attempt.status = 'graded'
       OR v_attempt.graded_at IS NOT NULL
       OR v_attempt.graded_by IS NOT NULL
       OR v_has_prior_grading THEN
      RAISE EXCEPTION 'attempt has already been graded; only graders may re-run auto-grade'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  SELECT * INTO v_quiz
    FROM public.lms_quizzes
   WHERE id = v_attempt.quiz_id;

  v_grader_uid := CASE WHEN v_is_grader THEN v_uid ELSE NULL END;

  INSERT INTO public._lms_autograde_tx (xid)
  VALUES (pg_current_xact_id())
  ON CONFLICT DO NOTHING;

  BEGIN
    FOR v_q IN
      SELECT
        qq.id AS question_id,
        qq.question_type,
        qq.points,
        qk.correct_answer_json,
        qa.id AS answer_id,
        qa.answer_json,
        qa.points_awarded AS existing_points,
        qa.graded_by AS existing_graded_by,
        qa.graded_at AS existing_graded_at
      FROM public.lms_quiz_questions qq
      LEFT JOIN public.lms_quiz_question_keys qk ON qk.question_id = qq.id
      LEFT JOIN public.lms_quiz_answers qa
        ON qa.attempt_id = v_attempt.id
       AND qa.question_id = qq.id
      WHERE qq.quiz_id = v_attempt.quiz_id
      ORDER BY qq.sort_order, qq.id
    LOOP
      v_max_points := v_max_points + v_q.points;

      -- Preserve any answer already manually graded by a staff grader
      IF v_q.existing_graded_by IS NOT NULL AND v_q.existing_points IS NOT NULL THEN
        v_score_points := v_score_points + v_q.existing_points;
      ELSIF v_q.question_type IN ('multiple_choice', 'true_false', 'multi_select')
            AND v_q.correct_answer_json IS NOT NULL THEN
        IF v_q.answer_id IS NULL OR v_q.answer_json IS NULL THEN
          v_correct := false;
        ELSIF v_q.question_type = 'multi_select' THEN
          IF jsonb_typeof(v_q.answer_json) = 'array'
             AND jsonb_typeof(v_q.correct_answer_json) = 'array' THEN
            v_correct := (
              (SELECT count(DISTINCT elem) FROM jsonb_array_elements(v_q.answer_json) AS elem)
                = (SELECT count(DISTINCT elem) FROM jsonb_array_elements(v_q.correct_answer_json) AS elem)
              AND NOT EXISTS (
                SELECT elem FROM jsonb_array_elements(v_q.answer_json) AS elem
                EXCEPT
                SELECT elem FROM jsonb_array_elements(v_q.correct_answer_json) AS elem
              )
            );
          ELSE
            v_correct := false;
          END IF;
        ELSE
          v_correct := (v_q.answer_json = v_q.correct_answer_json);
        END IF;

        IF v_q.answer_id IS NOT NULL THEN
          UPDATE public.lms_quiz_answers
             SET is_correct     = v_correct,
                 points_awarded = CASE WHEN v_correct THEN v_q.points ELSE 0 END,
                 graded_by      = v_grader_uid,
                 graded_at      = now()
           WHERE id = v_q.answer_id;
        END IF;

        v_auto_graded := v_auto_graded + 1;
        IF v_correct THEN
          v_score_points := v_score_points + v_q.points;
        END IF;
      ELSE
        -- short_answer (or objective question without an answer key)
        IF v_q.existing_graded_at IS NOT NULL AND v_q.existing_points IS NOT NULL THEN
          v_score_points := v_score_points + v_q.existing_points;
        ELSE
          v_pending_manual := v_pending_manual + 1;
        END IF;
      END IF;
    END LOOP;

    v_percentage := CASE
      WHEN v_max_points > 0 THEN LEAST(100, ROUND((v_score_points / v_max_points) * 100.0, 2))
      ELSE 0
    END;

    IF v_pending_manual = 0 THEN
      v_final_status := 'graded';
      v_passed := CASE
        WHEN v_quiz.passing_score_pct IS NOT NULL THEN (v_percentage >= v_quiz.passing_score_pct)
        ELSE NULL
      END;
    ELSE
      v_final_status := 'submitted';
      v_passed := NULL;
    END IF;

    UPDATE public.lms_quiz_attempts
       SET status       = v_final_status,
           score_points = v_score_points,
           max_points   = v_max_points,
           percentage   = v_percentage,
           passed       = v_passed,
           graded_by    = CASE WHEN v_final_status = 'graded' THEN v_grader_uid ELSE graded_by END,
           graded_at    = CASE WHEN v_final_status = 'graded' THEN now() ELSE graded_at END
     WHERE id = v_attempt.id;

    DELETE FROM public._lms_autograde_tx WHERE xid = pg_current_xact_id();
  EXCEPTION WHEN OTHERS THEN
    DELETE FROM public._lms_autograde_tx WHERE xid = pg_current_xact_id();
    RAISE;
  END;

  RETURN jsonb_build_object(
    'attempt_id',           v_attempt.id,
    'status',               v_final_status,
    'score_points',         v_score_points,
    'max_points',           v_max_points,
    'percentage',           v_percentage,
    'passed',               v_passed,
    'auto_graded_count',    v_auto_graded,
    'pending_manual_count', v_pending_manual
  );
END;
$$;

REVOKE ALL ON FUNCTION public.lms_auto_grade_quiz_attempt(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lms_auto_grade_quiz_attempt(uuid) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 7. Gated answer-results RPC & security_invoker view (M1 fix)
--    Hides is_correct / points_awarded / feedback / graded_by /
--    graded_at from students unless show_answers_after_submit = true
--    and the attempt has been submitted. Staff always see all columns.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.lms_quiz_answer_results(
  p_attempt_id uuid DEFAULT NULL
)
RETURNS TABLE (
  id             uuid,
  attempt_id     uuid,
  question_id    uuid,
  answer_json    jsonb,
  is_correct     boolean,
  points_awarded numeric(8,2),
  feedback       text,
  graded_by      uuid,
  graded_at      timestamptz,
  created_at     timestamptz,
  updated_at     timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH me AS (
    SELECT (SELECT auth.uid()) AS uid,
           public.lms_caller_is_active() AS active
  ),
  scoped AS (
    SELECT
      qa.id,
      qa.attempt_id,
      qa.question_id,
      qa.answer_json,
      qa.is_correct,
      qa.points_awarded,
      qa.feedback,
      qa.graded_by,
      qa.graded_at,
      qa.created_at,
      qa.updated_at,
      public.lms_quiz_staff_can_view(a.quiz_id) AS is_staff,
      (q.show_answers_after_submit AND a.submitted_at IS NOT NULL) AS student_can_see_key
    FROM public.lms_quiz_answers qa
    JOIN public.lms_quiz_attempts a ON a.id = qa.attempt_id
    JOIN public.lms_quizzes q ON q.id = a.quiz_id
    WHERE (SELECT active FROM me)
      AND (p_attempt_id IS NULL OR qa.attempt_id = p_attempt_id)
      AND (
        a.student_user_id = (SELECT uid FROM me)
        OR public.lms_quiz_staff_can_view(a.quiz_id)
      )
  )
  SELECT
    s.id,
    s.attempt_id,
    s.question_id,
    s.answer_json,
    CASE WHEN s.is_staff OR s.student_can_see_key THEN s.is_correct     ELSE NULL END AS is_correct,
    CASE WHEN s.is_staff OR s.student_can_see_key THEN s.points_awarded ELSE NULL END AS points_awarded,
    CASE WHEN s.is_staff OR s.student_can_see_key THEN s.feedback       ELSE NULL END AS feedback,
    CASE WHEN s.is_staff OR s.student_can_see_key THEN s.graded_by      ELSE NULL END AS graded_by,
    CASE WHEN s.is_staff OR s.student_can_see_key THEN s.graded_at      ELSE NULL END AS graded_at,
    s.created_at,
    s.updated_at
  FROM scoped s;
$$;

REVOKE ALL ON FUNCTION public.lms_quiz_answer_results(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lms_quiz_answer_results(uuid) TO authenticated, service_role;

CREATE OR REPLACE VIEW public.lms_quiz_answers_view
WITH (security_invoker = true) AS
SELECT * FROM public.lms_quiz_answer_results(NULL);

REVOKE ALL ON public.lms_quiz_answers_view FROM PUBLIC, anon;
GRANT SELECT ON public.lms_quiz_answers_view TO authenticated, service_role;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON public.lms_quiz_answers_view FROM authenticated;

-- ------------------------------------------------------------
-- 8. Grants (zero anon access; column-scoped SELECT on lms_quiz_answers)
-- ------------------------------------------------------------
REVOKE ALL ON public.lms_quizzes, public.lms_quiz_questions, public.lms_quiz_question_keys,
  public.lms_quiz_attempts, public.lms_quiz_answers FROM PUBLIC, anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.lms_quizzes TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.lms_quiz_questions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.lms_quiz_question_keys TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.lms_quiz_attempts TO authenticated;

-- M1: revoke table-wide SELECT on lms_quiz_answers so direct PostgREST
-- queries cannot read is_correct/points_awarded/feedback when
-- show_answers_after_submit = false. Use lms_quiz_answers_view /
-- lms_quiz_answer_results() to read grading columns safely.
REVOKE SELECT ON public.lms_quiz_answers FROM authenticated;
GRANT SELECT (id, attempt_id, question_id, answer_json, created_at, updated_at)
  ON public.lms_quiz_answers TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.lms_quiz_answers TO authenticated;

REVOKE TRUNCATE, REFERENCES, TRIGGER ON
  public.lms_quizzes, public.lms_quiz_questions, public.lms_quiz_question_keys,
  public.lms_quiz_attempts, public.lms_quiz_answers FROM authenticated;

GRANT ALL ON public.lms_quizzes, public.lms_quiz_questions, public.lms_quiz_question_keys,
  public.lms_quiz_attempts, public.lms_quiz_answers TO service_role;

-- ------------------------------------------------------------
-- 9. Row-Level Security (TO authenticated, (select auth.uid()))
-- ------------------------------------------------------------
ALTER TABLE public.lms_quizzes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lms_quiz_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lms_quiz_question_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lms_quiz_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lms_quiz_answers ENABLE ROW LEVEL SECURITY;

-- lms_quizzes
DROP POLICY IF EXISTS "LMS quizzes: staff view all, students view published" ON public.lms_quizzes;
CREATE POLICY "LMS quizzes: staff view all, students view published"
  ON public.lms_quizzes FOR SELECT TO authenticated
  USING (
    public.lms_course_staff_can_view_quiz(course_id)
    OR (
      status = 'published'
      AND public.lms_quiz_target_published_for_student(course_id, module_id, lesson_id)
    )
  );

DROP POLICY IF EXISTS "LMS quizzes: managers insert" ON public.lms_quizzes;
CREATE POLICY "LMS quizzes: managers insert"
  ON public.lms_quizzes FOR INSERT TO authenticated
  WITH CHECK (public.lms_can_manage_course(course_id));

DROP POLICY IF EXISTS "LMS quizzes: managers update" ON public.lms_quizzes;
CREATE POLICY "LMS quizzes: managers update"
  ON public.lms_quizzes FOR UPDATE TO authenticated
  USING (public.lms_can_manage_course(course_id))
  WITH CHECK (public.lms_can_manage_course(course_id));

DROP POLICY IF EXISTS "LMS quizzes: managers delete" ON public.lms_quizzes;
CREATE POLICY "LMS quizzes: managers delete"
  ON public.lms_quizzes FOR DELETE TO authenticated
  USING (public.lms_can_manage_course(course_id));

-- lms_quiz_questions
DROP POLICY IF EXISTS "LMS quiz questions: staff view all, students view published" ON public.lms_quiz_questions;
CREATE POLICY "LMS quiz questions: staff view all, students view published"
  ON public.lms_quiz_questions FOR SELECT TO authenticated
  USING (
    public.lms_quiz_staff_can_view(quiz_id)
    OR public.lms_quiz_is_published_for_student(quiz_id)
  );

DROP POLICY IF EXISTS "LMS quiz questions: managers insert" ON public.lms_quiz_questions;
CREATE POLICY "LMS quiz questions: managers insert"
  ON public.lms_quiz_questions FOR INSERT TO authenticated
  WITH CHECK (public.lms_quiz_can_manage(quiz_id));

DROP POLICY IF EXISTS "LMS quiz questions: managers update" ON public.lms_quiz_questions;
CREATE POLICY "LMS quiz questions: managers update"
  ON public.lms_quiz_questions FOR UPDATE TO authenticated
  USING (public.lms_quiz_can_manage(quiz_id))
  WITH CHECK (public.lms_quiz_can_manage(quiz_id));

DROP POLICY IF EXISTS "LMS quiz questions: managers delete" ON public.lms_quiz_questions;
CREATE POLICY "LMS quiz questions: managers delete"
  ON public.lms_quiz_questions FOR DELETE TO authenticated
  USING (public.lms_quiz_can_manage(quiz_id));

-- lms_quiz_question_keys (STRICTLY staff-only; NEVER students)
DROP POLICY IF EXISTS "LMS quiz keys: managers and graders select" ON public.lms_quiz_question_keys;
CREATE POLICY "LMS quiz keys: managers and graders select"
  ON public.lms_quiz_question_keys FOR SELECT TO authenticated
  USING (
    public.lms_quiz_question_can_manage(question_id)
    OR public.lms_quiz_question_can_grade(question_id)
  );

DROP POLICY IF EXISTS "LMS quiz keys: managers insert" ON public.lms_quiz_question_keys;
CREATE POLICY "LMS quiz keys: managers insert"
  ON public.lms_quiz_question_keys FOR INSERT TO authenticated
  WITH CHECK (public.lms_quiz_question_can_manage(question_id));

DROP POLICY IF EXISTS "LMS quiz keys: managers update" ON public.lms_quiz_question_keys;
CREATE POLICY "LMS quiz keys: managers update"
  ON public.lms_quiz_question_keys FOR UPDATE TO authenticated
  USING (public.lms_quiz_question_can_manage(question_id))
  WITH CHECK (public.lms_quiz_question_can_manage(question_id));

DROP POLICY IF EXISTS "LMS quiz keys: managers delete" ON public.lms_quiz_question_keys;
CREATE POLICY "LMS quiz keys: managers delete"
  ON public.lms_quiz_question_keys FOR DELETE TO authenticated
  USING (public.lms_quiz_question_can_manage(question_id));

-- lms_quiz_attempts
DROP POLICY IF EXISTS "LMS quiz attempts: student own or staff read" ON public.lms_quiz_attempts;
CREATE POLICY "LMS quiz attempts: student own or staff read"
  ON public.lms_quiz_attempts FOR SELECT TO authenticated
  USING (
    student_user_id = (select auth.uid())
    OR public.lms_quiz_staff_can_view(quiz_id)
  );

DROP POLICY IF EXISTS "LMS quiz attempts: enrolled student insert" ON public.lms_quiz_attempts;
CREATE POLICY "LMS quiz attempts: enrolled student insert"
  ON public.lms_quiz_attempts FOR INSERT TO authenticated
  WITH CHECK (
    public.lms_caller_is_active()
    AND student_user_id = (select auth.uid())
    AND public.lms_enrollment_is_mine(enrollment_id)
    AND public.lms_quiz_is_published_for_student(quiz_id)
  );

DROP POLICY IF EXISTS "LMS quiz attempts: student submit or grader grade" ON public.lms_quiz_attempts;
CREATE POLICY "LMS quiz attempts: student submit or grader grade"
  ON public.lms_quiz_attempts FOR UPDATE TO authenticated
  USING (
    (public.lms_caller_is_active() AND student_user_id = (select auth.uid()) AND status = 'in_progress' AND submitted_at IS NULL)
    OR public.lms_quiz_can_grade(quiz_id)
  )
  WITH CHECK (
    (public.lms_caller_is_active() AND student_user_id = (select auth.uid()))
    OR public.lms_quiz_can_grade(quiz_id)
  );

DROP POLICY IF EXISTS "LMS quiz attempts: managers delete" ON public.lms_quiz_attempts;
CREATE POLICY "LMS quiz attempts: managers delete"
  ON public.lms_quiz_attempts FOR DELETE TO authenticated
  USING (public.lms_quiz_can_manage(quiz_id));

-- lms_quiz_answers
DROP POLICY IF EXISTS "LMS quiz answers: student own or staff read" ON public.lms_quiz_answers;
CREATE POLICY "LMS quiz answers: student own or staff read"
  ON public.lms_quiz_answers FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.lms_quiz_attempts a
       WHERE a.id = attempt_id
         AND (
           a.student_user_id = (select auth.uid())
           OR public.lms_quiz_staff_can_view(a.quiz_id)
         )
    )
  );

DROP POLICY IF EXISTS "LMS quiz answers: student insert on in-progress attempt" ON public.lms_quiz_answers;
CREATE POLICY "LMS quiz answers: student insert on in-progress attempt"
  ON public.lms_quiz_answers FOR INSERT TO authenticated
  WITH CHECK (
    public.lms_caller_is_active()
    AND EXISTS (
      SELECT 1 FROM public.lms_quiz_attempts a
       WHERE a.id = attempt_id
         AND a.student_user_id = (select auth.uid())
         AND a.status = 'in_progress'
         AND a.submitted_at IS NULL
    )
  );

DROP POLICY IF EXISTS "LMS quiz answers: student edit in-progress or grader grade" ON public.lms_quiz_answers;
CREATE POLICY "LMS quiz answers: student edit in-progress or grader grade"
  ON public.lms_quiz_answers FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.lms_quiz_attempts a
       WHERE a.id = attempt_id
         AND (
           (public.lms_caller_is_active() AND a.student_user_id = (select auth.uid()) AND a.status = 'in_progress' AND a.submitted_at IS NULL)
           OR public.lms_quiz_can_grade(a.quiz_id)
         )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.lms_quiz_attempts a
       WHERE a.id = attempt_id
         AND (
           (public.lms_caller_is_active() AND a.student_user_id = (select auth.uid()) AND a.status = 'in_progress' AND a.submitted_at IS NULL)
           OR public.lms_quiz_can_grade(a.quiz_id)
         )
    )
  );

DROP POLICY IF EXISTS "LMS quiz answers: managers delete" ON public.lms_quiz_answers;
CREATE POLICY "LMS quiz answers: managers delete"
  ON public.lms_quiz_answers FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.lms_quiz_attempts a
       WHERE a.id = attempt_id
         AND public.lms_quiz_can_manage(a.quiz_id)
    )
  );

COMMENT ON TABLE public.lms_quizzes IS
  '542: Quiz attached to an lms_courses row (and optionally an lms_modules or lms_lessons row).';
COMMENT ON TABLE public.lms_quiz_questions IS
  '542: Quiz question prompt and choices. Answer keys are isolated in lms_quiz_question_keys.';
COMMENT ON TABLE public.lms_quiz_question_keys IS
  '542: Staff-only 1:1 answer key and explanation per quiz question. Never readable by students.';
COMMENT ON TABLE public.lms_quiz_attempts IS
  '542: Student quiz attempt per (quiz_id, enrollment_id, attempt_no) with anti-cheat/anti-forgery guards.';
COMMENT ON TABLE public.lms_quiz_answers IS
  '542: Student response and grading outcome per (attempt_id, question_id). Direct SELECT of grading columns is revoked from authenticated; use lms_quiz_answers_view / lms_quiz_answer_results().';
COMMENT ON FUNCTION public.lms_auto_grade_quiz_attempt(uuid) IS
  '542: Auto-grades objective quiz questions against lms_quiz_question_keys. Students may call at most once on an ungraded submitted attempt; preserves manually graded answers.';
COMMENT ON FUNCTION public.lms_quiz_answer_results(uuid) IS
  '542: Gated read API for quiz answers. Hides is_correct/points_awarded/feedback/graded_by/graded_at from students unless show_answers_after_submit = true and attempt is submitted.';
COMMENT ON VIEW public.lms_quiz_answers_view IS
  '542: security_invoker wrapper over lms_quiz_answer_results(NULL).';
