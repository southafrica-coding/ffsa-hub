-- Disposable check for migration 505 (comms segments, campaign lists and
-- segments, audience v2 with exclusion reasons, contact engagement).
-- Not a migration. Synthetic data only.
--
-- Stand-ins: auth.uid() and the permission helpers read session settings
-- (test.uid, test.perms) instead of real auth and permission tables. Tables
-- carry only the columns 505 reads.
--
--   dropdb --if-exists comms_segments && createdb comms_segments
--   psql -v ON_ERROR_STOP=1 -d comms_segments -f supabase/tests/comms_segments.sql
--
-- Run from the repo root (\ir is relative to this file). Do not point this at a
-- shared or remote database.

\set ON_ERROR_STOP 1

DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE service_role NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

CREATE SCHEMA IF NOT EXISTS auth;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
GRANT EXECUTE ON FUNCTION auth.uid() TO PUBLIC;

CREATE FUNCTION public.has_permission(p text) RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT p = ANY (string_to_array(coalesce(current_setting('test.perms', true), ''), ',')) $$;
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT public.has_permission('admin') $$;
CREATE FUNCTION public.has_role(r text) RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT public.has_permission('role:' || r) $$;
CREATE FUNCTION public.set_updated_at() RETURNS trigger LANGUAGE plpgsql AS
  $$ BEGIN NEW.updated_at := now(); RETURN NEW; END $$;

-- ── Stand-in tables ──
CREATE TABLE public.users (id uuid PRIMARY KEY);
INSERT INTO public.users VALUES ('00000000-0000-0000-0000-0000000000aa');
CREATE TABLE public.contacts (
  id uuid PRIMARY KEY, first_name text NOT NULL, last_name text NOT NULL DEFAULT '',
  email text, email_normalized text, country text,
  marketing_status text NOT NULL DEFAULT 'subscribed',
  consent_basis text
);
CREATE TABLE public.labels (id uuid PRIMARY KEY, name text NOT NULL);
CREATE TABLE public.contact_labels (contact_id uuid NOT NULL, label_id uuid NOT NULL, PRIMARY KEY (contact_id, label_id));
CREATE TABLE public.contact_lists (id uuid PRIMARY KEY, name text NOT NULL);
CREATE TABLE public.contact_list_members (list_id uuid NOT NULL, contact_id uuid NOT NULL, PRIMARY KEY (list_id, contact_id));
CREATE TABLE public.campaigns (id uuid PRIMARY KEY, name text NOT NULL);
CREATE TABLE public.campaign_labels (campaign_id uuid NOT NULL, label_id uuid NOT NULL, PRIMARY KEY (campaign_id, label_id));
CREATE TABLE public.campaign_contacts (campaign_id uuid NOT NULL, contact_id uuid NOT NULL, PRIMARY KEY (campaign_id, contact_id));
CREATE TABLE public.unsubscribes (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), contact_id uuid NOT NULL, label_id uuid);
CREATE TABLE public.email_suppressions (email_normalized text PRIMARY KEY, reason text NOT NULL);
CREATE TABLE public.email_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), contact_id uuid, channel text NOT NULL DEFAULT 'email',
  category text, sent_at timestamptz, delivered_at timestamptz, opened_at timestamptz,
  first_clicked_at timestamptz, bounced_at timestamptz
);
CREATE TABLE public.attendance_records (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), contact_id uuid NOT NULL, event_id uuid NOT NULL);
CREATE TABLE public.orders (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), buyer_contact_id uuid);
CREATE TABLE public.tickets (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL, event_id uuid NOT NULL, checked_in_at timestamptz);
CREATE TABLE public.event_registrations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), contact_id uuid NOT NULL, event_id uuid NOT NULL, status text NOT NULL);
CREATE TABLE public.application_responses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), program_id uuid NOT NULL, status text NOT NULL,
  applicant_email text, removed_at timestamptz
);

