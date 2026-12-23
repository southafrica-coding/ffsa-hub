-- ============================================================
-- FFSA Hub — Migration 540: LMS as a Training department service
-- ============================================================
-- DO NOT APPLY until Jack says so. Draft only; not applied to prod or
-- any shared Supabase project (previews share the prod database).
--
-- Builds on 305 (lms_courses / lms_modules / lms_lessons), 310
-- (lms_assignments / lms_submissions / lms_submission_files / lms_grades)
-- and 319 (services / service_owners). Works with or without 539:
-- the 'staff_ministry' RBAC scope only becomes storable once 539 has
-- widened the user_roles / user_permissions scope_type CHECKs; until
-- then no such rows can exist and those branches simply match nothing.
--
-- What it does:
--   1. Registers service 'lms' (LMS / Classroom) in public.services and
--      gives the Training department (staff_ministries.slug = 'training')
--      both 'own' and 'manage' rows, the 319 convention for an owning
--      department (own does not imply manage). The services row and its
--      owner rows are written in one statement (data-modifying CTE), so
--      539's deferred "every service keeps an owner" trigger is satisfied
--      at COMMIT whichever order the rows land in.
--   2. Adds two permission keys, lms.manage and lms.view, for explicit
--      cross-department LMS grants.
--   3. Adds SECURITY DEFINER helpers (search_path = '', anon revoked):
--        lms_training_ministry_id()
--        lms_is_training_department_staff()
--        lms_has_cross_dept_access(p_level text DEFAULT 'view')
--        lms_training_can_manage()
--        lms_training_can_view()
--        lms_can_manage_program(uuid)   lms_can_view_program(uuid)
--        lms_can_manage_course(uuid)    lms_can_view_course(uuid)
--   4. Widens the LMS policies so Training department staff and
--      cross-department Training-scoped RBAC holders can manage (and
--      lms.view holders can view) classrooms in every school. Every
--      existing 305/310 branch is kept verbatim, so nobody loses access.
--      Student isolation is unchanged: students still see only published
--      content of schools they are enrolled in, and only their own
--      attempts and released grades. Student drafts stay private to the
--      student. Storage policies are untouched; Training staff read
--      submission files through lms_submission_gradeable (via
--      lms_can_grade) once the API has signed the URL.
--
-- Idempotent. No bare BEGIN/COMMIT (the runner wraps the file).
-- Rollback: supabase/rollbacks/540_lms_training_department_service.sql
-- Contract: docs/contracts/lms-wave-a-540-541.md
-- ============================================================

-- ------------------------------------------------------------
-- 1. Service registration: 'lms' owned by Training
-- ------------------------------------------------------------
WITH svc AS (
  INSERT INTO public.services (service_key, label, admin_href)
  SELECT 'lms', 'LMS / Classroom', '/departments/training'
   WHERE EXISTS (
     SELECT 1 FROM public.staff_ministries m
      WHERE m.slug = 'training' AND m.is_active
   )
  ON CONFLICT (service_key) DO UPDATE
    SET label = EXCLUDED.label,
        admin_href = EXCLUDED.admin_href
  RETURNING service_key, admin_href
)
INSERT INTO public.service_owners (
  service_key, staff_ministry_id, capability, member_role, any_point_leader, open_to_all, admin_href
)
SELECT svc.service_key, m.id, v.capability, 'member', false, false, svc.admin_href
  FROM svc
  JOIN public.staff_ministries m ON m.slug = 'training' AND m.is_active
 CROSS JOIN (VALUES ('own'), ('manage')) AS v(capability)
 WHERE NOT EXISTS (
   SELECT 1 FROM public.service_owners so
    WHERE so.service_key = svc.service_key
      AND so.staff_ministry_id = m.id
      AND so.capability = v.capability
 );

DO $notice$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.staff_ministries m WHERE m.slug = 'training' AND m.is_active) THEN
    RAISE NOTICE '540: no active staff_ministries row with slug training; lms service not registered';
  END IF;
END
$notice$;

-- ------------------------------------------------------------
-- 2. Explicit LMS permission keys
-- ------------------------------------------------------------
INSERT INTO public.permissions (module, key, display_name, sort_order)
VALUES
  ('lms', 'lms.manage', 'LMS: manage classrooms across schools', 10),
  ('lms', 'lms.view',   'LMS: view classrooms across schools (read only)', 20)
