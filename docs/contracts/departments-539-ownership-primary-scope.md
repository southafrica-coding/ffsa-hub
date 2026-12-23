# Contract: 539 Departments ownership, primary department, RBAC scope

Status: draft. Not applied anywhere. Production (`thodakhvkcodfystnkxa`) must not
receive this migration unless Jack explicitly OKs it.

- Migration: `supabase/migrations/539_departments_ownership_primary_scope.sql`
- Rollback: `supabase/scripts/rollbacks/539_departments_ownership_primary_scope_rollback.sql`
- Tests: `supabase/scripts/tests/departments_539_ownership_primary_scope.sql` (self-contained)
- Target branch: `feat/departments-services`

## 1. Zero orphan services

Rule: every `public.services` row must have at least one `public.service_owners`
row with `capability = 'own'` **and** `staff_ministry_id IS NOT NULL`.
An `own` row granted to "any point leader" (`any_point_leader = true`,
`staff_ministry_id` null) does not count as a department owner. `manage`,
`use`, `moderate` and `open_to_all` rows do not count either.
Services with several owning departments (`evangelism`, `contacts`,
`gear_hire`) stay valid.

Enforcement: `CONSTRAINT TRIGGER ... DEFERRABLE INITIALLY DEFERRED`:

| Trigger | Table | Event | Function |
|---|---|---|---|
| `services_require_department_owner` | `services` | AFTER INSERT | `services_require_department_owner_ins()` |
| `services_require_department_owner_upd` | `services` | AFTER UPDATE OF service_key | `services_require_department_owner_ins()` |
| `service_owners_require_department_owner_del` | `service_owners` | AFTER DELETE | `service_owners_require_department_owner_del()` |
| `service_owners_require_department_owner_upd` | `service_owners` | AFTER UPDATE | `service_owners_require_department_owner_upd()` |

The `services` UPDATE OF service_key trigger is an extra guard beyond the
minimum: the FK from `service_owners` does not cascade key updates, so it only
matters for a service that has no owners.

All checks go through `public.services_assert_department_owner(text)`, which:

1. returns quietly if no `public.services` row exists for the key. This is the
   `DELETE FROM public.services` case: `ON DELETE CASCADE` removes the owner
   rows and fires the `service_owners` DELETE trigger, but by commit time the
   service is gone, so the delete succeeds.
2. otherwise raises `SQLSTATE 23514` (constraint
   `services_require_department_owner`) if the key has no qualifying owner.

On UPDATE of `service_owners`, the new `service_key` is checked, and the old
`service_key` is checked too whenever `service_key`, `capability` or
`staff_ministry_id` changed. So moving, downgrading, or clearing the department
of a service's last owner fails at commit.

Deleting a `staff_ministries` row cascades to `service_owners`. If that
department was a service's last owner, the commit fails. Departments should be
deactivated (`is_active = false`) rather than deleted, or ownership moved first.

All four functions are `SECURITY DEFINER` with `SET search_path = ''` and
fully qualified names, so row-level security on the caller cannot hide owner rows
from the check. `EXECUTE` is revoked from `PUBLIC`, `anon` and
`authenticated` (trigger functions do not need caller EXECUTE to fire).

The migration first checks existing data and aborts if any service is already an
orphan. Prod on 23 Dec 2026: 9 services, 0 orphans.

Not covered: `TRUNCATE` does not fire row triggers.

### Transaction pattern for a new service

The check runs at COMMIT, so the service and its owner can be written in either
order, but they must be in the **same transaction**:

```sql
BEGIN;
INSERT INTO public.services (service_key, label, admin_href)
VALUES ('room_checks', 'Room checks', '/admin/room-checks');
INSERT INTO public.service_owners (service_key, staff_ministry_id, capability)
VALUES ('room_checks', '<staff_ministries.id>', 'own');
COMMIT;
```

Two separate autocommit calls (for example two supabase-js `.insert()` calls)
fail: the first commits the service alone and is rejected. Hub Backend should
create services through one RPC/transaction, or insert the owner in the same
statement batch inside a transaction.

To move ownership, add the new owner and remove the old one in one transaction.
To remove a service, delete the `services` row; its owners cascade away.

## 2. Canonical primary department

`public.staff_ministry_members.is_primary boolean NOT NULL DEFAULT false`.

- `idx_staff_ministry_members_one_active_primary`: unique on `(user_id)`
  `WHERE is_primary AND status = 'active'`. A user has at most one active
  primary membership. A `pending` row may also be flagged `is_primary`; it
  only conflicts if it later becomes `active` while another active primary
  exists.
- Backfill: for each user with at least one `active` row and no `active`
  `is_primary` row, exactly one active row is set to `is_primary = true`,
  ordered by `share_pct DESC NULLS LAST, starts_on ASC NULLS LAST,
  created_at ASC, id ASC`. Users who already have an active primary are left
  alone, so re-running is a no-op and manual choices survive. Pending-only users
  are not backfilled.