-- v1 exactly as production has it (unchanged by 505).
CREATE VIEW public.v_campaign_audience WITH (security_invoker = true) AS
SELECT DISTINCT campaign_id, contact_id, email, email_normalized, first_name, last_name
FROM (
  SELECT ccl.campaign_id, c.id AS contact_id, c.email, c.email_normalized, c.first_name, c.last_name
    FROM public.campaign_labels ccl
    JOIN public.contact_labels cl ON cl.label_id = ccl.label_id
    JOIN public.contacts c ON c.id = cl.contact_id
   WHERE NOT EXISTS (SELECT 1 FROM public.unsubscribes u WHERE u.contact_id = c.id AND u.label_id = ccl.label_id)
  UNION
  SELECT cc.campaign_id, c.id, c.email, c.email_normalized, c.first_name, c.last_name
    FROM public.campaign_contacts cc JOIN public.contacts c ON c.id = cc.contact_id
) a
WHERE email IS NOT NULL AND email_normalized IS NOT NULL
  AND EXISTS (SELECT 1 FROM public.contacts c WHERE c.id = a.contact_id AND c.marketing_status = 'subscribed')
  AND NOT EXISTS (SELECT 1 FROM public.unsubscribes u WHERE u.contact_id = a.contact_id AND u.label_id IS NULL)
  AND NOT EXISTS (SELECT 1 FROM public.email_suppressions s WHERE s.email_normalized = a.email_normalized);

-- RLS stand-ins: contacts and labels-on-contacts readable by contacts.view
-- or comms; everything else readable by any signed-in user.
ALTER TABLE public.contacts ENABLE ROW LEVEL SECURITY;
CREATE POLICY t_contacts ON public.contacts FOR SELECT TO authenticated
  USING (public.has_permission('contacts.view') OR public.is_admin());
ALTER TABLE public.contact_labels ENABLE ROW LEVEL SECURITY;
CREATE POLICY t_contact_labels ON public.contact_labels FOR SELECT TO authenticated
  USING (public.has_permission('contacts.view') OR public.is_admin());
GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.campaigns TO authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;

-- ── Synthetic data ──
-- Labels: an event label with an apostrophe, one with quotes and a backslash.
INSERT INTO public.labels VALUES
  ('1a000000-0000-0000-0000-000000000001', 'Send Night Durban 2025 Attendee''s'),
  ('1a000000-0000-0000-0000-000000000002', 'Say "hi" O''Neil \ -- ; DROP TABLE contacts'),
  ('1a000000-0000-0000-0000-000000000003', 'Newsletter');
INSERT INTO public.contact_lists VALUES ('11570000-0000-0000-0000-000000000001', 'Synthetic list');

-- Contacts c01..c14 (cc..0NN). Each line says what it is for.
INSERT INTO public.contacts (id, first_name, last_name, email, email_normalized, country, marketing_status, consent_basis) VALUES
  ('cc000000-0000-0000-0000-000000000001', 'Ann',  'Able',   'a@example.test', 'a@example.test', 'South Africa',   'subscribed', 'consent'),            -- apostrophe label, SA, opened
  ('cc000000-0000-0000-0000-000000000002', 'Ben',  'Baker',  'b@example.test', 'b@example.test', ' south africa ', 'subscribed', 'existing_relationship'), -- apostrophe label, list
  ('cc000000-0000-0000-0000-000000000003', 'Cat',  'Cole',   'c@example.test', 'c@example.test', 'Norway',         'subscribed', NULL),                 -- quotes label, clicked
  ('cc000000-0000-0000-0000-000000000004', 'Dan',  'Dunn',   NULL,             NULL,             'Norway',         'subscribed', 'consent'),            -- no email
  ('cc000000-0000-0000-0000-000000000005', 'Eve',  'Ennis',  'e@example.test', 'e@example.test', NULL,             'subscribed', 'consent'),            -- hard bounce suppression
  ('cc000000-0000-0000-0000-000000000006', 'Fay',  'Fox',    'f@example.test', 'f@example.test', NULL,             'subscribed', 'consent'),            -- complaint suppression
  ('cc000000-0000-0000-0000-000000000007', 'Gus',  'Gray',   'g@example.test', 'g@example.test', NULL,             'subscribed', 'consent'),            -- manual suppression
  ('cc000000-0000-0000-0000-000000000008', 'Hal',  'Hart',   'h@example.test', 'h@example.test', NULL,             'subscribed', 'consent'),            -- global unsubscribe
  ('cc000000-0000-0000-0000-000000000009', 'Ivy',  'Irwin',  'i@example.test', 'i@example.test', NULL,             'pending',    'consent'),            -- not subscribed
  ('cc000000-0000-0000-0000-000000000010', 'Jo',   'Jones',  'j@example.test', 'j@example.test', NULL,             'subscribed', 'consent'),            -- muted the campaign label only
  ('cc000000-0000-0000-0000-000000000011', 'Kim',  'King',   'k@example.test', 'k@example.test', NULL,             'subscribed', 'consent'),            -- muted label but hand-picked
  ('cc000000-0000-0000-0000-000000000012', 'Lee',  'Lowe',   'l@example.test', 'l@example.test', NULL,             'subscribed', NULL),                 -- no consent basis
  ('cc000000-0000-0000-0000-000000000013', 'Max',  'Moss',   'm@example.test', 'm@example.test', NULL,             'subscribed', 'legacy_unverified'),  -- legacy
  ('cc000000-0000-0000-0000-000000000014', 'Ned',  'Nash',   'n@example.test', 'n@example.test', 'Brazil',         'subscribed', 'consent');            -- attended / applied

