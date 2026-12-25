-- Self-contained PG 17 test suite for 546_canonical_people_linking_phase1.sql
-- Run against a fresh local PG 17 database:
--   psql -v ON_ERROR_STOP=1 -f supabase/scripts/tests/canonical_people_linking_phase1.sql

\set ON_ERROR_STOP on

-- 1. Minimal parent schema stub (matches live prod shapes)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;

CREATE OR REPLACE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('app.test_is_admin', true), 'false') = 'true';
$$;

CREATE TABLE public.contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  first_name text,
  last_name text,
  email text,
  email_normalized text
);
ALTER TABLE public.contacts ENABLE ROW LEVEL SECURITY;
CREATE POLICY contacts_admin_only ON public.contacts FOR SELECT TO authenticated USING (public.is_admin());

CREATE TABLE public.contact_emails (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  email text NOT NULL,
  email_normalized text NOT NULL
);

CREATE TABLE public.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text,
  contact_id uuid REFERENCES public.contacts(id) ON DELETE SET NULL
);

CREATE TABLE public.library_persons (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text, email_normalized text);
CREATE TABLE public.store_orders (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), buyer_email text);
CREATE TABLE public.store_entitlements (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text);
CREATE TABLE public.store_paperback_interests (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text);
CREATE TABLE public.missio_serve_submissions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), submitter_email text, contact_id uuid REFERENCES public.contacts(id) ON DELETE SET NULL);
CREATE TABLE public.missio_serve_people (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text);
CREATE TABLE public.orders (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), buyer_email text, buyer_contact_id uuid REFERENCES public.contacts(id) ON DELETE SET NULL);
CREATE TABLE public.prayer_set_people (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid REFERENCES public.users(id), email text);
CREATE TABLE public.household_members (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), linked_user_id uuid REFERENCES public.users(id), email text, email_normalized text);
CREATE TABLE public.donor_statement_lines (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), contact_id text, email text);
CREATE TABLE public.vehicle_booking_drivers (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid REFERENCES public.users(id), email text);
CREATE TABLE public.reference_requests (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), referee_email text);
CREATE TABLE public.ffx_track_intent_surveys (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text);

GRANT USAGE ON SCHEMA public TO authenticated, service_role;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated, service_role;

-- 2. Apply 546 twice (idempotency check)
\i supabase/migrations/546_canonical_people_linking_phase1.sql
\i supabase/migrations/546_canonical_people_linking_phase1.sql

-- 3. Seed synthetic test fixtures (exact 1:1, ambiguous 2:1, already-linked, transitive user_id, Xero text contact_id)
DO $$
DECLARE
  c_exact uuid := '11111111-1111-1111-1111-111111111111';
  c_keep  uuid := '22222222-2222-2222-2222-222222222222';
  c_amb1  uuid := '33333333-3333-3333-3333-333333333333';
  c_amb2  uuid := '44444444-4444-4444-4444-444444444444';
  u_exact uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  u_amb   uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
