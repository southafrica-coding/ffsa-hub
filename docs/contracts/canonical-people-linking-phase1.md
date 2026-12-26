# Contract: Canonical People Linking — Phase 1 (`546_canonical_people_linking_phase1.sql`)

- **Branch:** `hub-data/canonical-people-linking-phase1` (base: `origin/feat/departments-services` @ `cc1f57fa03a156f67ccc0df990a90199206fca74`)
- **Hardening follow-up:** `hub-data/546-hardening-and-test-fix` (Hub Review F1, F2, F5, F6, F7 on #923, plus the `reference-request-reads.test.ts` fix). `546` is updated in place because it has not been applied to prod.
- **Migration:** `supabase/migrations/546_canonical_people_linking_phase1.sql`
- **Rollback:** `supabase/rollbacks/546_canonical_people_linking_phase1.sql`
- **PG 17 Test Suite:** `supabase/scripts/tests/canonical_people_linking_phase1.sql`
- **Full Audit & Roadmap:** `/workspace/hub-plans/canonical-people-unification-audit-2026-12-26.md`

## Summary
100% additive, non-breaking Phase 1 canonical person linking anchored on `public.contacts(id)`:
1. Adds nullable `contact_id` (or `hub_contact_id` on `donor_statement_lines`, `referee_contact_id` on `reference_requests`) UUID FKs (`ON DELETE SET NULL`) + partial B-tree indexes on 11 disconnected tables.
2. Adds missing partial indexes on existing `users.contact_id` and `missio_serve_submissions.contact_id`. `orders.buyer_contact_id` is already covered by `idx_orders_buyer_contact` (migration `057`), so `546` creates no duplicate and drops `idx_orders_buyer_contact_id` if an earlier copy of `546` created it.
3. Adds `public.v_canonical_contact_link_coverage` (`security_invoker = true`, aggregate counts only, zero PII). `SELECT` is revoked from `PUBLIC`, `anon`, and `authenticated`, and granted to `service_role` only. Household minors are not counted as matchable.
4. Adds opt-in `public.backfill_canonical_contact_links(p_dry_run boolean DEFAULT true, p_tables text[] DEFAULT NULL)` (admin/service_role only, strict exact 1:1 normalized email match + transitive `user_id -> users.contact_id`, skips ambiguous emails and already-linked rows, never auto-creates/merges contacts, never runs on migration apply).

## Safety & RLS Guarantees
- Zero prod writes; does not run any backfill during migration apply.
- Preserves `donor_statement_lines.contact_id` (existing `text` Xero Contact UUID) untouched.
- Does not loosen `public.contacts` RLS tightened in migration `538`.
- Preserves POPIA / minor separation: `household_members` child rows and under-18 rows always stay `contact_id IS NULL`, whether or not they have an email or `linked_user_id`.

## Backfill rules (hardening follow-up)
- **Caller gate:** allowed only when the effective database role is `postgres`, `supabase_admin`, or `service_role`, or `public.is_admin()` is true. The effective role is the `role` GUC when `SET ROLE` is active (only a member of that role can `SET ROLE` to it, and PostgREST uses `SET ROLE`), otherwise `session_user`. `session_user` alone is not accepted while a `SET ROLE` is active. The user-settable GUCs `request.jwt.claim.role` and `request.jwt.claims` are ignored, so `SET request.jwt.claim.role = 'service_role'` cannot pass the gate.
- **Household minors (POPIA):** `household_members` rows with `lower(btrim(relationship)) = 'child'`, or with `date_of_birth` under 18 years ago, are never linked by the email pass or the `linked_user_id -> users.contact_id` pass. They stay `contact_id IS NULL`. `dependent` rows are linked only when they are not under 18 by `date_of_birth`.
- **Precedence:** on `prayer_set_people`, `household_members`, and `vehicle_booking_drivers`, the link is `coalesce(linked user's contact, row's own exact email match)`. When the linked user's contact and the row's email match disagree, the linked user's contact wins.
- **Dry run:** when `p_dry_run` is true (or NULL) and the same call includes `users` (`p_tables IS NULL` or `'users' = ANY(p_tables)`), the three transitive tables count a linked user as matchable when that user already has `contact_id` or the users step would set it from an exact 1:1 email match. A combined dry run therefore reports the same counts the real run updates, even while `users.contact_id` is still NULL. When the call excludes `users`, only stored `users.contact_id` values count, matching what that partial run would do.
- **`reference_requests`:** the coverage view and the backfill read only `referee_email` and `referee_contact_id`, never `token`. `referee_contact_id` is not added to the migration `328` column grant, so `authenticated` cannot select it.