INSERT INTO public.contact_labels (contact_id, label_id) VALUES
  ('cc000000-0000-0000-0000-000000000001', '1a000000-0000-0000-0000-000000000001'),
  ('cc000000-0000-0000-0000-000000000002', '1a000000-0000-0000-0000-000000000001'),
  ('cc000000-0000-0000-0000-000000000003', '1a000000-0000-0000-0000-000000000002');
-- Newsletter: everyone except c14
INSERT INTO public.contact_labels (contact_id, label_id)
SELECT id, '1a000000-0000-0000-0000-000000000003' FROM public.contacts WHERE id <> 'cc000000-0000-0000-0000-000000000014';
INSERT INTO public.contact_list_members VALUES
  ('11570000-0000-0000-0000-000000000001', 'cc000000-0000-0000-0000-000000000002'),
  ('11570000-0000-0000-0000-000000000001', 'cc000000-0000-0000-0000-000000000014');
INSERT INTO public.email_suppressions VALUES
  ('e@example.test', 'hard_bounce'), ('f@example.test', 'complaint'), ('g@example.test', 'manual');
INSERT INTO public.unsubscribes (contact_id, label_id) VALUES
  ('cc000000-0000-0000-0000-000000000008', NULL),
  ('cc000000-0000-0000-0000-000000000010', '1a000000-0000-0000-0000-000000000003'),
  ('cc000000-0000-0000-0000-000000000011', '1a000000-0000-0000-0000-000000000003');
INSERT INTO public.email_messages (contact_id, channel, category, sent_at, opened_at, first_clicked_at) VALUES
  ('cc000000-0000-0000-0000-000000000001', 'email', 'campaign', now() - interval '5 days',  now() - interval '4 days',  NULL),
  ('cc000000-0000-0000-0000-000000000003', 'email', 'campaign', now() - interval '10 days', now() - interval '9 days',  now() - interval '9 days'),
  ('cc000000-0000-0000-0000-000000000002', 'email', 'campaign', now() - interval '200 days', now() - interval '199 days', NULL),
  ('cc000000-0000-0000-0000-000000000014', 'whatsapp', NULL,    now() - interval '1 day',   now() - interval '1 day',   NULL);  -- not email: ignored
-- Event e1: c14 has an attendance record; c02 bought a checked-in ticket;
-- c03 only registered.
INSERT INTO public.attendance_records (contact_id, event_id) VALUES
  ('cc000000-0000-0000-0000-000000000014', 'e1000000-0000-0000-0000-000000000001');
INSERT INTO public.orders (id, buyer_contact_id) VALUES
  ('0d000000-0000-0000-0000-000000000001', 'cc000000-0000-0000-0000-000000000002'),
  ('0d000000-0000-0000-0000-000000000002', 'cc000000-0000-0000-0000-000000000001');
INSERT INTO public.tickets (order_id, event_id, checked_in_at) VALUES
  ('0d000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000001', now()),
  ('0d000000-0000-0000-0000-000000000002', 'e1000000-0000-0000-0000-000000000001', NULL);  -- never checked in
INSERT INTO public.event_registrations (contact_id, event_id, status) VALUES
  ('cc000000-0000-0000-0000-000000000003', 'e1000000-0000-0000-0000-000000000001', 'confirmed');
-- School: c14 applied to program p1 (email differs in case and spacing), c13 to p2, a removed one for c12.
INSERT INTO public.application_responses (program_id, status, applicant_email, removed_at) VALUES
  ('9a000000-0000-0000-0000-000000000001', 'accepted',  ' N@Example.TEST ', NULL),
  ('9a000000-0000-0000-0000-000000000002', 'submitted', 'm@example.test',   NULL),
  ('9a000000-0000-0000-0000-000000000001', 'accepted',  'l@example.test',   now());

-- ── Apply 505 twice ──
\ir ../migrations/505_comms_segments.sql
\ir ../migrations/505_comms_segments.sql

-- Helper: a sorted list of short names (c01..) for a uuid[] so failures read well.
CREATE FUNCTION pg_temp.names(ids uuid[]) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg('c' || right(x::text, 2), ',' ORDER BY x), '') FROM unnest(ids) x
$$;
CREATE FUNCTION pg_temp.eval(r text) RETURNS text LANGUAGE sql AS $$
  SELECT pg_temp.names(public.segment_rule_contacts(r::jsonb))
