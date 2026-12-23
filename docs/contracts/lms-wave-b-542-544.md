# Contract: LMS Wave B (migrations 542–544)

Draft only. **Do not apply to production without Jack's explicit OK.**
Branch `hub-data/lms-wave-b-542-544`, base `feat/departments-services` @ `2c5eaca2`.

| File | Purpose |
| --- | --- |
| `supabase/migrations/542_lms_quizzes_questions_attempts.sql` | Quizzes, questions, staff-only answer keys, attempts, answers, anti-cheat/anti-forgery guards, `lms_auto_grade_quiz_attempt` RPC, and gated `lms_quiz_answer_results` / `lms_quiz_answers_view` |
| `supabase/migrations/543_lms_lesson_progress.sql` | Per-enrollment lesson progress tracking, `lms_course_progress_rows` RPC, and `lms_course_progress_summary` view |
| `supabase/migrations/544_lms_lesson_media_attachments.sql` | Lesson embedded videos (`video_embed`) and downloadable file attachments (`file`) |
| `supabase/rollbacks/544_lms_lesson_media_attachments.sql` | Rollback 544 (run first) |
| `supabase/rollbacks/543_lms_lesson_progress.sql` | Rollback 543 |
| `supabase/rollbacks/542_lms_quizzes_questions_attempts.sql` | Rollback 542 |
| `supabase/scripts/tests/lms_wave_b_542_544.sql` | 100% self-contained local PG 17 test suite |

Apply order: `305` → `310` → `540` → `541` (optional) → **`542` → `543` → `544`**.
Rollback order: **`544` → `543` → `542`**.

All migrations reuse Wave A (`540`) LMS helpers: `lms_can_manage_course(uuid)`, `lms_can_view_course(uuid)`, `lms_can_view_program(uuid)`, `lms_can_grade_program(uuid)`, `lms_can_read_submissions_program(uuid)`, `lms_caller_is_active()`, plus `305`/`310` helpers (`lms_can_read_published`, `lms_enrollment_is_mine`). Every policy is `TO authenticated`, uses `(select auth.uid())`, revokes all grants from `PUBLIC` and `anon`, revokes `TRUNCATE, REFERENCES, TRIGGER` from `authenticated`, and revokes `EXECUTE` from `authenticated` on all internal context helpers (`lms_quiz_attempt_context`, `lms_quiz_answer_context`, `lms_quiz_validate_module_lesson`, `lms_quiz_program_id`, `lms_lesson_progress_context`, `lms_lesson_belongs_to_course`).

---

## 542: Quizzes, Questions, Answer Keys, Attempts & Answers

### Tables & Views

1. **`public.lms_quizzes`**
   - Columns: `id`, `course_id` (FK `lms_courses`), `module_id` (nullable FK `lms_modules`), `lesson_id` (nullable FK `lms_lessons`), `title`, `instructions`, `status` (`draft | published | archived`), `time_limit_minutes` (`> 0`), `max_attempts` (`> 0`), `passing_score_pct` (`0..100`), `shuffle_questions`, `show_answers_after_submit` (default `false`), `due_at`, `created_by`, `created_at`, `updated_at`.
   - Guard: `module_id`/`lesson_id` must belong to `course_id` (and `lesson_id` to `module_id` if both set); `created_by` autofilled/pinned to `auth.uid()` on INSERT; `course_id` and `created_by` immutable on UPDATE.

2. **`public.lms_quiz_questions`**
   - Columns: `id`, `quiz_id` (FK `lms_quizzes`), `question_type` (`multiple_choice | multi_select | true_false | short_answer`), `prompt`, `options_json` (JSONB array >= 2 items required for `multiple_choice`/`multi_select`), `points` (`> 0`), `sort_order`, `created_by`, `created_at`, `updated_at`.
   - Guard: `created_by` autofilled/pinned to `auth.uid()` on INSERT; `quiz_id` and `created_by` immutable on UPDATE.

3. **`public.lms_quiz_question_keys`** *(Staff-only 1:1 table)*
   - Columns: `question_id` (PK & FK `lms_quiz_questions`), `correct_answer_json` (JSONB NOT NULL), `explanation`, `updated_by`, `created_at`, `updated_at`.
   - **Never readable by students**, so `SELECT *` on `lms_quiz_questions` via PostgREST can never leak answer keys.

