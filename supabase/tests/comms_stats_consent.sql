-- Disposable check for migration 502 (comms stats + contact consent) and the
-- consent backfill script. Not a migration. Synthetic data only.
--
-- Builds stand-ins for the tables 502 and the backfill touch, applies 502
-- twice, then rolls back twice and reapplies, and exercises:
--   * v_campaign_stats: one terminal status per recipient, complained and
--     later-bounce precedence, transient bounce counted as delivered, the
--     eight original columns kept in order, security_invoker kept, grants
--   * recipient_terminal_status: values, anon cannot execute
--   * contacts.consent_*: CHECKs accept the agreed vocabulary, reject the rest
--   * scripts/comms/consent_backfill.sql: dry run by default, idempotent,
--     never overwrites a set value, skips contacts without email, does not
--     bump updated_at, every switch honoured
--
--   dropdb --if-exists comms_stats_consent && createdb comms_stats_consent
--   psql -v ON_ERROR_STOP=1 -d comms_stats_consent -f supabase/tests/comms_stats_consent.sql
--
-- Run it from the repo root (it uses \ir relative to this file). Do not point
-- this at a shared or remote database.

\set ON_ERROR_STOP 1

DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE service_role NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- ── Stand-ins (only the columns these files read or write) ──
CREATE FUNCTION public.set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;

CREATE TABLE public.contacts (
  id               uuid PRIMARY KEY,
  first_name       text NOT NULL,
  last_name        text NOT NULL DEFAULT '',
  email            text,
  email_normalized text,
  source           text,
  marketing_status text NOT NULL DEFAULT 'subscribed',
  created_at       timestamptz NOT NULL DEFAULT '2026-01-01',
  updated_at       timestamptz NOT NULL DEFAULT '2026-01-01'
);
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.contacts
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.campaigns (
  id uuid PRIMARY KEY,
  name text NOT NULL
);
CREATE TABLE public.campaign_recipients (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id      uuid NOT NULL REFERENCES public.campaigns(id),
  contact_id       uuid,
  sent_at          timestamptz,
  delivered_at     timestamptz,
  opened_at        timestamptz,
  first_clicked_at timestamptz,
  bounced_at       timestamptz,
  bounce_reason    text,
  complained_at    timestamptz,
  unsubscribed_at  timestamptz
);

