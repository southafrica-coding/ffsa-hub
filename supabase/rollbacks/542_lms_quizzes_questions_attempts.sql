-- ============================================================
-- Rollback for Migration 542: LMS quizzes, questions, answer keys,
--                             attempts & answers
-- ============================================================
-- Safe to re-run (idempotent). Drops all objects introduced by 542.
-- ============================================================

DROP VIEW IF EXISTS public.lms_quiz_answers_view;
DROP FUNCTION IF EXISTS public.lms_quiz_answer_results(uuid);
DROP FUNCTION IF EXISTS public.lms_auto_grade_quiz_attempt(uuid);

DROP TABLE IF EXISTS public._lms_autograde_tx;
DROP TABLE IF EXISTS public.lms_quiz_answers;
DROP TABLE IF EXISTS public.lms_quiz_attempts;
DROP TABLE IF EXISTS public.lms_quiz_question_keys;
DROP TABLE IF EXISTS public.lms_quiz_questions;
DROP TABLE IF EXISTS public.lms_quizzes;

DROP FUNCTION IF EXISTS public.lms_quiz_answers_guard();
DROP FUNCTION IF EXISTS public.lms_quiz_attempts_guard();
DROP FUNCTION IF EXISTS public.lms_quiz_question_keys_guard();
DROP FUNCTION IF EXISTS public.lms_quiz_questions_guard();
DROP FUNCTION IF EXISTS public.lms_quizzes_guard();

DROP FUNCTION IF EXISTS public.lms_quiz_answer_context(uuid, uuid);
DROP FUNCTION IF EXISTS public.lms_quiz_attempt_context(uuid, uuid);
DROP FUNCTION IF EXISTS public.lms_quiz_validate_module_lesson(uuid, uuid, uuid);
DROP FUNCTION IF EXISTS public.lms_quiz_question_can_grade(uuid);
DROP FUNCTION IF EXISTS public.lms_quiz_question_can_manage(uuid);
DROP FUNCTION IF EXISTS public.lms_quiz_is_published_for_student(uuid);
DROP FUNCTION IF EXISTS public.lms_quiz_staff_can_view(uuid);
DROP FUNCTION IF EXISTS public.lms_quiz_target_published_for_student(uuid, uuid, uuid);
DROP FUNCTION IF EXISTS public.lms_course_staff_can_view_quiz(uuid);
DROP FUNCTION IF EXISTS public.lms_quiz_can_grade(uuid);
DROP FUNCTION IF EXISTS public.lms_quiz_can_manage(uuid);
DROP FUNCTION IF EXISTS public.lms_quiz_program_id(uuid);
