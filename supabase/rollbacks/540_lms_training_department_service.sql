-- ============================================================
-- Rollback for 540_lms_training_department_service.sql
-- ============================================================
-- Draft only. Do NOT run on production without Jack's explicit OK.
-- Run the 541 rollback first: 541's RPCs depend on 540's helpers.
--
-- Restores every LMS policy to its exact 305 / 310 definition (as live on
-- prod thodakhvkcodfystnkxa on 23 Dec 2026), drops the helpers 540 added,
-- removes the 'lms' service and its owner rows, and removes the lms.manage
-- / lms.view permission keys only when nothing references them.
-- No classroom, submission or grade data is touched.
-- Idempotent. No bare BEGIN/COMMIT.
-- ============================================================

DO $dep$
BEGIN
  IF to_regprocedure('public.lms_gradebook_rows(uuid, uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'rollback 540 refused: 541 is still applied; run supabase/rollbacks/541_lms_gradebook_and_grading_queue_views.sql first'
      USING ERRCODE = '2BP01';
  END IF;
END
$dep$;

-- Courses
DROP POLICY IF EXISTS "LMS courses: editors read all, others read published" ON public.lms_courses;
CREATE POLICY "LMS courses: editors read all, others read published"
  ON public.lms_courses FOR SELECT TO authenticated
  USING (
    public.lms_can_edit(program_id)
    OR (published AND public.lms_can_read_published(program_id))
  );

DROP POLICY IF EXISTS "LMS courses: editors insert" ON public.lms_courses;
CREATE POLICY "LMS courses: editors insert"
  ON public.lms_courses FOR INSERT TO authenticated
  WITH CHECK (public.lms_can_edit(program_id));

DROP POLICY IF EXISTS "LMS courses: editors update" ON public.lms_courses;
CREATE POLICY "LMS courses: editors update"
  ON public.lms_courses FOR UPDATE TO authenticated
  USING (public.lms_can_edit(program_id))
  WITH CHECK (public.lms_can_edit(program_id));

DROP POLICY IF EXISTS "LMS courses: editors delete" ON public.lms_courses;
CREATE POLICY "LMS courses: editors delete"
  ON public.lms_courses FOR DELETE TO authenticated
  USING (public.lms_can_edit(program_id));

-- Modules
DROP POLICY IF EXISTS "LMS modules: editors read all, others read published" ON public.lms_modules;
CREATE POLICY "LMS modules: editors read all, others read published"
  ON public.lms_modules FOR SELECT TO authenticated
  USING (
    public.lms_course_editable(course_id)
    OR (published AND public.lms_course_published_readable(course_id))
  );

DROP POLICY IF EXISTS "LMS modules: editors insert" ON public.lms_modules;
CREATE POLICY "LMS modules: editors insert"
  ON public.lms_modules FOR INSERT TO authenticated
  WITH CHECK (public.lms_course_editable(course_id));

DROP POLICY IF EXISTS "LMS modules: editors update" ON public.lms_modules;
CREATE POLICY "LMS modules: editors update"
  ON public.lms_modules FOR UPDATE TO authenticated
  USING (public.lms_course_editable(course_id))
  WITH CHECK (public.lms_course_editable(course_id));

DROP POLICY IF EXISTS "LMS modules: editors delete" ON public.lms_modules;
CREATE POLICY "LMS modules: editors delete"
  ON public.lms_modules FOR DELETE TO authenticated
  USING (public.lms_course_editable(course_id));

-- Lessons
DROP POLICY IF EXISTS "LMS lessons: editors read all, others read published" ON public.lms_lessons;
CREATE POLICY "LMS lessons: editors read all, others read published"
  ON public.lms_lessons FOR SELECT TO authenticated
  USING (
    public.lms_module_editable(module_id)
    OR (published AND public.lms_module_published_readable(module_id))
  );

DROP POLICY IF EXISTS "LMS lessons: editors insert" ON public.lms_lessons;
CREATE POLICY "LMS lessons: editors insert"
  ON public.lms_lessons FOR INSERT TO authenticated
  WITH CHECK (public.lms_module_editable(module_id));

DROP POLICY IF EXISTS "LMS lessons: editors update" ON public.lms_lessons;
CREATE POLICY "LMS lessons: editors update"
  ON public.lms_lessons FOR UPDATE TO authenticated
  USING (public.lms_module_editable(module_id))
  WITH CHECK (public.lms_module_editable(module_id));

DROP POLICY IF EXISTS "LMS lessons: editors delete" ON public.lms_lessons;
CREATE POLICY "LMS lessons: editors delete"
  ON public.lms_lessons FOR DELETE TO authenticated
  USING (public.lms_module_editable(module_id));

-- Assignments
DROP POLICY IF EXISTS "LMS assignments: editors all, staff and students published" ON public.lms_assignments;
CREATE POLICY "LMS assignments: editors all, staff and students published"
  ON public.lms_assignments FOR SELECT TO authenticated
  USING (
    public.lms_course_editable(course_id)
    OR (published AND public.lms_course_published_readable(course_id))
  );

DROP POLICY IF EXISTS "LMS assignments: editors insert" ON public.lms_assignments;
CREATE POLICY "LMS assignments: editors insert"
  ON public.lms_assignments FOR INSERT TO authenticated
  WITH CHECK (public.lms_course_editable(course_id));

DROP POLICY IF EXISTS "LMS assignments: editors update" ON public.lms_assignments;
CREATE POLICY "LMS assignments: editors update"
  ON public.lms_assignments FOR UPDATE TO authenticated
  USING (public.lms_course_editable(course_id))
  WITH CHECK (public.lms_course_editable(course_id));

DROP POLICY IF EXISTS "LMS assignments: editors delete" ON public.lms_assignments;
CREATE POLICY "LMS assignments: editors delete"
  ON public.lms_assignments FOR DELETE TO authenticated
  USING (public.lms_course_editable(course_id));

-- Submissions
DROP POLICY IF EXISTS "LMS submissions: graders read submitted, students read own" ON public.lms_submissions;
CREATE POLICY "LMS submissions: graders read submitted, students read own"
  ON public.lms_submissions FOR SELECT TO authenticated
  USING (
    (status = 'submitted' AND public.lms_can_grade(public.lms_assignment_program(assignment_id)))
    OR public.lms_enrollment_is_mine(enrollment_id)
  );

-- Submission files
DROP POLICY IF EXISTS "LMS submission files: graders and owner read" ON public.lms_submission_files;
CREATE POLICY "LMS submission files: graders and owner read"
  ON public.lms_submission_files FOR SELECT TO authenticated
  USING (
    public.lms_submission_gradeable(submission_id)
    OR public.lms_submission_is_mine(submission_id)
  );

-- Grades
DROP POLICY IF EXISTS "LMS grades: graders read, students read released own" ON public.lms_grades;
CREATE POLICY "LMS grades: graders read, students read released own"
  ON public.lms_grades FOR SELECT TO authenticated
  USING (
    public.lms_submission_gradeable(submission_id)
    OR (released_at IS NOT NULL AND public.lms_submission_is_mine(submission_id))
  );

DROP POLICY IF EXISTS "LMS grades: graders insert" ON public.lms_grades;
CREATE POLICY "LMS grades: graders insert"
  ON public.lms_grades FOR INSERT TO authenticated
  WITH CHECK (
    public.lms_submission_gradeable(submission_id)
    AND NOT public.lms_submission_is_mine(submission_id)
  );

DROP POLICY IF EXISTS "LMS grades: graders update" ON public.lms_grades;
CREATE POLICY "LMS grades: graders update"
  ON public.lms_grades FOR UPDATE TO authenticated
  USING (
    public.lms_submission_gradeable(submission_id)
    AND NOT public.lms_submission_is_mine(submission_id)
  )
  WITH CHECK (
    public.lms_submission_gradeable(submission_id)
    AND NOT public.lms_submission_is_mine(submission_id)
  );

DROP POLICY IF EXISTS "LMS grades: editors delete" ON public.lms_grades;
CREATE POLICY "LMS grades: editors delete"
  ON public.lms_grades FOR DELETE TO authenticated
  USING (
    NOT public.lms_submission_is_mine(submission_id)
    AND EXISTS (
      SELECT 1 FROM public.lms_submissions s
       WHERE s.id = submission_id
         AND public.lms_can_edit(public.lms_assignment_program(s.assignment_id))
    )
  );

-- Helpers added by 540
DROP FUNCTION IF EXISTS public.lms_can_read_submissions_program(uuid);
DROP FUNCTION IF EXISTS public.lms_can_grade_program(uuid);
DROP FUNCTION IF EXISTS public.lms_can_view_course(uuid);
DROP FUNCTION IF EXISTS public.lms_can_manage_course(uuid);
DROP FUNCTION IF EXISTS public.lms_can_view_program(uuid);
DROP FUNCTION IF EXISTS public.lms_can_manage_program(uuid);
DROP FUNCTION IF EXISTS public.lms_training_can_view();
DROP FUNCTION IF EXISTS public.lms_training_can_manage();
DROP FUNCTION IF EXISTS public.lms_has_cross_dept_access(text);
DROP FUNCTION IF EXISTS public.lms_is_training_department_staff();
DROP FUNCTION IF EXISTS public.lms_submission_is_submitted(uuid);
DROP FUNCTION IF EXISTS public.lms_caller_is_active();
DROP FUNCTION IF EXISTS public.lms_training_ministry_id();

-- Service registration. Deleting the services row cascades its owner rows,
-- so 539's deferred owner check (if present) sees no orphan at COMMIT.
DELETE FROM public.services WHERE service_key = 'lms';

-- Permission keys, only when unused.
DELETE FROM public.permissions p
 WHERE p.key IN ('lms.manage', 'lms.view')
   AND NOT EXISTS (SELECT 1 FROM public.user_permissions up WHERE up.permission_id = p.id)
   AND NOT EXISTS (SELECT 1 FROM public.role_permissions rp WHERE rp.permission_id = p.id);
