# Departments Schema Contract — Migrations 534–537

**Branch target:** `feat/departments-services`
**Status:** Draft PR — **NOT applied to production**
**Parent tables (live prod):** `public.staff_ministries` (departments), `public.users`, `public.rocks`, `public.l10_teams`, `public.l10_meetings`, `public.l10_measurable_values`, `public.l10_meeting_attendees`, `public.l10_todos`, `public.department_budget_links`.

> **Key schema note for Hub Backend & Hub UI:** In FFSA Hub, departments are stored in `public.staff_ministries` (the same table referenced by `l10_teams.department_id`, `rocks.staff_ministry_id`, and `department_budget_links.staff_ministry_id`). All `department_id` FKs in 534–537 reference `public.staff_ministries(id)`.

---

## 1. `534_department_requests.sql` — `public.department_requests`

Unified Department Service Desk & Triage Inbox (powers `/api/departments/[slug]/requests` and `/api/services/my-requests`).

### Columns
| Column | Type | Nullable | Default | Constraints / Notes |
|---|---|---|---|---|
| `id` | `uuid` | NO | `gen_random_uuid()` | PK |
| `department_id` | `uuid` | NO | — | FK `public.staff_ministries(id) ON DELETE RESTRICT` |
| `requester_id` | `uuid` | NO | — | FK `public.users(id) ON DELETE RESTRICT` |
| `kind` | `text` | NO | `'general'` | `char_length(trim(kind)) BETWEEN 1 AND 64` |
| `title` | `text` | NO | — | `char_length(trim(title)) BETWEEN 1 AND 200` |
| `details` | `text` | YES | `NULL` | Free-text description |
| `status` | `text` | NO | `'triage'` | `IN ('triage', 'in_progress', 'done', 'declined')` |
| `priority` | `text` | NO | `'normal'` | `IN ('low', 'normal', 'high', 'urgent')` |
| `assignee_id` | `uuid` | YES | `NULL` | FK `public.users(id) ON DELETE SET NULL` |
| `source_ref` | `text` | YES | `NULL` | Optional link back to source record (e.g. `booking:<uuid>`) |
| `tech_needs_json` | `jsonb` | NO | `'{}'::jsonb` | `jsonb_typeof(tech_needs_json) = 'object'` |
| `resolution_note` | `text` | YES | `NULL` | Optional triage/closure note |
| `resolved_at` | `timestamptz` | YES | `NULL` | Timestamp when closed |
| `resolved_by` | `uuid` | YES | `NULL` | FK `public.users(id) ON DELETE SET NULL` |
| `created_at` | `timestamptz` | NO | `now()` | — |
| `updated_at` | `timestamptz` | NO | `now()` | `handle_updated_at()` trigger |

### Indexes
- `department_requests_dept_status_created_idx (department_id, status, created_at DESC)`
- `department_requests_requester_created_idx (requester_id, created_at DESC)`
- `department_requests_assignee_status_idx (assignee_id, status) WHERE assignee_id IS NOT NULL`
- `department_requests_resolved_by_idx (resolved_by) WHERE resolved_by IS NOT NULL`
- `department_requests_source_ref_idx (source_ref) WHERE source_ref IS NOT NULL`

### RLS Matrix (`TO authenticated`, `anon` revoked)
| Operation | Allowed Callers |
|---|---|
| `SELECT` | Active requester (`requester_id = auth.uid()`), active department members, `dept_is_leadership_reader()`, `is_admin()` |
| `INSERT` | Any active Hub user for self with `status = 'triage'` and `assignee_id / resolved_at / resolved_by IS NULL`; or department leader / admin |
| `UPDATE` | Active department members/leaders or admin |
| `DELETE` | Requester if still `status = 'triage' AND assignee_id IS NULL`; or department leader / admin |

---

## 2. `535_l10_v2_milestones_cascading.sql` — L10 v2