$$;

-- ── 1. Rule validation ──
DO $$
DECLARE v text;
BEGIN
  FOREACH v IN ARRAY ARRAY[
    '{"type":"has_label","label_id":"1a000000-0000-0000-0000-000000000001"}',
    '{"type":"in_list","list_id":"11570000-0000-0000-0000-000000000001"}',
    '{"type":"attended_event","event_id":"e1000000-0000-0000-0000-000000000001"}',
    '{"type":"attended_event","event_id":"e1000000-0000-0000-0000-000000000001","include_registered":true}',
    '{"type":"applied_to_school"}',
    '{"type":"applied_to_school","program_id":null,"statuses":["accepted"]}',
    '{"type":"applied_to_school","program_id":"9a000000-0000-0000-0000-000000000001"}',
    '{"type":"in_country","countries":["South Africa","Norway"]}',
    '{"type":"opened_within","days":30}',
    '{"type":"clicked_within","days":3650}',
    '{"type":"consent_basis","values":["consent","unknown"]}',
    '{"op":"and","rules":[{"type":"opened_within","days":30},{"op":"not","rule":{"type":"in_list","list_id":"11570000-0000-0000-0000-000000000001"}}]}',
    '{"op":"or","rules":[{"op":"or","rules":[{"op":"or","rules":[{"op":"or","rules":[{"op":"or","rules":[{"type":"opened_within","days":1}]}]}]}]}]}'
  ] LOOP
    IF NOT public.segment_rule_is_valid(v::jsonb) THEN RAISE EXCEPTION 'valid rule rejected: %', v; END IF;
  END LOOP;

  FOREACH v IN ARRAY ARRAY[
    '[]', '"x"', '{}',
    '{"type":"nope"}',
    '{"type":"has_label"}',
    '{"type":"has_label","label_id":"Send Night Durban 2025 Attendee''s"}',
    '{"type":"has_label","label_id":"1a000000-0000-0000-0000-000000000001","name":"x"}',
    '{"type":"has_label","label_id":"1a000000-0000-0000-0000-000000000001''; DROP TABLE contacts; --"}',
    '{"type":"in_country","countries":[]}',
    '{"type":"in_country","countries":["  "]}',
    '{"type":"in_country","countries":[1]}',
    '{"type":"opened_within","days":0}',
    '{"type":"opened_within","days":1.5}',
    '{"type":"opened_within","days":"30"}',
    '{"type":"opened_within","days":3651}',
    '{"type":"consent_basis","values":["opt_in"]}',
    '{"type":"consent_basis","values":[]}',
    '{"type":"attended_event","event_id":"e1000000-0000-0000-0000-000000000001","include_registered":"yes"}',
    '{"type":"applied_to_school","program_id":"p1"}',
    '{"op":"and","rules":[]}',
    '{"op":"and","rule":{"type":"opened_within","days":1}}',
    '{"op":"xor","rules":[{"type":"opened_within","days":1}]}',
    '{"op":"not","rule":{"type":"opened_within","days":1},"extra":1}',
    '{"op":"or","rules":[{"op":"or","rules":[{"op":"or","rules":[{"op":"or","rules":[{"op":"or","rules":[{"op":"or","rules":[{"type":"opened_within","days":1}]}]}]}]}]}]}'
  ] LOOP
    IF public.segment_rule_is_valid(v::jsonb) THEN RAISE EXCEPTION 'invalid rule accepted: %', v; END IF;
  END LOOP;

  -- The CHECK constraint and the evaluator both refuse an invalid rule.
  BEGIN
    INSERT INTO public.segments (name, rule) VALUES ('bad', '{"type":"nope"}');
    RAISE EXCEPTION 'segments accepted an invalid rule';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    PERFORM public.segment_rule_contacts('{"type":"nope"}');
    RAISE EXCEPTION 'evaluator accepted an invalid rule';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;