4. **`public.lms_quiz_attempts`**
   - Columns: `id`, `quiz_id`, `enrollment_id`, `student_user_id`, `attempt_no` (`>= 1`), `status` (`in_progress | submitted | graded`), `started_at`, `submitted_at`, `score_points`, `max_points`, `percentage` (`0..100`), `passed`, `graded_by`, `graded_at`, `created_at`, `updated_at`.
   - Unique: `(quiz_id, enrollment_id, attempt_no)`.
   - Status/timestamp CHECK: `in_progress` requires `submitted_at IS NULL AND graded_at IS NULL`; `submitted` requires `submitted_at IS NOT NULL`; `graded` requires both `submitted_at` and `graded_at` non-null.

5. **`public.lms_quiz_answers`** *(Column-scoped SELECT for `authenticated`)*
   - Columns: `id`, `attempt_id`, `question_id`, `answer_json`, `is_correct`, `points_awarded` (`>= 0`), `feedback`, `graded_by`, `graded_at`, `created_at`, `updated_at`.
   - Unique: `(attempt_id, question_id)`.
   - **M1 protection:** Direct `SELECT` on `is_correct`, `points_awarded`, `feedback`, `graded_by`, and `graded_at` is **revoked** from `authenticated` on the base table (only `id, attempt_id, question_id, answer_json, created_at, updated_at` are directly selectable).
   - **Gated read API:** `public.lms_quiz_answer_results(p_attempt_id uuid DEFAULT NULL)` (`SECURITY DEFINER`) + `public.lms_quiz_answers_view` (`security_invoker = true`). Staff (`lms_quiz_staff_can_view`) always see all columns; students see grading columns **only** when `lms_quizzes.show_answers_after_submit = true` AND `submitted_at IS NOT NULL` (otherwise all 5 grading columns return `NULL`).

### Anti-Cheat & Anti-Forgery Guards
- Guard triggers are `SECURITY DEFINER SET search_path = ''` (so all internal context helpers stay revoked from `authenticated`). Privileged auto-grade bypass uses a private zero-grant table `public._lms_autograde_tx` keyed by `pg_current_xact_id()` — zero user-settable GUC bypasses.
- **Students**:
  - Must have an active account (`lms_caller_is_active()`) on all writes.
  - Can INSERT an attempt only for their own active enrollment in a published quiz (in a published course/module/lesson) before `due_at`, serialized per `(quiz_id, enrollment_id)` via `pg_advisory_xact_lock` against `max_attempts`, starting `in_progress` with `started_at` pinned to server `now()` and all score/grade fields `NULL`.
  - Can INSERT/UPDATE answers only while the attempt is `in_progress` and `submitted_at IS NULL`, for questions belonging to that attempt's quiz, with all grading fields `NULL`.
  - Can transition their attempt from `in_progress` → `submitted` within `time_limit_minutes` (with `submitted_at` pinned to server `now()`). Once submitted, attempts and answers are completely immutable to the student.
  - Cannot DELETE attempts or answers.
- **Graders** (`lms_quiz_can_grade`):
  - Can grade submitted attempts/answers only (`submitted_at IS NOT NULL`); cannot revert status to `in_progress` or alter `submitted_at` or student `answer_json`.
  - Non-admin graders have `graded_by` pinned to `auth.uid()` and cannot grade their own quiz attempts/answers.

### Auto-Grading RPC
- `public.lms_auto_grade_quiz_attempt(p_attempt_id uuid) → jsonb` (`SECURITY DEFINER SET search_path = ''`)
  - Callable by the attempt's student **at most once** on an ungraded submitted attempt (rejected with `42501` if the attempt is already `graded`, has `graded_at`/`graded_by` set, or has any already-graded answer), or by a quiz grader.
  - Preserves any answer with `graded_by IS NOT NULL` (manual staff grading / appeals are never clobbered).
  - Auto-grades `multiple_choice` and `true_false` via exact JSONB equality against `lms_quiz_question_keys.correct_answer_json`, and `multi_select` via order-insensitive JSONB array set equality.
  - Leaves `short_answer` questions untouched for manual grading. Returns only totals: `{ attempt_id, status, score_points, max_points, percentage, passed, auto_graded_count, pending_manual_count }`.