### 2a. `public.l10_rock_milestones`
| Column | Type | Nullable | Default | Constraints / Notes |
|---|---|---|---|---|
| `id` | `uuid` | NO | `gen_random_uuid()` | PK |
| `rock_id` | `uuid` | NO | — | FK `public.rocks(id) ON DELETE CASCADE` |
| `title` | `text` | NO | — | `char_length(trim(title)) BETWEEN 1 AND 200` |
| `due_on` | `date` | YES | `NULL` | Target date |
| `done` | `boolean` | NO | `false` | Completion flag |
| `done_at` | `timestamptz` | YES | `NULL` | Completion timestamp |
| `sort_order` | `integer` | NO | `0` | Display order |
| `created_by` | `uuid` | YES | `NULL` | FK `public.users(id) ON DELETE SET NULL` |
| `created_at` / `updated_at` | `timestamptz` | NO | `now()` | `handle_updated_at()` trigger |

**RLS:** Mirrors `public.rocks` via `SECURITY DEFINER` helpers `l10_can_read_rock(rock_id)` and `l10_can_write_rock(rock_id)` (if `rocks.team_id IS NULL` -> `dept_can_read_rock` / `dept_can_write_rock`; else `l10_can_access_team(rocks.team_id)`).

### 2b. `public.l10_cascading_messages`
| Column | Type | Nullable | Default | Constraints / Notes |
|---|---|---|---|---|
| `id` | `uuid` | NO | `gen_random_uuid()` | PK |
| `meeting_id` | `uuid` | NO | — | Composite FK `(from_team_id, meeting_id) -> l10_meetings(team_id, id) ON DELETE CASCADE` |
| `from_team_id` | `uuid` | NO | — | FK `public.l10_teams(id) ON DELETE CASCADE` |
| `target_department_id` | `uuid` | YES | `NULL` | FK `public.staff_ministries(id) ON DELETE SET NULL` (`NULL` = base-wide) |
| `message` | `text` | NO | — | `char_length(trim(message)) BETWEEN 1 AND 2000` |
| `created_by` | `uuid` | YES | `NULL` | FK `public.users(id) ON DELETE SET NULL` |
| `acknowledged_at` | `timestamptz` | YES | `NULL` | Optional target-department acknowledgement timestamp |
| `acknowledged_by` | `uuid` | YES | `NULL` | FK `public.users(id) ON DELETE SET NULL` |
| `created_at` / `updated_at` | `timestamptz` | NO | `now()` | `handle_updated_at()` trigger |

**RLS:**
- `SELECT`: `l10_can_access_team(from_team_id)`, active members of `target_department_id`, any active Hub user when `target_department_id IS NULL`, `dept_is_leadership_reader()`, or `is_admin()`.
- `INSERT`: `l10_can_access_team(from_team_id)`.
- `UPDATE`: `l10_can_access_team(from_team_id)` or `dept_is_ministry_leader(target_department_id)` (for acknowledging).
- `DELETE`: `l10_can_manage_team(from_team_id)` or author (`created_by = auth.uid()`) with team access.

### 2c. 13-Week Scorecard & Meeting History Indexes (on existing L10 tables)
- `l10_measurable_values_team_week_desc_idx ON public.l10_measurable_values (team_id, week_start DESC, measurable_id)`
- `l10_meetings_team_ended_idx ON public.l10_meetings (team_id, ended_at DESC) WHERE ended_at IS NOT NULL`
- `l10_meeting_attendees_team_meeting_rating_idx ON public.l10_meeting_attendees (team_id, meeting_id, rating) WHERE rating IS NOT NULL`
- `l10_todos_team_created_done_idx ON public.l10_todos (team_id, created_at DESC, done)`

---

## 3. `536_prayer_burn.sql` — `public.prayer_burns` & `public.prayer_burn_slots`

### 3a. `public.prayer_burns`
- Columns: `id`, `title` (1..200), `description`, `starts_at`, `ends_at` (`> starts_at`), `slot_minutes` (default `60`, `15..360` in 15-min increments), `status` (`draft|open|live|completed|cancelled`, default `draft`), `location`, `slack_channel_id`, `created_by`, `created_at`, `updated_at`.
- Indexes: `(status, starts_at DESC)`, partial `(created_by)`.

### 3b. `public.prayer_burn_slots`
- Columns: `id`, `burn_id` (FK `prayer_burns(id) ON DELETE CASCADE`), `starts_at`, `ends_at` (`> starts_at`), `worship_leader_id` (FK `users(id)`), `intercessor_id` (FK `users(id)`), `notes`, `reminder_sent_at`, `created_at`, `updated_at`.
- Unique: `(burn_id, starts_at)`.
- Indexes: `(burn_id, starts_at)`, partial `(worship_leader_id)`, partial `(intercessor_id)`, partial reminder queue `(starts_at) WHERE reminder_sent_at IS NULL AND (worship_leader_id IS NOT NULL OR intercessor_id IS NOT NULL)`.

