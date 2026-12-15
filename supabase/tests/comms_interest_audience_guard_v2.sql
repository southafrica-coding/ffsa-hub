-- Disposable check for migration 512 (511's interest guard and topic-only allow
-- mirrored into v_campaign_audience_candidates / v_campaign_audience_v2 /
-- campaign_audience_breakdown). Not a migration. Stubs the existing tables,
-- replays v1 (migration 234), applies 510, 511, 505 and 512 (twice), checks the
-- scenarios and that v2 = v1 for label and hand-picked campaigns, then rollback
-- 512 (exact restore of 505's view) and re-apply.
--
--   dropdb --if-exists comms_interest_guard_v2 && createdb comms_interest_guard_v2
--   psql -v ON_ERROR_STOP=1 -d comms_interest_guard_v2 -f supabase/tests/comms_interest_audience_guard_v2.sql
--
-- Never point this at a shared or hosted database. Fake data only.

\set ON_ERROR_STOP 1

DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE service_role NOLOGIN BYPASSRLS; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER ROLE service_role BYPASSRLS;

-- Prod's postgres default privileges: authenticated and service_role get new tables and
-- functions, anon does not (457). PUBLIC keeps EXECUTE on functions unless revoked.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO authenticated, service_role;

CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

CREATE TABLE public.users (id uuid PRIMARY KEY, is_active boolean DEFAULT true);
CREATE TABLE public.contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  first_name text NOT NULL DEFAULT 'Test', last_name text NOT NULL DEFAULT 'Person',
  email text, email_normalized text,
  marketing_status text NOT NULL DEFAULT 'subscribed'
);
CREATE TABLE public.labels (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), slug text UNIQUE NOT NULL, name text NOT NULL);
CREATE TABLE public.contact_labels (
  contact_id uuid NOT NULL REFERENCES public.contacts (id) ON DELETE CASCADE,
  label_id uuid NOT NULL REFERENCES public.labels (id) ON DELETE CASCADE,
  added_at timestamptz NOT NULL DEFAULT now(),
  added_via text NOT NULL,
  added_by uuid,
  PRIMARY KEY (contact_id, label_id)
);
CREATE TABLE public.campaigns (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text);
CREATE TABLE public.campaign_labels (campaign_id uuid NOT NULL REFERENCES public.campaigns (id), label_id uuid NOT NULL REFERENCES public.labels (id));
CREATE TABLE public.campaign_contacts (campaign_id uuid NOT NULL REFERENCES public.campaigns (id), contact_id uuid NOT NULL REFERENCES public.contacts (id), PRIMARY KEY (campaign_id, contact_id));
CREATE TABLE public.unsubscribes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid NOT NULL REFERENCES public.contacts (id) ON DELETE CASCADE,
  label_id uuid REFERENCES public.labels (id) ON DELETE CASCADE,
  source text NOT NULL DEFAULT 'staff_manual'
    CHECK (source = ANY (ARRAY['email_footer', 'preferences_page', 'staff_manual', 'bounce_threshold', 'complaint'])),
  reason text
);
CREATE UNIQUE INDEX idx_unsubscribes_label_unique ON public.unsubscribes (contact_id, label_id) WHERE label_id IS NOT NULL;
CREATE UNIQUE INDEX idx_unsubscribes_global_unique ON public.unsubscribes (contact_id) WHERE label_id IS NULL;
CREATE TABLE public.email_suppressions (email_normalized text PRIMARY KEY, reason text);
CREATE TABLE public.consent_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid NOT NULL REFERENCES public.contacts (id) ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL CHECK (kind = ANY (ARRAY['opted_in', 'confirmed', 'muted_topic', 'unsubscribed', 'objected', 'deleted_request'])),
  label_id uuid REFERENCES public.labels (id) ON DELETE SET NULL,
  source text NOT NULL DEFAULT 'web_form',
  evidence jsonb NOT NULL DEFAULT '{}'
);

-- Prod's existing unsubscribe triggers, verbatim (046 and later).
CREATE FUNCTION public.unsubscribe_remove_labels() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN RETURN NEW; END IF;
  IF NEW.label_id IS NULL THEN
    DELETE FROM public.contact_labels WHERE contact_id = NEW.contact_id;
    UPDATE public.contacts SET marketing_status = 'unsubscribed_all' WHERE id = NEW.contact_id;
  ELSE
    DELETE FROM public.contact_labels WHERE contact_id = NEW.contact_id AND label_id = NEW.label_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_unsubscribes_remove_labels AFTER INSERT ON public.unsubscribes FOR EACH ROW EXECUTE FUNCTION public.unsubscribe_remove_labels();
CREATE FUNCTION public.contact_label_removal_records_unsubscribe() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.contacts WHERE id = OLD.contact_id) THEN RETURN OLD; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.labels   WHERE id = OLD.label_id)   THEN RETURN OLD; END IF;
  INSERT INTO public.unsubscribes (contact_id, label_id, source, reason)
  VALUES (OLD.contact_id, OLD.label_id, 'staff_manual', 'label removed')
  ON CONFLICT DO NOTHING;
  RETURN OLD;