ON CONFLICT (key) DO NOTHING;

-- ------------------------------------------------------------
-- 3. Helpers
-- ------------------------------------------------------------

-- The active Training department, by its live slug.
CREATE OR REPLACE FUNCTION public.lms_training_ministry_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT m.id
    FROM public.staff_ministries m
   WHERE m.slug = 'training'
     AND m.is_active
   LIMIT 1;
$$;

-- Caller is signed in and the account is not deactivated.
CREATE OR REPLACE FUNCTION public.lms_caller_is_active()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.users u
     WHERE u.id = (SELECT auth.uid())
       AND u.is_active IS NOT FALSE
  );
$$;

-- Active member (member or leader) of the active Training department.
CREATE OR REPLACE FUNCTION public.lms_is_training_department_staff()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.lms_caller_is_active()
     AND EXISTS (
       SELECT 1
         FROM public.staff_ministry_members mm
        WHERE mm.user_id = (SELECT auth.uid())
          AND mm.staff_ministry_id = public.lms_training_ministry_id()
          AND mm.status = 'active'
     );
$$;

-- Cross-department RBAC for the LMS. p_level = 'manage' or 'view'
-- (manage implies view). Grants that count:
--   • user_roles scoped staff_ministry to Training: a role given to
--     someone for the Training department. It grants manage, and so view.
--   • user_permissions scoped staff_ministry to Training: lms.manage
--     (manage) or lms.view (view). Other keys scoped to Training grant nothing.
--   • explicit LMS permissions held unscoped, direct or through the
--     bundle of an unscoped role: lms.manage (manage) or lms.view (view).
-- A staff_ministry scope pointing at another department never counts, and
-- a program / team / event scope never counts here.
CREATE OR REPLACE FUNCTION public.lms_has_cross_dept_access(p_level text DEFAULT 'view')
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.lms_caller_is_active()
     AND p_level IN ('manage', 'view')
     AND (
       EXISTS (
         SELECT 1
           FROM public.user_roles ur
          WHERE ur.user_id = (SELECT auth.uid())
            AND ur.scope_type = 'staff_ministry'
            AND ur.scope_id = public.lms_training_ministry_id()
       )
       OR EXISTS (
         SELECT 1
           FROM public.user_permissions up
           JOIN public.permissions p ON p.id = up.permission_id
          WHERE up.user_id = (SELECT auth.uid())
            AND up.scope_type = 'staff_ministry'
            AND up.scope_id = public.lms_training_ministry_id()
            AND (p.key = 'lms.manage' OR (p_level = 'view' AND p.key = 'lms.view'))
       )
       OR EXISTS (
         SELECT 1
           FROM public.user_permissions up
           JOIN public.permissions p ON p.id = up.permission_id
          WHERE up.user_id = (SELECT auth.uid())
            AND up.scope_type IS NULL
            AND (p.key = 'lms.manage' OR (p_level = 'view' AND p.key = 'lms.view'))
       )
       OR EXISTS (
         SELECT 1
           FROM public.user_roles ur
           JOIN public.role_permissions rp ON rp.role_id = ur.role_id
           JOIN public.permissions p ON p.id = rp.permission_id
          WHERE ur.user_id = (SELECT auth.uid())
            AND ur.scope_type IS NULL
            AND (p.key = 'lms.manage' OR (p_level = 'view' AND p.key = 'lms.view'))
       )
     );
$$;

-- The attempt is submitted (drafts are private to the student).
CREATE OR REPLACE FUNCTION public.lms_submission_is_submitted(target_submission_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.lms_submissions s
     WHERE s.id = target_submission_id
       AND s.status = 'submitted'
  );
$$;

-- Training-side manage / view, regardless of school.
CREATE OR REPLACE FUNCTION public.lms_training_can_manage()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.lms_is_training_department_staff()
      OR public.lms_has_cross_dept_access('manage');
$$;

CREATE OR REPLACE FUNCTION public.lms_training_can_view()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.lms_training_can_manage()
      OR public.lms_has_cross_dept_access('view');
$$;

