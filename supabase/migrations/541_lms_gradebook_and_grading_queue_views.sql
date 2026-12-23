-- ============================================================
-- FFSA Hub — Migration 541: LMS gradebook and "needs grading" queue
-- ============================================================
-- DO NOT APPLY until Jack says so. Draft only; not applied to prod or
-- any shared Supabase project (previews share the prod database).
--
-- Requires 540 (Training access helpers) on top of 305 / 310.
--
-- Read-only. No new write paths. Two SECURITY DEFINER RPCs (the
-- supported API) and two security_invoker views over them:
--
--   lms_gradebook_rows(p_program_id uuid, p_course_id uuid)
--     One row per (published course, active enrolment): assignment
--     counts, submitted / graded / late / missing counts, points and
--     percentage.
--   lms_needs_grading_rows(p_program_id uuid, p_course_id uuid)
--     Current submitted attempts that have no grade yet (first
--     submissions and resubmissions), oldest submission first.
--
-- Why RPCs and not plain security_invoker views over the tables:
-- enrollments RLS lets schools managers and the student read an
-- enrolment, but not program staff or Training staff, so an invoker view
-- joined to enrollments would silently drop students for them. The RPCs
-- read as owner and apply explicit authorization instead:
--   • staff view (every active enrolment of the course): the caller can
--     grade the school (lms_can_grade: editors and program staff) or has
--     Training view access (lms_training_can_view, from 540).
--   • student view (own enrolment only, released grades only): the
--     caller owns the enrolment.
--   • everyone else, and anon: no rows / permission denied.
--
-- Counting rules (published assignments only):
--   current attempt = the highest submitted attempt_no.
--   submitted = has a submitted attempt.
--   graded    = current attempt has a grade (students: a released grade).
--   late      = current attempt is_late.
--   missing   = no submitted attempt and due_at has passed.
--   earned    = sum of points on graded current attempts (students:
--               released only). possible = sum of max_points of the
--               published assignments. percentage = earned / possible.
--
-- Idempotent. No bare BEGIN/COMMIT.
-- Rollback: supabase/rollbacks/541_lms_gradebook_and_grading_queue_views.sql
-- Contract: docs/contracts/lms-wave-a-540-541.md
-- ============================================================

-- ------------------------------------------------------------
-- 1. Read-path indexes
-- ------------------------------------------------------------
CREATE INDEX IF NOT EXISTS lms_submissions_submitted_assignment_idx
  ON public.lms_submissions (assignment_id, submitted_at)
  WHERE status = 'submitted';

CREATE INDEX IF NOT EXISTS lms_assignments_course_published_due_idx
  ON public.lms_assignments (course_id, due_at)
  WHERE published;