-- ── 2. Each rule type ──
DO $$
DECLARE got text;
BEGIN
  got := pg_temp.eval('{"type":"has_label","label_id":"1a000000-0000-0000-0000-000000000001"}');
  IF got <> 'c01,c02' THEN RAISE EXCEPTION 'has_label (apostrophe label) got %', got; END IF;
  got := pg_temp.eval('{"type":"has_label","label_id":"1a000000-0000-0000-0000-000000000002"}');
  IF got <> 'c03' THEN RAISE EXCEPTION 'has_label (quotes label) got %', got; END IF;
  got := pg_temp.eval('{"type":"in_list","list_id":"11570000-0000-0000-0000-000000000001"}');
  IF got <> 'c02,c14' THEN RAISE EXCEPTION 'in_list got %', got; END IF;
  got := pg_temp.eval('{"type":"attended_event","event_id":"e1000000-0000-0000-0000-000000000001"}');
  IF got <> 'c02,c14' THEN RAISE EXCEPTION 'attended_event got % (attendance + checked-in ticket only)', got; END IF;
  got := pg_temp.eval('{"type":"attended_event","event_id":"e1000000-0000-0000-0000-000000000001","include_registered":true}');
  IF got <> 'c02,c03,c14' THEN RAISE EXCEPTION 'attended_event + registered got %', got; END IF;
  got := pg_temp.eval('{"type":"applied_to_school"}');
  IF got <> 'c13,c14' THEN RAISE EXCEPTION 'applied_to_school got % (removed application must not count)', got; END IF;
  got := pg_temp.eval('{"type":"applied_to_school","program_id":"9a000000-0000-0000-0000-000000000001","statuses":["accepted"]}');
  IF got <> 'c14' THEN RAISE EXCEPTION 'applied_to_school program+status got %', got; END IF;
  got := pg_temp.eval('{"type":"in_country","countries":["SOUTH AFRICA "]}');
  IF got <> 'c01,c02' THEN RAISE EXCEPTION 'in_country got %', got; END IF;
  got := pg_temp.eval('{"type":"opened_within","days":30}');
  IF got <> 'c01,c03' THEN RAISE EXCEPTION 'opened_within 30 got %', got; END IF;
  got := pg_temp.eval('{"type":"opened_within","days":365}');
  IF got <> 'c01,c02,c03' THEN RAISE EXCEPTION 'opened_within 365 got %', got; END IF;
  got := pg_temp.eval('{"type":"clicked_within","days":30}');
  IF got <> 'c03' THEN RAISE EXCEPTION 'clicked_within got %', got; END IF;
  got := pg_temp.eval('{"type":"consent_basis","values":["existing_relationship","legacy_unverified"]}');
  IF got <> 'c02,c13' THEN RAISE EXCEPTION 'consent_basis got %', got; END IF;
  got := pg_temp.eval('{"type":"consent_basis","values":["unknown"]}');
  IF got <> 'c03,c12' THEN RAISE EXCEPTION 'consent_basis unknown got %', got; END IF;
END $$;

-- ── 3. AND / OR / NOT ──
DO $$
DECLARE got text;
BEGIN
  got := pg_temp.eval('{"op":"and","rules":[{"type":"has_label","label_id":"1a000000-0000-0000-0000-000000000001"},{"type":"opened_within","days":30}]}');
  IF got <> 'c01' THEN RAISE EXCEPTION 'AND got %', got; END IF;
  got := pg_temp.eval('{"op":"or","rules":[{"type":"has_label","label_id":"1a000000-0000-0000-0000-000000000002"},{"type":"in_list","list_id":"11570000-0000-0000-0000-000000000001"},{"type":"in_list","list_id":"11570000-0000-0000-0000-000000000001"}]}');
  IF got <> 'c02,c03,c14' THEN RAISE EXCEPTION 'OR got % (must be distinct)', got; END IF;
  got := pg_temp.eval('{"op":"and","rules":[{"type":"has_label","label_id":"1a000000-0000-0000-0000-000000000001"},{"op":"not","rule":{"type":"in_list","list_id":"11570000-0000-0000-0000-000000000001"}}]}');
  IF got <> 'c01' THEN RAISE EXCEPTION 'label AND NOT in list got %', got; END IF;
  got := pg_temp.eval('{"op":"not","rule":{"type":"has_label","label_id":"1a000000-0000-0000-0000-000000000003"}}');
  IF got <> 'c14' THEN RAISE EXCEPTION 'NOT got %', got; END IF;
  got := pg_temp.eval('{"op":"or","rules":[{"op":"and","rules":[{"type":"in_country","countries":["Norway"]},{"type":"clicked_within","days":30}]},{"type":"applied_to_school","statuses":["submitted"]}]}');
  IF got <> 'c03,c13' THEN RAISE EXCEPTION 'nested got %', got; END IF;
END $$;

