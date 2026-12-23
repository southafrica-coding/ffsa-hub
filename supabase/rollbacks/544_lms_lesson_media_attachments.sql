-- ============================================================
-- Rollback for Migration 544: LMS lesson media & file attachments
-- ============================================================
-- Safe to re-run (idempotent). Drops all objects introduced by 544.
-- ============================================================

DROP TABLE IF EXISTS public.lms_lesson_attachments;

DROP FUNCTION IF EXISTS public.lms_lesson_attachments_guard();
DROP FUNCTION IF EXISTS public.lms_lesson_attachment_readable(uuid, uuid);
DROP FUNCTION IF EXISTS public.lms_lesson_belongs_to_course(uuid, uuid);