### RLS & Self-Claim Guard
- `prayer_burns`: active users `SELECT` where `status <> 'draft'`; `is_prayer_room_staff()` / `is_admin()` have full CRUD including drafts.
- `prayer_burn_slots`: active users `SELECT` slots of non-draft burns and `UPDATE` to self-claim an open seat or release their own seat while burn `status IN ('open', 'live')`.
- `BEFORE UPDATE` trigger `prayer_burn_slots_self_claim_guard()` blocks non-staff callers from mutating `burn_id`, `starts_at`, `ends_at`, `reminder_sent_at`, staff-owned `notes`, or overwriting another user's claimed seat (`ERRCODE 42501`).

---

## 4. `537_department_receipts.sql` — `public.department_receipts`

### Columns
| Column | Type | Nullable | Default | Constraints / Notes |
|---|---|---|---|---|
| `id` | `uuid` | NO | `gen_random_uuid()` | PK |
| `department_id` | `uuid` | NO | — | FK `public.staff_ministries(id) ON DELETE RESTRICT` |
| `budget_link_id` | `uuid` | YES | `NULL` | FK `public.department_budget_links(id) ON DELETE SET NULL` |
| `submitted_by` | `uuid` | NO | — | FK `public.users(id) ON DELETE RESTRICT` |
| `amount_cents` | `bigint` | NO | — | `> 0` |
| `currency` | `text` | NO | `'ZAR'` | `~ '^[A-Z]{3}$'` |
| `merchant` | `text` | NO | — | `char_length(trim(merchant)) BETWEEN 1 AND 200` |
| `receipt_date` | `date` | NO | — | Expense date |
| `storage_path` | `text` | NO | — | Supabase Storage path (`1..500` chars) |
| `category` | `text` | NO | `'general'` | `char_length(trim(category)) BETWEEN 1 AND 64` |
| `notes` | `text` | YES | `NULL` | Submitter notes |
| `status` | `text` | NO | `'submitted'` | `IN ('submitted', 'approved', 'synced_xero', 'rejected')` |
| `reviewed_by` | `uuid` | YES | `NULL` | FK `public.users(id) ON DELETE SET NULL` |
| `reviewed_at` | `timestamptz` | YES | `NULL` | Review decision timestamp |
| `decision_note` | `text` | YES | `NULL` | Approver/rejection note |
| `xero_ref` | `text` | YES | `NULL` | Required when `status = 'synced_xero'`; partial unique index |
| `xero_synced_at` | `timestamptz` | YES | `NULL` | Xero sync timestamp |
| `created_at` / `updated_at` | `timestamptz` | NO | `now()` | `handle_updated_at()` trigger |

### RLS Matrix (`TO authenticated`, `anon` revoked)
| Operation | Allowed Callers |
|---|---|
| `SELECT` | Submitter (`submitted_by = auth.uid()`) or `dept_can_read_budget(department_id)` (dept leader, `finance_admin`, `finance.view`/`finance.edit`, `finances_legal` members, admin) |
| `INSERT` | Active Hub user for self with `status = 'submitted'` and review/Xero fields `NULL` |
| `UPDATE` | `dept_can_review_receipt(department_id)` (`dept_can_write_budget`, `finance_admin`, `finance.edit`, or admin) |
| `DELETE` | Submitter while `status = 'submitted'`; reviewer while `status <> 'synced_xero'`; or admin |

---

## Rollback Scripts & Local PG 17 Test Suite
- Rollbacks (in `supabase/rollbacks/`, matching the other 48 rollbacks on the base branch): `supabase/rollbacks/534_department_requests.sql`, `535_l10_v2_milestones_cascading.sql`, `536_prayer_burn.sql`, `537_department_receipts.sql`. Run in reverse order 537 -> 534. They drop only objects created by 534-537, including the guard functions added in the review follow-up, and are safe to run twice.
- PG 17 verification: `supabase/scripts/tests/departments_534_537.sql`, with the committed parent-schema stub `supabase/scripts/tests/departments_534_537_stub.sql` (local test use only). The one-command reproduction is in the test file header. Expected output per suite run: `ALL 57 CHECKS PASSED` and `ALL 49 REVIEW-FIX CHECKS PASSED` (106 checks).