-- Saved segment + preview.
INSERT INTO public.segments (id, name, rule) VALUES
  ('5e000000-0000-0000-0000-000000000001', 'Durban attendees who are not on the list',
   '{"op":"and","rules":[{"type":"has_label","label_id":"1a000000-0000-0000-0000-000000000001"},{"op":"not","rule":{"type":"in_list","list_id":"11570000-0000-0000-0000-000000000001"}}]}'),
  ('5e000000-0000-0000-0000-000000000002', 'Everyone on the newsletter',
   '{"type":"has_label","label_id":"1a000000-0000-0000-0000-000000000003"}');
DO $$
DECLARE t integer; ids uuid[];
BEGIN
  IF (SELECT pg_temp.names(array_agg(contact_id)) FROM public.segment_members('5e000000-0000-0000-0000-000000000001')) <> 'c01' THEN
    RAISE EXCEPTION 'segment_members wrong';
  END IF;
  SELECT total, contact_ids INTO t, ids
    FROM public.segment_members_preview('{"type":"has_label","label_id":"1a000000-0000-0000-0000-000000000003"}', 3);
  IF t <> 13 THEN RAISE EXCEPTION 'preview total % <> 13', t; END IF;
  -- First three by last name: Able, Baker, Cole.
  IF pg_temp.names(ids) <> 'c01,c02,c03' OR cardinality(ids) <> 3 THEN RAISE EXCEPTION 'preview ids %', pg_temp.names(ids); END IF;
  SELECT contact_ids INTO ids FROM public.segment_members_preview('{"type":"has_label","label_id":"1a000000-0000-0000-0000-000000000003"}', 5000);
  IF cardinality(ids) <> 13 THEN RAISE EXCEPTION 'preview limit not capped sensibly'; END IF;
  SELECT contact_ids INTO ids FROM public.segment_members_preview('{"type":"has_label","label_id":"1a000000-0000-0000-0000-000000000003"}', -1);
  IF cardinality(ids) <> 0 THEN RAISE EXCEPTION 'negative limit should give no ids'; END IF;
END $$;

-- ── 4. Exclusion reasons ──
INSERT INTO public.campaigns VALUES
  ('ca000000-0000-0000-0000-000000000001', 'labels + hand-picked'),
  ('ca000000-0000-0000-0000-000000000002', 'lists + segments + consent');
INSERT INTO public.campaign_labels VALUES
  ('ca000000-0000-0000-0000-000000000001', '1a000000-0000-0000-0000-000000000003'),
  ('ca000000-0000-0000-0000-000000000001', '1a000000-0000-0000-0000-000000000001');
INSERT INTO public.campaign_contacts VALUES
  ('ca000000-0000-0000-0000-000000000001', 'cc000000-0000-0000-0000-000000000011'),
  ('ca000000-0000-0000-0000-000000000001', 'cc000000-0000-0000-0000-000000000014');

DO $$
DECLARE got text;
BEGIN
  SELECT string_agg(reason || '=' || contacts, ' ' ORDER BY reason) INTO got
    FROM public.campaign_audience_breakdown('ca000000-0000-0000-0000-000000000001');
  -- c01 c02 c03 c11 c12 c13 c14 included; c04 no_email; c05/c06/c07 suppressed;
  -- c08 unsubscribed; c09 not_subscribed; c10 unsubscribed_label.
  IF got <> 'included=7 no_email=1 not_subscribed=1 suppressed_complaint=1 suppressed_hard_bounce=1 suppressed_manual=1 unsubscribed=1 unsubscribed_label=1' THEN
    RAISE EXCEPTION 'breakdown got: %', got;
  END IF;
  IF (SELECT exclusion_reason FROM public.v_campaign_audience_candidates
       WHERE campaign_id = 'ca000000-0000-0000-0000-000000000001' AND contact_id = 'cc000000-0000-0000-0000-000000000010') <> 'unsubscribed_label' THEN
    RAISE EXCEPTION 'c10 reason wrong';
  END IF;
  IF (SELECT via FROM public.v_campaign_audience_candidates
       WHERE campaign_id = 'ca000000-0000-0000-0000-000000000001' AND contact_id = 'cc000000-0000-0000-0000-000000000011') <> ARRAY['contact', 'label'] THEN
    RAISE EXCEPTION 'c11 via wrong';
  END IF;
END $$;

-- v2 = v1 for a labels (+ hand-picked) audience, both directions.
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM (
    (SELECT * FROM public.v_campaign_audience EXCEPT SELECT * FROM public.v_campaign_audience_v2)
    UNION ALL
    (SELECT * FROM public.v_campaign_audience_v2 EXCEPT SELECT * FROM public.v_campaign_audience)
  ) d;
  IF n <> 0 THEN RAISE EXCEPTION 'v2 differs from v1 by % rows', n; END IF;
  IF (SELECT count(*) FROM public.v_campaign_audience_v2) <> 7 THEN RAISE EXCEPTION 'v2 row count wrong'; END IF;