BEGIN
  INSERT INTO public.contacts (id, first_name, email, email_normalized) VALUES
    (c_exact, 'Exact', 'exact@example.test', 'exact@example.test'),
    (c_keep,  'Keep',  'keep@example.test',  'keep@example.test'),
    (c_amb1,  'Amb1',  'ambig@example.test', 'ambig@example.test'),
    (c_amb2,  'Amb2',  'ambig@example.test', 'ambig@example.test');

  INSERT INTO public.contact_emails (contact_id, email, email_normalized) VALUES
    (c_exact, 'exact@example.test', 'exact@example.test'),
    (c_keep,  'keep@example.test',  'keep@example.test'),
    (c_amb1,  'ambig@example.test', 'ambig@example.test'),
    (c_amb2,  'ambig@example.test', 'ambig@example.test');

  INSERT INTO public.users (id, email, contact_id) VALUES
    (u_exact, '  EXACT@Example.Test ', NULL),
    (u_amb,   'ambig@example.test',    NULL);

  INSERT INTO public.library_persons (email, email_normalized, contact_id) VALUES
    ('exact@example.test', 'exact@example.test', NULL),
    ('ambig@example.test', 'ambig@example.test', NULL),
    ('exact@example.test', 'exact@example.test', c_keep); -- already linked: must NOT overwrite

  INSERT INTO public.store_orders (buyer_email) VALUES ('EXACT@example.test'), ('ambig@example.test'), ('none@example.test');
  INSERT INTO public.store_entitlements (email) VALUES ('exact@example.test');
  INSERT INTO public.store_paperback_interests (email) VALUES ('exact@example.test');
  INSERT INTO public.missio_serve_submissions (submitter_email) VALUES ('exact@example.test');
  INSERT INTO public.missio_serve_people (email) VALUES ('exact@example.test');
  INSERT INTO public.orders (buyer_email) VALUES ('exact@example.test');
  INSERT INTO public.prayer_set_people (user_id, email) VALUES (u_exact, NULL);
  INSERT INTO public.household_members (linked_user_id, email, email_normalized) VALUES
    (u_exact, NULL, NULL),           -- adult linked via user_id
    (NULL, NULL, NULL);              -- child without user/email: must stay NULL
  INSERT INTO public.donor_statement_lines (contact_id, email) VALUES ('xero-uuid-999', 'exact@example.test');
  INSERT INTO public.vehicle_booking_drivers (user_id, email) VALUES (u_exact, NULL);
  INSERT INTO public.reference_requests (referee_email) VALUES ('exact@example.test');
  INSERT INTO public.ffx_track_intent_surveys (email) VALUES ('exact@example.test');
END $$;

-- 4. Verify non-admin authenticated user is blocked from running backfill RPC & cannot read contacts
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL app.test_is_admin = 'false';
DO $$
DECLARE
  v_blocked boolean := false;
  v_cnt     bigint;
BEGIN
  BEGIN
    PERFORM * FROM public.backfill_canonical_contact_links(true);
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  ASSERT v_blocked, 'T1 FAILED: non-admin authenticated user could call backfill_canonical_contact_links';

  SELECT count(*) INTO v_cnt FROM public.contacts;
  ASSERT v_cnt = 0, 'T2 FAILED: non-admin authenticated user bypassed contacts RLS';
END $$;
COMMIT;

-- 4b. Verify admin authenticated user CAN call dry-run backfill RPC
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL app.test_is_admin = 'true';
DO $$
DECLARE
  v_cnt bigint;
BEGIN
  SELECT count(*) INTO v_cnt FROM public.backfill_canonical_contact_links(true, ARRAY['users']);
  ASSERT v_cnt = 1, 'T2b FAILED: admin authenticated user could not call backfill_canonical_contact_links';
END $$;
COMMIT;

-- 5. Verify dry-run reports exact & ambiguous counts without modifying rows
DO $$
DECLARE
  v_exact bigint;
  v_ambig bigint;
  v_upd   bigint;
  v_linked bigint;
BEGIN
  SELECT exact_matches, ambiguous_skipped, updated_rows
    INTO v_exact, v_ambig, v_upd
    FROM public.backfill_canonical_contact_links(true, ARRAY['users'])
   WHERE target_table = 'users';
  ASSERT v_exact = 1 AND v_ambig = 1 AND v_upd = 0,
    format('T3 FAILED: users dry-run got exact=%s ambig=%s upd=%s', v_exact, v_ambig, v_upd);

  SELECT count(contact_id) INTO v_linked FROM public.users;
  ASSERT v_linked = 0, 'T4 FAILED: dry-run mutated users.contact_id';
END $$;

-- 6. Run actual backfill (p_dry_run = false) and verify every invariant
DO $$
DECLARE
  c_exact uuid := '11111111-1111-1111-1111-111111111111';
  c_keep  uuid := '22222222-2222-2222-2222-222222222222';
  v_cnt   bigint;
  v_xero  text;