END;
$$;
CREATE TRIGGER trg_contact_labels_removal_unsubscribe AFTER DELETE ON public.contact_labels FOR EACH ROW EXECUTE FUNCTION public.contact_label_removal_records_unsubscribe();
CREATE TABLE public.roles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text UNIQUE NOT NULL);
CREATE TABLE public.user_roles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, role_id uuid NOT NULL, scope_type text);
CREATE TABLE public.permissions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), key text UNIQUE NOT NULL);
CREATE TABLE public.user_permissions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, permission_id uuid NOT NULL, scope_type text);
CREATE TABLE public.role_permissions (role_id uuid NOT NULL, permission_id uuid NOT NULL);

CREATE FUNCTION public.handle_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END; $$;
CREATE FUNCTION public.has_any_role(required_roles text[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.is_active IS NOT FALSE)
     AND EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.roles r ON r.id = ur.role_id
                 WHERE ur.user_id = auth.uid() AND r.name = ANY (required_roles) AND ur.scope_type IS NULL);
$$;
CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT public.has_any_role(ARRAY['super_admin', 'admin']);
$$;
CREATE FUNCTION public.has_role(required_role text, check_scope_type text DEFAULT NULL, check_scope_id uuid DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT public.has_any_role(ARRAY[required_role]);
$$;
CREATE FUNCTION public.has_permission(required_permission text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.is_active IS NOT FALSE)
     AND (EXISTS (SELECT 1 FROM public.user_permissions up JOIN public.permissions p ON p.id = up.permission_id
                  WHERE up.user_id = auth.uid() AND p.key = required_permission AND up.scope_type IS NULL)
       OR EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.role_permissions rp ON rp.role_id = ur.role_id
                  JOIN public.permissions p ON p.id = rp.permission_id
                  WHERE ur.user_id = auth.uid() AND p.key = required_permission AND ur.scope_type IS NULL));
$$;

-- Prod-like RLS on what the (security_invoker) view reads: staff only.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['contacts', 'contact_labels', 'campaign_labels', 'campaign_contacts'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format($f$CREATE POLICY staff_read ON public.%I FOR SELECT TO authenticated USING (
      (SELECT public.is_admin()) OR (SELECT public.has_role('comms_admin'))
      OR (SELECT public.has_permission('campaigns.read')) OR (SELECT public.has_permission('campaigns.draft'))
      OR (SELECT public.has_permission('communications.manage_labels')))$f$, t);
  END LOOP;
END $$;

INSERT INTO public.users (id) SELECT ('00000000-0000-0000-0000-0000000000a' || i)::uuid FROM generate_series(1, 7) i;
INSERT INTO public.roles (name) VALUES ('admin'), ('comms_admin');
INSERT INTO public.permissions (key) VALUES ('campaigns.read'), ('communications.manage_labels'), ('campaigns.draft');
INSERT INTO public.user_roles (user_id, role_id) SELECT '00000000-0000-0000-0000-0000000000a1', id FROM public.roles WHERE name = 'admin';
INSERT INTO public.user_roles (user_id, role_id) SELECT '00000000-0000-0000-0000-0000000000a2', id FROM public.roles WHERE name = 'comms_admin';
INSERT INTO public.user_permissions (user_id, permission_id) SELECT '00000000-0000-0000-0000-0000000000a3', id FROM public.permissions WHERE key = 'campaigns.read';
INSERT INTO public.user_permissions (user_id, permission_id) SELECT '00000000-0000-0000-0000-0000000000a4', id FROM public.permissions WHERE key = 'communications.manage_labels';
INSERT INTO public.user_permissions (user_id, permission_id) SELECT '00000000-0000-0000-0000-0000000000a6', id FROM public.permissions WHERE key = 'campaigns.draft';
-- a5 = ordinary signed-in user (no staff rights). a7 = nothing either.

-- ======================================================================
-- The ORIGINAL view, exactly as migration 234 defines it (the current prod
-- definition; see the prod-text check below), with its grants and comment.
-- ======================================================================
CREATE OR REPLACE VIEW public.v_campaign_audience
WITH (security_invoker = true) AS
SELECT DISTINCT campaign_id, contact_id, email, email_normalized, first_name, last_name
FROM (
  SELECT ccl.campaign_id, c.id AS contact_id, c.email, c.email_normalized, c.first_name, c.last_name
  FROM public.campaign_labels ccl
  JOIN public.contact_labels cl ON cl.label_id = ccl.label_id
  JOIN public.contacts c        ON c.id = cl.contact_id
  WHERE NOT EXISTS (
    SELECT 1 FROM public.unsubscribes u
    WHERE u.contact_id = c.id
      AND u.label_id = ccl.label_id
  )

  UNION

  SELECT cc.campaign_id, c.id AS contact_id, c.email, c.email_normalized, c.first_name, c.last_name
  FROM public.campaign_contacts cc
  JOIN public.contacts c ON c.id = cc.contact_id
) a
WHERE a.email IS NOT NULL
  AND a.email_normalized IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM public.contacts c
    WHERE c.id = a.contact_id AND c.marketing_status = 'subscribed'
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.unsubscribes u
    WHERE u.contact_id = a.contact_id
      AND u.label_id IS NULL
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.email_suppressions s
    WHERE s.email_normalized = a.email_normalized
  );
COMMENT ON VIEW public.v_campaign_audience IS
  'Resolved recipient list per campaign, minus unsubscribes (global AND per-topic), suppressions and non-subscribed marketing_status. security_invoker: runs as the caller. The send path uses the service-role client and is unaffected.';