-- ------------------------------------------------------------
-- 2. Gradebook
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.lms_gradebook_rows(
  p_program_id uuid DEFAULT NULL,
  p_course_id  uuid DEFAULT NULL
)
RETURNS TABLE (
  program_id        uuid,
  program_name      text,
  course_id         uuid,
  course_title      text,
  enrollment_id     uuid,
  student_user_id   uuid,
  first_name        text,
  last_name         text,
  preferred_name    text,
  enrollment_status text,
  viewer_role       text,
  total_assignments integer,
  submitted_count   integer,
  graded_count      integer,
  late_count        integer,
  missing_count     integer,
  earned_points     numeric,
  possible_points   numeric,
  percentage        numeric
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH me AS (
    SELECT (SELECT auth.uid()) AS uid
  ),
  courses AS (
    SELECT c.id, c.program_id, c.title, p.name AS program_name,
           (public.lms_can_grade(c.program_id) OR public.lms_training_can_view()) AS staff_view
      FROM public.lms_courses c
      JOIN public.programs p ON p.id = c.program_id
     WHERE c.published
       AND (p_program_id IS NULL OR c.program_id = p_program_id)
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
     WHERE (SELECT uid FROM me) IS NOT NULL
       AND (co.staff_view OR e.user_id = (SELECT uid FROM me))
  ),
  cells AS (
    SELECT r.course_id, r.enrollment_id, a.id AS assignment_id, a.max_points, a.due_at,
           cur.id AS submission_id, cur.is_late,
           g.id AS grade_id, g.points, g.released_at
      FROM roster r
      JOIN public.lms_assignments a ON a.course_id = r.course_id AND a.published
      LEFT JOIN LATERAL (
        SELECT s.id, s.is_late
          FROM public.lms_submissions s
         WHERE s.assignment_id = a.id
           AND s.enrollment_id = r.enrollment_id
           AND s.status = 'submitted'
         ORDER BY s.attempt_no DESC
         LIMIT 1
      ) cur ON true
      LEFT JOIN public.lms_grades g ON g.submission_id = cur.id
  ),
  scored AS (
    SELECT ce.*,
           r.staff_view,
           (ce.grade_id IS NOT NULL AND (r.staff_view OR ce.released_at IS NOT NULL)) AS counted_graded
      FROM cells ce
      JOIN roster r ON r.course_id = ce.course_id AND r.enrollment_id = ce.enrollment_id
  ),
  agg AS (
    SELECT s.course_id, s.enrollment_id,
           count(*)::integer AS total_assignments,
           count(*) FILTER (WHERE s.submission_id IS NOT NULL)::integer AS submitted_count,
           count(*) FILTER (WHERE s.counted_graded)::integer AS graded_count,
           count(*) FILTER (WHERE s.submission_id IS NOT NULL AND s.is_late)::integer AS late_count,
           count(*) FILTER (WHERE s.submission_id IS NULL AND s.due_at IS NOT NULL AND s.due_at < now())::integer AS missing_count,
           coalesce(sum(s.points) FILTER (WHERE s.counted_graded), 0) AS earned_points,
           coalesce(sum(s.max_points), 0) AS possible_points
      FROM scored s
     GROUP BY s.course_id, s.enrollment_id
  )
  SELECT r.program_id, r.program_name, r.course_id, r.title,
         r.enrollment_id, r.user_id, u.first_name, u.last_name, u.preferred_name, r.status,
         CASE WHEN r.staff_view THEN 'staff' ELSE 'student' END,
         coalesce(ag.total_assignments, 0),
         coalesce(ag.submitted_count, 0),
         coalesce(ag.graded_count, 0),
         coalesce(ag.late_count, 0),
         coalesce(ag.missing_count, 0),
         coalesce(ag.earned_points, 0),
         coalesce(ag.possible_points, 0),
         CASE WHEN coalesce(ag.possible_points, 0) > 0
              THEN round(coalesce(ag.earned_points, 0) * 100 / ag.possible_points, 2)
         END
    FROM roster r
    LEFT JOIN agg ag ON ag.course_id = r.course_id AND ag.enrollment_id = r.enrollment_id
    LEFT JOIN public.users u ON u.id = r.user_id
   ORDER BY r.program_name, r.title, u.last_name NULLS LAST, u.first_name NULLS LAST, r.enrollment_id;
$$;

-- ------------------------------------------------------------
-- 3. Needs grading queue
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.lms_needs_grading_rows(
  p_program_id uuid DEFAULT NULL,
  p_course_id  uuid DEFAULT NULL
)
RETURNS TABLE (
  submission_id     uuid,
  program_id        uuid,
  program_name      text,
  course_id         uuid,
  course_title      text,
  assignment_id     uuid,
  assignment_title  text,
  due_at            timestamptz,
  max_points        numeric,
  enrollment_id     uuid,
  student_user_id   uuid,
  first_name        text,
  last_name         text,
  preferred_name    text,
  attempt_no        integer,
  is_resubmission   boolean,
  submitted_at      timestamptz,
  is_late           boolean,
  waiting_seconds   bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT cur.id, c.program_id, p.name, c.id, c.title,
         a.id, a.title, a.due_at, a.max_points,
         e.id, e.user_id, u.first_name, u.last_name, u.preferred_name,
         cur.attempt_no, cur.attempt_no > 1,
         cur.submitted_at, cur.is_late,
         floor(extract(epoch FROM (now() - cur.submitted_at)))::bigint
    FROM public.lms_assignments a
    JOIN public.lms_courses c ON c.id = a.course_id
    JOIN public.programs p ON p.id = c.program_id
    JOIN public.lms_current_submissions cur ON cur.assignment_id = a.id
    JOIN public.enrollments e ON e.id = cur.enrollment_id
    LEFT JOIN public.users u ON u.id = e.user_id
   WHERE (SELECT auth.uid()) IS NOT NULL
     AND a.published
     AND c.published
     AND (p_program_id IS NULL OR c.program_id = p_program_id)
     AND (p_course_id IS NULL OR c.id = p_course_id)
     AND (public.lms_can_grade(c.program_id) OR public.lms_training_can_view())
     AND NOT EXISTS (
       SELECT 1 FROM public.lms_grades g WHERE g.submission_id = cur.id
     )
   ORDER BY cur.submitted_at ASC, a.due_at ASC NULLS LAST, cur.id ASC;
$$;

REVOKE ALL ON FUNCTION public.lms_gradebook_rows(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lms_needs_grading_rows(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lms_gradebook_rows(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lms_needs_grading_rows(uuid, uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.lms_gradebook_rows(uuid, uuid) IS
  '541: gradebook summary per published course and active enrolment. Staff (school graders or Training) see every student with held grades; a student sees only their own row with released grades.';
COMMENT ON FUNCTION public.lms_needs_grading_rows(uuid, uuid) IS
  '541: cross-school needs-grading queue: current submitted attempts without a grade, oldest first. Only schools the caller can grade, or every school for Training access.';

-- ------------------------------------------------------------
-- 4. security_invoker views over the RPCs (all schools / courses)
-- ------------------------------------------------------------
CREATE OR REPLACE VIEW public.lms_gradebook_summary
WITH (security_invoker = true) AS
SELECT * FROM public.lms_gradebook_rows(NULL, NULL);

CREATE OR REPLACE VIEW public.lms_needs_grading_queue
WITH (security_invoker = true) AS
SELECT * FROM public.lms_needs_grading_rows(NULL, NULL);

REVOKE ALL ON public.lms_gradebook_summary FROM PUBLIC, anon;
REVOKE ALL ON public.lms_needs_grading_queue FROM PUBLIC, anon;
GRANT SELECT ON public.lms_gradebook_summary TO authenticated, service_role;
GRANT SELECT ON public.lms_needs_grading_queue TO authenticated, service_role;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON public.lms_gradebook_summary, public.lms_needs_grading_queue FROM authenticated;

COMMENT ON VIEW public.lms_gradebook_summary IS
  '541: security_invoker wrapper over lms_gradebook_rows(NULL, NULL).';
COMMENT ON VIEW public.lms_needs_grading_queue IS
  '541: security_invoker wrapper over lms_needs_grading_rows(NULL, NULL).';

-- ------------------------------------------------------------
-- Verify after applying (read-only):
--   SELECT proname FROM pg_proc WHERE proname IN ('lms_gradebook_rows', 'lms_needs_grading_rows');
--   SELECT relname, reloptions FROM pg_class WHERE relname IN ('lms_gradebook_summary', 'lms_needs_grading_queue');
-- ============================================================
