# Contract: LMS Wave A (migrations 540–541)

Draft only. **Do not apply to production without Jack's explicit OK.**
Branch `hub-data/lms-wave-a-540-541`, base `feat/departments-services` @ `2c5eaca2`.

| File | Purpose |
| --- | --- |
| `supabase/migrations/540_lms_training_department_service.sql` | Registers the `lms` service owned by Training; Training / cross-department access helpers; widens LMS policies |
| `supabase/migrations/541_lms_gradebook_and_grading_queue_views.sql` | Gradebook summary and cross-school "needs grading" queue (RPCs + `security_invoker` views) |
| `supabase/rollbacks/541_lms_gradebook_and_grading_queue_views.sql` | Rollback 541 (run first) |
| `supabase/rollbacks/540_lms_training_department_service.sql` | Rollback 540 (restores the 305/310 policies verbatim) |
| `supabase/scripts/tests/lms_wave_a_540_541.sql` | Self-contained local PG 17 test |

Apply order: 305 → 310 → (539 optional) → **540 → 541**. 541 calls 540 helpers, so 541 cannot be applied alone.
Rollback order: **541 → 540**. The 540 rollback refuses (`2BP01`) while 541 is still applied.

## Live facts this builds on (prod `thodakhvkcodfystnkxa`, read-only, 23 Dec 2026)
- Training department: `staff_ministries` id `4eef861e-a556-4b26-a6f8-57a1d757fe24`, slug `training`, name `Training`, `is_active = true`.
- 305 and 310 are applied (versions 20261109174014 and 20261110065711). Live LMS policies match the repo files.
- `services` has 9 keys; none is `lms`. Owning departments get both `own` and `manage` rows with `member_role = 'member'`.
- `user_roles.scope_type` / `user_permissions.scope_type` allow only `program | team | event` until 539 adds `staff_ministry`.
- No `lms.*` permission keys exist yet.

## 540: `lms` service
- `public.services`: `service_key = 'lms'`, `label = 'LMS / Classroom'`, `admin_href = '/departments/training'`. Upserted with `ON CONFLICT (service_key) DO UPDATE`. Skipped (NOTICE) if there is no active `training` ministry.
- `public.service_owners`: Training × `own` and Training × `manage`, `member_role = 'member'`. No `use` / `open_to_all` row: students reach the LMS through their school enrolment, not through department grants.
- The services row and owner rows are written by one statement (data-modifying CTE), so 539's deferred "every service keeps an owner" trigger holds at COMMIT.
- `public.permissions`: adds `lms.manage` and `lms.view` (module `lms`).

## 540: helper functions
All are `STABLE SECURITY DEFINER SET search_path = ''`, read `(select auth.uid())`, are revoked from `PUBLIC`/`anon`, and are granted to `authenticated, service_role`. Every check requires an active account (`users.is_active IS NOT FALSE`).

| Signature | Returns true when |
| --- | --- |
| `lms_training_ministry_id() → uuid` | id of the active `training` ministry (NULL if none) |
| `lms_caller_is_active() → boolean` | caller is signed in and not deactivated |
| `lms_is_training_department_staff() → boolean` | caller has an `active` `staff_ministry_members` row in Training |
| `lms_has_cross_dept_access(p_level text DEFAULT 'view') → boolean` | `p_level` is `manage` or `view`, and the caller holds (a) any `user_roles` row with `scope_type = 'staff_ministry'` and `scope_id` = Training (counts as manage), (b) a `user_permissions` row scoped `staff_ministry` to Training with `lms.manage` (manage) or `lms.view` (view only), or (c) an unscoped `lms.manage` (manage) or `lms.view` (view only), direct or via an unscoped role bundle |
| `lms_training_can_manage() → boolean` | Training staff OR cross-dept manage |
| `lms_training_can_view() → boolean` | `lms_training_can_manage()` OR cross-dept view |
| `lms_can_manage_program(target_program_id uuid) → boolean` | `lms_can_edit(program)` (305/310 editors) OR `lms_training_can_manage()` |
| `lms_can_view_program(target_program_id uuid) → boolean` | `lms_can_edit` OR `is_program_staff` OR `lms_training_can_view()` |
| `lms_can_manage_course(target_course_id uuid) → boolean` | course exists and `lms_can_manage_program(course.program_id)` |
| `lms_can_view_course(target_course_id uuid) → boolean` | `lms_can_view_program` OR (course published AND `lms_can_read_published`) |
| `lms_can_grade_program(target_program_id uuid) → boolean` | `lms_can_grade` (editors + program staff) OR Training manage |
| `lms_can_read_submissions_program(target_program_id uuid) → boolean` | `lms_can_grade` OR Training view |
| `lms_submission_is_submitted(target_submission_id uuid) → boolean` | the attempt's status is `submitted` |

Wave B (542–544) should gate staff access with `lms_can_manage_course` / `lms_can_view_course` (or the `_program` variants) so Training and cross-department access carries over.

Until 539 lands, no `staff_ministry`-scoped rows can be stored, so branches (a) and (b) simply match nothing. Nothing breaks.

## 540: RLS matrix after 540
Every existing 305/310 branch is kept verbatim; Training access is added with `OR`. All policies stay `TO authenticated`.

