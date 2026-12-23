-- ============================================================
-- FFSA Hub — Migration 544: LMS lesson embedded video & file
--                           attachments (Wave B)
-- ============================================================
-- DO NOT APPLY until Jack says so. Draft only; not applied to prod or
-- any shared Supabase project (previews share the prod database).
--
-- Requires 305 (lms_courses / lms_modules / lms_lessons) and 540
-- (lms_can_manage_course, lms_can_view_course, lms_can_view_program).
--
-- Key invariants:
--   1. Strict payload CHECK constraint:
--      - kind = 'video_embed': provider IN ('youtube','vimeo','loom',
--        'cloudflare_stream','custom'), sanitized https://<host>... URL
--        (no quotes, angle brackets, whitespace, backslashes, or control
--        chars) matching provider host rules, all file columns NULL.
--      - kind = 'file': storage_bucket in strict LMS allowlist
--        ('lms-materials','lms-lesson-files','lms-attachments'),
--        clean relative storage_path (no leading /, .., //, backslashes,
--        whitespace, or control chars), non-blank file_name,
--        file_size_bytes > 0, all video embed columns NULL.
--   2. SECURITY DEFINER BEFORE INSERT/UPDATE trigger verifies lesson_id
--      belongs to course_id, enforces created_by = auth.uid() on INSERT
--      (autofilled if NULL; immutable on UPDATE), and makes lesson_id
--      and course_id immutable on UPDATE (no re-parenting). Internal
--      lms_lesson_belongs_to_course helper is revoked from authenticated.
--   3. RLS: lms_can_manage_course full CRUD; staff with
--      lms_can_view_program read all; enrolled students read ONLY
--      attachments on published lessons inside published modules and
--      published courses; anon denied.
--
-- Idempotent. No bare BEGIN/COMMIT.
-- Rollback: supabase/rollbacks/544_lms_lesson_media_attachments.sql
-- Contract: docs/contracts/lms-wave-b-542-544.md
-- ============================================================

SET lock_timeout = '5s';

-- ------------------------------------------------------------
-- 1. Table
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.lms_lesson_attachments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lesson_id        uuid NOT NULL REFERENCES public.lms_lessons(id) ON DELETE CASCADE,
  course_id        uuid NOT NULL REFERENCES public.lms_courses(id) ON DELETE CASCADE,
  kind             text NOT NULL CHECK (kind IN ('video_embed', 'file')),
  title            text NOT NULL CHECK (length(btrim(title)) > 0),
  sort_order       integer NOT NULL DEFAULT 0,
  provider         text CHECK (provider IS NULL OR provider IN ('youtube', 'vimeo', 'loom', 'cloudflare_stream', 'custom')),
  embed_url        text,
  duration_seconds integer CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
  caption          text,
  storage_bucket   text,
  storage_path     text,
  file_name        text,
  mime_type        text,
  file_size_bytes  bigint,
  created_by       uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lms_lesson_attachments_payload_check CHECK (
    (
      kind = 'video_embed'
      AND provider IS NOT NULL
      AND embed_url IS NOT NULL
      -- Sanitized https://<host>[:port][/path] with no whitespace, quotes,
      -- angle brackets, backslashes, or control characters
      AND embed_url ~ '^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?(/[^\s"''<>\\[:cntrl:]]*)?$'
      AND (
        (provider = 'youtube'              AND embed_url ~* '^https://(www\.|m\.)?(youtube\.com|youtu\.be|youtube-nocookie\.com)/')
        OR (provider = 'vimeo'             AND embed_url ~* '^https://(player\.)?vimeo\.com/')
        OR (provider = 'loom'              AND embed_url ~* '^https://(www\.)?loom\.com/')
        OR (provider = 'cloudflare_stream' AND embed_url ~* '^https://([A-Za-z0-9-]+\.)?(cloudflarestream\.com|videodelivery\.net)/')
        OR (provider = 'custom')
      )
      AND storage_bucket IS NULL
      AND storage_path IS NULL
      AND file_name IS NULL
      AND mime_type IS NULL
      AND file_size_bytes IS NULL
    )
    OR (
      kind = 'file'
      AND storage_bucket IN ('lms-materials', 'lms-lesson-files', 'lms-attachments')
      AND storage_path IS NOT NULL
      AND storage_path ~ '^[A-Za-z0-9][A-Za-z0-9._/-]*$'
      AND storage_path !~ '\.\.'
      AND storage_path !~ '//'
      AND storage_path !~ '^/'
      AND file_name IS NOT NULL AND length(btrim(file_name)) > 0
      AND file_size_bytes IS NOT NULL AND file_size_bytes > 0
      AND provider IS NULL
      AND embed_url IS NULL
      AND duration_seconds IS NULL
    )
  )
);

-- ------------------------------------------------------------
-- 2. Indexes (all FKs and hot read paths)
-- ------------------------------------------------------------
CREATE INDEX IF NOT EXISTS lms_lesson_attachments_lesson_sort_idx
  ON public.lms_lesson_attachments (lesson_id, sort_order, id);