---

## 543: Lesson Progress Tracking & Course Completion Summary

### Table: `public.lms_lesson_progress`
- Columns: `id`, `enrollment_id`, `lesson_id`, `course_id`, `student_user_id`, `status` (`not_started | in_progress | completed`), `progress_pct` (`smallint 0..100`), `last_position_seconds` (`>= 0`), `started_at`, `completed_at`, `created_at`, `updated_at`.
- Unique: `(enrollment_id, lesson_id)`.
- Guard trigger (`lms_lesson_progress_guard`): requires `lms_caller_is_active()`, verifies `enrollment.user_id = student_user_id`, `lesson` belongs to `course_id`, `enrollment.program_id = course.program_id`, active enrollment, and published lesson/module/course; pins `started_at` / `completed_at` to server `now()` for students (never forged/backdated).

### RPC & View
- `public.lms_course_progress_rows(p_course_id uuid DEFAULT NULL)` (`SECURITY DEFINER SET search_path = ''`)
  - Returns one row per `(published course, active enrollment)`. Staff (`lms_can_view_program`) see all active students; students see only their own row; inactive/unauthorized users see 0 rows.
- `public.lms_course_progress_summary` (`WITH (security_invoker = true)`): read-only view wrapping `lms_course_progress_rows(NULL)`.

---

## 544: Lesson Embedded Video & File Attachments

### Table: `public.lms_lesson_attachments`
- Columns: `id`, `lesson_id`, `course_id`, `kind` (`video_embed | file`), `title`, `sort_order`, `provider` (`youtube | vimeo | loom | cloudflare_stream | custom`), `embed_url`, `duration_seconds` (`>= 0`), `caption`, `storage_bucket`, `storage_path`, `file_name`, `mime_type`, `file_size_bytes` (`> 0`), `created_by`, `created_at`, `updated_at`.
- Strict `CHECK` (`lms_lesson_attachments_payload_check`):
  - `kind = 'video_embed'`: requires `provider`, sanitized `https://<host>...` URL (no quotes, angle brackets, whitespace, backslashes, or control characters) matching provider host rules (`youtube`, `vimeo`, `loom`, `cloudflare_stream`, or valid HTTPS `custom`), and all file columns `NULL`.
  - `kind = 'file'`: requires `storage_bucket IN ('lms-materials', 'lms-lesson-files', 'lms-attachments')`, clean relative `storage_path` (no leading `/`, `..`, `//`, backslashes, whitespace, or control characters), non-blank `file_name`, `file_size_bytes > 0`, and all video columns `NULL`.
- Guard trigger (`lms_lesson_attachments_guard`): verifies `lesson_id` belongs to `course_id`, autofills/pins `created_by = auth.uid()` on INSERT, makes `lesson_id`, `course_id`, and `created_by` immutable on UPDATE.

---

## RLS Matrix (All Tables `TO authenticated`; `anon` = Zero Access)

| Table / View | Course Manager / Training Manager | Program Staff / Grader / Training Viewer | Enrolled Student (Active) | Other Authenticated |
| --- | --- | --- | --- | --- |
| `lms_quizzes` | Full CRUD | SELECT all (incl. drafts) | SELECT published only | None |
| `lms_quiz_questions` | Full CRUD | SELECT all | SELECT published quizzes only | None |
| `lms_quiz_question_keys` | Full CRUD | SELECT (graders only) | **NEVER** | None |
| `lms_quiz_attempts` | SELECT, UPDATE (grade), DELETE | SELECT all; graders UPDATE (grade) | SELECT own; INSERT/UPDATE own in-progress | None |
| `lms_quiz_answers` (base) | SELECT non-grade cols; UPDATE (grade), DELETE | SELECT non-grade cols; graders UPDATE (grade) | SELECT own non-grade cols; INSERT/UPDATE own in-progress | None |
| `lms_quiz_answers_view` | SELECT all cols | SELECT all cols | SELECT own (grade cols NULL unless `show_answers_after_submit = true` & submitted) | None |
| `lms_lesson_progress` | SELECT, DELETE | SELECT all in course | SELECT/INSERT/UPDATE own (active + published lessons) | None |
| `lms_lesson_attachments` | Full CRUD | SELECT all | SELECT published lessons only (active) | None |