BEGIN
  PERFORM * FROM public.backfill_canonical_contact_links(false);

  -- users: 1 linked, 1 ambiguous skipped
  SELECT count(*) INTO v_cnt FROM public.users WHERE contact_id = c_exact;
  ASSERT v_cnt = 1, 'T5 FAILED: users exact match not linked';
  SELECT count(*) INTO v_cnt FROM public.users WHERE contact_id IS NULL;
  ASSERT v_cnt = 1, 'T6 FAILED: ambiguous user should remain NULL';

  -- library_persons: already-linked c_keep untouched, exact linked, ambiguous NULL
  SELECT count(*) INTO v_cnt FROM public.library_persons WHERE contact_id = c_keep;
  ASSERT v_cnt = 1, 'T7 FAILED: already-linked library_persons row was overwritten';
  SELECT count(*) INTO v_cnt FROM public.library_persons WHERE contact_id = c_exact;
  ASSERT v_cnt = 1, 'T8 FAILED: library_persons exact match not linked';
  SELECT count(*) INTO v_cnt FROM public.library_persons WHERE contact_id IS NULL;
  ASSERT v_cnt = 1, 'T9 FAILED: library_persons ambiguous row should remain NULL';

  -- transitive user_id -> users.contact_id: vehicle_booking_drivers, prayer_set_people, household_members adult (child stays NULL)
  SELECT count(*) INTO v_cnt FROM public.vehicle_booking_drivers WHERE contact_id = c_exact;
  ASSERT v_cnt = 1, 'T10 FAILED: vehicle_booking_drivers transitive user_id link failed';
  SELECT count(*) INTO v_cnt FROM public.prayer_set_people WHERE contact_id = c_exact;
  ASSERT v_cnt = 1, 'T11 FAILED: prayer_set_people transitive user_id link failed';
  SELECT count(*) INTO v_cnt FROM public.household_members WHERE contact_id = c_exact;
  ASSERT v_cnt = 1, 'T12 FAILED: household_members adult link failed';
  SELECT count(*) INTO v_cnt FROM public.household_members WHERE contact_id IS NULL;
  ASSERT v_cnt = 1, 'T13 FAILED: household_members child row should remain NULL';

  -- donor_statement_lines: Xero text contact_id untouched, hub_contact_id linked
  SELECT contact_id INTO v_xero FROM public.donor_statement_lines WHERE hub_contact_id = c_exact;
  ASSERT v_xero = 'xero-uuid-999', 'T14 FAILED: donor_statement_lines Xero text contact_id not preserved';

  -- coverage view returns all 14 rows with zero errors
  SELECT count(*) INTO v_cnt FROM public.v_canonical_contact_link_coverage;
  ASSERT v_cnt = 14, format('T15 FAILED: expected 14 coverage rows, got %s', v_cnt);

  -- FK ON DELETE SET NULL check
  DELETE FROM public.contacts WHERE id = c_keep;
  SELECT count(*) INTO v_cnt FROM public.library_persons WHERE contact_id = c_keep;
  ASSERT v_cnt = 0, 'T16 FAILED: ON DELETE SET NULL did not clear library_persons.contact_id';
END $$;

-- 7. Rollback symmetry + clean re-apply
\i supabase/rollbacks/546_canonical_people_linking_phase1.sql

DO $$
DECLARE
  v_cnt bigint;
BEGIN
  SELECT count(*) INTO v_cnt
    FROM information_schema.columns
   WHERE table_schema = 'public'
     AND (
       (table_name IN ('library_persons','store_orders','store_entitlements','store_paperback_interests',
                       'missio_serve_people','prayer_set_people','household_members',
                       'vehicle_booking_drivers','ffx_track_intent_surveys') AND column_name = 'contact_id')
       OR (table_name = 'donor_statement_lines' AND column_name = 'hub_contact_id')
       OR (table_name = 'reference_requests' AND column_name = 'referee_contact_id')
     );
  ASSERT v_cnt = 0, format('T17 FAILED: rollback left %s columns behind', v_cnt);

  SELECT count(*) INTO v_cnt FROM pg_views WHERE schemaname = 'public' AND viewname = 'v_canonical_contact_link_coverage';
  ASSERT v_cnt = 0, 'T18 FAILED: rollback left coverage view behind';

  SELECT count(*) INTO v_cnt FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'backfill_canonical_contact_links';
  ASSERT v_cnt = 0, 'T19 FAILED: rollback left backfill function behind';
END $$;

\i supabase/migrations/546_canonical_people_linking_phase1.sql

SELECT 'ALL 19 PHASE 1 CANONICAL PEOPLE LINKING TESTS PASSED' AS result;