END $$;

-- Lists + segments + the consent switch.
INSERT INTO public.campaign_lists (campaign_id, list_id) VALUES
  ('ca000000-0000-0000-0000-000000000002', '11570000-0000-0000-0000-000000000001');
INSERT INTO public.campaign_segments (campaign_id, segment_id) VALUES
  ('ca000000-0000-0000-0000-000000000002', '5e000000-0000-0000-0000-000000000002');
DO $$
DECLARE got text;
BEGIN
  -- Off: c12 (no basis) and c13 (legacy) are included; c10/c11 muted the
  -- newsletter LABEL but arrive via a segment, so they are included too.
  SELECT string_agg(reason || '=' || contacts, ' ' ORDER BY reason) INTO got
    FROM public.campaign_audience_breakdown('ca000000-0000-0000-0000-000000000002');
  IF got <> 'included=8 no_email=1 not_subscribed=1 suppressed_complaint=1 suppressed_hard_bounce=1 suppressed_manual=1 unsubscribed=1' THEN
    RAISE EXCEPTION 'breakdown (consent off) got: %', got;
  END IF;
  UPDATE public.campaigns SET require_consent_basis = true WHERE id = 'ca000000-0000-0000-0000-000000000002';
  SELECT string_agg(reason || '=' || contacts, ' ' ORDER BY reason) INTO got
    FROM public.campaign_audience_breakdown('ca000000-0000-0000-0000-000000000002');
  -- c03 (NULL), c12 (NULL), c13 (legacy) now excluded.
  IF got <> 'included=5 no_consent_basis=3 no_email=1 not_subscribed=1 suppressed_complaint=1 suppressed_hard_bounce=1 suppressed_manual=1 unsubscribed=1' THEN
    RAISE EXCEPTION 'breakdown (consent on) got: %', got;
  END IF;
  -- A segment in use cannot be deleted (archive instead).
  BEGIN
    DELETE FROM public.segments WHERE id = '5e000000-0000-0000-0000-000000000002';
    RAISE EXCEPTION 'deleted a segment that a campaign uses';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
END $$;

-- Engagement view.
DO $$
DECLARE r record;
BEGIN
  SELECT * INTO r FROM public.v_contact_engagement WHERE contact_id = 'cc000000-0000-0000-0000-000000000003';
  IF r.emails_sent_90d <> 1 OR r.emails_clicked_90d <> 1 OR r.last_clicked_at IS NULL THEN RAISE EXCEPTION 'engagement c03 wrong'; END IF;
  SELECT * INTO r FROM public.v_contact_engagement WHERE contact_id = 'cc000000-0000-0000-0000-000000000002';
  IF r.emails_sent_90d <> 0 OR r.last_opened_at IS NULL THEN RAISE EXCEPTION 'engagement c02 wrong'; END IF;
  IF EXISTS (SELECT 1 FROM public.v_contact_engagement WHERE contact_id = 'cc000000-0000-0000-0000-000000000014') THEN
    RAISE EXCEPTION 'non-email channel counted';
  END IF;
END $$;

