# Contract: Base Receipts, #receipts Slack, Ministry Budgets, Xero auto-mapping (migration 545)

Migration: \`supabase/migrations/545_base_receipts_budgets_xero.sql\`
Rollback: \`supabase/rollbacks/545_base_receipts_budgets_xero.sql\`
Tests: \`supabase/scripts/tests/base_receipts_budgets_545.sql\`
Branch: \`hub-data/base-receipts-budgets-545\`, based on \`feat/departments-services\` \`da2dd6a7\`.
Status: draft only. Nothing has been applied to prod or preview.

## Existing objects this builds on

| Existing object | Source | Relationship to 545 |
|---|---|---|
| \`public.department_receipts\` | 537 | Extended with 25 nullable/defaulted columns. \`budget_link_id\` stays as is. |
| \`public.department_budget_links\` | 321 | A ministry-to-finance-project link. **Not** the ministry budget. 545 does not touch it. Receipts can still carry \`budget_link_id\`. |
| \`public.department_budgets\`, \`public.department_budget_lines\` | **new in 545** | The budgets ministries build. Neither existed before 545 (321's file name says "department_budgets" but it creates \`department_budget_links\`). |
| \`public.xero_accounts\` | 275 | The full Xero chart-of-accounts mirror, keyed by \`org_region\` + \`tenant_id\` + \`xero_account_id\`. Finance-only read. Not modified. |
| \`public.xero_tracking_categories\`, \`public.xero_tracking_options\` | 275 | Full tracking mirror, finance-only read. Not modified. |

### How the 545 Xero caches relate to 275

\`xero_account_cache\` and \`xero_tracking_cache\` are small, **staff-readable** lookup tables for the receipt form and Slack intake, so any active staff member can see account and tracking names while submitting. The 275 mirror stays the finance-grade source of truth with history (\`xero_mirror_changes\`). The names do not collide with any 275 object.

Suggested sync (Hub Backend, service role):
- \`xero_account_cache.code\` <- \`xero_accounts.code\` for \`org_region = 'za'\`, rows where \`code IS NOT NULL\`, \`status = 'active'\`, \`missing_since IS NULL\`. \`account_id\` <- \`xero_accounts.xero_account_id\`.
- \`xero_tracking_cache.tracking_category_id\` <- \`xero_tracking_categories.xero_category_id\`; \`option_id\` <- \`xero_tracking_options.xero_option_id\`; names from each \`name\`. \`department_id\` is a Hub-owned mapping from a tracking option to a staff ministry; the sync should not overwrite it (\`UPDATE ... SET option_name = ..., synced_at = now()\`, or upsert without that column).
- 275 notes that Xero account codes are not unique across organisations. The cache is keyed by \`code\` alone and is meant for the South Africa org only.

## Helper functions

| Function | Meaning |
|---|---|
| \`dept_is_finance_staff()\` | Active caller who is admin, has role \`finance_admin\`, or holds unscoped \`finance.edit\` / \`finance.approve\`. Finance write access. |
| \`dept_is_finance_reader()\` | Finance staff, unscoped \`finance.view\`, or active Finances & Legal member. Finance read access. |
| \`dept_can_read_receipt(receipt_id)\` | Submitter, department budget readers (department leader, finance readers), or finance readers. |
| \`dept_can_review_receipt_id(receipt_id)\` | 537 \`dept_can_review_receipt\` for the receipt's department. |
| \`dept_receipt_submitter_can_split(receipt_id)\` | Caller submitted the receipt and it is \`submitted\` or \`needs_info\`. |

Coreen holds \`super_admin\` and \`finance_admin\`, so she passes every finance check.

## Tables

### \`public.base_payment_cards\`
\`id uuid PK\`, \`label text NOT NULL\` (1-100 trimmed chars), \`last4 text\` (\`^[0-9]{4}$\`), \`bank_name text\`, \`xero_bank_account_code text\`, \`xero_bank_account_id text\`, \`department_id uuid NULL -> staff_ministries ON DELETE SET NULL\`, \`is_active boolean NOT NULL DEFAULT true\`, \`created_by uuid -> users SET NULL\` (pinned to \`auth.uid()\`), \`created_at\`, \`updated_at\`.
RLS: active staff SELECT active cards; finance staff SELECT all and INSERT/UPDATE/DELETE.

### \`public.department_budgets\`
\`id uuid PK\`, \`department_id uuid NOT NULL -> staff_ministries CASCADE\`, \`name text NOT NULL\`, \`fiscal_year integer NOT NULL\` (2020-2100), \`period_type text NOT NULL\` (\`annual|quarterly|monthly|event\`), \`status text NOT NULL DEFAULT 'draft'\` (\`draft|active|closed\`), \`total_planned_cents bigint NOT NULL DEFAULT 0\` (>= 0), \`created_by uuid -> users SET NULL\` (pinned), \`created_at\`, \`updated_at\`.
Guard: \`department_id\` cannot change.
RLS: SELECT for active department members/leaders, department budget readers, finance readers. INSERT/UPDATE/DELETE for the department leader, admin, or finance staff.

### \`public.department_budget_lines\`
\`id uuid PK\`, \`budget_id uuid NOT NULL -> department_budgets CASCADE\`, \`department_id uuid NOT NULL -> staff_ministries CASCADE\`, \`name text NOT NULL\`, \`category text\`, \`planned_cents bigint NOT NULL DEFAULT 0\` (>= 0), \`xero_account_code text\`, \`xero_tracking_option text\`, \`sort_order integer NOT NULL DEFAULT 0\`, \`is_active boolean NOT NULL DEFAULT true\`, \`created_at\`, \`updated_at\`.
Guard: \`department_id\` must equal the parent budget's \`department_id\`; \`budget_id\` and \`department_id\` cannot change.
RLS: same as \`department_budgets\`.

### \`public.xero_account_cache\`
\`code text PK\`, \`account_id text\`, \`name text NOT NULL\`, \`type text\`, \`status text\`, \`tax_type text\`, \`description text\`, \`synced_at timestamptz NOT NULL DEFAULT now()\`.

### \`public.xero_tracking_cache\`
\`id uuid PK\`, \`tracking_category_id text NOT NULL\`, \`category_name text NOT NULL\`, \`option_id text NOT NULL\`, \`option_name text NOT NULL\`, \`department_id uuid NULL -> staff_ministries SET NULL\`, \`synced_at timestamptz NOT NULL DEFAULT now()\`, UNIQUE (\`tracking_category_id\`, \`option_id\`).

### \`public.receipt_category_xero_rules\`
\`id uuid PK\`, \`department_id uuid NULL -> staff_ministries CASCADE\` (NULL = global rule), \`purchase_kind text NOT NULL\`, \`merchant_pattern text NULL\`, \`xero_account_code text NOT NULL\`, \`xero_tracking_option text NULL\`, \`confidence numeric(4,3) NOT NULL DEFAULT 0.800\` (0-1), \`updated_by uuid -> users SET NULL\` (pinned), \`created_at\`, \`updated_at\`.

RLS for the three Xero tables: active staff SELECT; finance staff INSERT/UPDATE/DELETE; service role for the sync.

### \`public.department_receipts\` new columns
| Column | Type / default | Notes |
|---|---|---|
| \`budget_line_id\` | uuid NULL -> department_budget_lines SET NULL | Must belong to the receipt's \`department_id\` (insert and update). |
| \`payment_method\` | text NOT NULL DEFAULT 'base_card' | \`base_card|cash|personal_reimbursement\` |
| \`payment_card_id\` | uuid NULL -> base_payment_cards SET NULL | Only when \`payment_method = 'base_card'\` |
| \`reimbursement_owed_to_user_id\` | uuid NULL -> users SET NULL | Only when \`personal_reimbursement\`; defaults to \`submitted_by\` |
| \`purchase_kind\` | text NULL | 1-64 chars |
| \`source_channel\` | text NOT NULL DEFAULT 'hub' | \`hub|slack\`. \`slack\` rows can only be inserted by the server (service role) or finance. |
| \`slack_channel_id\`, \`slack_message_ts\`, \`slack_thread_ts\`, \`slack_file_id\`, \`slack_user_id\` | text NULL | Must be NULL unless \`source_channel = 'slack'\` |
| \`xero_account_code\`, \`xero_tracking_category\`, \`xero_tracking_option\`, \`xero_tax_type\` | text NULL | Reviewer coding |
| \`xero_mapping_source\` | text NULL | \`auto|manual|budget_line\` |
| \`ocr_extracted_json\` | jsonb NULL | |
| \`ocr_status\` | text NOT NULL DEFAULT 'pending' | \`pending|done|failed|skipped\` |
| \`file_sha256\` | text NULL | lowercase hex, 64 chars |
| \`potential_duplicate_of_id\` | uuid NULL -> department_receipts SET NULL | cannot equal \`id\`; finance only |
| \`is_duplicate_dismissed\` | boolean NOT NULL DEFAULT false | finance only |
| \`reimbursement_status\` | text NOT NULL DEFAULT 'not_applicable' | \`not_applicable|owed|paid\`. \`personal_reimbursement\` => \`owed|paid\` (a \`not_applicable\` value is normalised to \`owed\`); other methods => \`not_applicable\`. |
| \`reimbursed_at\` | timestamptz NULL | set to \`now()\` when marked paid |
| \`reimbursed_by\` | uuid NULL -> users SET NULL | pinned to \`auth.uid()\` when marked paid |
| \`reimbursement_reference\` | text NULL | only meaningful while \`paid\` |

\`status\` CHECK is now \`needs_info|submitted|approved|synced_xero|rejected\`.

Indexes: \`department_receipts_slack_dedup_uidx\` UNIQUE (\`slack_channel_id\`, \`slack_message_ts\`, COALESCE(\`slack_file_id\`, '')) WHERE \`source_channel = 'slack'\` (v2; replaces the v1 definition on re-apply); \`department_receipts_budget_line_idx\`; \`department_receipts_payment_card_idx\`; \`department_receipts_reimb_owed_to_idx\`; \`department_receipts_dept_status_idx\` (\`department_id\`, \`status\`); \`department_receipts_file_sha256_idx\`; \`department_receipts_potential_duplicate_idx\`; \`department_receipts_reimbursed_by_idx\`; \`department_receipts_reimb_owed_idx\` WHERE \`reimbursement_status = 'owed'\`.

Slack rows must carry \`slack_channel_id\` and \`slack_message_ts\` (CHECK \`department_receipts_slack_ids_required_check\`). A Slack message without a file is deduplicated too, because NULL \`slack_file_id\` is treated as \`''\`.

Slack retry: insert with \`ON CONFLICT (slack_channel_id, slack_message_ts, COALESCE(slack_file_id, '')) WHERE source_channel = 'slack' DO NOTHING\`.

### Receipt RLS and guards
- SELECT: submitter, 537 budget readers of the department (leader, finance), and finance readers. Active caller.
- UPDATE: 537 reviewer policy (\`dept_can_review_receipt\`) plus new policy **"Department receipts submitter needs_info update"**: the submitter may update their own row while it is \`needs_info\`, leaving it \`needs_info\` or moving it to \`submitted\`.
- Guard \`department_receipts_review_guard\` (537 M1 kept):
  - Never changeable by non-admins: \`id\`, \`department_id\`, \`budget_link_id\`, \`submitted_by\`, \`source_channel\`, \`slack_*\`, \`created_at\`.
  - Submitted content (\`amount_cents\`, \`currency\`, \`merchant\`, \`receipt_date\`, \`storage_path\`, \`category\`, \`notes\`, \`payment_method\`, \`payment_card_id\`, \`reimbursement_owed_to_user_id\`, \`purchase_kind\`, \`file_sha256\`, \`ocr_*\`) can only be corrected by the submitter while the row is \`needs_info\`.
  - \`synced_xero\`: no status change, no \`xero_ref\`/\`xero_synced_at\` change, no budget line / mapping / tax change.
  - Transitions for reviewers: \`submitted -> approved|rejected|needs_info\`, \`needs_info -> submitted|approved|rejected\`, \`approved -> synced_xero|rejected\`, \`rejected -> approved\`. Submitter: \`needs_info -> submitted\` only.
  - Review decisions (\`approved|rejected|needs_info\`) set \`reviewed_by = auth.uid()\` when NULL; a different \`reviewed_by\` is rejected. The submitter cannot review or sync their own receipt.
  - \`budget_line_id\` and Xero mapping/tax: reviewers only (not the submitter after submit; the submitter may change \`budget_line_id\` while \`needs_info\`), and only before \`synced_xero\`.
  - Duplicate flag/dismiss: finance staff only.
  - Payout (\`paid\`, \`reimbursed_*\`): finance staff only; \`reimbursed_by\`/\`reimbursed_at\` pinned.
  - Admins and server sessions (\`auth.uid()\` NULL, e.g. service role) are exempt, as in 537.

### \`public.department_receipt_splits\`
\`id uuid PK\`, \`receipt_id uuid NOT NULL -> department_receipts CASCADE\`, \`department_id uuid NOT NULL -> staff_ministries CASCADE\`, \`budget_line_id uuid NULL -> department_budget_lines SET NULL\`, \`description text\` (<= 500), \`amount_cents bigint NOT NULL\` (> 0), \`xero_account_code text\`, \`xero_tracking_option text\`, \`sort_order integer NOT NULL DEFAULT 0\`, \`created_at\`, \`updated_at\`.
Guards: \`budget_line_id\` must belong to the split's \`department_id\`; \`receipt_id\` cannot change; no insert/update/delete by non-admins once the parent is \`synced_xero\`; deferred constraint trigger: when a receipt has splits, their \`amount_cents\` must sum to the receipt \`amount_cents\` (checked at commit, so replace the whole set in one transaction).
RLS: SELECT for anyone who can read the parent receipt, plus the leader of the split's department (that leader sees only their own split rows). INSERT/UPDATE/DELETE for reviewers of the parent receipt's department, or the submitter while the parent is \`submitted\` or \`needs_info\`.

### \`public.finance_receipt_settings\` (singleton)
\`id text PK DEFAULT 'default'\` CHECK \`id = 'default'\`, \`auto_approve_enabled boolean NOT NULL DEFAULT false\`, \`auto_approve_limit_cents integer NOT NULL DEFAULT 50000\`, \`default_xero_tax_type text\`, \`require_receipt_image_above_cents integer NOT NULL DEFAULT 0\`, \`updated_by uuid -> users SET NULL\` (pinned), \`updated_at\` (set to \`now()\`).
Seeded row \`id = 'default'\`. RLS: active staff SELECT; finance staff UPDATE. No INSERT/DELETE grants for authenticated; DELETE blocked by trigger.

### \`public.department_receipt_audit_log\` (append-only)
\`id uuid PK\`, \`receipt_id uuid NOT NULL -> department_receipts CASCADE\`, \`actor_user_id uuid NULL -> users SET NULL\` (pinned to \`auth.uid()\`), \`action text NOT NULL\` (\`uploaded|updated|recoded|split_updated|needs_info_requested|resubmitted|approved|rejected|synced_xero|reimbursed|duplicate_flagged|duplicate_dismissed\`), \`changes_json jsonb NOT NULL DEFAULT '{}'\` (object), \`created_at\`.
Triggers write entries automatically for receipt insert/status/coding/payout/duplicate changes and split changes. Clients cannot append (Hub Review #909 S1).
RLS: SELECT for anyone who can read the receipt. There is no INSERT policy and no INSERT grant for \`authenticated\`, so a client insert fails with 42501. Only the SECURITY DEFINER audit triggers and \`service_role\` write rows. authenticated has no UPDATE/DELETE grant; a trigger blocks UPDATE and blocks DELETE unless the parent receipt is being deleted (cascade).

## Views (security_invoker)

### \`public.v_department_budget_line_actuals\`
One row per budget line: \`budget_line_id\`, \`budget_id\`, \`department_id\`, \`budget_name\`, \`fiscal_year\`, \`period_type\`, \`budget_status\`, \`line_name\`, \`category\`, \`xero_account_code\`, \`xero_tracking_option\`, \`planned_cents\`, \`approved_cents\` (approved + synced_xero), \`pending_cents\` (submitted), \`remaining_cents\` (planned - approved), \`remaining_after_pending_cents\`, \`receipt_count\` (distinct receipts submitted/approved/synced_xero).

### \`public.v_department_unbudgeted_receipt_actuals\`
One row per \`department_id\` that has unbudgeted amounts: \`department_id\`, \`approved_cents\`, \`pending_cents\`, \`total_active_cents\`, \`receipt_count\`.

Allocation rule: if a receipt has any split rows, only the splits count, each under its own \`department_id\` and \`budget_line_id\`; the parent's amount and \`budget_line_id\` are ignored. Otherwise the parent counts. \`needs_info\` and \`rejected\` receipts are not counted.
Because the views are security_invoker, totals reflect only the receipts and splits the caller can read. Department leaders and finance see complete totals for their scope; a plain member sees only their own receipts. For full totals for members, Hub Backend should use a server route with the service role.

## Storage

Bucket \`department-receipts\`: private, 20 MB (\`20971520\`), MIME \`image/jpeg\`, \`image/png\`, \`image/webp\`, \`image/heic\`, \`application/pdf\`.
Object paths:
- \`<department_id>/<auth.uid()>/<filename>\`
- \`<auth.uid()>/<filename>\`

\`storage.objects\` policies (bucket \`department-receipts\`, authenticated):
- INSERT: active user; personal path under own uid, or department path where the second segment is own uid and the caller is an active member/leader of that department or finance staff. Paths with \`..\`, \`//\`, leading \`/\`, trailing \`/\`, backslash or control characters are rejected.
- SELECT: uploader (\`owner\`/\`owner_id\` or own uid in the path), department leaders/finance reviewers of the department in the path, finance readers, or a reviewer of a receipt whose \`storage_path\` equals the object name **and** whose path is owned by that receipt (see path ownership below).
- DELETE: finance staff only.
Slack intake uploads with the service role.

### storage_path ownership (Hub Review #909 M1)

Safe path (all writers, including service role, finance and admin): 1-500 chars, no \`..\`, no leading or trailing \`/\`, no \`//\`, no backslash, no control characters. Anything else is rejected with 23514 by trigger \`department_receipts_storage_path_guard_trg\` (BEFORE INSERT OR UPDATE).

Write rules for \`department_receipts.storage_path\`:
- Hub receipts written by a non-finance authenticated user (submitter on insert, or submitter while \`needs_info\`): must be \`<department_id>/<submitted_by>/<file...>\` or \`<submitted_by>/<file...>\`, using the receipt's own \`department_id\` and \`submitted_by\`. Otherwise 42501.
- Hub receipts written by finance, admin or the service role: any safe path. The read rule below still refuses to grant access through a mismatched path.
- Slack receipts (any writer): must be \`<department_id>/<file...>\` or \`slack/<department_id>/<file...>\`, where \`<department_id>\` is the receipt's department. Otherwise 23514.

**Slack storage prefix for Hub Backend:** upload Slack files to \`slack/<department_id>/<slack_file_id or message ts>-<filename>\` (or anywhere under \`<department_id>/\`). \`<department_id>\` is the Hub \`staff_ministries.id\` uuid of the receipt's department; lowercase is fine.

Read rule through a receipt (\`dept_receipt_storage_can_read\`, the EXISTS branch): a reviewer of the receipt's department can read an object named by \`r.storage_path\` only if \`dept_receipt_storage_path_owned(path, r.department_id, r.submitted_by, r.source_channel)\` is true:
- \`hub\`: path starts with \`<r.submitted_by>/\` or \`<r.department_id>/<r.submitted_by>/\`.
- \`slack\`: path starts with \`<r.department_id>/\` or \`slack/<r.department_id>/\`.

So pointing a receipt at another user's or department's file never grants access, even if the row was written by the service role.

Note for Hub Backend: the existing POST \`/api/departments/[slug]/receipts\` writes through the admin client, which bypasses RLS but not this trigger. It currently accepts paths such as \`receipts/pw/rec-1.jpg\`. If it inserts with the service role those still pass the safe-path check, but reviewers will not get storage read through the receipt unless the path uses the prefixes above. Prefer uploading to \`<department_id>/<submitted_by>/...\`.

## Verification
\`\`\`
psql -X -v ON_ERROR_STOP=1 -f supabase/scripts/tests/base_receipts_budgets_545.sql
\`\`\`
on a fresh empty PG 17 database, from the repo root. Expected:
\`ALL 155 CHECKS PASSED (phase 1: 77, phase 2 after rollback + re-apply: 77); rollback symmetry verified\`.