-- School-level checks: every 305/310 branch, plus Training.
-- manage = may edit content, read drafts, read submitted attempts and
--          files, grade, release and delete grades (like lms_can_edit).
-- view   = may read all content including drafts and submitted attempts,
--          files and grades, but gains no write.
CREATE OR REPLACE FUNCTION public.lms_can_manage_program(target_program_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT target_program_id IS NOT NULL
     AND (
       public.lms_can_edit(target_program_id)
       OR public.lms_training_can_manage()
     );
$$;

CREATE OR REPLACE FUNCTION public.lms_can_view_program(target_program_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT target_program_id IS NOT NULL
     AND (
       public.lms_can_edit(target_program_id)
       OR public.is_program_staff(target_program_id)
       OR public.lms_training_can_view()
     );
$$;

-- Course-level checks, by lms_courses.id.
CREATE OR REPLACE FUNCTION public.lms_can_manage_course(target_course_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.lms_courses c
     WHERE c.id = target_course_id
       AND public.lms_can_manage_program(c.program_id)
  );
$$;

CREATE OR REPLACE FUNCTION public.lms_can_view_course(target_course_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.lms_courses c
     WHERE c.id = target_course_id
       AND (
         public.lms_can_view_program(c.program_id)
         OR (c.published AND public.lms_can_read_published(c.program_id))
       )
  );
$$;

-- Grading rights for a school: 310 graders plus Training managers.
CREATE OR REPLACE FUNCTION public.lms_can_grade_program(target_program_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.lms_can_grade(target_program_id)
      OR (target_program_id IS NOT NULL AND public.lms_training_can_manage());
$$;

-- Read rights on submitted work, files and grades: graders, Training
-- managers and Training viewers.
CREATE OR REPLACE FUNCTION public.lms_can_read_submissions_program(target_program_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.lms_can_grade(target_program_id)
      OR (target_program_id IS NOT NULL AND public.lms_training_can_view());
$$;

REVOKE ALL ON FUNCTION public.lms_training_ministry_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lms_caller_is_active() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lms_submission_is_submitted(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lms_is_training_department_staff() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lms_has_cross_dept_access(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lms_training_can_manage() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lms_training_can_view() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lms_can_manage_program(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lms_can_view_program(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lms_can_manage_course(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lms_can_view_course(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lms_can_grade_program(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lms_can_read_submissions_program(uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.lms_training_ministry_id() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lms_caller_is_active() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lms_submission_is_submitted(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lms_is_training_department_staff() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lms_has_cross_dept_access(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lms_training_can_manage() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lms_training_can_view() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lms_can_manage_program(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lms_can_view_program(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lms_can_manage_course(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lms_can_view_course(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lms_can_grade_program(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lms_can_read_submissions_program(uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.lms_is_training_department_staff() IS
  '540: caller is an active account with an active staff_ministry_members row in the active Training department (slug training).';
COMMENT ON FUNCTION public.lms_has_cross_dept_access(text) IS
  '540: caller holds cross-department LMS access at p_level (manage | view) through RBAC scoped staff_ministry to Training, or an explicit lms.manage / lms.view permission.';
COMMENT ON FUNCTION public.lms_can_manage_course(uuid) IS
  '540: caller may edit this course: 305/310 editors of its school, Training department staff, or Training-scoped / lms.manage RBAC holders.';
COMMENT ON FUNCTION public.lms_can_view_course(uuid) IS
  '540: caller may read this course: managers, program staff, lms.view holders, or (published only) program staff and enrolled students.';

-- ------------------------------------------------------------
-- 4. Policies. Existing predicates kept verbatim; Training added with OR.
--    Every policy stays TO authenticated. The helpers read
--    (select auth.uid()) once per call.
-- ------------------------------------------------------------

-- Courses
DROP POLICY IF EXISTS "LMS courses: editors read all, others read published" ON public.lms_courses;
CREATE POLICY "LMS courses: editors read all, others read published"
  ON public.lms_courses FOR SELECT TO authenticated
  USING (
    public.lms_can_edit(program_id)
    OR (published AND public.lms_can_read_published(program_id))
    OR public.lms_training_can_view()
  );

DROP POLICY IF EXISTS "LMS courses: editors insert" ON public.lms_courses;
CREATE POLICY "LMS courses: editors insert"
  ON public.lms_courses FOR INSERT TO authenticated
  WITH CHECK (public.lms_can_edit(program_id) OR public.lms_training_can_manage());

DROP POLICY IF EXISTS "LMS courses: editors update" ON public.lms_courses;
CREATE POLICY "LMS courses: editors update"
  ON public.lms_courses FOR UPDATE TO authenticated
  USING (public.lms_can_edit(program_id) OR public.lms_training_can_manage())
  WITH CHECK (public.lms_can_edit(program_id) OR public.lms_training_can_manage());

DROP POLICY IF EXISTS "LMS courses: editors delete" ON public.lms_courses;
CREATE POLICY "LMS courses: editors delete"
  ON public.lms_courses FOR DELETE TO authenticated
  USING (public.lms_can_edit(program_id) OR public.lms_training_can_manage());

-- Modules
DROP POLICY IF EXISTS "LMS modules: editors read all, others read published" ON public.lms_modules;
CREATE POLICY "LMS modules: editors read all, others read published"
  ON public.lms_modules FOR SELECT TO authenticated
  USING (
    public.lms_course_editable(course_id)
    OR (published AND public.lms_course_published_readable(course_id))
    OR public.lms_training_can_view()
  );

DROP POLICY IF EXISTS "LMS modules: editors insert" ON public.lms_modules;
CREATE POLICY "LMS modules: editors insert"
  ON public.lms_modules FOR INSERT TO authenticated
  WITH CHECK (public.lms_course_editable(course_id) OR public.lms_training_can_manage());

DROP POLICY IF EXISTS "LMS modules: editors update" ON public.lms_modules;
CREATE POLICY "LMS modules: editors update"
  ON public.lms_modules FOR UPDATE TO authenticated
  USING (public.lms_course_editable(course_id) OR public.lms_training_can_manage())
  WITH CHECK (public.lms_course_editable(course_id) OR public.lms_training_can_manage());

DROP POLICY IF EXISTS "LMS modules: editors delete" ON public.lms_modules;
CREATE POLICY "LMS modules: editors delete"
  ON public.lms_modules FOR DELETE TO authenticated
  USING (public.lms_course_editable(course_id) OR public.lms_training_can_manage());

-- Lessons
DROP POLICY IF EXISTS "LMS lessons: editors read all, others read published" ON public.lms_lessons;
CREATE POLICY "LMS lessons: editors read all, others read published"
  ON public.lms_lessons FOR SELECT TO authenticated
  USING (
    public.lms_module_editable(module_id)
    OR (published AND public.lms_module_published_readable(module_id))
    OR public.lms_training_can_view()
  );

DROP POLICY IF EXISTS "LMS lessons: editors insert" ON public.lms_lessons;
CREATE POLICY "LMS lessons: editors insert"
  ON public.lms_lessons FOR INSERT TO authenticated
  WITH CHECK (public.lms_module_editable(module_id) OR public.lms_training_can_manage());

DROP POLICY IF EXISTS "LMS lessons: editors update" ON public.lms_lessons;
CREATE POLICY "LMS lessons: editors update"
  ON public.lms_lessons FOR UPDATE TO authenticated
  USING (public.lms_module_editable(module_id) OR public.lms_training_can_manage())
  WITH CHECK (public.lms_module_editable(module_id) OR public.lms_training_can_manage());

DROP POLICY IF EXISTS "LMS lessons: editors delete" ON public.lms_lessons;
CREATE POLICY "LMS lessons: editors delete"
  ON public.lms_lessons FOR DELETE TO authenticated
  USING (public.lms_module_editable(module_id) OR public.lms_training_can_manage());

-- Assignments
DROP POLICY IF EXISTS "LMS assignments: editors all, staff and students published" ON public.lms_assignments;
CREATE POLICY "LMS assignments: editors all, staff and students published"
  ON public.lms_assignments FOR SELECT TO authenticated
  USING (
    public.lms_course_editable(course_id)
    OR (published AND public.lms_course_published_readable(course_id))
    OR public.lms_training_can_view()
  );

DROP POLICY IF EXISTS "LMS assignments: editors insert" ON public.lms_assignments;
CREATE POLICY "LMS assignments: editors insert"
  ON public.lms_assignments FOR INSERT TO authenticated
  WITH CHECK (public.lms_course_editable(course_id) OR public.lms_training_can_manage());

DROP POLICY IF EXISTS "LMS assignments: editors update" ON public.lms_assignments;
CREATE POLICY "LMS assignments: editors update"
  ON public.lms_assignments FOR UPDATE TO authenticated
  USING (public.lms_course_editable(course_id) OR public.lms_training_can_manage())
  WITH CHECK (public.lms_course_editable(course_id) OR public.lms_training_can_manage());

DROP POLICY IF EXISTS "LMS assignments: editors delete" ON public.lms_assignments;
CREATE POLICY "LMS assignments: editors delete"
  ON public.lms_assignments FOR DELETE TO authenticated
  USING (public.lms_course_editable(course_id) OR public.lms_training_can_manage());

-- Submissions: submitted attempts only for staff; drafts stay private.
DROP POLICY IF EXISTS "LMS submissions: graders read submitted, students read own" ON public.lms_submissions;
CREATE POLICY "LMS submissions: graders read submitted, students read own"
  ON public.lms_submissions FOR SELECT TO authenticated
  USING (
    (status = 'submitted' AND public.lms_can_grade(public.lms_assignment_program(assignment_id)))
    OR public.lms_enrollment_is_mine(enrollment_id)
    OR (status = 'submitted' AND public.lms_training_can_view())
  );

-- Submission files
DROP POLICY IF EXISTS "LMS submission files: graders and owner read" ON public.lms_submission_files;
CREATE POLICY "LMS submission files: graders and owner read"
  ON public.lms_submission_files FOR SELECT TO authenticated
  USING (
    public.lms_submission_gradeable(submission_id)
    OR public.lms_submission_is_mine(submission_id)
    OR (public.lms_training_can_view() AND public.lms_submission_is_submitted(submission_id))
  );

-- Grades
DROP POLICY IF EXISTS "LMS grades: graders read, students read released own" ON public.lms_grades;
CREATE POLICY "LMS grades: graders read, students read released own"
  ON public.lms_grades FOR SELECT TO authenticated
  USING (
    public.lms_submission_gradeable(submission_id)
    OR (released_at IS NOT NULL AND public.lms_submission_is_mine(submission_id))
    OR (public.lms_training_can_view() AND public.lms_submission_is_submitted(submission_id))
  );

DROP POLICY IF EXISTS "LMS grades: graders insert" ON public.lms_grades;
CREATE POLICY "LMS grades: graders insert"
  ON public.lms_grades FOR INSERT TO authenticated
  WITH CHECK (
    (public.lms_submission_gradeable(submission_id)
     OR (public.lms_training_can_manage() AND public.lms_submission_is_submitted(submission_id)))
    AND NOT public.lms_submission_is_mine(submission_id)
  );

DROP POLICY IF EXISTS "LMS grades: graders update" ON public.lms_grades;
CREATE POLICY "LMS grades: graders update"
  ON public.lms_grades FOR UPDATE TO authenticated
  USING (
    (public.lms_submission_gradeable(submission_id)
     OR (public.lms_training_can_manage() AND public.lms_submission_is_submitted(submission_id)))
    AND NOT public.lms_submission_is_mine(submission_id)
  )
  WITH CHECK (
    (public.lms_submission_gradeable(submission_id)
     OR (public.lms_training_can_manage() AND public.lms_submission_is_submitted(submission_id)))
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
         AND (
           public.lms_can_edit(public.lms_assignment_program(s.assignment_id))
           OR public.lms_training_can_manage()
         )
    )
  );

-- ------------------------------------------------------------
-- Verify after applying (read-only):
--   SELECT service_key, label, admin_href FROM public.services WHERE service_key = 'lms';
--   SELECT so.capability, m.slug FROM public.service_owners so
--     JOIN public.staff_ministries m ON m.id = so.staff_ministry_id WHERE so.service_key = 'lms';
--   SELECT tablename, policyname FROM pg_policies WHERE tablename LIKE 'lms_%' ORDER BY 1, 2;
-- ============================================================
