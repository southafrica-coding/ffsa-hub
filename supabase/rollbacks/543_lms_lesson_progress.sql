-- ============================================================
-- Rollback for Migration 543: LMS lesson progress tracking
-- ============================================================
-- Safe to re-run (idempotent). Drops all objects introduced by 543.
-- ============================================================

DROP VIEW IF EXISTS public.lms_course_progress_summary;
DROP FUNCTION IF EXISTS public.lms_course_progress_rows(uuid);

DROP TABLE IF EXISTS public.lms_lesson_progress;

DROP FUNCTION IF EXISTS public.lms_lesson_progress_guard();
DROP FUNCTION IF EXISTS public.lms_lesson_progress_context(uuid, uuid, uuid);
DROP FUNCTION IF EXISTS public.lms_lesson_published_for_enrollment(uuid, uuid, uuid);
DROP FUNCTION IF EXISTS public.lms_course_staff_can_view(uuid);