REVOKE ALL ON public.v_campaign_audience FROM PUBLIC, anon;
GRANT ALL ON public.v_campaign_audience TO authenticated, service_role;

-- Snapshot of the original, for the exact-restore check.
CREATE TABLE public._orig_view AS
SELECT pg_get_viewdef('public.v_campaign_audience'::regclass, true) AS def,
       (SELECT reloptions::text FROM pg_class WHERE oid = 'public.v_campaign_audience'::regclass) AS opts,
       (SELECT relacl::text FROM pg_class WHERE oid = 'public.v_campaign_audience'::regclass) AS acl,
       obj_description('public.v_campaign_audience'::regclass) AS cmt,
       (SELECT string_agg(attname || ':' || format_type(atttypid, atttypmod), ',' ORDER BY attnum)
          FROM pg_attribute WHERE attrelid = 'public.v_campaign_audience'::regclass AND attnum > 0 AND NOT attisdropped) AS cols;

-- prod's pg_get_viewdef(true), captured 10 Dec 2026 with SELECT only: the replay of
-- main's migration 234 above must deparse to exactly this.
DO $$
DECLARE
  prod text := $prod$ SELECT DISTINCT campaign_id,
    contact_id,
    email,
    email_normalized,
    first_name,
    last_name
   FROM ( SELECT ccl.campaign_id,
            c.id AS contact_id,
            c.email,
            c.email_normalized,
            c.first_name,
            c.last_name
           FROM campaign_labels ccl
             JOIN contact_labels cl ON cl.label_id = ccl.label_id
             JOIN contacts c ON c.id = cl.contact_id
          WHERE NOT (EXISTS ( SELECT 1
                   FROM unsubscribes u
                  WHERE u.contact_id = c.id AND u.label_id = ccl.label_id))
        UNION
         SELECT cc.campaign_id,
            c.id AS contact_id,
            c.email,
            c.email_normalized,
            c.first_name,
            c.last_name
           FROM campaign_contacts cc
             JOIN contacts c ON c.id = cc.contact_id) a
  WHERE email IS NOT NULL AND email_normalized IS NOT NULL AND (EXISTS ( SELECT 1
           FROM contacts c
          WHERE c.id = a.contact_id AND c.marketing_status = 'subscribed'::text)) AND NOT (EXISTS ( SELECT 1
           FROM unsubscribes u
          WHERE u.contact_id = a.contact_id AND u.label_id IS NULL)) AND NOT (EXISTS ( SELECT 1
           FROM email_suppressions s
          WHERE s.email_normalized = a.email_normalized));$prod$;
  mine text;
BEGIN
  SELECT def INTO mine FROM public._orig_view;
  IF regexp_replace(mine, '\s+', ' ', 'g') IS DISTINCT FROM regexp_replace(prod, '\s+', ' ', 'g') THEN
    RAISE EXCEPTION 'FAIL migration 234 replay does not deparse to prod''s v_campaign_audience';
  END IF;
  RAISE NOTICE 'PASS main (migration 234) deparses to the same text as prod''s v_campaign_audience';
END $$;


-- Extra stand-ins that 505 reads.
ALTER TABLE public.contacts ADD COLUMN country text, ADD COLUMN consent_basis text;
UPDATE public.contacts SET consent_basis = 'consent';
CREATE FUNCTION public.set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
CREATE TABLE public.contact_lists (id uuid PRIMARY KEY, name text NOT NULL);
CREATE TABLE public.contact_list_members (list_id uuid NOT NULL, contact_id uuid NOT NULL, PRIMARY KEY (list_id, contact_id));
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
GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;

-- ======================================================================
-- Apply 510, 511, 505; snapshot 505's views; apply 512 twice
-- ======================================================================
\ir ../migrations/510_comms_interest_pages.sql
\ir ../migrations/511_comms_interest_audience_guard.sql
\ir ../migrations/505_comms_segments.sql

