-- ============================================================
-- Rollback for 541_lms_gradebook_and_grading_queue_views.sql
-- ============================================================
-- Draft only. Do NOT run on production without Jack's explicit OK.
-- Run BEFORE the 540 rollback (541's RPCs call 540's helpers).
-- Drops only objects 541 added. Read-only objects, so no data is lost.
-- The two read-path indexes are dropped too; they hold no data.
-- Idempotent. No bare BEGIN/COMMIT.
-- ============================================================

DROP VIEW IF EXISTS public.lms_needs_grading_queue;
DROP VIEW IF EXISTS public.lms_gradebook_summary;
DROP FUNCTION IF EXISTS public.lms_needs_grading_rows(uuid, uuid);
DROP FUNCTION IF EXISTS public.lms_gradebook_rows(uuid, uuid);
DROP INDEX IF EXISTS public.lms_submissions_submitted_assignment_idx;
DROP INDEX IF EXISTS public.lms_assignments_course_published_due_idx;
