-- ============================================================
-- FFSA Hub — Migration 543: LMS lesson progress tracking &
--                           course completion summary (Wave B)
-- ============================================================
-- DO NOT APPLY until Jack says so. Draft only; not applied to prod or
-- any shared Supabase project (previews share the prod database).
--
-- Requires 305 (lms_courses / lms_modules / lms_lessons), 310
-- (lms_enrollment_is_mine), and 540 (lms_can_manage_course,
-- lms_can_view_program, lms_caller_is_active).
--
-- Key security invariants:
--   1. Students read/insert/update ONLY their own enrollment's progress
--      for published lessons inside published modules & courses, and
--      ONLY while their account is active (lms_caller_is_active()).
--      Students NEVER see other students' progress rows.
--   2. Program staff & Training department staff/viewers
--      (lms_can_view_program) can read progress across their authorized
--      courses.
--   3. SECURITY DEFINER BEFORE INSERT/UPDATE integrity trigger verifies
--      enrollment_id belongs to student_user_id, lesson_id belongs to
--      course_id, enrollment.program_id = course.program_id, pins
--      started_at / completed_at to server now() for students (never
--      forged/backdated), and keeps internal context helper revoked
--      from authenticated.
--   4. Read-only RPC lms_course_progress_rows(p_course_id) +
--      security_invoker view lms_course_progress_summary follow Wave A's
--      541 pattern so Training/program staff are not blocked by
--      enrollments RLS.
--
-- Idempotent. No bare BEGIN/COMMIT.
-- Rollback: supabase/rollbacks/543_lms_lesson_progress.sql
-- Contract: docs/contracts/lms-wave-b-542-544.md
-- ============================================================

SET lock_timeout = '5s';

-- ------------------------------------------------------------
-- 1. Table
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.lms_lesson_progress (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  enrollment_id         uuid NOT NULL REFERENCES public.enrollments(id) ON DELETE CASCADE,
  lesson_id             uuid NOT NULL REFERENCES public.lms_lessons(id) ON DELETE CASCADE,
  course_id             uuid NOT NULL REFERENCES public.lms_courses(id) ON DELETE CASCADE,
  student_user_id       uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  status                text NOT NULL DEFAULT 'not_started'
                          CHECK (status IN ('not_started', 'in_progress', 'completed')),
  progress_pct          smallint NOT NULL DEFAULT 0
                          CHECK (progress_pct >= 0 AND progress_pct <= 100),
  last_position_seconds integer NOT NULL DEFAULT 0
                          CHECK (last_position_seconds >= 0),
  started_at            timestamptz,
  completed_at          timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lms_lesson_progress_unique_enrollment_lesson UNIQUE (enrollment_id, lesson_id)
);

-- ------------------------------------------------------------
-- 2. Indexes (all FKs and hot read paths)
-- ------------------------------------------------------------
CREATE INDEX IF NOT EXISTS lms_lesson_progress_course_student_idx
  ON public.lms_lesson_progress (course_id, student_user_id);
CREATE INDEX IF NOT EXISTS lms_lesson_progress_lesson_idx
  ON public.lms_lesson_progress (lesson_id);
CREATE INDEX IF NOT EXISTS lms_lesson_progress_student_idx
  ON public.lms_lesson_progress (student_user_id);
CREATE INDEX IF NOT EXISTS lms_lesson_progress_enrollment_status_idx
  ON public.lms_lesson_progress (enrollment_id, status);

RESET lock_timeout;

-- ------------------------------------------------------------
-- 3. updated_at trigger
-- ------------------------------------------------------------
DROP TRIGGER IF EXISTS set_updated_at ON public.lms_lesson_progress;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.lms_lesson_progress
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ------------------------------------------------------------
-- 4. Helpers (SECURITY DEFINER, search_path = '')
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.lms_course_staff_can_view(target_course_id uuid)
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
       AND public.lms_can_view_program(c.program_id)
  );
$$;

CREATE OR REPLACE FUNCTION public.lms_lesson_published_for_enrollment(
  p_lesson_id     uuid,
  p_course_id     uuid,
  p_enrollment_id uuid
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
         FROM public.lms_lessons l
         JOIN public.lms_modules m ON m.id = l.module_id
         JOIN public.lms_courses c ON c.id = m.course_id
         JOIN public.enrollments e ON e.id = p_enrollment_id
        WHERE l.id = p_lesson_id
          AND c.id = p_course_id
          AND l.published = true
          AND m.published = true
          AND c.published = true
          AND e.program_id = c.program_id
          AND e.user_id = (SELECT auth.uid())
          AND e.removed_at IS NULL
          AND e.status NOT IN ('dismissed', 'decided_to_leave')
     );