-- Views keep security_invoker; anon gets nothing.
DO $$
DECLARE v text;
BEGIN
  FOREACH v IN ARRAY ARRAY['v_campaign_audience_candidates', 'v_campaign_audience_v2', 'v_contact_engagement'] LOOP
    IF NOT (SELECT coalesce('security_invoker=true' = ANY (reloptions), false) FROM pg_class WHERE relname = v) THEN
      RAISE EXCEPTION '% is not security_invoker', v;
    END IF;
    IF has_table_privilege('anon', 'public.' || v, 'SELECT') THEN RAISE EXCEPTION 'anon can read %', v; END IF;
  END LOOP;
  IF has_function_privilege('anon', 'public.segment_members_preview(jsonb,integer)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.segment_rule_contacts(jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon can execute segment functions';
  END IF;
  IF (SELECT prosecdef FROM pg_proc WHERE proname = 'segment_rule_contacts') THEN RAISE EXCEPTION 'must be SECURITY INVOKER'; END IF;
  IF NOT (SELECT proconfig @> ARRAY['search_path=""'] FROM pg_proc WHERE proname = 'segment_members_preview') THEN
    RAISE EXCEPTION 'search_path not pinned';
  END IF;
END $$;

-- ── 5. RLS ──
SET ROLE authenticated;
SET test.uid = '00000000-0000-0000-0000-0000000000aa';

-- A signed-in non-comms user: sees no segments, cannot write one, and the
-- functions find nothing (contacts RLS hides them too).
SET test.perms = '';
DO $$
BEGIN
  IF (SELECT count(*) FROM public.segments) <> 0 THEN RAISE EXCEPTION 'non-comms user sees segments'; END IF;
  IF EXISTS (SELECT 1 FROM public.segment_members('5e000000-0000-0000-0000-000000000002')) THEN
    RAISE EXCEPTION 'non-comms user resolved segment members';
  END IF;
  IF (SELECT total FROM public.segment_members_preview('{"type":"has_label","label_id":"1a000000-0000-0000-0000-000000000003"}')) <> 0 THEN
    RAISE EXCEPTION 'non-comms user previewed contacts';
  END IF;
  IF EXISTS (SELECT 1 FROM public.v_campaign_audience_v2) THEN RAISE EXCEPTION 'non-comms user sees audience'; END IF;
  BEGIN
    INSERT INTO public.segments (name, rule) VALUES ('x', '{"type":"opened_within","days":1}');
    RAISE EXCEPTION 'non-comms user created a segment';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    INSERT INTO public.campaign_lists (campaign_id, list_id) VALUES ('ca000000-0000-0000-0000-000000000001', '11570000-0000-0000-0000-000000000001');
    RAISE EXCEPTION 'non-comms user added a campaign list';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

-- campaigns.read: reads segments, cannot write them.
SET test.perms = 'campaigns.read';
DO $$
BEGIN
  IF (SELECT count(*) FROM public.segments) <> 2 THEN RAISE EXCEPTION 'campaigns.read cannot read segments'; END IF;
  BEGIN
    INSERT INTO public.segments (name, rule) VALUES ('x', '{"type":"opened_within","days":1}');
    RAISE EXCEPTION 'campaigns.read created a segment';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

-- A drafter with contacts.view: full use.
SET test.perms = 'campaigns.draft,contacts.view';
DO $$
DECLARE sid uuid;
BEGIN
  INSERT INTO public.segments (name, rule) VALUES ('drafter''s segment', '{"type":"in_country","countries":["Norway"]}')
  RETURNING id INTO sid;
  IF (SELECT created_by FROM public.segments WHERE id = sid) <> '00000000-0000-0000-0000-0000000000aa' THEN
    RAISE EXCEPTION 'created_by not defaulted to auth.uid()';
  END IF;
  IF (SELECT count(*) FROM public.segment_members(sid)) <> 2 THEN RAISE EXCEPTION 'drafter resolve wrong'; END IF;
  UPDATE public.segments SET archived = true WHERE id = sid;
  BEGIN
    UPDATE public.segments SET rule = '{"type":"bad"}' WHERE id = sid;
    RAISE EXCEPTION 'drafter saved an invalid rule';
  EXCEPTION WHEN check_violation THEN NULL; END;
  DELETE FROM public.segments WHERE id = sid;
END $$;
RESET ROLE;
RESET test.perms;
RESET test.uid;

-- ── 6. Rollback twice, then reapply ──
\ir ../rollbacks/505_comms_segments.sql
\ir ../rollbacks/505_comms_segments.sql
DO $$
BEGIN
  IF to_regclass('public.segments') IS NOT NULL OR to_regclass('public.campaign_lists') IS NOT NULL
     OR to_regclass('public.campaign_segments') IS NOT NULL OR to_regclass('public.v_campaign_audience_v2') IS NOT NULL
     OR to_regclass('public.v_campaign_audience_candidates') IS NOT NULL OR to_regclass('public.v_contact_engagement') IS NOT NULL THEN
    RAISE EXCEPTION 'rollback left objects behind';
  END IF;
  IF to_regprocedure('public.segment_rule_contacts(jsonb)') IS NOT NULL
     OR to_regprocedure('public.segment_rule_is_valid(jsonb,integer)') IS NOT NULL THEN
    RAISE EXCEPTION 'rollback left functions behind';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'campaigns' AND column_name = 'require_consent_basis') THEN
    RAISE EXCEPTION 'rollback left campaigns.require_consent_basis';
  END IF;
  IF (SELECT count(*) FROM public.v_campaign_audience) <> 7 THEN RAISE EXCEPTION 'v1 changed by rollback'; END IF;
END $$;

\ir ../migrations/505_comms_segments.sql
DO $$
BEGIN
  IF (SELECT count(*) FROM public.v_campaign_audience_v2) <> 7 THEN RAISE EXCEPTION 'reapplied v2 wrong'; END IF;
END $$;

\echo 'comms_segments: all checks passed'
