# Contract: Canonical People Linking — Phase 1 (`546_canonical_people_linking_phase1.sql`)

- **Branch:** `hub-data/canonical-people-linking-phase1` (base: `origin/feat/departments-services` @ `cc1f57fa03a156f67ccc0df990a90199206fca74`)
- **Migration:** `supabase/migrations/546_canonical_people_linking_phase1.sql`
- **Rollback:** `supabase/rollbacks/546_canonical_people_linking_phase1.sql`
- **PG 17 Test Suite:** `supabase/scripts/tests/canonical_people_linking_phase1.sql`
- **Full Audit & Roadmap:** `/workspace/hub-plans/canonical-people-unification-audit-2026-12-26.md`

## Summary
100% additive, non-breaking Phase 1 canonical person linking anchored on `public.contacts(id)`:
1. Adds nullable `contact_id` (or `hub_contact_id` on `donor_statement_lines`, `referee_contact_id` on `reference_requests`) UUID FKs (`ON DELETE SET NULL`) + partial B-tree indexes on 11 disconnected tables.
2. Adds missing partial indexes on existing `users.contact_id`, `missio_serve_submissions.contact_id`, and `orders.buyer_contact_id`.
3. Adds `public.v_canonical_contact_link_coverage` (`security_invoker = true`, aggregate counts only, zero PII).
4. Adds opt-in `public.backfill_canonical_contact_links(p_dry_run boolean DEFAULT true, p_tables text[] DEFAULT NULL)` (admin/service_role only, strict exact 1:1 normalized email match + transitive `user_id -> users.contact_id`, skips ambiguous emails and already-linked rows, never auto-creates/merges contacts, never runs on migration apply).

## Safety & RLS Guarantees
- Zero prod writes; does not run any backfill during migration apply.
- Preserves `donor_statement_lines.contact_id` (existing `text` Xero Contact UUID) untouched.
- Does not loosen `public.contacts` RLS tightened in migration `538`.
- Preserves POPIA / minor separation: child rows without `linked_user_id` or email stay `contact_id IS NULL`.