CREATE FUNCTION pg_temp.snap(rel text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT concat_ws(' | ', pg_get_viewdef(rel::regclass, true),
         (SELECT reloptions::text FROM pg_class WHERE oid = rel::regclass),
         (SELECT relacl::text FROM pg_class WHERE oid = rel::regclass),
         obj_description(rel::regclass),
         (SELECT string_agg(attname || ':' || format_type(atttypid, atttypmod), ',' ORDER BY attnum)
            FROM pg_attribute WHERE attrelid = rel::regclass AND attnum > 0 AND NOT attisdropped))
$$;
CREATE TABLE public._snap505 AS
SELECT pg_temp.snap('public.v_campaign_audience_candidates') AS cand,
       pg_temp.snap('public.v_campaign_audience_v2') AS v2,
       pg_get_functiondef('public.campaign_audience_breakdown(uuid)'::regprocedure) AS bd,
       (SELECT proacl::text FROM pg_proc WHERE oid = 'public.campaign_audience_breakdown(uuid)'::regprocedure) AS bdacl;

\ir ../migrations/512_comms_interest_audience_guard_v2.sql
\ir ../migrations/512_comms_interest_audience_guard_v2.sql

DO $$
DECLARE o record;
BEGIN
  SELECT * INTO o FROM public._snap505;
  IF split_part(pg_temp.snap('public.v_campaign_audience_candidates'), ' | ', 2) IS DISTINCT FROM split_part(o.cand, ' | ', 2)
     OR split_part(pg_temp.snap('public.v_campaign_audience_candidates'), ' | ', 3) IS DISTINCT FROM split_part(o.cand, ' | ', 3)
     OR split_part(pg_temp.snap('public.v_campaign_audience_candidates'), ' | ', 5) IS DISTINCT FROM split_part(o.cand, ' | ', 5) THEN
    RAISE EXCEPTION 'FAIL 512 changed the candidates view options, ACL or columns';
  END IF;
  IF pg_temp.snap('public.v_campaign_audience_v2') IS DISTINCT FROM o.v2
     OR pg_get_functiondef('public.campaign_audience_breakdown(uuid)'::regprocedure) IS DISTINCT FROM o.bd THEN
    RAISE EXCEPTION 'FAIL 512 changed v_campaign_audience_v2 or campaign_audience_breakdown';
  END IF;
  RAISE NOTICE 'PASS 512 applied twice; candidates keeps its columns, security_invoker and ACL; v2 and breakdown untouched';
END $$;

-- ======================================================================
-- Fixtures (fake data). Labels L1, L2. Pages A and B share L1; page C uses L2.
-- ======================================================================
INSERT INTO public.labels (id, slug, name) VALUES
  ('00000000-0000-0000-0000-0000000000b1', 'topic-one', 'Topic one'),
  ('00000000-0000-0000-0000-0000000000b2', 'topic-two', 'Topic two');
INSERT INTO public.comms_interest_pages (id, slug, label_id, title, created_by) VALUES
  ('00000000-0000-0000-0000-0000000000d1', 'page-a', '00000000-0000-0000-0000-0000000000b1', 'A', NULL),
  ('00000000-0000-0000-0000-0000000000d2', 'page-b', '00000000-0000-0000-0000-0000000000b1', 'B', NULL),
  ('00000000-0000-0000-0000-0000000000d3', 'page-c', '00000000-0000-0000-0000-0000000000b2', 'C', NULL);
INSERT INTO public.campaigns (id, name) VALUES
  ('00000000-0000-0000-0000-0000000000e1', 'C1 label L1'),
  ('00000000-0000-0000-0000-0000000000e2', 'C2 labels L1+L2'),
  ('00000000-0000-0000-0000-0000000000e3', 'C3 hand-picked only'),
  ('00000000-0000-0000-0000-0000000000e4', 'C4 label L2 + hand-picked'),
  ('00000000-0000-0000-0000-0000000000e5', 'C5 label L1 + hand-picked');
INSERT INTO public.campaign_labels VALUES
  ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000b1'),
  ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000b1'),
  ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000b2'),
  ('00000000-0000-0000-0000-0000000000e4', '00000000-0000-0000-0000-0000000000b2'),
  ('00000000-0000-0000-0000-0000000000e5', '00000000-0000-0000-0000-0000000000b1');

-- contact ids: ...0000c01 .. c16
CREATE FUNCTION pg_temp.cid(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('00000000-0000-0000-0000-000000000c' || lpad(n::text, 2, '0'))::uuid $$;
INSERT INTO public.contacts (id, email, email_normalized, marketing_status)
  SELECT pg_temp.cid(i), 'c' || i || '@example.test', 'c' || i || '@example.test',
         CASE WHEN i = 16 THEN 'pending' ELSE 'subscribed' END
    FROM generate_series(1, 24) i;

-- label memberships: (contact, label, added_via)
INSERT INTO public.contact_labels (contact_id, label_id, added_via) VALUES
  (pg_temp.cid(1),  '00000000-0000-0000-0000-0000000000b1', 'interest:page-a'),   -- new, unticked
  (pg_temp.cid(2),  '00000000-0000-0000-0000-0000000000b1', 'manual:staff-add'),  -- had it first
  (pg_temp.cid(3),  '00000000-0000-0000-0000-0000000000b1', 'interest:page-a'),   -- ticked
  (pg_temp.cid(4),  '00000000-0000-0000-0000-0000000000b1', 'interest:page-a'),   -- unticked, later opt-in
  (pg_temp.cid(5),  '00000000-0000-0000-0000-0000000000b1', 'interest:page-a'),   -- unticked, earlier opt-in
  (pg_temp.cid(6),  '00000000-0000-0000-0000-0000000000b1', 'interest:page-a'),   -- opt-in then muted
  (pg_temp.cid(7),  '00000000-0000-0000-0000-0000000000b1', 'interest_page'),     -- legacy added_via
  (pg_temp.cid(8),  '00000000-0000-0000-0000-0000000000b1', 'interest:page-a'),   -- unticked A, ticked B
  (pg_temp.cid(9),  '00000000-0000-0000-0000-0000000000b1', 'interest:page-a'),   -- hand-picked on C5
  (pg_temp.cid(10), '00000000-0000-0000-0000-0000000000b1', 'interest:page-a'),   -- hand-picked on C3 (no labels)
  (pg_temp.cid(11), '00000000-0000-0000-0000-0000000000b1', 'interest:page-a'),   -- hand-picked on C4 (other topic)
  (pg_temp.cid(12), '00000000-0000-0000-0000-0000000000b1', 'interest:page-a'),   -- ticked + global unsubscribe
  (pg_temp.cid(13), '00000000-0000-0000-0000-0000000000b1', 'interest:page-a'),   -- ticked + suppressed
  (pg_temp.cid(14), '00000000-0000-0000-0000-0000000000b1', 'interest:page-a'),   -- L1 via interest, L2 via staff
  (pg_temp.cid(14), '00000000-0000-0000-0000-0000000000b2', 'manual:staff-add'),
  (pg_temp.cid(15), '00000000-0000-0000-0000-0000000000b1', 'interest:page-a'),   -- ticked + per-label unsubscribe
  (pg_temp.cid(16), '00000000-0000-0000-0000-0000000000b1', 'interest:page-a');   -- unticked, pending

INSERT INTO public.comms_interest_signups (page_id, contact_id, keep_updated) VALUES
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(1),  false),
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(2),  false),
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(3),  true),
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(4),  false),
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(5),  false),
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(6),  false),
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(7),  false),
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(8),  false),
  ('00000000-0000-0000-0000-0000000000d2', pg_temp.cid(8),  true),
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(9),  false),
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(10), false),
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(11), false),
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(12), true),
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(13), true),
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(14), false),
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(15), true),
  ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(16), false);