$$;

-- Internal context helper (EXECUTE revoked from PUBLIC, anon, AND authenticated!)
CREATE OR REPLACE FUNCTION public.lms_lesson_progress_context(
  p_enrollment_id uuid,
  p_lesson_id     uuid,
  p_course_id     uuid
)
RETURNS TABLE (
  enrollment_user_id uuid,
  enrollment_prog_id uuid,
  enrollment_active  boolean,
  lesson_course_id   uuid,
  course_program_id  uuid,
  all_published      boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    e.user_id,
    e.program_id,
    (e.id IS NOT NULL AND e.removed_at IS NULL AND e.status NOT IN ('dismissed', 'decided_to_leave')),
    m.course_id,
    c.program_id,
    (COALESCE(l.published, false) AND COALESCE(m.published, false) AND COALESCE(c.published, false))
  FROM public.lms_lessons l
  JOIN public.lms_modules m ON m.id = l.module_id
  JOIN public.lms_courses c ON c.id = m.course_id
  LEFT JOIN public.enrollments e ON e.id = p_enrollment_id
  WHERE l.id = p_lesson_id
    AND c.id = p_course_id;
$$;

REVOKE ALL ON FUNCTION public.lms_course_staff_can_view(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lms_lesson_published_for_enrollment(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lms_course_staff_can_view(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lms_lesson_published_for_enrollment(uuid, uuid, uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.lms_lesson_progress_context(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lms_lesson_progress_context(uuid, uuid, uuid) TO service_role;

-- ------------------------------------------------------------
-- 5. Integrity trigger (SECURITY DEFINER)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.lms_lesson_progress_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ctx        record;
  v_uid        uuid;
  v_role       text;
  v_privileged boolean;
BEGIN
  SELECT * INTO v_ctx
    FROM public.lms_lesson_progress_context(NEW.enrollment_id, NEW.lesson_id, NEW.course_id);

  IF NOT FOUND OR v_ctx.lesson_course_id IS NULL THEN
    RAISE EXCEPTION 'lesson_id does not belong to course_id' USING ERRCODE = '23514';
  END IF;
  IF v_ctx.enrollment_user_id IS NULL THEN
    RAISE EXCEPTION 'enrollment_id not found' USING ERRCODE = '23503';
  END IF;
  IF v_ctx.enrollment_user_id <> NEW.student_user_id THEN
    RAISE EXCEPTION 'enrollment_id does not belong to student_user_id' USING ERRCODE = '23514';
  END IF;
  IF v_ctx.enrollment_prog_id <> v_ctx.course_program_id THEN
    RAISE EXCEPTION 'enrollment program does not match course program' USING ERRCODE = '23514';
  END IF;

  v_role := COALESCE(NULLIF(current_setting('role', true), ''), 'none');
  v_privileged := (
    v_role IN ('service_role', 'postgres', 'supabase_admin')
    OR (v_role = 'none' AND session_user IN ('postgres', 'supabase_admin'))
  );

  IF NOT v_privileged THEN
    v_uid := (SELECT auth.uid());
    IF v_uid IS NULL OR NOT public.lms_caller_is_active() THEN
      RAISE EXCEPTION 'active authentication required' USING ERRCODE = '42501';
    END IF;
    IF NEW.student_user_id <> v_uid THEN
      RAISE EXCEPTION 'student_user_id must match authenticated user' USING ERRCODE = '42501';
    END IF;
    IF NOT v_ctx.enrollment_active THEN
      RAISE EXCEPTION 'enrollment is not active' USING ERRCODE = '42501';
    END IF;
    IF NOT v_ctx.all_published THEN
      RAISE EXCEPTION 'lesson is not published' USING ERRCODE = '42501';
    END IF;
    IF TG_OP = 'UPDATE' THEN
      IF NEW.enrollment_id IS DISTINCT FROM OLD.enrollment_id
         OR NEW.lesson_id IS DISTINCT FROM OLD.lesson_id
         OR NEW.course_id IS DISTINCT FROM OLD.course_id
         OR NEW.student_user_id IS DISTINCT FROM OLD.student_user_id THEN
        RAISE EXCEPTION 'lesson progress identity fields are immutable' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  -- Keep status, progress_pct, started_at, completed_at consistent.
  -- For non-privileged callers (students), always pin timestamps to server now()
  -- so started_at / completed_at cannot be forged or backdated.
  IF NEW.status = 'completed' THEN
    NEW.progress_pct := 100;
    IF NOT v_privileged THEN
      IF TG_OP = 'UPDATE' THEN
        NEW.started_at   := COALESCE(OLD.started_at, now());
        NEW.completed_at := COALESCE(OLD.completed_at, now());
      ELSE
        NEW.started_at   := now();
        NEW.completed_at := now();
      END IF;
    ELSE
      IF TG_OP = 'UPDATE' THEN
        NEW.started_at   := COALESCE(OLD.started_at, NEW.started_at, now());
        NEW.completed_at := COALESCE(OLD.completed_at, NEW.completed_at, now());
      ELSE
        NEW.started_at   := COALESCE(NEW.started_at, now());
        NEW.completed_at := COALESCE(NEW.completed_at, now());
      END IF;
    END IF;
  ELSIF NEW.status = 'in_progress' THEN
    IF NOT v_privileged THEN
      IF TG_OP = 'UPDATE' THEN
        NEW.started_at := COALESCE(OLD.started_at, now());
      ELSE
        NEW.started_at := now();
      END IF;
    ELSE
      IF TG_OP = 'UPDATE' THEN
        NEW.started_at := COALESCE(OLD.started_at, NEW.started_at, now());
      ELSE
        NEW.started_at := COALESCE(NEW.started_at, now());
      END IF;
    END IF;
    NEW.completed_at := NULL;
  ELSE
    -- not_started
    NEW.progress_pct := 0;
    IF NOT v_privileged THEN
      NEW.started_at := CASE WHEN TG_OP = 'UPDATE' THEN OLD.started_at ELSE NULL END;
    END IF;
    NEW.completed_at := NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS lms_lesson_progress_guard_trg ON public.lms_lesson_progress;
CREATE TRIGGER lms_lesson_progress_guard_trg
  BEFORE INSERT OR UPDATE ON public.lms_lesson_progress
  FOR EACH ROW EXECUTE FUNCTION public.lms_lesson_progress_guard();

-- ------------------------------------------------------------
-- 6. Grants & RLS (TO authenticated, zero anon access)
-- ------------------------------------------------------------
REVOKE ALL ON public.lms_lesson_progress FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.lms_lesson_progress TO authenticated;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON public.lms_lesson_progress FROM authenticated;
GRANT ALL ON public.lms_lesson_progress TO service_role;

ALTER TABLE public.lms_lesson_progress ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "LMS lesson progress: student own or staff view" ON public.lms_lesson_progress;
CREATE POLICY "LMS lesson progress: student own or staff view"
  ON public.lms_lesson_progress FOR SELECT TO authenticated
  USING (
    (student_user_id = (select auth.uid()) AND public.lms_enrollment_is_mine(enrollment_id))
    OR public.lms_course_staff_can_view(course_id)
  );

DROP POLICY IF EXISTS "LMS lesson progress: student insert own published" ON public.lms_lesson_progress;
CREATE POLICY "LMS lesson progress: student insert own published"
  ON public.lms_lesson_progress FOR INSERT TO authenticated
  WITH CHECK (
    public.lms_caller_is_active()
    AND student_user_id = (select auth.uid())
    AND public.lms_lesson_published_for_enrollment(lesson_id, course_id, enrollment_id)
  );

DROP POLICY IF EXISTS "LMS lesson progress: student update own published" ON public.lms_lesson_progress;
CREATE POLICY "LMS lesson progress: student update own published"
  ON public.lms_lesson_progress FOR UPDATE TO authenticated
  USING (
    public.lms_caller_is_active()
    AND student_user_id = (select auth.uid())
    AND public.lms_enrollment_is_mine(enrollment_id)
  )
  WITH CHECK (
    public.lms_caller_is_active()
    AND student_user_id = (select auth.uid())
    AND public.lms_lesson_published_for_enrollment(lesson_id, course_id, enrollment_id)
  );

DROP POLICY IF EXISTS "LMS lesson progress: course managers delete" ON public.lms_lesson_progress;
CREATE POLICY "LMS lesson progress: course managers delete"
  ON public.lms_lesson_progress FOR DELETE TO authenticated
  USING (public.lms_can_manage_course(course_id));

-- ------------------------------------------------------------
-- 7. Course completion summary RPC & security_invoker view
--    (Matches Wave A 541 pattern so Training / program staff
--     are not blocked by enrollments RLS.)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.lms_course_progress_rows(
  p_course_id uuid DEFAULT NULL
)
RETURNS TABLE (
  program_id          uuid,
  program_name        text,
  course_id           uuid,
  course_title        text,
  enrollment_id       uuid,
  student_user_id     uuid,
  first_name          text,
  last_name           text,
  preferred_name      text,
  enrollment_status   text,
  viewer_role         text,
  total_lessons       integer,
  completed_lessons   integer,
  in_progress_lessons integer,
  not_started_lessons integer,
  completion_pct      numeric,
  last_activity_at    timestamptz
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
  courses AS (
    SELECT c.id, c.program_id, c.title, p.name AS program_name,
           public.lms_can_view_program(c.program_id) AS staff_view
      FROM public.lms_courses c
      JOIN public.programs p ON p.id = c.program_id
     WHERE c.published = true
       AND (p_course_id IS NULL OR c.id = p_course_id)
  ),
  roster AS (
    SELECT co.id AS course_id, co.program_id, co.title, co.program_name, co.staff_view,
           e.id AS enrollment_id, e.user_id, e.status
      FROM courses co
      JOIN public.enrollments e
        ON e.program_id = co.program_id
       AND e.removed_at IS NULL
       AND e.status NOT IN ('dismissed', 'decided_to_leave')
     WHERE (SELECT active FROM me)
       AND (co.staff_view OR e.user_id = (SELECT uid FROM me))
  ),
  pub_lessons AS (
    SELECT m.course_id, l.id AS lesson_id
      FROM public.lms_modules m
      JOIN public.lms_lessons l ON l.module_id = m.id
     WHERE m.published = true
       AND l.published = true
  ),
  agg AS (
    SELECT r.course_id,
           r.enrollment_id,
           count(pl.lesson_id)::integer AS total_lessons,
           count(lp.id) FILTER (WHERE lp.status = 'completed')::integer AS completed_lessons,
           count(lp.id) FILTER (WHERE lp.status = 'in_progress')::integer AS in_progress_lessons,
           max(lp.updated_at) AS last_activity_at
      FROM roster r
      LEFT JOIN pub_lessons pl ON pl.course_id = r.course_id
      LEFT JOIN public.lms_lesson_progress lp
        ON lp.enrollment_id = r.enrollment_id
       AND lp.lesson_id = pl.lesson_id
     GROUP BY r.course_id, r.enrollment_id
  )
  SELECT
    r.program_id,
    r.program_name,
    r.course_id,
    r.title AS course_title,
    r.enrollment_id,
    r.user_id AS student_user_id,
    u.first_name,
    u.last_name,
    u.preferred_name,
    r.status AS enrollment_status,
    CASE WHEN r.staff_view THEN 'staff' ELSE 'student' END AS viewer_role,
    COALESCE(a.total_lessons, 0) AS total_lessons,
    COALESCE(a.completed_lessons, 0) AS completed_lessons,
    COALESCE(a.in_progress_lessons, 0) AS in_progress_lessons,
    GREATEST(
      0,
      COALESCE(a.total_lessons, 0)
        - COALESCE(a.completed_lessons, 0)
        - COALESCE(a.in_progress_lessons, 0)
    )::integer AS not_started_lessons,
    CASE
      WHEN COALESCE(a.total_lessons, 0) > 0
        THEN ROUND((COALESCE(a.completed_lessons, 0)::numeric / a.total_lessons::numeric) * 100.0, 2)
      ELSE 0::numeric
    END AS completion_pct,
    a.last_activity_at
  FROM roster r
  JOIN public.users u ON u.id = r.user_id
  LEFT JOIN agg a ON a.course_id = r.course_id AND a.enrollment_id = r.enrollment_id
  ORDER BY r.program_name, r.title, u.last_name, u.first_name;
$$;

REVOKE ALL ON FUNCTION public.lms_course_progress_rows(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lms_course_progress_rows(uuid) TO authenticated, service_role;

CREATE OR REPLACE VIEW public.lms_course_progress_summary
WITH (security_invoker = true) AS
SELECT * FROM public.lms_course_progress_rows(NULL);

REVOKE ALL ON public.lms_course_progress_summary FROM PUBLIC, anon;
GRANT SELECT ON public.lms_course_progress_summary TO authenticated, service_role;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON public.lms_course_progress_summary FROM authenticated;

COMMENT ON TABLE public.lms_lesson_progress IS
  '543: Per-enrollment lesson completion and playback position tracking.';
COMMENT ON FUNCTION public.lms_course_progress_rows(uuid) IS
  '543: Course lesson completion summary per (published course, active enrollment). Staff see all students; students see only their own row.';
COMMENT ON VIEW public.lms_course_progress_summary IS
  '543: security_invoker wrapper over lms_course_progress_rows(NULL).';
