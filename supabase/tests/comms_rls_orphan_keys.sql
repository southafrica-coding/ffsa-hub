-- Disposable check for migration 503 (comms RLS orphan permission keys, and
-- public reads for the email image buckets). Not a migration. Synthetic data.
--
-- Stand-ins: the permission helpers read a session setting (test.perms, a
-- comma list) instead of the real permissions tables, and storage.objects is a
-- plain table. What is tested is the policy SHAPE: dead keys gone, the live
-- keys honoured, migration 314's event-scoped branch of email_messages kept,
-- storage writes still closed, and re-applying the file is harmless.
--
--   dropdb --if-exists comms_rls_keys && createdb comms_rls_keys
--   psql -v ON_ERROR_STOP=1 -d comms_rls_keys -f supabase/tests/comms_rls_orphan_keys.sql
--
-- Run from the repo root. Do not point this at a shared or remote database.

\set ON_ERROR_STOP 1

DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE service_role NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- Permission helpers: test.perms = 'admin,role:events_admin,campaigns.read,...'
CREATE FUNCTION public.has_permission(p text) RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT p = ANY (string_to_array(coalesce(current_setting('test.perms', true), ''), ',')) $$;
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT public.has_permission('admin') $$;
CREATE FUNCTION public.has_role(r text) RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT public.has_permission('role:' || r) $$;
CREATE FUNCTION public.has_event_permission(p text, e uuid) RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT public.has_permission('global:' || p) $$;
CREATE FUNCTION public.permitted_event_ids(p text) RETURNS SETOF uuid LANGUAGE sql STABLE AS
  $$ SELECT x::uuid FROM unnest(string_to_array(coalesce(current_setting('test.events', true), ''), ',')) x WHERE x <> '' $$;
CREATE FUNCTION public.event_id_of_order(o uuid) RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT NULL::uuid $$;

CREATE TABLE public.email_messages (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), event_id uuid, order_id uuid, to_email text);
CREATE TABLE public.consent_events (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), contact_id uuid, kind text, source text);
CREATE TABLE public.sending_domains (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), domain text);
ALTER TABLE public.email_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consent_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sending_domains ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON public.email_messages, public.consent_events, public.sending_domains TO authenticated;

CREATE SCHEMA storage;
CREATE TABLE storage.objects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text NOT NULL, name text NOT NULL);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA storage TO anon, authenticated;
GRANT SELECT ON storage.objects TO anon, authenticated;

-- The policies as they stand before 503 (314 for email_messages, 187/188 for the rest).
CREATE POLICY "Staff can read email messages" ON public.email_messages FOR SELECT
  USING ((SELECT public.is_admin() OR public.has_role('events_admin') OR public.has_role('finance_admin') OR public.has_event_permission('events.view', NULL) OR public.has_permission('communications.view') OR public.has_permission('contacts.view')) OR event_id IN (SELECT public.permitted_event_ids('events.view')) OR (event_id IS NULL AND public.event_id_of_order(order_id) IN (SELECT public.permitted_event_ids('events.view'))));
CREATE POLICY "Staff can read consent events" ON public.consent_events FOR SELECT
  USING (public.is_admin() OR public.has_permission('contacts.view') OR public.has_permission('contacts.edit') OR public.has_permission('communications.view'));
CREATE POLICY "Staff can write consent events" ON public.consent_events FOR INSERT
  WITH CHECK (public.is_admin() OR public.has_permission('contacts.edit') OR public.has_permission('communications.send'));
CREATE POLICY "Comms staff can read sending domains" ON public.sending_domains FOR SELECT
  USING (public.is_admin() OR public.has_permission('communications.view') OR public.has_permission('communications.send'));