INSERT INTO public.consent_events (contact_id, at, kind, label_id) VALUES
  (pg_temp.cid(4), now() + interval '1 hour', 'opted_in',    '00000000-0000-0000-0000-0000000000b1'),  -- later
  (pg_temp.cid(5), now() - interval '2 day',  'confirmed',   '00000000-0000-0000-0000-0000000000b1'),  -- earlier
  (pg_temp.cid(6), now() - interval '2 day',  'opted_in',    '00000000-0000-0000-0000-0000000000b1'),
  (pg_temp.cid(6), now() - interval '1 day',  'muted_topic', '00000000-0000-0000-0000-0000000000b1');  -- withdrawn
INSERT INTO public.campaign_contacts VALUES
  ('00000000-0000-0000-0000-0000000000e5', pg_temp.cid(9)),
  ('00000000-0000-0000-0000-0000000000e3', pg_temp.cid(10)),
  ('00000000-0000-0000-0000-0000000000e4', pg_temp.cid(11));
INSERT INTO public.unsubscribes (contact_id, label_id) VALUES
  (pg_temp.cid(12), NULL),
  (pg_temp.cid(15), '00000000-0000-0000-0000-0000000000b1');
INSERT INTO public.email_suppressions VALUES ('c13@example.test', 'hard_bounce');