| Table | SELECT | INSERT / UPDATE / DELETE |
| --- | --- | --- |
| `lms_courses`, `lms_modules`, `lms_lessons` | editors, **Training view**, or published content for program staff / enrolled students | editors, **Training manage** |
| `lms_assignments` | editors, **Training view**, or published (in a published course) for program staff / enrolled students | editors, **Training manage** |
| `lms_submissions` | submitted attempts for graders and **Training view**; students read their own attempts | unchanged (students' own drafts only) |
| `lms_submission_files` | submitted attempts for graders and **Training view**; owner reads own | unchanged |
| `lms_grades` | submitted attempts for graders and **Training view**; students read own released grades | insert/update: graders and **Training manage**, never own attempt; delete: editors and **Training manage**, never own attempt |

Student isolation is unchanged: students see only published content for schools they are enrolled in, only their own attempts, and only their own released grades. Drafts stay private to the student for everyone, Training included.
Storage policies on the `lms-submissions` bucket are unchanged. Signed URLs are minted server-side; the API should authorize Training staff with `lms_can_read_submissions_program`.

## 541: gradebook and needs-grading queue
Read-only. Two `SECURITY DEFINER` RPCs are the API; two `security_invoker` views wrap them for the unfiltered case.

- `lms_gradebook_rows(p_program_id uuid DEFAULT NULL, p_course_id uuid DEFAULT NULL)`
- `lms_needs_grading_rows(p_program_id uuid DEFAULT NULL, p_course_id uuid DEFAULT NULL)`
- `public.lms_gradebook_summary` = `SELECT * FROM lms_gradebook_rows(NULL, NULL)`
- `public.lms_needs_grading_queue` = `SELECT * FROM lms_needs_grading_rows(NULL, NULL)`

RPCs and views: revoked from `PUBLIC`/`anon`, granted to `authenticated, service_role`. `anon` gets permission denied.

Why RPCs: `enrollments` RLS lets schools managers and the student read an enrolment, but not program staff or Training staff. A plain `security_invoker` view joined to `enrollments` would drop students for them. The RPCs read as owner and authorize explicitly:
- **staff view**: the caller can grade the school (`lms_can_grade`: admins, schools managers, school editors, program staff) or has Training view access (`lms_training_can_view`). Sees every active enrolment; held (unreleased) grades count.
- **student view**: otherwise, only the caller's own enrolment. Only released grades count.
- anyone else: no rows.

### `lms_gradebook_summary` / `lms_gradebook_rows` columns
| Column | Type | Meaning |
| --- | --- | --- |
| `program_id`, `program_name` | uuid, text | school |
| `course_id`, `course_title` | uuid, text | published `lms_courses` row |
| `enrollment_id`, `student_user_id` | uuid, uuid | active enrolment (`removed_at IS NULL`, status not dismissed / decided_to_leave) |
| `first_name`, `last_name`, `preferred_name` | text | from `users` |
| `enrollment_status` | text | `enrollments.status` |
| `viewer_role` | text | `staff` or `student` |
| `total_assignments` | integer | published assignments in the course |
| `submitted_count` | integer | assignments with at least one submitted attempt |
| `graded_count` | integer | current attempt graded (student view: released) |
| `late_count` | integer | current attempt `is_late` |
| `missing_count` | integer | no submitted attempt and `due_at < now()` |
| `earned_points` | numeric | sum of counted grade points |
| `possible_points` | numeric | sum of `max_points` of published assignments |
| `percentage` | numeric | `earned / possible * 100`, 2 dp; NULL when possible is 0 |

Current attempt = highest `attempt_no` with status `submitted` (same as `lms_current_submissions`).

### `lms_needs_grading_queue` / `lms_needs_grading_rows` columns
| Column | Type | Meaning |
| --- | --- | --- |
| `submission_id` | uuid | current submitted attempt with no grade row |
| `program_id`, `program_name`, `course_id`, `course_title` | | school and published course |
| `assignment_id`, `assignment_title`, `due_at`, `max_points` | | published assignment |
| `enrollment_id`, `student_user_id`, `first_name`, `last_name`, `preferred_name` | | student |
| `attempt_no` | integer | |
| `is_resubmission` | boolean | `attempt_no > 1` |
| `submitted_at`, `is_late` | timestamptz, boolean | |
| `waiting_seconds` | bigint | seconds since `submitted_at` |

Rows are limited to schools the caller can grade, or every school for Training access. Students get no rows. Function order is oldest `submitted_at`, then `due_at` (NULLs last), then `submission_id`; a view does not guarantee order, so clients should add `ORDER BY submitted_at, due_at NULLS LAST, submission_id`.

### Indexes (541)
- `lms_submissions_submitted_assignment_idx` on `lms_submissions (assignment_id, submitted_at) WHERE status = 'submitted'`
- `lms_assignments_course_published_due_idx` on `lms_assignments (course_id, due_at) WHERE published`

## Local verification
```
psql -X -d <fresh_empty_db> -v ON_ERROR_STOP=1 -f supabase/scripts/tests/lms_wave_a_540_541.sql
```
The test builds its own roles, `auth.uid()`, parent tables and the 305/310 LMS stub, then runs pass 1, pass 2 (idempotent re-apply), rollbacks 541 → 540, and pass 3.