---

## 5. Migration numbering

534-537 intentionally start above 521 (the highest migration on `main` and on prod). 522-532 are reserved for the existing `feat/departments-services` branch migrations once `main` is synced into it, and 533 is reserved for #854. 538 is the Departments RLS/index hardening PR (#888), which merges after #887.

---

## 6. Guard triggers and invariants (Hub Review #887 follow-up)

All guard functions are `SECURITY DEFINER`, `SET search_path = ''`, use schema-qualified names, and have `EXECUTE` revoked from `PUBLIC` and `anon`. Guard errors raise `ERRCODE 42501` (insufficient privilege), except the budget-link check, which raises `23514` (check violation).

Every guard exempts admins (`public.is_admin()`) and trusted server-side sessions with no end-user JWT (`(select auth.uid()) IS NULL`, e.g. service-role jobs or SQL migrations).

### 534 `department_requests`: `department_requests_update_guard()` (`BEFORE UPDATE`) — S2
- `requester_id` is immutable for every non-admin caller.
- `title` may be changed only by the requester, a leader of the request's department, or an admin. Regular department members can still triage (status, priority, assignee, resolution fields).

### 535 `l10_rock_milestones` / `l10_cascading_messages` — S1
- INSERT policies require `created_by = (select auth.uid())`.
- BEFORE INSERT trigger `l10_set_created_by()` fills `created_by` with `auth.uid()` when the client omits it (BEFORE triggers run before the RLS WITH CHECK).

### 535 `l10_cascading_messages`: `l10_cascading_messages_update_guard()` (`BEFORE UPDATE`) — M2
- `created_by` is immutable for every non-admin caller.
- Sending-team editors (`l10_can_access_team(from_team_id)`) may edit `message`, `target_department_id` and acknowledgement fields, but cannot change `meeting_id` or `from_team_id`.
- A target-department leader who is not a sending-team editor may change only `acknowledged_at` and `acknowledged_by`. `acknowledged_by` must be the caller when set (it is filled with the caller when only `acknowledged_at` is set) and may be cleared to NULL to un-acknowledge. `message`, `created_by`, `meeting_id`, `from_team_id`, `target_department_id`, `id` and `created_at` cannot be changed by them.

### 535 lock timeout — S7
- `SET lock_timeout = '5s';` at the top of 535 and `RESET lock_timeout;` at the end. Session-level (not `SET LOCAL`) because these migrations are applied by hand in the Supabase SQL Editor without a BEGIN/COMMIT wrapper.

### 536 `prayer_burn_slots`: `prayer_burn_slots_self_claim_guard()` — S3
- Non-staff volunteers claiming or releasing a seat also cannot change `notes` (staff-owned), in addition to `burn_id`, `starts_at`, `ends_at`, `reminder_sent_at` and another user's seat.

### 537 `department_receipts`: `department_receipts_budget_link_guard()` (`BEFORE INSERT OR UPDATE`) — S4
- When `budget_link_id IS NOT NULL`, the referenced `department_budget_links` row must have `staff_ministry_id = department_id`.

### 537 `department_receipts`: `department_receipts_review_guard()` (`BEFORE UPDATE`) — M1
- Submitted content is immutable after submission for non-admins: `department_id`, `budget_link_id`, `submitted_by`, `amount_cents`, `currency`, `merchant`, `receipt_date`, `storage_path`, `category`, `notes`, `created_at`.
- A `synced_xero` receipt cannot be moved to any other status, and `xero_ref` / `xero_synced_at` cannot be changed or cleared once the receipt is synced (`xero_ref` cannot be changed once set at all). The DELETE rule "reviewer while status <> 'synced_xero'" therefore cannot be bypassed by reverting the status.
- Allowed non-admin status transitions: `submitted -> approved | rejected`, `approved -> synced_xero | rejected`, `rejected -> approved`. Xero fields may only be set while marking a receipt `synced_xero`.
- On a review decision (status moves to `approved`/`rejected`, or `reviewed_by` changes), `reviewed_by` must be the caller; NULL is filled with `(select auth.uid())`.
- The submitter cannot approve, reject, or sync their own receipt.
- Admins keep full correction ability, including on synced receipts.