CREATE FUNCTION pg_temp.audience(p_campaign text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT coalesce(string_agg(right(contact_id::text, 2)::int::text, ',' ORDER BY right(contact_id::text, 2)::int), '')
    FROM public.v_campaign_audience WHERE campaign_id = ('00000000-0000-0000-0000-0000000000' || p_campaign)::uuid
$$;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;

-- Lists and a segment (505 sources). List LS1 holds 1 (unticked L1) and 2.
INSERT INTO public.contact_lists VALUES ('00000000-0000-0000-0000-0000000000f1', 'Synthetic list');
INSERT INTO public.contact_list_members VALUES
  ('00000000-0000-0000-0000-0000000000f1', pg_temp.cid(1)),
  ('00000000-0000-0000-0000-0000000000f1', pg_temp.cid(2));
INSERT INTO public.campaigns (id, name) VALUES
  ('00000000-0000-0000-0000-0000000000e6', 'C6 label L1 + list'),
  ('00000000-0000-0000-0000-0000000000e7', 'C7 list only'),
  ('00000000-0000-0000-0000-0000000000e8', 'C8 segment has_label L1, no labels');
INSERT INTO public.campaign_labels VALUES ('00000000-0000-0000-0000-0000000000e6', '00000000-0000-0000-0000-0000000000b1');
INSERT INTO public.campaign_lists (campaign_id, list_id) VALUES
  ('00000000-0000-0000-0000-0000000000e6', '00000000-0000-0000-0000-0000000000f1'),
  ('00000000-0000-0000-0000-0000000000e7', '00000000-0000-0000-0000-0000000000f1');
INSERT INTO public.segments (id, name, rule) VALUES
  ('00000000-0000-0000-0000-0000000000f2', 'Has L1', '{"type":"has_label","label_id":"00000000-0000-0000-0000-0000000000b1"}');
INSERT INTO public.campaign_segments (campaign_id, segment_id) VALUES ('00000000-0000-0000-0000-0000000000e8', '00000000-0000-0000-0000-0000000000f2');

CREATE FUNCTION pg_temp.v2(p_campaign text) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT coalesce(string_agg(right(contact_id::text, 2)::int::text, ',' ORDER BY right(contact_id::text, 2)::int), '')
    FROM public.v_campaign_audience_v2 WHERE campaign_id = ('00000000-0000-0000-0000-0000000000' || p_campaign)::uuid
$$;
CREATE FUNCTION pg_temp.why(p_campaign text, n int) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT coalesce(exclusion_reason, 'included') FROM public.v_campaign_audience_candidates
   WHERE campaign_id = ('00000000-0000-0000-0000-0000000000' || p_campaign)::uuid AND contact_id = pg_temp.cid(n)
$$;
CREATE FUNCTION pg_temp.parity() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT string_agg(c || ':' || pg_temp.audience(c) || '/' || pg_temp.v2(c), ' ')
    FROM unnest(ARRAY['e1', 'e2', 'e3', 'e4', 'e5']) c
   WHERE pg_temp.audience(c) IS DISTINCT FROM pg_temp.v2(c)
$$;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;

SET ROLE service_role;
DO $$
DECLARE bad text; got text;
BEGIN
  bad := pg_temp.parity();
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'FAIL v2 differs from v1 (v1/v2): %', bad; END IF;
  RAISE NOTICE 'PASS v2 = v1 for every label / hand-picked campaign (guard, prior members, opt-ins, hand-picks): C1 = %', pg_temp.v2('e1');
  IF pg_temp.why('e1', 1) <> 'no_topic_consent' OR pg_temp.why('e1', 7) <> 'no_topic_consent'
     OR pg_temp.why('e1', 2) <> 'included' OR pg_temp.why('e1', 3) <> 'included'
     OR pg_temp.why('e1', 4) <> 'included' OR pg_temp.why('e1', 5) <> 'included' OR pg_temp.why('e1', 6) <> 'no_topic_consent'
     OR pg_temp.why('e1', 15) IS NOT NULL OR pg_temp.why('e1', 16) <> 'not_subscribed'
     OR pg_temp.why('e5', 9) <> 'no_topic_consent' OR pg_temp.why('e3', 10) <> 'included' OR pg_temp.why('e4', 11) <> 'included'
     OR pg_temp.why('e2', 14) <> 'included' OR pg_temp.why('e1', 14) <> 'no_topic_consent' THEN
    RAISE EXCEPTION 'FAIL reasons: 1=% 2=% 6=% 7=% 15=% 16=% e5/9=% e3/10=% e4/11=% e2/14=% e1/14=%',
      pg_temp.why('e1', 1), pg_temp.why('e1', 2), pg_temp.why('e1', 6), pg_temp.why('e1', 7), pg_temp.why('e1', 15),
      pg_temp.why('e1', 16), pg_temp.why('e5', 9), pg_temp.why('e3', 10), pg_temp.why('e4', 11), pg_temp.why('e2', 14), pg_temp.why('e1', 14);
  END IF;
  RAISE NOTICE 'PASS reasons: unticked new sign-ups (1, 7 legacy, 6 withdrawn, 14 on L1) = no_topic_consent; prior member 2, ticked 3, later/earlier opt-in 4/5 included; hand-picked 9 on its topic blocked, 10 (no-label campaign) and 11 (other topic) included; pending 16 not_subscribed';
  IF pg_temp.why('e6', 1) <> 'no_topic_consent' OR pg_temp.why('e6', 2) <> 'included'
     OR pg_temp.why('e7', 1) <> 'included' OR pg_temp.why('e8', 1) <> 'included' THEN
    RAISE EXCEPTION 'FAIL list/segment: e6/1=% e6/2=% e7/1=% e8/1=%', pg_temp.why('e6', 1), pg_temp.why('e6', 2), pg_temp.why('e7', 1), pg_temp.why('e8', 1);
  END IF;
  RAISE NOTICE 'PASS lists and segments are treated like hand-picks: blocked on a campaign whose label is their unticked topic (C6), not on a list-only (C7) or segment-only campaign with no labels (C8)';
  SELECT string_agg(reason || '=' || contacts, ',' ORDER BY reason) INTO got FROM public.campaign_audience_breakdown('00000000-0000-0000-0000-0000000000e1');
  IF got <> 'included=5,no_topic_consent=7,not_subscribed=1,suppressed_hard_bounce=1' THEN
    RAISE EXCEPTION 'FAIL breakdown C1: %', got;
  END IF;
  RAISE NOTICE 'PASS campaign_audience_breakdown(C1) = %', got;
END $$;
RESET ROLE;

-- ======================================================================
-- Topic-only re-subscribe (design D). Contacts 17..24 unsubscribed from
-- everything first (the prod trigger removes their labels and sets
-- unsubscribed_all), then ticked on page A (label L1).
-- ======================================================================
INSERT INTO public.contact_labels (contact_id, label_id, added_via)
  SELECT pg_temp.cid(i), '00000000-0000-0000-0000-0000000000b2', 'csv:old' FROM generate_series(17, 24) i;
INSERT INTO public.unsubscribes (contact_id, label_id, source, reason)
  SELECT pg_temp.cid(i), NULL, 'preferences_page', 'all' FROM generate_series(17, 23) i;
INSERT INTO public.consent_events (contact_id, at, kind, label_id, source)
  SELECT pg_temp.cid(i), now() - interval '10 day', 'unsubscribed', NULL, 'preferences_page' FROM generate_series(17, 23) i;
-- contact 24 is an ordinary subscribed contact with an allow row (used for the later-global test)

-- What the server does on the tick (service role): label, ticked sign-up,
-- opted_in event, allow row. No change to marketing_status or the global row.
SET ROLE service_role;
CREATE FUNCTION pg_temp.tick(n int) RETURNS void LANGUAGE plpgsql AS $$
DECLARE ev uuid;
BEGIN
  INSERT INTO public.contact_labels (contact_id, label_id, added_via)
    VALUES (pg_temp.cid(n), '00000000-0000-0000-0000-0000000000b1', 'interest:page-a') ON CONFLICT DO NOTHING;
  INSERT INTO public.comms_interest_signups (page_id, contact_id, keep_updated)
    VALUES ('00000000-0000-0000-0000-0000000000d1', pg_temp.cid(n), true);
  INSERT INTO public.consent_events (contact_id, kind, label_id, source)
    VALUES (pg_temp.cid(n), 'opted_in', '00000000-0000-0000-0000-0000000000b1', 'web_form') RETURNING id INTO ev;
  INSERT INTO public.contact_topic_optins (contact_id, label_id, source, consent_event_id)
    VALUES (pg_temp.cid(n), '00000000-0000-0000-0000-0000000000b1', 'interest:page-a', ev);
END $$;
SELECT pg_temp.tick(i) FROM generate_series(17, 24) i;
RESET ROLE;
-- a later CSV import puts 17 back on L2 (another topic); hand-pick 17 onto C3 and C4
INSERT INTO public.contact_labels (contact_id, label_id, added_via) VALUES (pg_temp.cid(17), '00000000-0000-0000-0000-0000000000b2', 'csv:later');
INSERT INTO public.campaign_contacts VALUES ('00000000-0000-0000-0000-0000000000e3', pg_temp.cid(17)), ('00000000-0000-0000-0000-0000000000e4', pg_temp.cid(17));
INSERT INTO public.email_suppressions VALUES ('c21@example.test', 'complaint');


SET ROLE service_role;
DO $$
DECLARE bad text;
BEGIN
  bad := pg_temp.parity();
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'FAIL v2 differs from v1 with topic allows (v1/v2): %', bad; END IF;
  IF pg_temp.why('e1', 17) <> 'included' OR pg_temp.why('e1', 21) <> 'suppressed_complaint'
     OR pg_temp.why('e4', 17) <> 'unsubscribed' OR pg_temp.why('e3', 17) <> 'unsubscribed'
     OR pg_temp.why('e6', 17) <> 'included' THEN
    RAISE EXCEPTION 'FAIL allow reasons: e1/17=% e1/21=% e4/17=% e3/17=% e6/17=%',
      pg_temp.why('e1', 17), pg_temp.why('e1', 21), pg_temp.why('e4', 17), pg_temp.why('e3', 17), pg_temp.why('e6', 17);
  END IF;
  RAISE NOTICE 'PASS topic-only allow in v2: 17 included for L1 (C1, C6), still unsubscribed for L2 (C4) and as a hand-pick (C3); suppressed 21 excluded; v2 = v1  [C1 = %]', pg_temp.v2('e1');
END $$;
RESET ROLE;

-- 18: "unsubscribe from all" again. The unique global row makes the upsert a
-- no-op (no trigger), but the preferences route writes an 'unsubscribed' event.
INSERT INTO public.unsubscribes (contact_id, label_id, source) VALUES (pg_temp.cid(18), NULL, 'preferences_page') ON CONFLICT DO NOTHING;
INSERT INTO public.consent_events (contact_id, kind, label_id, source) VALUES (pg_temp.cid(18), 'unsubscribed', NULL, 'preferences_page');
-- 19: backstop. An allow row that is OLDER than a later withdrawal event the
-- trigger never saw (e.g. written with an old granted_at after the event).
DELETE FROM public.contact_topic_optins WHERE contact_id = pg_temp.cid(19);
INSERT INTO public.consent_events (contact_id, at, kind, label_id, source) VALUES (pg_temp.cid(19), now() - interval '1 hour', 'objected', NULL, 'complaint');
SET ROLE service_role;
INSERT INTO public.contact_topic_optins (contact_id, label_id, granted_at, source)
  VALUES (pg_temp.cid(19), '00000000-0000-0000-0000-0000000000b1', now() - interval '2 hour', 'interest:page-a');
RESET ROLE;
-- 20: topic unsubscribe of L1 from the preferences page
INSERT INTO public.unsubscribes (contact_id, label_id, source) VALUES (pg_temp.cid(20), '00000000-0000-0000-0000-0000000000b1', 'preferences_page');
-- 22: address starts bouncing (marketing_status -> bounced)
UPDATE public.contacts SET marketing_status = 'bounced' WHERE id = pg_temp.cid(22);
-- 23: staff remove the L1 label (the prod trigger records a per-label unsubscribe)
DELETE FROM public.contact_labels WHERE contact_id = pg_temp.cid(23) AND label_id = '00000000-0000-0000-0000-0000000000b1';
-- 24: was subscribed with an allow row, now unsubscribes from everything (new global row)
INSERT INTO public.unsubscribes (contact_id, label_id, source) VALUES (pg_temp.cid(24), NULL, 'preferences_page');


SET ROLE service_role;
DO $$
DECLARE bad text;
BEGIN
  bad := pg_temp.parity();
  IF bad IS NOT NULL THEN RAISE EXCEPTION 'FAIL v2 differs from v1 after revocations (v1/v2): %', bad; END IF;
  IF pg_temp.v2('e1') <> '2,3,4,5,8,17' OR pg_temp.why('e1', 19) <> 'unsubscribed' OR pg_temp.why('e1', 22) <> 'unsubscribed' THEN
    RAISE EXCEPTION 'FAIL after revocations: C1 = %, 19 = %, 22 = %', pg_temp.v2('e1'), pg_temp.why('e1', 19), pg_temp.why('e1', 22);
  END IF;
  RAISE NOTICE 'PASS after revocations v2 = v1: only 17 keeps L1; 19 ignored by the backstop (unsubscribed); 22 bounced, allow gone (unsubscribed again)  [C1 = %]', pg_temp.v2('e1');
END $$;
RESET ROLE;

-- ======================================================================
-- Access: the views stay security_invoker
-- ======================================================================
SET ROLE anon;
DO $$ BEGIN
  BEGIN PERFORM 1 FROM public.v_campaign_audience_v2;
    RAISE EXCEPTION 'FAIL anon read v2';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS anon cannot read v2';
END $$;
RESET ROLE;
SET ROLE authenticated;
DO $$
DECLARE n int;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a5', false);
  SELECT count(*) INTO n FROM public.v_campaign_audience_candidates;
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL ordinary user sees % candidate rows', n; END IF;
  PERFORM set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a3', false);
  IF pg_temp.v2('e1') <> '2,3,4,5,8,17' THEN RAISE EXCEPTION 'FAIL staff sees v2 C1 = %', pg_temp.v2('e1'); END IF;
  PERFORM set_config('request.jwt.claim.sub', '', false);
  RAISE NOTICE 'PASS ordinary signed-in user sees no candidates (RLS, no error); campaigns.read staff see the same v2 as the service role';
END $$;
RESET ROLE;

-- ======================================================================
-- Rollback 512 (twice): exact restore of 505's candidates view; re-apply
-- ======================================================================
\ir ../rollbacks/512_comms_interest_audience_guard_v2.sql
\ir ../rollbacks/512_comms_interest_audience_guard_v2.sql
DO $$
DECLARE o record;
BEGIN
  SELECT * INTO o FROM public._snap505;
  IF pg_temp.snap('public.v_campaign_audience_candidates') IS DISTINCT FROM o.cand THEN
    RAISE EXCEPTION 'FAIL rollback 512 is not an exact restore of the candidates view';
  END IF;
  IF pg_temp.snap('public.v_campaign_audience_v2') IS DISTINCT FROM o.v2
     OR pg_get_functiondef('public.campaign_audience_breakdown(uuid)'::regprocedure) IS DISTINCT FROM o.bd
     OR (SELECT proacl::text FROM pg_proc WHERE oid = 'public.campaign_audience_breakdown(uuid)'::regprocedure) IS DISTINCT FROM o.bdacl THEN
    RAISE EXCEPTION 'FAIL rollback 512 changed v2 or breakdown';
  END IF;
  IF pg_temp.why('e1', 1) <> 'included' THEN RAISE EXCEPTION 'FAIL after rollback 505 view should include 1'; END IF;
  RAISE NOTICE 'PASS rollback 512 restores 505''s candidates view exactly (definition, options, ACL, comment, columns); v2 and breakdown identical; 505 behaviour back (1 included)';
END $$;
CREATE TABLE public._rows505 AS SELECT campaign_id, contact_id, via, exclusion_reason FROM public.v_campaign_audience_candidates;
\ir ../migrations/512_comms_interest_audience_guard_v2.sql
SET ROLE service_role;
DO $$ BEGIN
  IF pg_temp.parity() IS NOT NULL OR pg_temp.v2('e1') <> '2,3,4,5,8,17' OR pg_temp.why('e1', 1) <> 'no_topic_consent' THEN
    RAISE EXCEPTION 'FAIL after re-apply: %', coalesce(pg_temp.parity(), pg_temp.v2('e1'));
  END IF;
  RAISE NOTICE 'PASS re-apply 512: same answers, v2 = v1';
END $$;
RESET ROLE;
DO $$
DECLARE n int; stray int;
BEGIN
  SELECT count(*) INTO n FROM (
    (SELECT * FROM public._rows505 EXCEPT SELECT campaign_id, contact_id, via, exclusion_reason FROM public.v_campaign_audience_candidates)
    UNION ALL
    (SELECT campaign_id, contact_id, via, exclusion_reason FROM public.v_campaign_audience_candidates EXCEPT SELECT * FROM public._rows505)) d;
  SELECT count(*) INTO stray FROM (
    SELECT contact_id FROM (SELECT * FROM public._rows505 EXCEPT SELECT campaign_id, contact_id, via, exclusion_reason FROM public.v_campaign_audience_candidates) x
     WHERE NOT EXISTS (SELECT 1 FROM public.contact_labels cl WHERE cl.contact_id = x.contact_id AND (cl.added_via = 'interest_page' OR cl.added_via LIKE 'interest:%'))
       AND NOT EXISTS (SELECT 1 FROM public.contact_topic_optins o WHERE o.contact_id = x.contact_id)) y;
  IF stray > 0 OR (SELECT count(*) FROM public._rows505) <> (SELECT count(*) FROM public.v_campaign_audience_candidates) THEN
    RAISE EXCEPTION 'FAIL 512 changed rows for contacts with no interest label or allow row (% rows)', stray;
  END IF;
  RAISE NOTICE 'PASS 512 vs 505 on the same data: same candidate rows; the % changed reasons all belong to interest-labelled or allowed contacts', n / 2;
END $$;

-- 511 cannot be rolled back while 512 is in place (512's view uses its helpers).
DO $$ BEGIN
  BEGIN
    DROP FUNCTION public.interest_topic_unconsented(uuid, uuid);
    RAISE EXCEPTION 'FAIL 511 helper could be dropped under 512';
  EXCEPTION WHEN dependent_objects_still_exist THEN NULL; END;
  RAISE NOTICE 'PASS 511 helpers are protected while 512 is applied (roll back 512 first)';
END $$;

SELECT 'ALL PASS' AS result;