CREATE INDEX IF NOT EXISTS lms_lesson_attachments_course_idx
  ON public.lms_lesson_attachments (course_id);
CREATE INDEX IF NOT EXISTS lms_lesson_attachments_created_by_idx
  ON public.lms_lesson_attachments (created_by) WHERE created_by IS NOT NULL;

RESET lock_timeout;

-- ------------------------------------------------------------
-- 3. updated_at trigger
-- ------------------------------------------------------------
DROP TRIGGER IF EXISTS set_updated_at ON public.lms_lesson_attachments;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.lms_lesson_attachments
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ------------------------------------------------------------
-- 4. Helpers (SECURITY DEFINER, search_path = '')
-- ------------------------------------------------------------
-- Internal helper (EXECUTE revoked from PUBLIC, anon, AND authenticated!)
CREATE OR REPLACE FUNCTION public.lms_lesson_belongs_to_course(
  p_lesson_id uuid,
  p_course_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.lms_lessons l
      JOIN public.lms_modules m ON m.id = l.module_id
     WHERE l.id = p_lesson_id
       AND m.course_id = p_course_id
  );
$$;

CREATE OR REPLACE FUNCTION public.lms_lesson_attachment_readable(
  p_lesson_id uuid,
  p_course_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.lms_lessons l
      JOIN public.lms_modules m ON m.id = l.module_id
      JOIN public.lms_courses c ON c.id = m.course_id
     WHERE l.id = p_lesson_id
       AND c.id = p_course_id
       AND (
         public.lms_can_view_program(c.program_id)
         OR (
           public.lms_caller_is_active()
           AND l.published = true
           AND m.published = true
           AND c.published = true
           AND public.lms_can_view_course(c.id)
         )
       )
  );
$$;

REVOKE ALL ON FUNCTION public.lms_lesson_belongs_to_course(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lms_lesson_belongs_to_course(uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.lms_lesson_attachment_readable(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lms_lesson_attachment_readable(uuid, uuid) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 5. Integrity & creator guard trigger (SECURITY DEFINER)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.lms_lesson_attachments_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid  uuid;
  v_role text;
BEGIN
  IF NOT public.lms_lesson_belongs_to_course(NEW.lesson_id, NEW.course_id) THEN
    RAISE EXCEPTION 'lesson_id does not belong to course_id' USING ERRCODE = '23514';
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
    IF NEW.lesson_id IS DISTINCT FROM OLD.lesson_id
       OR NEW.course_id IS DISTINCT FROM OLD.course_id THEN
      RAISE EXCEPTION 'lesson_id and course_id are immutable on an existing attachment' USING ERRCODE = '42501';
    END IF;
    IF NEW.created_by IS DISTINCT FROM OLD.created_by THEN
      RAISE EXCEPTION 'created_by is immutable' USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS lms_lesson_attachments_guard_trg ON public.lms_lesson_attachments;
CREATE TRIGGER lms_lesson_attachments_guard_trg
  BEFORE INSERT OR UPDATE ON public.lms_lesson_attachments
  FOR EACH ROW EXECUTE FUNCTION public.lms_lesson_attachments_guard();

-- ------------------------------------------------------------
-- 6. Grants & RLS (TO authenticated, zero anon access)
-- ------------------------------------------------------------
REVOKE ALL ON public.lms_lesson_attachments FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.lms_lesson_attachments TO authenticated;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON public.lms_lesson_attachments FROM authenticated;
GRANT ALL ON public.lms_lesson_attachments TO service_role;

ALTER TABLE public.lms_lesson_attachments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "LMS lesson attachments: staff view all, students view published" ON public.lms_lesson_attachments;
CREATE POLICY "LMS lesson attachments: staff view all, students view published"
  ON public.lms_lesson_attachments FOR SELECT TO authenticated
  USING (public.lms_lesson_attachment_readable(lesson_id, course_id));

DROP POLICY IF EXISTS "LMS lesson attachments: managers insert" ON public.lms_lesson_attachments;
CREATE POLICY "LMS lesson attachments: managers insert"
  ON public.lms_lesson_attachments FOR INSERT TO authenticated
  WITH CHECK (public.lms_can_manage_course(course_id));

DROP POLICY IF EXISTS "LMS lesson attachments: managers update" ON public.lms_lesson_attachments;
CREATE POLICY "LMS lesson attachments: managers update"
  ON public.lms_lesson_attachments FOR UPDATE TO authenticated
  USING (public.lms_can_manage_course(course_id))
  WITH CHECK (public.lms_can_manage_course(course_id));

DROP POLICY IF EXISTS "LMS lesson attachments: managers delete" ON public.lms_lesson_attachments;
CREATE POLICY "LMS lesson attachments: managers delete"
  ON public.lms_lesson_attachments FOR DELETE TO authenticated
  USING (public.lms_can_manage_course(course_id));

COMMENT ON TABLE public.lms_lesson_attachments IS
  '544: Embedded videos (YouTube/Vimeo/Loom/Cloudflare Stream/custom sanitized HTTPS) and allowlisted downloadable file attachments per lms_lessons row.';