- Prod on 23 Dec 2026 (read-only): 147 users have an active membership (173
  active rows, 0 pending rows); 21 of those users have more than one active
  membership. Every `share_pct` is NULL, so the tie-break falls through to
  `starts_on`, `created_at`, `id`. Expected backfill: 147 rows.
- The backfill UPDATE fires the existing `staff_ministry_members` triggers
  (`org_edit_log`, `staff_ministry_members_leadership_role`,
  `staff_ministry_members_no_ministry_sync`). They react to membership changes
  and see no change in role or status, but `org_edit_log` will record one edit
  per backfilled row.

How it sits next to the existing title fields:

| Field | Meaning |
|---|---|
| `staff_ministry_members.is_primary` | Which department is the person's home department (one active per user). |
| `staff_ministry_members.role_title` | The person's title inside that one membership/department. |
| `users.job_title` / `users.job_description` | The person's overall job title and description on their profile, not tied to a department. |

`is_primary` does not change `member_role`, `is_point_leader`, or any
permission. It is a label for "home department" that UI and reporting can read.

## 3. Cross-department RBAC scope

`user_roles_scope_type_check` and `user_permissions_scope_type_check` are
dropped and re-added to allow
`scope_type IS NULL OR scope_type = ANY (ARRAY['program','team','event','staff_ministry'])`.
A cross-department grant is stored as `scope_type = 'staff_ministry'`,
`scope_id = staff_ministries.id`. `NULL` stays org-wide. No rows change.

Prod scope usage on 23 Dec 2026: `user_roles` 679 NULL, 2 program;
`user_permissions` 498 NULL, 546 program, 220 event.

### Existing helper touchpoints (read from prod `pg_proc`, 23 Dec 2026)

**Important for Hub Backend: a `staff_ministry`-scoped grant is treated as
org-wide by the global permission check today.**

- `has_permission(required_permission)`: counts a direct `user_permissions`
  grant or a role grant **whatever its scope**, except for `finance.%` and
  `schools.templates.manage`, where only `scope_type IS NULL` counts. So a
  grant scoped to one department would satisfy `has_permission()` everywhere
  for any other permission key. This is the same widening that already applies
  to `program`/`event` scopes.
- `has_permission_for(key, program_id)`, `has_event_permission(key, event_id)`,
  `has_program_view_access`, `can_manage_program_applications`,
  `lms_can_edit`: match only NULL scope or their own `program`/`event`
  scope, so they ignore `staff_ministry` rows (safe, no widening there).
- `has_role(role, check_scope_type, check_scope_id)`: matches NULL scope, or a
  scoped row only when the caller passes the same scope type and id. Calling
  `has_role('x', 'staff_ministry', dept_id)` would work for department-scoped
  roles once such checks exist.
- `has_any_role`, `has_unscoped_permission`,
  `dept_holds_unscoped_permission`, `leave_user_is_admin`,
  `ops_access_*`, `sync_leadership_team_role`: only look at
  `scope_type IS NULL`, so department-scoped rows do not leak into them.
- `user_permissions_unscoped_only_keys` trigger: blocks any non-NULL scope for
  `schools.templates.manage` only.
- RLS policy "Scoped events admin can read scoped events" on `events` matches
  `scope_type = 'event'` only.

Until a department-aware check exists (for example
`has_permission_in_department(key, staff_ministry_id)` matching NULL scope or
`scope_type = 'staff_ministry' AND scope_id = dept`), and `has_permission()`
is narrowed so non-NULL scopes other than the intended ones do not count
globally, Hub Backend and the UI should **not write**
`scope_type = 'staff_ministry'` grants. 539 only makes the value storable.
Changing `has_permission()` is outside 539's scope and needs its own review.

`scope_id` has no foreign key (it is polymorphic), so deleting a department
does not remove its scoped grants.

## Rollback

The rollback is a single `DO` statement, so it is atomic under any client.
It refuses, changing nothing, while any `user_roles` or `user_permissions`
row uses `scope_type = 'staff_ministry'`. Otherwise it drops the four triggers
and four functions, drops the index and `is_primary` (losing later primary
choices), and restores both scope checks to the prod definitions above.

## Reproducing the tests

From the repo root, against a fresh empty local PG 17 database:

```sh
psql -X -d <fresh_db> -v ON_ERROR_STOP=1 -f supabase/scripts/tests/departments_539_ownership_primary_scope.sql
```

The test file creates the `anon`/`authenticated`/`service_role` roles and a
minimal stub of `users`, `staff_ministries`, `staff_ministry_members`,
`services`, `service_owners`, `roles`, `permissions`, `user_roles` and
`user_permissions` (prod definitions, 23 Dec 2026), seeds synthetic fixtures,
then runs with `\ir`: apply 539, assertions, re-apply (twice) with idempotency
assertions, rollback refusal and rollback with assertions, and re-apply after
rollback. It ends with a per-phase pass table and
`539 test suite: ALL <n> CHECKS PASSED`. Local only; never run it on prod or
preview.