INSERT INTO public.email_messages (id, event_id, to_email) VALUES
  ('eeeeeeee-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'one@example.test'),
  ('eeeeeeee-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000002', 'two@example.test'),
  ('eeeeeeee-0000-0000-0000-000000000003', NULL, 'none@example.test');
INSERT INTO public.consent_events (contact_id, kind, source) VALUES ('cccccccc-0000-0000-0000-000000000001', 'opted_in', 'web_form');
INSERT INTO public.sending_domains (domain) VALUES ('example.test');
INSERT INTO storage.objects (bucket_id, name) VALUES ('brand-assets', 'logo.png'), ('campaign-images', 'img.png'), ('private-thing', 'x.pdf');

\ir ../migrations/503_communications_rls_orphan_keys.sql
\ir ../migrations/503_communications_rls_orphan_keys.sql

-- No policy mentions the dead keys any more; no duplicate policies after two runs.
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM pg_policies
   WHERE schemaname = 'public' AND tablename IN ('email_messages', 'consent_events', 'sending_domains')
     AND (coalesce(qual, '') || coalesce(with_check, '')) ~ 'communications\.(view|send)''';
  IF n <> 0 THEN RAISE EXCEPTION '% policies still use communications.view / communications.send', n; END IF;
  SELECT count(*) INTO n FROM pg_policies WHERE schemaname = 'public' AND tablename IN ('email_messages', 'consent_events', 'sending_domains');
  IF n <> 4 THEN RAISE EXCEPTION 'expected 4 public policies, found %', n; END IF;
  SELECT count(*) INTO n FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects';
  IF n <> 2 THEN RAISE EXCEPTION 'expected 2 storage policies, found %', n; END IF;
  -- The event-scoped branches from 314 survive.
  SELECT count(*) INTO n FROM pg_policies
   WHERE tablename = 'email_messages' AND qual LIKE '%permitted_event_ids%' AND qual LIKE '%event_id_of_order%';
  IF n <> 1 THEN RAISE EXCEPTION 'email_messages policy lost its event-scoped branches'; END IF;
END $$;

-- Behaviour as authenticated users with different grants.
GRANT SELECT ON public.email_messages TO authenticated;
SET ROLE authenticated;

-- campaigns.read now opens the ledger, consent log and sending domains for reading.
SET test.perms = 'campaigns.read';
DO $$ BEGIN
  IF (SELECT count(*) FROM public.email_messages) <> 3 THEN RAISE EXCEPTION 'campaigns.read cannot read email_messages'; END IF;
  IF (SELECT count(*) FROM public.consent_events) <> 1 THEN RAISE EXCEPTION 'campaigns.read cannot read consent_events'; END IF;
  IF (SELECT count(*) FROM public.sending_domains) <> 1 THEN RAISE EXCEPTION 'campaigns.read cannot read sending_domains'; END IF;
END $$;

-- Each seeded send key can write consent events and read sending domains.
DO $$
DECLARE k text;
BEGIN
  FOREACH k IN ARRAY ARRAY['communications.send_emails', 'communications.send_announcements', 'campaigns.send'] LOOP
    PERFORM set_config('test.perms', k, false);
    IF (SELECT count(*) FROM public.sending_domains) <> 1 THEN RAISE EXCEPTION '% cannot read sending_domains', k; END IF;
    INSERT INTO public.consent_events (contact_id, kind, source) VALUES ('cccccccc-0000-0000-0000-000000000002', 'opted_in', 'web_form');
    IF (SELECT count(*) FROM public.consent_events) <> 0 THEN RAISE EXCEPTION '% must not read consent_events', k; END IF;
  END LOOP;
END $$;

-- The dead keys grant nothing.
SET test.perms = 'communications.view,communications.send';
DO $$ BEGIN
  IF (SELECT count(*) FROM public.email_messages) <> 0 THEN RAISE EXCEPTION 'communications.view still reads email_messages'; END IF;
  IF (SELECT count(*) FROM public.sending_domains) <> 0 THEN RAISE EXCEPTION 'communications.view/send still read sending_domains'; END IF;
  BEGIN
    INSERT INTO public.consent_events (contact_id, kind, source) VALUES ('cccccccc-0000-0000-0000-000000000003', 'opted_in', 'web_form');
    RAISE EXCEPTION 'communications.send still writes consent_events';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

-- Event-scoped staff (no global key) still see only their event's messages.
SET test.perms = '';
SET test.events = 'aaaaaaaa-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF (SELECT count(*) FROM public.email_messages) <> 1 THEN RAISE EXCEPTION 'event-scoped staff should see exactly their event''s message'; END IF;
END $$;
RESET test.events;

-- Admin and no-permission baselines.
SET test.perms = 'admin';
DO $$ BEGIN IF (SELECT count(*) FROM public.email_messages) <> 3 THEN RAISE EXCEPTION 'admin lost email_messages'; END IF; END $$;
SET test.perms = '';
DO $$ BEGIN IF (SELECT count(*) FROM public.email_messages) <> 0 THEN RAISE EXCEPTION 'no-permission user reads email_messages'; END IF; END $$;
RESET ROLE;

-- Storage: anon/authenticated read ONLY the two public email buckets; no writes.
GRANT INSERT, UPDATE, DELETE ON storage.objects TO anon, authenticated;
SET ROLE anon;
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM storage.objects;
  IF n <> 2 THEN RAISE EXCEPTION 'anon sees % storage objects, expected 2 (brand-assets, campaign-images)', n; END IF;
  IF EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'private-thing') THEN RAISE EXCEPTION 'anon sees a private bucket'; END IF;
  BEGIN
    INSERT INTO storage.objects (bucket_id, name) VALUES ('brand-assets', 'evil.png');
    RAISE EXCEPTION 'anon could insert into storage.objects';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  UPDATE storage.objects SET name = 'x' WHERE bucket_id = 'brand-assets';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'anon could update storage.objects'; END IF;
  DELETE FROM storage.objects WHERE bucket_id = 'brand-assets';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'anon could delete from storage.objects'; END IF;
END $$;
RESET ROLE;

\echo 'comms_rls_orphan_keys: all checks passed'