CREATE TABLE public.consent_events (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  at         timestamptz NOT NULL DEFAULT now(),
  kind       text NOT NULL,
  source     text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.orders (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  buyer_contact_id  uuid,
  status            text NOT NULL,
  marketing_consent boolean,
  created_at        timestamptz NOT NULL DEFAULT now(),
  paid_at           timestamptz
);
CREATE TABLE public.event_registrations (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id    uuid,
  status        text NOT NULL,
  registered_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.attendance_records (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id    uuid,
  checked_in_at timestamptz
);
CREATE TABLE public.application_responses (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  applicant_email text,
  submitted_at    timestamptz,
  removed_at      timestamptz
);

-- The view as migration 174 left it, and the prod-like grants.
CREATE VIEW public.v_campaign_stats WITH (security_invoker = true) AS
SELECT c.id AS campaign_id, COUNT(r.id)::int AS total, COUNT(r.sent_at)::int AS sent,
       COUNT(r.delivered_at)::int AS delivered, COUNT(r.opened_at)::int AS opened,
       COUNT(r.first_clicked_at)::int AS clicked,
       (COUNT(r.id) FILTER (WHERE r.bounced_at IS NOT NULL AND r.delivered_at IS NULL))::int AS bounced,
       COUNT(r.unsubscribed_at)::int AS unsubscribed
FROM public.campaigns c LEFT JOIN public.campaign_recipients r ON r.campaign_id = c.id
GROUP BY c.id;
GRANT SELECT ON public.v_campaign_stats TO authenticated, service_role;
GRANT SELECT ON public.campaigns, public.campaign_recipients, public.contacts TO authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;

-- ── Synthetic recipients: campaign 1 covers every status ──
INSERT INTO public.campaigns VALUES
  ('11111111-0000-0000-0000-000000000001', 'synthetic campaign'),
  ('11111111-0000-0000-0000-000000000002', 'synthetic empty campaign');

INSERT INTO public.campaign_recipients
  (campaign_id, sent_at, delivered_at, opened_at, bounced_at, bounce_reason, complained_at)
SELECT '11111111-0000-0000-0000-000000000001', t.sent, t.deliv, t.opened, t.bounced, t.reason, t.compl
FROM (VALUES
  -- n copies, sent, delivered, opened, bounced, reason, complained
  ('2026-08-06 13:00'::timestamptz, '2026-08-06 13:40'::timestamptz, '2026-08-06 14:00'::timestamptz, '2026-08-06 13:01'::timestamptz, 'hourly_rate_exceeded', NULL::timestamptz), -- transient bounce, then delivered + opened
  ('2026-08-06 13:00', '2026-08-06 13:40', NULL, '2026-08-06 13:01', 'hourly_rate_exceeded', NULL),                                                                          -- transient bounce, then delivered
  ('2026-08-06 13:00', '2026-08-06 13:40', NULL, '2026-08-06 15:00', 'mailbox full', NULL),                                                                                  -- bounce AFTER delivery
  ('2026-08-06 13:00', '2026-08-06 13:40', NULL, '2026-08-06 13:40', 'tie', NULL),                                                                                           -- bounce at the same instant as delivery
  ('2026-08-06 13:00', NULL, NULL, '2026-08-06 13:05', 'no such user', NULL),                                                                                                -- hard bounce, never delivered
  ('2026-08-06 13:00', '2026-08-06 13:40', NULL, NULL, NULL, '2026-08-07 09:00'),                                                                                            -- delivered then complained
  ('2026-08-06 13:00', '2026-08-06 13:40', NULL, '2026-08-06 13:20', 'soft', '2026-08-07 09:00'),                                                                            -- bounced and complained
  ('2026-08-06 13:00', '2026-08-06 13:40', NULL, NULL, NULL, NULL),                                                                                                          -- plain delivered
  ('2026-08-06 13:00', '2026-08-06 13:40', '2026-08-06 14:00', NULL, NULL, NULL),                                                                                            -- delivered and opened
  ('2026-08-06 13:00', NULL, NULL, NULL, NULL, NULL),                                                                                                                        -- sent, no outcome
  (NULL, NULL, NULL, NULL, NULL, NULL)                                                                                                                                      -- queued
) AS t(sent, deliv, opened, bounced, reason, compl);

-- ── Apply 502 twice (idempotent) ──
\ir ../migrations/502_comms_stats_consent.sql
\ir ../migrations/502_comms_stats_consent.sql

-- Terminal-status checks.
DO $$
DECLARE s record;
BEGIN
  SELECT * INTO s FROM public.v_campaign_stats WHERE campaign_id = '11111111-0000-0000-0000-000000000001';
  -- 11 rows: transient+opened(delivered) transient(delivered) after-delivery(bounced) tie(bounced)
  -- hard(bounced) delivered->complained(complained) bounced+complained(complained)
  -- plain(delivered) opened(delivered) sent(pending) queued
  IF s.total <> 11 THEN RAISE EXCEPTION 'total % <> 11', s.total; END IF;
  IF s.sent <> 10 THEN RAISE EXCEPTION 'sent % <> 10', s.sent; END IF;
  IF s.delivered <> 4 THEN RAISE EXCEPTION 'delivered % <> 4 (transient bounces are delivered)', s.delivered; END IF;
  IF s.bounced <> 3 THEN RAISE EXCEPTION 'bounced % <> 3 (later bounce, tie, hard)', s.bounced; END IF;
  IF s.complained <> 2 THEN RAISE EXCEPTION 'complained % <> 2', s.complained; END IF;
  IF s.pending <> 1 THEN RAISE EXCEPTION 'pending % <> 1', s.pending; END IF;
  IF s.bounce_recovered <> 3 THEN RAISE EXCEPTION 'bounce_recovered % <> 3 (2 delivered + 1 complained that bounced earlier)', s.bounce_recovered; END IF;
  -- No overlap: the statuses plus queued account for every recipient exactly once.
  IF s.delivered + s.bounced + s.complained + s.pending + 1 <> s.total THEN
    RAISE EXCEPTION 'statuses do not partition total: % + % + % + % + 1 <> %',
      s.delivered, s.bounced, s.complained, s.pending, s.total;
  END IF;
  -- Engagement flags are independent of status.
  IF s.opened <> 2 THEN RAISE EXCEPTION 'opened % <> 2', s.opened; END IF;
END $$;

-- Every recipient has exactly one status and no row is delivered AND bounced.
DO $$
DECLARE bad integer;
BEGIN
  SELECT count(*) INTO bad
  FROM public.campaign_recipients r
  WHERE public.recipient_terminal_status(r.sent_at, r.delivered_at, r.bounced_at, r.complained_at)
        NOT IN ('complained', 'bounced', 'delivered', 'sent', 'queued');
  IF bad <> 0 THEN RAISE EXCEPTION '% recipients have no valid status', bad; END IF;

  IF public.recipient_terminal_status(NULL, '2026-01-02', '2026-01-01', NULL) <> 'delivered' THEN
    RAISE EXCEPTION 'bounce before delivery must be delivered';
  END IF;
  IF public.recipient_terminal_status(NULL, '2026-01-01', '2026-01-02', NULL) <> 'bounced' THEN
    RAISE EXCEPTION 'bounce after delivery must be bounced';
  END IF;
  IF public.recipient_terminal_status(NULL, '2026-01-01', '2026-01-01', NULL) <> 'bounced' THEN
    RAISE EXCEPTION 'a tie must go to the bounce';
  END IF;
  IF public.recipient_terminal_status(NULL, NULL, '2026-01-01', NULL) <> 'bounced' THEN
    RAISE EXCEPTION 'bounce with no delivery must be bounced';
  END IF;
  IF public.recipient_terminal_status(NULL, '2026-01-01', '2026-01-02', '2026-01-03') <> 'complained' THEN
    RAISE EXCEPTION 'complained must beat bounced and delivered';
  END IF;
  IF public.recipient_terminal_status('2026-01-01', NULL, NULL, NULL) <> 'sent' THEN
    RAISE EXCEPTION 'sent only must be sent';
  END IF;
  IF public.recipient_terminal_status(NULL, NULL, NULL, NULL) <> 'queued' THEN
    RAISE EXCEPTION 'nothing must be queued';
  END IF;
END $$;

-- An empty campaign still gets a row of zeros.
DO $$
DECLARE s record;
BEGIN
  SELECT * INTO s FROM public.v_campaign_stats WHERE campaign_id = '11111111-0000-0000-0000-000000000002';
  IF s.total <> 0 OR s.delivered <> 0 OR s.bounced <> 0 OR s.complained <> 0 OR s.pending <> 0 OR s.bounce_recovered <> 0 THEN
    RAISE EXCEPTION 'empty campaign must be all zeros';
  END IF;
END $$;

-- The original eight columns, in order and type; three appended.
DO $$
DECLARE cols text;
BEGIN
  SELECT string_agg(attname || ':' || format_type(atttypid, NULL), ',' ORDER BY attnum) INTO cols
  FROM pg_attribute WHERE attrelid = 'public.v_campaign_stats'::regclass AND attnum > 0 AND NOT attisdropped;
  IF cols <> 'campaign_id:uuid,total:integer,sent:integer,delivered:integer,opened:integer,clicked:integer,bounced:integer,unsubscribed:integer,complained:integer,pending:integer,bounce_recovered:integer' THEN
    RAISE EXCEPTION 'unexpected view columns: %', cols;
  END IF;
  IF NOT (SELECT coalesce('security_invoker=true' = ANY (reloptions), false) FROM pg_class WHERE oid = 'public.v_campaign_stats'::regclass) THEN
    RAISE EXCEPTION 'v_campaign_stats lost security_invoker';
  END IF;
  IF NOT has_table_privilege('authenticated', 'public.v_campaign_stats', 'SELECT')
     OR NOT has_table_privilege('service_role', 'public.v_campaign_stats', 'SELECT') THEN
    RAISE EXCEPTION 'view grants lost';
  END IF;
  IF has_table_privilege('anon', 'public.v_campaign_stats', 'SELECT') THEN
    RAISE EXCEPTION 'anon must not read the view';
  END IF;
  IF has_function_privilege('anon', 'public.recipient_terminal_status(timestamptz,timestamptz,timestamptz,timestamptz)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon can execute recipient_terminal_status';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.recipient_terminal_status(timestamptz,timestamptz,timestamptz,timestamptz)', 'EXECUTE') THEN
    RAISE EXCEPTION 'authenticated cannot execute recipient_terminal_status';
  END IF;
END $$;

-- security_invoker: the caller's RLS decides what the view counts.
ALTER TABLE public.campaign_recipients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campaigns ENABLE ROW LEVEL SECURITY;
CREATE POLICY synthetic_campaigns_read ON public.campaigns FOR SELECT TO authenticated USING (true);
SET ROLE authenticated;
DO $$
DECLARE t integer;
BEGIN
  SELECT total INTO t FROM public.v_campaign_stats WHERE campaign_id = '11111111-0000-0000-0000-000000000001';
  IF t IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'view leaked % recipients past RLS', t; END IF;
END $$;
RESET ROLE;
ALTER TABLE public.campaign_recipients DISABLE ROW LEVEL SECURITY;
ALTER TABLE public.campaigns DISABLE ROW LEVEL SECURITY;

-- ── CHECK constraints on contacts ──
INSERT INTO public.contacts (id, first_name, email, email_normalized) VALUES
  ('cccccccc-0000-0000-0000-0000000000a1', 'Synthetic', 'a1@example.test', 'a1@example.test');

DO $$
DECLARE v text;
BEGIN
  -- Accepts the full agreed vocabulary.
  FOREACH v IN ARRAY ARRAY['consent', 'existing_relationship', 'legacy_unverified'] LOOP
    UPDATE public.contacts SET consent_basis = v, consent_source = NULL, consent_at = NULL
     WHERE id = 'cccccccc-0000-0000-0000-0000000000a1';
  END LOOP;
  FOREACH v IN ARRAY ARRAY['qr', 'share_link', 'event_checkin', 'form_opt_in', 'ticket_purchase',
                           'school_application', 'donation', 'import', 'admin', 'api'] LOOP
    UPDATE public.contacts SET consent_basis = 'consent', consent_source = v, consent_at = now()
     WHERE id = 'cccccccc-0000-0000-0000-0000000000a1';
  END LOOP;
  UPDATE public.contacts SET consent_basis = NULL, consent_source = NULL, consent_at = NULL
   WHERE id = 'cccccccc-0000-0000-0000-0000000000a1';

  -- Rejects everything else.
  BEGIN
    UPDATE public.contacts SET consent_basis = 'opt_in' WHERE id = 'cccccccc-0000-0000-0000-0000000000a1';
    RAISE EXCEPTION 'unknown basis accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE public.contacts SET consent_basis = 'consent', consent_source = 'web_form' WHERE id = 'cccccccc-0000-0000-0000-0000000000a1';
    RAISE EXCEPTION 'unknown source accepted (consent_events vocabulary is not the contacts vocabulary)';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE public.contacts SET consent_source = 'qr' WHERE id = 'cccccccc-0000-0000-0000-0000000000a1';
    RAISE EXCEPTION 'source without basis accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE public.contacts SET consent_at = now() WHERE id = 'cccccccc-0000-0000-0000-0000000000a1';
    RAISE EXCEPTION 'consent_at without basis accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  -- Basis alone is fine (unknown source), and NULL everywhere is fine.
  UPDATE public.contacts SET consent_basis = 'legacy_unverified' WHERE id = 'cccccccc-0000-0000-0000-0000000000a1';
  UPDATE public.contacts SET consent_basis = NULL WHERE id = 'cccccccc-0000-0000-0000-0000000000a1';
END $$;

-- ── Rollback twice, then reapply ──
\ir ../rollbacks/502_comms_stats_consent.sql
\ir ../rollbacks/502_comms_stats_consent.sql

DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'contacts' AND column_name LIKE 'consent\_%';
  IF n <> 0 THEN RAISE EXCEPTION 'rollback left % consent columns', n; END IF;
  IF to_regprocedure('public.recipient_terminal_status(timestamptz,timestamptz,timestamptz,timestamptz)') IS NOT NULL THEN
    RAISE EXCEPTION 'rollback left the function';
  END IF;
  SELECT count(*) INTO n FROM pg_attribute WHERE attrelid = 'public.v_campaign_stats'::regclass AND attnum > 0 AND NOT attisdropped;
  IF n <> 8 THEN RAISE EXCEPTION 'rollback view has % columns, expected 8', n; END IF;
  IF NOT has_table_privilege('authenticated', 'public.v_campaign_stats', 'SELECT') THEN
    RAISE EXCEPTION 'rollback lost the view grant';
  END IF;
  IF NOT (SELECT coalesce('security_invoker=true' = ANY (reloptions), false) FROM pg_class WHERE oid = 'public.v_campaign_stats'::regclass) THEN
    RAISE EXCEPTION 'rollback view lost security_invoker';
  END IF;
  -- Rolled back: the old double-counting behaviour is back (delivered includes the late bounces).
  IF (SELECT delivered FROM public.v_campaign_stats WHERE campaign_id = '11111111-0000-0000-0000-000000000001') <> 8 THEN
    RAISE EXCEPTION 'rollback view does not behave like migration 174';
  END IF;
END $$;

\ir ../migrations/502_comms_stats_consent.sql

DO $$
BEGIN
  IF (SELECT bounced FROM public.v_campaign_stats WHERE campaign_id = '11111111-0000-0000-0000-000000000001') <> 3 THEN
    RAISE EXCEPTION 'reapplied view wrong';
  END IF;
END $$;

-- ── Backfill: synthetic contacts and their evidence ──
DELETE FROM public.contacts;  -- also drops the earlier check row

INSERT INTO public.contacts (id, first_name, email, email_normalized, source) VALUES
  ('cccccccc-0000-0000-0000-000000000001', 'c1',  'c1@example.test',  'c1@example.test',  NULL),          -- consent_events opted_in (web_form) + paid order
  ('cccccccc-0000-0000-0000-000000000002', 'c2',  'c2@example.test',  'c2@example.test',  NULL),          -- order marketing opt-in
  ('cccccccc-0000-0000-0000-000000000003', 'c3',  'c3@example.test',  'c3@example.test',  NULL),          -- paid order, no marketing box
  ('cccccccc-0000-0000-0000-000000000004', 'c4',  'c4@example.test',  'c4@example.test',  NULL),          -- confirmed registration
  ('cccccccc-0000-0000-0000-000000000005', 'c5',  'c5@example.test',  'c5@example.test',  NULL),          -- school application (email differs in case/space)
  ('cccccccc-0000-0000-0000-000000000006', 'c6',  'c6@example.test',  'c6@example.test',  'csv:synthetic'), -- legacy import
  ('cccccccc-0000-0000-0000-000000000007', 'c7',  NULL,               NULL,               NULL),          -- no email
  ('cccccccc-0000-0000-0000-000000000008', 'c8',  'c8@example.test',  'c8@example.test',  NULL),          -- already labelled by staff, also has order opt-in
  ('cccccccc-0000-0000-0000-000000000009', 'c9',  'c9@example.test',  'c9@example.test',  'ticket:synthetic'), -- import source says ticket
  ('cccccccc-0000-0000-0000-000000000010', 'c10', 'c10@example.test', 'c10@example.test', NULL),          -- opted_in via preferences_page (no on-ramp) + order opt-in
  ('cccccccc-0000-0000-0000-000000000011', 'c11', 'c11@example.test', 'c11@example.test', NULL),          -- cancelled order with the box ticked
  ('cccccccc-0000-0000-0000-000000000012', 'c12', 'c12@example.test', 'c12@example.test', NULL),          -- attendance record
  ('cccccccc-0000-0000-0000-000000000013', 'c13', 'c13@example.test', 'c13@example.test', NULL);          -- nothing known

UPDATE public.contacts SET consent_basis = 'consent', consent_source = 'admin', consent_at = '2026-03-03'
 WHERE id = 'cccccccc-0000-0000-0000-000000000008';

INSERT INTO public.consent_events (contact_id, at, kind, source) VALUES
  ('cccccccc-0000-0000-0000-000000000001', '2026-02-10', 'opted_in', 'web_form'),
  ('cccccccc-0000-0000-0000-000000000001', '2026-01-10', 'confirmed', 'web_form'),  -- earliest wins
  ('cccccccc-0000-0000-0000-000000000001', '2026-01-05', 'muted_topic', 'backfill'), -- not consent evidence
  ('cccccccc-0000-0000-0000-000000000010', '2026-04-01', 'opted_in', 'preferences_page');
INSERT INTO public.orders (buyer_contact_id, status, marketing_consent, created_at, paid_at) VALUES
  ('cccccccc-0000-0000-0000-000000000001', 'paid',      false, '2026-03-01', '2026-03-01'),
  ('cccccccc-0000-0000-0000-000000000002', 'pending',   true,  '2026-02-01', NULL),
  ('cccccccc-0000-0000-0000-000000000003', 'paid',      false, '2026-02-02', '2026-02-03'),
  ('cccccccc-0000-0000-0000-000000000008', 'paid',      true,  '2026-02-04', '2026-02-04'),
  ('cccccccc-0000-0000-0000-000000000010', 'paid',      true,  '2026-02-05', '2026-02-05'),
  ('cccccccc-0000-0000-0000-000000000011', 'cancelled', true,  '2026-02-06', NULL);
INSERT INTO public.event_registrations (contact_id, status, registered_at) VALUES
  ('cccccccc-0000-0000-0000-000000000004', 'confirmed', '2026-02-07');
INSERT INTO public.attendance_records (contact_id, checked_in_at) VALUES
  ('cccccccc-0000-0000-0000-000000000012', '2026-02-08');
INSERT INTO public.application_responses (applicant_email, submitted_at) VALUES
  ('  C5@Example.TEST ', '2026-02-09');

-- Snapshot helper.
CREATE TEMP TABLE _snap AS SELECT id, consent_basis, consent_source, consent_at, updated_at FROM public.contacts;
CREATE FUNCTION pg_temp.changed_since_snap() RETURNS integer LANGUAGE sql AS $$
  SELECT count(*)::int FROM public.contacts c JOIN _snap s USING (id)
  WHERE (c.consent_basis, c.consent_source, c.consent_at) IS DISTINCT FROM (s.consent_basis, s.consent_source, s.consent_at)
$$;

-- 1. Dry run (no apply flag): changes nothing.
\ir ../scripts/comms/consent_backfill.sql
DO $$
BEGIN
  IF pg_temp.changed_since_snap() <> 0 THEN RAISE EXCEPTION 'dry run changed contacts'; END IF;
END $$;

-- 2. Default switches, applied: only the evidence steps run.
\set apply 1
\ir ../scripts/comms/consent_backfill.sql
\unset apply
DO $$
DECLARE r record;
BEGIN
  -- c1: earliest consent event (confirmed 10 Jan) wins over the later opt-in and the order.
  SELECT * INTO r FROM public.contacts WHERE id = 'cccccccc-0000-0000-0000-000000000001';
  IF (r.consent_basis, r.consent_source, r.consent_at) IS DISTINCT FROM ('consent', 'form_opt_in', '2026-01-10'::timestamptz) THEN
    RAISE EXCEPTION 'c1 wrong: % % %', r.consent_basis, r.consent_source, r.consent_at;
  END IF;
  -- c2: order opt-in.
  SELECT * INTO r FROM public.contacts WHERE id = 'cccccccc-0000-0000-0000-000000000002';
  IF (r.consent_basis, r.consent_source, r.consent_at) IS DISTINCT FROM ('consent', 'ticket_purchase', '2026-02-01'::timestamptz) THEN
    RAISE EXCEPTION 'c2 wrong: % % %', r.consent_basis, r.consent_source, r.consent_at;
  END IF;
  -- c8: a value set by staff is never overwritten.
  SELECT * INTO r FROM public.contacts WHERE id = 'cccccccc-0000-0000-0000-000000000008';
  IF (r.consent_basis, r.consent_source, r.consent_at) IS DISTINCT FROM ('consent', 'admin', '2026-03-03'::timestamptz) THEN
    RAISE EXCEPTION 'c8 was overwritten: % % %', r.consent_basis, r.consent_source, r.consent_at;
  END IF;
  -- c10: consent event with no on-ramp mapping keeps basis, source NULL.
  SELECT * INTO r FROM public.contacts WHERE id = 'cccccccc-0000-0000-0000-000000000010';
  IF (r.consent_basis, r.consent_source) IS DISTINCT FROM ('consent', NULL) OR r.consent_at <> '2026-04-01' THEN
    RAISE EXCEPTION 'c10 wrong: % % %', r.consent_basis, r.consent_source, r.consent_at;
  END IF;
  -- Everyone else is still unknown: relationship and legacy are OFF by default.
  IF (SELECT count(*) FROM public.contacts WHERE consent_basis IS NOT NULL) <> 4 THEN
    RAISE EXCEPTION 'default run labelled % contacts, expected 4', (SELECT count(*) FROM public.contacts WHERE consent_basis IS NOT NULL);
  END IF;
  -- updated_at untouched, and the trigger is back on.
  IF (SELECT count(*) FROM public.contacts c JOIN _snap s USING (id) WHERE c.updated_at <> s.updated_at) <> 0 THEN
    RAISE EXCEPTION 'backfill bumped updated_at';
  END IF;
  IF (SELECT tgenabled FROM pg_trigger WHERE tgrelid = 'public.contacts'::regclass AND tgname = 'set_updated_at') <> 'O' THEN
    RAISE EXCEPTION 'set_updated_at trigger not re-enabled';
  END IF;
END $$;

-- 3. Idempotent: a second applied run changes nothing.
DELETE FROM _snap;
INSERT INTO _snap SELECT id, consent_basis, consent_source, consent_at, updated_at FROM public.contacts;
\set apply 1
\ir ../scripts/comms/consent_backfill.sql
\unset apply
DO $$
BEGIN
  IF pg_temp.changed_since_snap() <> 0 THEN RAISE EXCEPTION 'second run changed contacts (not idempotent)'; END IF;
END $$;

-- 4. Existing-relationship switch on.
\set apply 1
\set mark_existing_relationship on
\ir ../scripts/comms/consent_backfill.sql
\unset apply
\unset mark_existing_relationship
DO $$
DECLARE r record;
BEGIN
  SELECT * INTO r FROM public.contacts WHERE id = 'cccccccc-0000-0000-0000-000000000003';
  IF (r.consent_basis, r.consent_source, r.consent_at) IS DISTINCT FROM ('existing_relationship', 'ticket_purchase', '2026-02-03'::timestamptz) THEN
    RAISE EXCEPTION 'c3 wrong: % % %', r.consent_basis, r.consent_source, r.consent_at;
  END IF;
  SELECT * INTO r FROM public.contacts WHERE id = 'cccccccc-0000-0000-0000-000000000004';
  IF (r.consent_basis, r.consent_source) IS DISTINCT FROM ('existing_relationship', 'ticket_purchase') THEN
    RAISE EXCEPTION 'c4 wrong: % %', r.consent_basis, r.consent_source;
  END IF;
  SELECT * INTO r FROM public.contacts WHERE id = 'cccccccc-0000-0000-0000-000000000005';
  IF (r.consent_basis, r.consent_source) IS DISTINCT FROM ('existing_relationship', 'school_application') THEN
    RAISE EXCEPTION 'c5 wrong (email match must ignore case and spaces): % %', r.consent_basis, r.consent_source;
  END IF;
  SELECT * INTO r FROM public.contacts WHERE id = 'cccccccc-0000-0000-0000-000000000009';
  IF (r.consent_basis, r.consent_source) IS DISTINCT FROM ('existing_relationship', 'ticket_purchase') THEN
    RAISE EXCEPTION 'c9 wrong: % %', r.consent_basis, r.consent_source;
  END IF;
  SELECT * INTO r FROM public.contacts WHERE id = 'cccccccc-0000-0000-0000-000000000012';
  IF (r.consent_basis, r.consent_source) IS DISTINCT FROM ('existing_relationship', 'event_checkin') THEN
    RAISE EXCEPTION 'c12 wrong: % %', r.consent_basis, r.consent_source;
  END IF;
  -- Still unknown: the import, the cancelled order, the empty one, and no-email.
  IF (SELECT count(*) FROM public.contacts WHERE consent_basis IS NULL) <> 4 THEN
    RAISE EXCEPTION 'expected 4 still unknown, got %', (SELECT count(*) FROM public.contacts WHERE consent_basis IS NULL);
  END IF;
END $$;

-- 5. Legacy switch on: the remainder with an email, and nobody without one.
\set apply 1
\set mark_remaining_legacy on
\ir ../scripts/comms/consent_backfill.sql
\unset apply
\unset mark_remaining_legacy
DO $$
DECLARE r record;
BEGIN
  SELECT * INTO r FROM public.contacts WHERE id = 'cccccccc-0000-0000-0000-000000000006';
  IF (r.consent_basis, r.consent_source) IS DISTINCT FROM ('legacy_unverified', 'import') OR r.consent_at IS NOT NULL THEN
    RAISE EXCEPTION 'c6 wrong: % % %', r.consent_basis, r.consent_source, r.consent_at;
  END IF;
  SELECT * INTO r FROM public.contacts WHERE id = 'cccccccc-0000-0000-0000-000000000011';
  IF r.consent_basis IS DISTINCT FROM 'legacy_unverified' THEN RAISE EXCEPTION 'c11 (cancelled order) must be legacy'; END IF;
  SELECT * INTO r FROM public.contacts WHERE id = 'cccccccc-0000-0000-0000-000000000013';
  IF (r.consent_basis, r.consent_source) IS DISTINCT FROM ('legacy_unverified', NULL) THEN
    RAISE EXCEPTION 'c13 wrong: % %', r.consent_basis, r.consent_source;
  END IF;
  SELECT * INTO r FROM public.contacts WHERE id = 'cccccccc-0000-0000-0000-000000000007';
  IF r.consent_basis IS NOT NULL THEN RAISE EXCEPTION 'contact without email must be skipped'; END IF;
END $$;

-- 6. Switches off really are off: event evidence and order consent can be disabled.
UPDATE public.contacts SET consent_basis = NULL, consent_source = NULL, consent_at = NULL;
\set apply 1
\set use_event_evidence off
\set use_order_consent off
\ir ../scripts/comms/consent_backfill.sql
\unset apply
\unset use_event_evidence
\unset use_order_consent
DO $$
BEGIN
  IF (SELECT count(*) FROM public.contacts WHERE consent_basis IS NOT NULL) <> 0 THEN
    RAISE EXCEPTION 'switches off still labelled contacts';
  END IF;
END $$;

\echo 'comms_stats_consent: all checks passed'
