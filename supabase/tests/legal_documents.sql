-- Disposable checks for migrations 445–450 (Legal → Documents). Not a
-- migration. Stubs the Supabase pieces the migrations call, applies them
-- (twice: they must be re-runnable), then reads and writes as the owner, a
-- reviewer, folder helpers, another super admin, expired and inactive
-- accounts, anon and the service role.
--
--   dropdb --if-exists legal_documents && createdb legal_documents
--   psql -v ON_ERROR_STOP=1 -d legal_documents -f supabase/tests/legal_documents.sql
--
-- Run it as a superuser (as on Supabase, the migrations' owner must bypass
-- RLS; 446 stops if it doesn't). Each user is switched with set_config:
-- request.jwt.claim.sub is auth.uid(), and test.admin makes is_admin()
-- true — which must make no difference anywhere here.
--
-- Fake data only: the one real id is the owner's, which 447 already holds.

DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE service_role NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER ROLE service_role BYPASSRLS;  -- as in Supabase

CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid()
RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
GRANT USAGE ON SCHEMA auth TO authenticated, anon, service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated, anon, service_role;

-- If a legal policy ever used is_admin(), the "other super admin" checks
-- below would fail.
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT current_setting('test.admin', true) = 'true';
$$;

CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TABLE public.users (
  id uuid PRIMARY KEY,
  first_name text,
  last_name text,
  email text,
  is_active boolean DEFAULT true
);
GRANT SELECT ON public.users TO authenticated;

CREATE SCHEMA IF NOT EXISTS storage;
CREATE TABLE storage.buckets (
  id text PRIMARY KEY,
  name text NOT NULL,
  public boolean,
  file_size_limit bigint,
  allowed_mime_types text[]
);

-- Supabase's default ACL grants service_role ALL on new tables; the
-- migrations must still keep the event log append-only for it.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;
GRANT USAGE ON SCHEMA public TO authenticated, service_role, anon;

-- People (fake, except the owner id the seed looks for):
--   owner     33b75686-…  the legal officer
--   …0002     reviewer (added by hand, whole module)
--   …0003     helper for folder A, read only
--   …0004     helper for folder A, can edit
--   …0005     another super admin, not on the list
--   …0006     reviewer whose access ended yesterday
--   …0007     reviewer whose account is inactive
--   …0008     reviewer who will be deleted
--   …0009     someone with an account the seed must not add
INSERT INTO public.users (id, first_name, is_active) VALUES
  ('33b75686-f0f5-4922-93ae-3b52250356e5', 'Owner', true),
  ('00000000-0000-0000-0000-000000000002', 'Reviewer', true),
  ('00000000-0000-0000-0000-000000000003', 'Helper', true),
  ('00000000-0000-0000-0000-000000000004', 'Helper editor', true),
  ('00000000-0000-0000-0000-000000000005', 'Admin', true),
  ('00000000-0000-0000-0000-000000000006', 'Expired', true),
  ('00000000-0000-0000-0000-000000000007', 'Inactive', false),
  ('00000000-0000-0000-0000-000000000008', 'Leaver', true),
  ('00000000-0000-0000-0000-000000000009', 'Bystander', true);

\ir ../migrations/445_legal_documents_schema.sql
\ir ../migrations/446_legal_documents_rls.sql
\ir ../migrations/447_legal_documents_seed.sql
\ir ../migrations/448_legal_reminder_sends.sql
\ir ../migrations/449_legal_drafts.sql
\ir ../migrations/450_legal_helper_tasks.sql
-- Re-running must not fail or duplicate anything.
\ir ../migrations/445_legal_documents_schema.sql
\ir ../migrations/446_legal_documents_rls.sql
\ir ../migrations/447_legal_documents_seed.sql
\ir ../migrations/448_legal_reminder_sends.sql
\ir ../migrations/449_legal_drafts.sql
\ir ../migrations/450_legal_helper_tasks.sql

-- ── Helpers ──────────────────────────────────────────────
CREATE TEMP TABLE checks (label text);
GRANT ALL ON checks TO PUBLIC;

CREATE OR REPLACE FUNCTION pg_temp.as_user(p_uid text, p_admin text DEFAULT 'false')
RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claim.sub', p_uid, false),
         set_config('test.admin', p_admin, false);
$$;

CREATE OR REPLACE FUNCTION pg_temp.expect(label text, got bigint, want bigint)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF got IS DISTINCT FROM want THEN
    RAISE EXCEPTION 'FAIL %: got %, want %', label, got, want;
  END IF;
  INSERT INTO pg_temp.checks VALUES (label);
END;
$$;

-- Runs a statement that must fail, with the given SQLSTATE (NULL = any).
CREATE OR REPLACE FUNCTION pg_temp.expect_error(label text, stmt text, want_state text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  got text;
BEGIN
  BEGIN
    EXECUTE stmt;
  EXCEPTION WHEN OTHERS THEN
    got := SQLSTATE;
  END;
  IF got IS NULL THEN
    RAISE EXCEPTION 'FAIL %: it was allowed', label;
  END IF;
  IF want_state IS NOT NULL AND got <> want_state THEN
    RAISE EXCEPTION 'FAIL %: SQLSTATE %, want %', label, got, want_state;
  END IF;
  INSERT INTO pg_temp.checks VALUES (label);
END;
$$;

-- ── Seed and structure ───────────────────────────────────
SELECT pg_temp.expect('17 draft document types, seeded once', (SELECT count(*) FROM public.legal_document_types), 17);
SELECT pg_temp.expect('every seeded type is unconfirmed', (SELECT count(*) FROM public.legal_document_types WHERE is_confirmed), 0);
SELECT pg_temp.expect('the seed adds only the owner', (SELECT count(*) FROM public.legal_access), 1);
SELECT pg_temp.expect('…as owner', (SELECT count(*) FROM public.legal_access
  WHERE user_id = '33b75686-f0f5-4922-93ae-3b52250356e5' AND access_role = 'owner'), 1);
SELECT pg_temp.expect('two starting folders, once', (SELECT count(*) FROM public.legal_folders), 2);
SELECT pg_temp.expect('bucket private, 50 MB', (SELECT count(*) FROM storage.buckets
  WHERE id = 'legal-documents' AND public = false AND file_size_limit = 52428800), 1);
SELECT pg_temp.expect('RLS on and forced on every legal table', (SELECT count(*) FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname LIKE 'legal\_%'
    AND NOT (c.relrowsecurity AND c.relforcerowsecurity)), 0);
SELECT pg_temp.expect('no legal policy uses a role or permission', (SELECT count(*) FROM pg_policies
  WHERE tablename LIKE 'legal\_%'
    AND (coalesce(qual, '') || coalesce(with_check, '')) ~ 'is_admin|has_permission|role'), 0);

-- Fixed rows for the checks (as the superuser, bypassing RLS).
INSERT INTO public.legal_folders (id, name, kind) VALUES
  ('fa000000-0000-0000-0000-000000000000', 'Folder A', 'organisation'),
  ('fb000000-0000-0000-0000-000000000000', 'Folder B', 'personal');
INSERT INTO public.legal_access (user_id, access_role, folder_id, can_edit, ends_on) VALUES
  ('00000000-0000-0000-0000-000000000002', 'reviewer', NULL, true, NULL),
  ('00000000-0000-0000-0000-000000000003', 'helper', 'fa000000-0000-0000-0000-000000000000', false, NULL),
  ('00000000-0000-0000-0000-000000000004', 'helper', 'fa000000-0000-0000-0000-000000000000', true, NULL),
  ('00000000-0000-0000-0000-000000000006', 'reviewer', NULL, true, current_date - 2),
  ('00000000-0000-0000-0000-000000000007', 'reviewer', NULL, true, NULL),
  ('00000000-0000-0000-0000-000000000008', 'reviewer', NULL, true, NULL);
INSERT INTO public.legal_documents (id, folder_id, title, reference_no) VALUES
  ('da000000-0000-0000-0000-000000000001', 'fa000000-0000-0000-0000-000000000000', 'A: registration', 'REF-A1'),
  ('da000000-0000-0000-0000-000000000002', 'fa000000-0000-0000-0000-000000000000', 'A: nothing linked', NULL),
  ('db000000-0000-0000-0000-000000000001', 'fb000000-0000-0000-0000-000000000000', 'B: passport', 'REF-B1');
INSERT INTO public.legal_files (id, folder_id, document_id, storage_path, mime_type, size_bytes) VALUES
  ('fe000000-0000-0000-0000-0000000000a1', 'fa000000-0000-0000-0000-000000000000', 'da000000-0000-0000-0000-000000000001',
   'fa000000-0000-0000-0000-000000000000/fe000000-0000-0000-0000-0000000000a1.pdf', 'application/pdf', 1000),
  ('fe000000-0000-0000-0000-0000000000b1', 'fb000000-0000-0000-0000-000000000000', NULL,
   'fb000000-0000-0000-0000-000000000000/fe000000-0000-0000-0000-0000000000b1.pdf', 'application/pdf', 1000);
INSERT INTO public.legal_applications (id, folder_id, document_id, title) VALUES
  ('aa000000-0000-0000-0000-000000000001', 'fa000000-0000-0000-0000-000000000000', 'da000000-0000-0000-0000-000000000001', 'A: renewal'),
  ('ab000000-0000-0000-0000-000000000001', 'fb000000-0000-0000-0000-000000000000', NULL, 'B: new passport');
INSERT INTO public.legal_application_steps (application_id, label) VALUES
  ('aa000000-0000-0000-0000-000000000001', 'A step'),
  ('ab000000-0000-0000-0000-000000000001', 'B step');

-- ── Constraints ──────────────────────────────────────────
SELECT pg_temp.expect_error('a file path with a name in it is refused', $s$
  INSERT INTO public.legal_files (folder_id, storage_path, mime_type, size_bytes)
  VALUES ('fa000000-0000-0000-0000-000000000000', 'fa000000-0000-0000-0000-000000000000/Jane Doe passport.pdf', 'application/pdf', 10)
$s$, '23514');
SELECT pg_temp.expect_error('a file path under another folder is refused', $s$
  INSERT INTO public.legal_files (id, folder_id, storage_path, mime_type, size_bytes)
  VALUES ('fe000000-0000-0000-0000-0000000000c1', 'fa000000-0000-0000-0000-000000000000',
          'fb000000-0000-0000-0000-000000000000/fe000000-0000-0000-0000-0000000000c1.pdf', 'application/pdf', 10)
$s$, '23514');
SELECT pg_temp.expect_error('a reviewer row scoped to a folder is refused', $s$
  INSERT INTO public.legal_access (user_id, access_role, folder_id)
  VALUES ('00000000-0000-0000-0000-000000000009', 'reviewer', 'fa000000-0000-0000-0000-000000000000')
$s$, '23514');
SELECT pg_temp.expect_error('expiry before issue is refused', $s$
  INSERT INTO public.legal_documents (folder_id, title, issued_on, expires_on)
  VALUES ('fa000000-0000-0000-0000-000000000000', 'x', '2026-02-01', '2026-01-01')
$s$, '23514');
SELECT pg_temp.expect_error('a closed application needs its closing date', $s$
  UPDATE public.legal_applications SET status = 'approved' WHERE id = 'aa000000-0000-0000-0000-000000000001'
$s$, '23514');

-- ── Links stay inside one folder ─────────────────────────
SELECT pg_temp.expect_error('a scan in B can''t link to a document in A', $s$
  UPDATE public.legal_files SET document_id = 'da000000-0000-0000-0000-000000000001'
   WHERE id = 'fe000000-0000-0000-0000-0000000000b1'
$s$, '23514');
SELECT pg_temp.expect_error('an application in B can''t link to a document in A', $s$
  UPDATE public.legal_applications SET document_id = 'da000000-0000-0000-0000-000000000001'
   WHERE id = 'ab000000-0000-0000-0000-000000000001'
$s$, '23514');
SELECT pg_temp.expect_error('a document can''t be superseded by one in another folder', $s$
  UPDATE public.legal_documents SET superseded_by = 'db000000-0000-0000-0000-000000000001'
   WHERE id = 'da000000-0000-0000-0000-000000000001'
$s$, '23514');
SELECT pg_temp.expect_error('a draft in B can''t link to a document in A', $s$
  INSERT INTO public.legal_drafts (folder_id, document_id, title)
  VALUES ('fb000000-0000-0000-0000-000000000000', 'da000000-0000-0000-0000-000000000001', 'x')
$s$, '23514');
SELECT pg_temp.expect_error('a draft in B can''t link to an application in A', $s$
  INSERT INTO public.legal_drafts (folder_id, application_id, title)
  VALUES ('fb000000-0000-0000-0000-000000000000', 'aa000000-0000-0000-0000-000000000001', 'x')
$s$, '23514');
SELECT pg_temp.expect_error('a document with a scan can''t move folder', $s$
  UPDATE public.legal_documents SET folder_id = 'fb000000-0000-0000-0000-000000000000'
   WHERE id = 'da000000-0000-0000-0000-000000000001'
$s$, '23514');
WITH m AS (
  UPDATE public.legal_documents SET folder_id = 'fb000000-0000-0000-0000-000000000000'
   WHERE id = 'da000000-0000-0000-0000-000000000002' RETURNING 1)
SELECT pg_temp.expect('a document with nothing linked can move', (SELECT count(*) FROM m), 1);
UPDATE public.legal_documents SET folder_id = 'fa000000-0000-0000-0000-000000000000'
 WHERE id = 'da000000-0000-0000-0000-000000000002';

-- ── The owner ────────────────────────────────────────────
SELECT pg_temp.as_user('33b75686-f0f5-4922-93ae-3b52250356e5', 'true');
SET ROLE authenticated;
SELECT pg_temp.expect('owner: every folder', (SELECT count(*) FROM public.legal_folders), 4);
SELECT pg_temp.expect('owner: every document', (SELECT count(*) FROM public.legal_documents), 3);
SELECT pg_temp.expect('owner: every scan', (SELECT count(*) FROM public.legal_files), 2);
SELECT pg_temp.expect('owner: every application', (SELECT count(*) FROM public.legal_applications), 2);
SELECT pg_temp.expect('owner: every step', (SELECT count(*) FROM public.legal_application_steps), 2);
SELECT pg_temp.expect('owner: the whole access list', (SELECT count(*) FROM public.legal_access), 7);
SELECT pg_temp.expect('owner: the event log', ((SELECT count(*) FROM public.legal_events) > 0)::int, 1);
SELECT pg_temp.expect('owner: is the owner', public.legal_is_owner()::int, 1);
SELECT pg_temp.expect_error('owner: can''t add to the access list', $s$
  INSERT INTO public.legal_access (user_id, access_role) VALUES ('00000000-0000-0000-0000-000000000009', 'reviewer')
$s$, '42501');
SELECT pg_temp.expect_error('owner: can''t write to the event log', $s$
  INSERT INTO public.legal_events (table_name, row_id, action) VALUES ('x', gen_random_uuid(), 'insert')
$s$, '42501');
SELECT pg_temp.expect_error('owner: can''t edit the event log', $s$ UPDATE public.legal_events SET action = 'delete' $s$, '42501');
SELECT pg_temp.expect_error('owner: can''t read the reminder log', $s$ SELECT 1 FROM public.legal_reminder_sends $s$, '42501');
UPDATE public.legal_documents SET reference_no = 'REF-A1-NEW' WHERE id = 'da000000-0000-0000-0000-000000000001';
RESET ROLE;
SELECT pg_temp.expect('the log names the column that changed', (SELECT count(*) FROM public.legal_events
  WHERE row_id = 'da000000-0000-0000-0000-000000000001' AND action = 'update' AND changed = ARRAY['reference_no']), 1);
SELECT pg_temp.expect('the log never holds the value', (SELECT count(*) FROM public.legal_events e
  WHERE to_jsonb(e)::text LIKE '%REF-A1%'), 0);
SELECT pg_temp.expect('the log has who did it', (SELECT count(*) FROM public.legal_events
  WHERE row_id = 'da000000-0000-0000-0000-000000000001' AND action = 'update'
    AND actor_id = '33b75686-f0f5-4922-93ae-3b52250356e5'), 1);

-- ── A reviewer (whole module) ────────────────────────────
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000002');
SET ROLE authenticated;
SELECT pg_temp.expect('reviewer: every document', (SELECT count(*) FROM public.legal_documents), 3);
SELECT pg_temp.expect('reviewer: not the owner', public.legal_is_owner()::int, 0);
WITH i AS (
  INSERT INTO public.legal_documents (folder_id, title)
  VALUES ('fb000000-0000-0000-0000-000000000000', 'B: reviewer added') RETURNING 1)
SELECT pg_temp.expect('reviewer: adds a document', (SELECT count(*) FROM i), 1);
RESET ROLE;

-- ── A helper for folder A, read only ─────────────────────
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000003');
SET ROLE authenticated;
SELECT pg_temp.expect('helper: only folder A', (SELECT count(*) FROM public.legal_folders), 1);
SELECT pg_temp.expect('helper: only A''s documents', (SELECT count(*) FROM public.legal_documents), 2);
SELECT pg_temp.expect('helper: only A''s scans', (SELECT count(*) FROM public.legal_files), 1);
SELECT pg_temp.expect('helper: only A''s applications', (SELECT count(*) FROM public.legal_applications), 1);
SELECT pg_temp.expect('helper: only A''s steps', (SELECT count(*) FROM public.legal_application_steps), 1);
SELECT pg_temp.expect('helper: reads the type list', (SELECT count(*) FROM public.legal_document_types), 17);
SELECT pg_temp.expect('helper: no event log (it spans folders)', (SELECT count(*) FROM public.legal_events), 0);
SELECT pg_temp.expect('helper: only their own access row', (SELECT count(*) FROM public.legal_access), 1);
SELECT pg_temp.expect('helper: no helper tasks', (SELECT count(*) FROM public.legal_helper_tasks), 0);
SELECT pg_temp.expect_error('helper (read only): can''t add a document', $s$
  INSERT INTO public.legal_documents (folder_id, title) VALUES ('fa000000-0000-0000-0000-000000000000', 'x')
$s$, '42501');
WITH u AS (UPDATE public.legal_documents SET title = 'changed' RETURNING 1)
SELECT pg_temp.expect('helper (read only): changes nothing', (SELECT count(*) FROM u), 0);
RESET ROLE;

-- ── A helper for folder A who can edit ───────────────────
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000004');
SET ROLE authenticated;
WITH i AS (
  INSERT INTO public.legal_documents (folder_id, title)
  VALUES ('fa000000-0000-0000-0000-000000000000', 'A: helper added') RETURNING 1)
SELECT pg_temp.expect('helper (edit): adds to folder A', (SELECT count(*) FROM i), 1);
SELECT pg_temp.expect_error('helper (edit): can''t add to folder B', $s$
  INSERT INTO public.legal_documents (folder_id, title) VALUES ('fb000000-0000-0000-0000-000000000000', 'x')
$s$, '42501');
SELECT pg_temp.expect_error('helper (edit): can''t move a document to folder B', $s$
  UPDATE public.legal_documents SET folder_id = 'fb000000-0000-0000-0000-000000000000'
   WHERE id = 'da000000-0000-0000-0000-000000000002'
$s$, '42501');
SELECT pg_temp.expect_error('helper (edit): can''t add a folder', $s$
  INSERT INTO public.legal_folders (name, kind) VALUES ('x', 'project')
$s$, '42501');
RESET ROLE;

-- ── People who see nothing ───────────────────────────────
-- Another super admin (is_admin() true), an ended row, an inactive account.
DO $$
DECLARE
  v_who text;
  v_n bigint;
BEGIN
  FOREACH v_who IN ARRAY ARRAY[
    '00000000-0000-0000-0000-000000000005',
    '00000000-0000-0000-0000-000000000006',
    '00000000-0000-0000-0000-000000000007'
  ] LOOP
    PERFORM pg_temp.as_user(v_who, 'true');
    SET LOCAL ROLE authenticated;
    SELECT (SELECT count(*) FROM public.legal_folders)
         + (SELECT count(*) FROM public.legal_documents)
         + (SELECT count(*) FROM public.legal_files)
         + (SELECT count(*) FROM public.legal_applications)
         + (SELECT count(*) FROM public.legal_application_steps)
         + (SELECT count(*) FROM public.legal_document_types)
         + (SELECT count(*) FROM public.legal_events)
         + (SELECT count(*) FROM public.legal_drafts)
         + (SELECT count(*) FROM public.legal_helper_tasks)
         + (SELECT count(*) FROM public.legal_access WHERE user_id <> v_who::uuid)
      INTO v_n;
    RESET ROLE;
    PERFORM pg_temp.expect('sees nothing: ' || v_who, v_n, 0);
  END LOOP;
END $$;
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000005', 'true');
SET ROLE authenticated;
SELECT pg_temp.expect_error('another super admin: can''t add a document', $s$
  INSERT INTO public.legal_documents (folder_id, title) VALUES ('fa000000-0000-0000-0000-000000000000', 'x')
$s$, '42501');
SELECT pg_temp.expect_error('another super admin: can''t ask the helper', $s$ SELECT public.legal_helper_count_chat() $s$, '42501');
RESET ROLE;

-- ── Anon: no table privileges at all ─────────────────────
SELECT pg_temp.as_user('');
SET ROLE anon;
SELECT pg_temp.expect_error('anon: no documents', $s$ SELECT 1 FROM public.legal_documents $s$, '42501');
SELECT pg_temp.expect_error('anon: no access list', $s$ SELECT 1 FROM public.legal_access $s$, '42501');
SELECT pg_temp.expect_error('anon: no drafts', $s$ SELECT 1 FROM public.legal_drafts $s$, '42501');
SELECT pg_temp.expect_error('anon: no tasks', $s$ SELECT 1 FROM public.legal_helper_tasks $s$, '42501');
SELECT pg_temp.expect_error('anon: can''t call the access helpers', $s$ SELECT public.legal_has_access() $s$, '42501');
RESET ROLE;

-- ── Service role ─────────────────────────────────────────
SELECT pg_temp.as_user('');
SET ROLE service_role;
INSERT INTO public.legal_reminder_sends (send_date, recipients) VALUES (current_date, 1);
SELECT pg_temp.expect_error('service role: a day is claimed once', $s$
  INSERT INTO public.legal_reminder_sends (send_date, recipients) VALUES (current_date, 1)
$s$, '23505');
SELECT pg_temp.expect_error('service role: can''t edit the event log', $s$ UPDATE public.legal_events SET action = 'delete' $s$, '42501');
SELECT pg_temp.expect_error('service role: can''t delete from the event log', $s$ DELETE FROM public.legal_events $s$, '42501');
RESET ROLE;

-- ── Drafts and approval ──────────────────────────────────
INSERT INTO public.legal_drafts (id, folder_id, document_id, title, body, created_by) VALUES
  ('d1000000-0000-0000-0000-000000000001', 'fa000000-0000-0000-0000-000000000000',
   'da000000-0000-0000-0000-000000000001', 'Covering letter', 'Dear Sir', '00000000-0000-0000-0000-000000000008'),
  ('d1000000-0000-0000-0000-000000000002', 'fb000000-0000-0000-0000-000000000000', NULL, 'B letter', 'Hello', NULL);
INSERT INTO public.legal_files (id, folder_id, storage_path, mime_type, size_bytes) VALUES
  ('fe000000-0000-0000-0000-0000000000a2', 'fa000000-0000-0000-0000-000000000000',
   'fa000000-0000-0000-0000-000000000000/fe000000-0000-0000-0000-0000000000a2.pdf', 'application/pdf', 1000);

SELECT pg_temp.expect_error('a draft can''t start out approved', $s$
  INSERT INTO public.legal_drafts (folder_id, title, status, approved_at)
  VALUES ('fa000000-0000-0000-0000-000000000000', 'x', 'approved', now())
$s$, '42501');
SELECT pg_temp.expect_error('a draft can''t point at a final file in another folder', $s$
  UPDATE public.legal_drafts SET final_file_id = 'fe000000-0000-0000-0000-0000000000b1'
   WHERE id = 'd1000000-0000-0000-0000-000000000001'
$s$, '23514');

SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000003');
SET ROLE authenticated;
SELECT pg_temp.expect('helper: only A''s drafts', (SELECT count(*) FROM public.legal_drafts), 1);
SELECT pg_temp.expect_error('helper (read only): can''t add a draft', $s$
  INSERT INTO public.legal_drafts (folder_id, title) VALUES ('fa000000-0000-0000-0000-000000000000', 'x')
$s$, '42501');
RESET ROLE;

SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000002');
SET ROLE authenticated;
SELECT pg_temp.expect_error('reviewer: can''t approve', $s$
  UPDATE public.legal_drafts SET status = 'approved', final_file_id = 'fe000000-0000-0000-0000-0000000000a2'
   WHERE id = 'd1000000-0000-0000-0000-000000000001'
$s$, '42501');
UPDATE public.legal_drafts SET final_file_id = 'fe000000-0000-0000-0000-0000000000a2'
 WHERE id = 'd1000000-0000-0000-0000-000000000001';
SELECT pg_temp.expect('only an approval sets the final file', (SELECT count(*) FROM public.legal_drafts
  WHERE id = 'd1000000-0000-0000-0000-000000000001' AND final_file_id IS NULL), 1);
RESET ROLE;

SELECT pg_temp.as_user('');
SET ROLE service_role;
SELECT pg_temp.expect_error('service role: can''t approve either', $s$
  UPDATE public.legal_drafts SET status = 'approved', final_file_id = 'fe000000-0000-0000-0000-0000000000a2'
   WHERE id = 'd1000000-0000-0000-0000-000000000001'
$s$, '42501');
RESET ROLE;

SELECT pg_temp.as_user('33b75686-f0f5-4922-93ae-3b52250356e5');
SET ROLE authenticated;
SELECT pg_temp.expect_error('owner: an approval needs its final file', $s$
  UPDATE public.legal_drafts SET status = 'approved' WHERE id = 'd1000000-0000-0000-0000-000000000001'
$s$, '23514');
WITH a AS (
  UPDATE public.legal_drafts SET status = 'approved', final_file_id = 'fe000000-0000-0000-0000-0000000000a2'
   WHERE id = 'd1000000-0000-0000-0000-000000000001'
  RETURNING approved_by)
SELECT pg_temp.expect('owner: approves, stamped as the owner', (SELECT count(*) FROM a
  WHERE approved_by = '33b75686-f0f5-4922-93ae-3b52250356e5'), 1);
SELECT pg_temp.expect_error('an approved draft can''t change', $s$
  UPDATE public.legal_drafts SET body = 'changed' WHERE id = 'd1000000-0000-0000-0000-000000000001'
$s$, '42501');
SELECT pg_temp.expect_error('an approved draft can''t be unlinked by hand', $s$
  UPDATE public.legal_drafts SET document_id = NULL WHERE id = 'd1000000-0000-0000-0000-000000000001'
$s$, '42501');
SELECT pg_temp.expect_error('an approved draft can''t be deleted', $s$
  DELETE FROM public.legal_drafts WHERE id = 'd1000000-0000-0000-0000-000000000001'
$s$, '42501');
SELECT pg_temp.expect_error('its final file can''t be deleted', $s$
  DELETE FROM public.legal_files WHERE id = 'fe000000-0000-0000-0000-0000000000a2'
$s$, '23503');
RESET ROLE;

-- Deleting the user who wrote it, or the document it's about, still works.
DELETE FROM public.users WHERE id = '00000000-0000-0000-0000-000000000008';
SELECT pg_temp.expect('deleting the author keeps the approved draft', (SELECT count(*) FROM public.legal_drafts
  WHERE id = 'd1000000-0000-0000-0000-000000000001' AND status = 'approved' AND created_by IS NULL), 1);
DELETE FROM public.legal_application_steps WHERE application_id = 'aa000000-0000-0000-0000-000000000001';
DELETE FROM public.legal_applications WHERE id = 'aa000000-0000-0000-0000-000000000001';
SELECT pg_temp.as_user('33b75686-f0f5-4922-93ae-3b52250356e5');
SET ROLE authenticated;
WITH d AS (DELETE FROM public.legal_documents WHERE id = 'da000000-0000-0000-0000-000000000001' RETURNING 1)
SELECT pg_temp.expect('owner: deletes a document an approved draft is about', (SELECT count(*) FROM d), 1);
RESET ROLE;
SELECT pg_temp.expect('the approved text is untouched', (SELECT count(*) FROM public.legal_drafts
  WHERE id = 'd1000000-0000-0000-0000-000000000001' AND status = 'approved'
    AND document_id IS NULL AND body = 'Dear Sir'
    AND final_file_id = 'fe000000-0000-0000-0000-0000000000a2'), 1);

-- ── Helper background tasks ──────────────────────────────
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000002');
SET ROLE authenticated;
INSERT INTO public.legal_helper_tasks (id, title, request, status, created_by, attempts) VALUES
  ('7a000000-0000-0000-0000-000000000001', 'Reviewer task', 'Do it', 'done',
   '33b75686-f0f5-4922-93ae-3b52250356e5', 9);
RESET ROLE;
SELECT pg_temp.expect('a new task belongs to whoever asked, starts queued', (SELECT count(*) FROM public.legal_helper_tasks
  WHERE id = '7a000000-0000-0000-0000-000000000001' AND created_by = '00000000-0000-0000-0000-000000000002'
    AND status = 'queued' AND attempts = 0), 1);
SELECT pg_temp.expect('the start is logged', (SELECT count(*) FROM public.legal_helper_task_starts
  WHERE user_id = '00000000-0000-0000-0000-000000000002'), 1);

SELECT pg_temp.as_user('33b75686-f0f5-4922-93ae-3b52250356e5');
SET ROLE authenticated;
SELECT pg_temp.expect('owner: reads the reviewer''s task', (SELECT count(*) FROM public.legal_helper_tasks), 1);
WITH u AS (UPDATE public.legal_helper_tasks SET status = 'cancelled' RETURNING 1)
SELECT pg_temp.expect('owner: can''t stop someone else''s task', (SELECT count(*) FROM u), 0);
WITH d AS (DELETE FROM public.legal_helper_tasks RETURNING 1)
SELECT pg_temp.expect('owner: can''t remove someone else''s task', (SELECT count(*) FROM d), 0);
RESET ROLE;

SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000002');
SET ROLE authenticated;
SELECT pg_temp.expect_error('the request can''t change', $s$
  UPDATE public.legal_helper_tasks SET request = 'Something else' WHERE id = '7a000000-0000-0000-0000-000000000001'
$s$, '42501');
SELECT pg_temp.expect_error('the owner of a task can''t change', $s$
  UPDATE public.legal_helper_tasks SET created_by = '33b75686-f0f5-4922-93ae-3b52250356e5'
   WHERE id = '7a000000-0000-0000-0000-000000000001'
$s$, '42501');
SELECT pg_temp.expect_error('the clock can''t be set by hand', $s$
  UPDATE public.legal_helper_tasks SET created_at = now() - interval '2 days' WHERE id = '7a000000-0000-0000-0000-000000000001'
$s$, '42501');
SELECT pg_temp.expect_error('a queued task can''t jump to done', $s$
  UPDATE public.legal_helper_tasks SET status = 'done' WHERE id = '7a000000-0000-0000-0000-000000000001'
$s$, '22023');
UPDATE public.legal_helper_tasks SET status = 'running' WHERE id = '7a000000-0000-0000-0000-000000000001';
SELECT pg_temp.expect('a claim counts an attempt and starts the clock', (SELECT count(*) FROM public.legal_helper_tasks
  WHERE id = '7a000000-0000-0000-0000-000000000001' AND attempts = 1 AND started_at IS NOT NULL), 1);
UPDATE public.legal_helper_tasks SET heartbeat_at = '2000-01-01' WHERE id = '7a000000-0000-0000-0000-000000000001';
SELECT pg_temp.expect('a heartbeat can''t be backdated', (SELECT count(*) FROM public.legal_helper_tasks
  WHERE id = '7a000000-0000-0000-0000-000000000001' AND heartbeat_at > now() - interval '1 minute'), 1);
SELECT pg_temp.expect_error('a working task can''t be queued again', $s$
  UPDATE public.legal_helper_tasks SET status = 'queued' WHERE id = '7a000000-0000-0000-0000-000000000001'
$s$, '22023');
WITH d AS (DELETE FROM public.legal_helper_tasks WHERE id = '7a000000-0000-0000-0000-000000000001' RETURNING 1)
SELECT pg_temp.expect('a working task can''t be removed', (SELECT count(*) FROM d), 0);

-- Two working at once is the most.
INSERT INTO public.legal_helper_tasks (id, title, request) VALUES
  ('7a000000-0000-0000-0000-000000000002', 'Second', 'Do it');
SELECT pg_temp.expect_error('a third task while two are working is refused', $s$
  INSERT INTO public.legal_helper_tasks (title, request) VALUES ('Third', 'Do it')
$s$, '53400');
UPDATE public.legal_helper_tasks SET status = 'cancelled' WHERE id = '7a000000-0000-0000-0000-000000000002';
SELECT pg_temp.expect_error('a stopped task can''t be claimed', $s$
  UPDATE public.legal_helper_tasks SET status = 'running' WHERE id = '7a000000-0000-0000-0000-000000000002'
$s$, '22023');
WITH u AS (
  UPDATE public.legal_helper_tasks SET progress = 'late heartbeat', heartbeat_at = now()
   WHERE id = '7a000000-0000-0000-0000-000000000002' RETURNING status, progress)
SELECT pg_temp.expect('a late write to a stopped task changes nothing and says it stopped',
  (SELECT count(*) FROM u WHERE status = 'cancelled' AND progress IS NULL), 1);
RESET ROLE;

-- Task 1 stops beating: it no longer holds a slot and can run again.
SET session_replication_role = replica;
UPDATE public.legal_helper_tasks SET heartbeat_at = now() - interval '10 minutes'
 WHERE id = '7a000000-0000-0000-0000-000000000001';
SET session_replication_role = origin;
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000000002');
SET ROLE authenticated;
UPDATE public.legal_helper_tasks SET status = 'queued' WHERE id = '7a000000-0000-0000-0000-000000000001';
RESET ROLE;
SELECT pg_temp.expect('a stopped task runs again, counted as a start', (SELECT count(*) FROM public.legal_helper_task_starts
  WHERE user_id = '00000000-0000-0000-0000-000000000002'), 3);
SET ROLE authenticated;
UPDATE public.legal_helper_tasks SET status = 'running' WHERE id = '7a000000-0000-0000-0000-000000000001';
UPDATE public.legal_helper_tasks SET status = 'done' WHERE id = '7a000000-0000-0000-0000-000000000001';
SELECT pg_temp.expect_error('a done task is final', $s$
  UPDATE public.legal_helper_tasks SET status = 'queued' WHERE id = '7a000000-0000-0000-0000-000000000001'
$s$, '22023');
SELECT pg_temp.expect_error('the start log is out of reach', $s$ SELECT 1 FROM public.legal_helper_task_starts $s$, '42501');
SELECT pg_temp.expect_error('the chat count is out of reach', $s$ SELECT 1 FROM public.legal_helper_usage $s$, '42501');

-- Fifteen starts a day, and removing tasks doesn't reset it.
DO $$
DECLARE
  i integer;
  v_id uuid;
BEGIN
  FOR i IN 1..12 LOOP
    INSERT INTO public.legal_helper_tasks (title, request) VALUES ('Filler ' || i, 'Do it') RETURNING id INTO v_id;
    UPDATE public.legal_helper_tasks SET status = 'cancelled' WHERE id = v_id;
  END LOOP;
END $$;
DELETE FROM public.legal_helper_tasks WHERE title LIKE 'Filler %';
SELECT pg_temp.expect('finished tasks can be removed by whoever started them',
  (SELECT count(*) FROM public.legal_helper_tasks WHERE title LIKE 'Filler %'), 0);
SELECT pg_temp.expect_error('the sixteenth start in a day is refused', $s$
  INSERT INTO public.legal_helper_tasks (title, request) VALUES ('One more', 'Do it')
$s$, '53400');
SELECT pg_temp.expect_error('so is running an old one again', $s$
  UPDATE public.legal_helper_tasks SET status = 'queued' WHERE id = '7a000000-0000-0000-0000-000000000002'
$s$, '53400');
RESET ROLE;

-- The owner has her own allowance.
SELECT pg_temp.as_user('33b75686-f0f5-4922-93ae-3b52250356e5');
SET ROLE authenticated;
WITH i AS (INSERT INTO public.legal_helper_tasks (title, request) VALUES ('Owner task', 'Do it') RETURNING created_by)
SELECT pg_temp.expect('owner: starts her own task', (SELECT count(*) FROM i
  WHERE created_by = '33b75686-f0f5-4922-93ae-3b52250356e5'), 1);

-- ── The chat cap ─────────────────────────────────────────
SELECT pg_temp.expect('owner: first question counted', public.legal_helper_count_chat(), 1);
DO $$ BEGIN FOR i IN 2..60 LOOP PERFORM public.legal_helper_count_chat(); END LOOP; END $$;
SELECT pg_temp.expect_error('the 61st question in a day is refused', $s$ SELECT public.legal_helper_count_chat() $s$, '53400');
RESET ROLE;
SELECT pg_temp.expect('a refused question isn''t counted', (SELECT chats FROM public.legal_helper_usage
  WHERE user_id = '33b75686-f0f5-4922-93ae-3b52250356e5'), 60);
SELECT pg_temp.expect('the count holds no words', (SELECT count(*) FROM information_schema.columns
  WHERE table_name = 'legal_helper_usage'), 3);

DO $$
BEGIN
  RAISE NOTICE 'legal_documents: all % checks passed', (SELECT count(*) FROM pg_temp.checks);
END $$;
