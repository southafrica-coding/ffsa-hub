-- supabase/scripts/tests/departments_rls_index_hardening_stub.sql
-- Self-contained LOCAL PG 17 verification for
-- supabase/migrations/538_departments_rls_index_hardening.sql
--
-- LOCAL ONLY. Never run against prod or preview (preview shares the prod DB).
--
-- 100% self-contained: creates the Supabase-style roles and auth.uid(), a stub
-- of the touched tables (columns, keys, indexes, grants and RLS policies copied
-- from prod thodakhvkcodfystnkxa on 23 Dec 2026) and the seed personas, then
-- drives every phase itself with \ir:
--   stub -> seed -> phase=before -> apply 538 -> phase=after
--        -> re-apply 538 -> phase=after_reapply -> rollback -> phase=rolledback
-- Every check prints PASS or FAIL; the script raises if any check fails.
--
-- One command, from the repo root, on a fresh empty PG 17 database:
--   psql -X -d <fresh_db> -v ON_ERROR_STOP=1 -f supabase/scripts/tests/departments_rls_index_hardening_stub.sql
-- Without the ops_access_* tables (feat/departments-services before the main sync):
--   psql -X -d <fresh_db> -v ON_ERROR_STOP=1 -v ops_access=0 -f supabase/scripts/tests/departments_rls_index_hardening_stub.sql
--
-- Optional schema-dump comparison (run outside this script):
--   pg_dump -s --no-owner <db>   after the stub, after re-apply vs after apply,
--   and after rollback vs after the stub.

\set ON_ERROR_STOP 1
\if :{?ops_access}
\else
\set ops_access 1
\endif

-- ─────────────────────────────────────────────────────────────────────────────
-- Roles, auth schema
-- ─────────────────────────────────────────────────────────────────────────────
DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END
$roles$;

CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  select
  coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- Tables
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.users (
  id uuid PRIMARY KEY,
  email text,
  is_active boolean NOT NULL DEFAULT true,
  contact_id uuid
);

CREATE TABLE public.roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  display_name text NOT NULL
);
CREATE TABLE public.user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  role_id uuid NOT NULL REFERENCES public.roles(id) ON DELETE CASCADE,
  scope_type text CHECK (scope_type IS NULL OR scope_type = ANY (ARRAY['program','team','event'])),
  scope_id uuid
);
CREATE TABLE public.permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  module text NOT NULL,
  key text NOT NULL UNIQUE,
  display_name text NOT NULL
);
CREATE TABLE public.role_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role_id uuid NOT NULL REFERENCES public.roles(id) ON DELETE CASCADE,
  permission_id uuid NOT NULL REFERENCES public.permissions(id) ON DELETE CASCADE
);
CREATE TABLE public.user_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  permission_id uuid NOT NULL REFERENCES public.permissions(id) ON DELETE CASCADE,
  scope_type text CHECK (scope_type IS NULL OR scope_type = ANY (ARRAY['program','team','event'])),
  scope_id uuid
);

CREATE TABLE public.contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  first_name text NOT NULL,
  last_name text NOT NULL,
  email text,
  status text NOT NULL DEFAULT 'active',
  marketing_status text NOT NULL DEFAULT 'subscribed',
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.users ADD CONSTRAINT users_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES public.contacts(id) ON DELETE SET NULL;

CREATE TABLE public.contact_emails (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  email text NOT NULL
);
CREATE INDEX contact_emails_contact_idx ON public.contact_emails (contact_id);
CREATE TABLE public.contact_phones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  phone text NOT NULL
);
CREATE INDEX contact_phones_contact_idx ON public.contact_phones (contact_id);
CREATE TABLE public.labels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  name text NOT NULL
);
CREATE TABLE public.contact_labels (
  contact_id uuid NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  label_id uuid NOT NULL REFERENCES public.labels(id) ON DELETE CASCADE,
  added_at timestamptz NOT NULL DEFAULT now(),
  added_via text NOT NULL,
  added_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  PRIMARY KEY (contact_id, label_id)
);
CREATE INDEX idx_contact_labels_contact ON public.contact_labels (contact_id);
CREATE INDEX idx_contact_labels_label ON public.contact_labels (label_id);

CREATE TABLE public.events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  start_date date NOT NULL,
  created_by uuid NOT NULL REFERENCES public.users(id)
);
CREATE TABLE public.event_registrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id uuid NOT NULL REFERENCES public.contacts(id),
  event_id uuid NOT NULL REFERENCES public.events(id),
  status text NOT NULL DEFAULT 'pending',
  order_id uuid,
  UNIQUE (contact_id, event_id)
);
CREATE INDEX idx_event_registrations_event ON public.event_registrations (event_id);
CREATE INDEX idx_event_registrations_person ON public.event_registrations (contact_id);
CREATE INDEX idx_event_registrations_order ON public.event_registrations (order_id) WHERE order_id IS NOT NULL;

CREATE TABLE public.staff_ministries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  description text,
  is_active boolean NOT NULL DEFAULT true,
  parent_id uuid REFERENCES public.staff_ministries(id),
  ends_on date,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.staff_ministry_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_ministry_id uuid NOT NULL REFERENCES public.staff_ministries(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  member_role text NOT NULL DEFAULT 'member' CHECK (member_role IN ('member','leader')),
  is_point_leader boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active',
  added_by uuid REFERENCES public.users(id),
  approved_by uuid REFERENCES public.users(id),
  role_title text,
  UNIQUE (staff_ministry_id, user_id)
);
CREATE INDEX idx_staff_ministry_members_ministry ON public.staff_ministry_members (staff_ministry_id, member_role);
CREATE TABLE public.staff_ministry_subcategories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_ministry_id uuid NOT NULL REFERENCES public.staff_ministries(id) ON DELETE CASCADE,
  name text NOT NULL
);
CREATE TABLE public.staff_ministry_member_subcategories (
  membership_id uuid NOT NULL REFERENCES public.staff_ministry_members(id) ON DELETE CASCADE,
  subcategory_id uuid NOT NULL REFERENCES public.staff_ministry_subcategories(id) ON DELETE CASCADE,
  is_point_leader boolean NOT NULL DEFAULT false,
  PRIMARY KEY (membership_id, subcategory_id)
);
CREATE TABLE public.staff_ministry_membership_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  membership_id uuid NOT NULL,
  staff_ministry_id uuid NOT NULL,
  user_id uuid NOT NULL,
  member_role text NOT NULL
);

CREATE TABLE public.ops_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  area text NOT NULL,
  title text NOT NULL,
  details text,
  status text NOT NULL DEFAULT 'new',
  owner_user_id uuid,
  source text NOT NULL DEFAULT 'hub',
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.ops_item_updates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL REFERENCES public.ops_items(id) ON DELETE CASCADE,
  author_user_id uuid,
  kind text NOT NULL,
  note text
);
CREATE TABLE public.visiting_teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  stage text NOT NULL DEFAULT 'enquiry',
  notes text,
  host_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL
);
CREATE TABLE public.ops_rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL
);
CREATE TABLE public.ops_room_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES public.ops_rooms(id) ON DELETE CASCADE,
  sent_by uuid,
  body text NOT NULL
);
CREATE TABLE public.ops_room_message_recipients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL REFERENCES public.ops_room_messages(id) ON DELETE CASCADE,
  user_id uuid,
  name text NOT NULL,
  why text NOT NULL,
  delivered boolean NOT NULL
);
CREATE TABLE public.ops_room_people (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES public.ops_rooms(id) ON DELETE CASCADE,
  user_id uuid,
  name text NOT NULL,
  role text NOT NULL DEFAULT 'resident',
  visiting_team_id uuid REFERENCES public.visiting_teams(id)
);
CREATE INDEX ops_room_people_room ON public.ops_room_people (room_id, role);
CREATE TABLE public.ops_reminder_log (
  item_id uuid NOT NULL REFERENCES public.ops_items(id) ON DELETE CASCADE,
  kind text NOT NULL,
  due_on date,
  user_id uuid REFERENCES public.users(id) ON DELETE CASCADE,
  sent_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.ops_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  maintenance_rules_days smallint NOT NULL DEFAULT 10,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.l10_headlines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL,
  body text NOT NULL,
  author_id uuid,
  source_meeting_id uuid,
  is_auto boolean NOT NULL DEFAULT false,
  recap_of_meeting_id uuid,
  department_id uuid NOT NULL
);
CREATE INDEX l10_headlines_recap_of_meeting_idx ON public.l10_headlines (recap_of_meeting_id) WHERE recap_of_meeting_id IS NOT NULL;
CREATE INDEX l10_headlines_team_department_idx ON public.l10_headlines (team_id, department_id);
CREATE TABLE public.rocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_ministry_id uuid NOT NULL,
  quarter text NOT NULL,
  title text NOT NULL,
  team_id uuid
);
CREATE INDEX rocks_ministry_quarter_idx ON public.rocks (staff_ministry_id, quarter);
CREATE INDEX rocks_team_quarter_idx ON public.rocks (team_id, quarter) WHERE team_id IS NOT NULL;

CREATE TABLE public.finance_orgs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE,
  name text NOT NULL
);
CREATE TABLE public.finance_projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.finance_orgs(id),
  name text NOT NULL
);
CREATE TABLE public.department_budget_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_ministry_id uuid NOT NULL REFERENCES public.staff_ministries(id) ON DELETE CASCADE,
  finance_project_id uuid REFERENCES public.finance_projects(id) ON DELETE SET NULL,
  budget_cents bigint NOT NULL DEFAULT 0 CHECK (budget_cents >= 0),
  spend_cents bigint NOT NULL DEFAULT 0 CHECK (spend_cents >= 0),
  currency text NOT NULL DEFAULT 'ZAR' CHECK (currency = 'ZAR'),
  updated_at timestamptz NOT NULL DEFAULT now()
);

\if :ops_access
CREATE TABLE public.ops_access_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  kind text NOT NULL,
  self_request_allowed boolean NOT NULL DEFAULT false,
  ministry_id uuid
);
CREATE TABLE public.ops_access_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.ops_access_groups(id),
  user_id uuid,
  full_name text NOT NULL,
  sponsor_id uuid,
  request_type text NOT NULL DEFAULT 'sponsored'
);
CREATE TABLE public.ops_access_acks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id uuid NOT NULL REFERENCES public.ops_access_members(id),
  signed_by uuid
);
CREATE TABLE public.ops_access_alarm_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid DEFAULT auth.uid(),
  command text NOT NULL
);
CREATE TABLE public.ops_access_alarm_state (
  area integer PRIMARY KEY,
  state text NOT NULL DEFAULT 'unknown'
);
CREATE TABLE public.ops_access_failed_lockups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  occurred_on date NOT NULL,
  person_name text NOT NULL,
  recorded_by uuid DEFAULT auth.uid()
);
\endif

-- ─────────────────────────────────────────────────────────────────────────────
-- Helper functions (prod definitions, 23 Dec 2026)
-- ─────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.has_any_role(required_roles text[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.is_active IS NOT FALSE)
  AND EXISTS (
    SELECT 1 FROM public.user_roles ur JOIN public.roles r ON r.id = ur.role_id
    WHERE ur.user_id = auth.uid() AND r.name = ANY (required_roles) AND ur.scope_type IS NULL);
$$;
CREATE FUNCTION public.has_role(required_role text, check_scope_type text DEFAULT NULL, check_scope_id uuid DEFAULT NULL) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.is_active IS NOT FALSE)
  AND EXISTS (
    SELECT 1 FROM public.user_roles ur JOIN public.roles r ON r.id = ur.role_id
    WHERE ur.user_id = auth.uid() AND r.name = required_role
      AND (ur.scope_type IS NULL
           OR (check_scope_type IS NOT NULL AND ur.scope_type = check_scope_type AND ur.scope_id = check_scope_id)));
$$;
CREATE FUNCTION public.has_permission(required_permission text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.is_active IS NOT FALSE)
  AND (
    EXISTS (
      SELECT 1 FROM public.user_permissions up JOIN public.permissions p ON p.id = up.permission_id
      WHERE up.user_id = auth.uid() AND p.key = required_permission
        AND (up.scope_type IS NULL OR (p.key NOT LIKE 'finance.%' AND p.key <> 'schools.templates.manage')))
    OR EXISTS (
      SELECT 1 FROM public.user_roles ur
      JOIN public.role_permissions rp ON rp.role_id = ur.role_id
      JOIN public.permissions p ON p.id = rp.permission_id
      WHERE ur.user_id = auth.uid() AND p.key = required_permission
        AND (ur.scope_type IS NULL OR (p.key NOT LIKE 'finance.%' AND p.key <> 'schools.templates.manage'))));
$$;
CREATE FUNCTION public.has_unscoped_permission(required_permission text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.is_active IS NOT FALSE)
  AND (
    EXISTS (
      SELECT 1 FROM public.user_permissions up JOIN public.permissions p ON p.id = up.permission_id
      WHERE up.user_id = auth.uid() AND p.key = required_permission AND up.scope_type IS NULL)
    OR EXISTS (
      SELECT 1 FROM public.user_roles ur
      JOIN public.role_permissions rp ON rp.role_id = ur.role_id
      JOIN public.permissions p ON p.id = rp.permission_id
      WHERE ur.user_id = auth.uid() AND p.key = required_permission AND ur.scope_type IS NULL));
$$;
CREATE FUNCTION public.has_event_permission(required_permission text, target_event_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.is_active IS NOT FALSE)
  AND (
    EXISTS (
      SELECT 1 FROM public.user_permissions up JOIN public.permissions p ON p.id = up.permission_id
      WHERE up.user_id = auth.uid() AND p.key = required_permission
        AND (up.scope_type IS NULL OR (up.scope_type = 'event' AND up.scope_id = target_event_id)))
    OR EXISTS (
      SELECT 1 FROM public.user_roles ur
      JOIN public.role_permissions rp ON rp.role_id = ur.role_id
      JOIN public.permissions p ON p.id = rp.permission_id
      WHERE ur.user_id = auth.uid() AND p.key = required_permission
        AND (ur.scope_type IS NULL OR (ur.scope_type = 'event' AND ur.scope_id = target_event_id)))
    OR (
      EXISTS (SELECT 1 FROM public.events e WHERE e.id = target_event_id AND e.created_by = auth.uid())
      AND (
        EXISTS (
          SELECT 1 FROM public.user_permissions up JOIN public.permissions p ON p.id = up.permission_id
          WHERE up.user_id = auth.uid() AND p.key = required_permission AND up.scope_type = 'event')
        OR EXISTS (
          SELECT 1 FROM public.user_roles ur
          JOIN public.role_permissions rp ON rp.role_id = ur.role_id
          JOIN public.permissions p ON p.id = rp.permission_id
          WHERE ur.user_id = auth.uid() AND p.key = required_permission AND ur.scope_type = 'event'))));
$$;
CREATE FUNCTION public.permitted_event_ids(required_permission text) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT e.id FROM public.events e WHERE public.has_event_permission(required_permission, e.id);
$$;
CREATE FUNCTION public.is_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.has_any_role(ARRAY['super_admin', 'admin']);
$$;
CREATE FUNCTION public.get_my_contact_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = 'public' AS $$
  SELECT contact_id FROM public.users WHERE id = auth.uid();
$$;
CREATE FUNCTION public.dept_caller_is_active() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = auth.uid() AND u.is_active IS NOT FALSE);
$$;
CREATE FUNCTION public.is_ops_team() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.is_admin()
      OR public.has_unscoped_permission('operations.team')
      OR EXISTS (
           SELECT 1 FROM public.staff_ministry_members mm
             JOIN public.staff_ministries sm ON sm.id = mm.staff_ministry_id
             JOIN public.users u ON u.id = mm.user_id
            WHERE mm.user_id = auth.uid() AND mm.status = 'active'
              AND sm.slug = 'operations' AND sm.is_active AND u.is_active IS NOT FALSE);
$$;
CREATE FUNCTION public.is_ops_hospitality() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.is_ops_team() OR public.has_unscoped_permission('operations.hospitality');
$$;
CREATE FUNCTION public.is_visiting_teams_lead() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.is_admin() OR public.has_unscoped_permission('operations.visiting_teams.lead');
$$;
CREATE FUNCTION public.leads_staff_ministry(target_ministry_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = 'public' AS $$
  SELECT public.is_admin() OR EXISTS (
    SELECT 1 FROM public.staff_ministry_members mm
    WHERE mm.staff_ministry_id = target_ministry_id AND mm.user_id = auth.uid()
      AND mm.member_role = 'leader' AND mm.status = 'active');
$$;
CREATE FUNCTION public.has_org_chart_manage() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = 'public' AS $$
  SELECT public.is_admin() OR public.has_permission('org.manage');
$$;
CREATE FUNCTION public.handle_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;
-- Existing prod triggers on ops_settings (stubbed as no-ops; 538 must keep them).
CREATE FUNCTION public.ops_settings_lead_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RETURN NEW; END; $$;
CREATE FUNCTION public.ops_settings_rules_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RETURN NEW; END; $$;
CREATE TRIGGER ops_settings_lead_guard BEFORE UPDATE ON public.ops_settings FOR EACH ROW EXECUTE FUNCTION public.ops_settings_lead_guard();
CREATE TRIGGER ops_settings_rules_changed BEFORE UPDATE ON public.ops_settings FOR EACH ROW EXECUTE FUNCTION public.ops_settings_rules_changed();
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.department_budget_links FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

\if :ops_access
CREATE FUNCTION public.is_ops_access_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.is_admin() OR public.has_unscoped_permission('operations.access.admin');
$$;
CREATE FUNCTION public.can_enrol_ops_access_face() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.has_unscoped_permission('operations.access.face_enrol');
$$;
CREATE FUNCTION public.can_signoff_ops_access_walkthrough() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.has_unscoped_permission('operations.access.walkthrough_signoff');
$$;
CREATE FUNCTION public.ops_access_alarm_allowed_for(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT false;
$$;
CREATE FUNCTION public.ops_access_alarm_allowed(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p_user IS NOT NULL AND p_user = auth.uid() AND public.ops_access_alarm_allowed_for(p_user);
$$;
CREATE FUNCTION public.can_sponsor_ops_access(p_group uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT public.is_ops_access_admin() OR EXISTS (
    SELECT 1 FROM public.staff_ministry_members mm
      JOIN public.staff_ministries sm ON sm.id = mm.staff_ministry_id
      JOIN public.users u ON u.id = mm.user_id
      JOIN public.ops_access_groups g ON g.id = p_group
     WHERE mm.user_id = auth.uid() AND g.kind = 'sponsored'
       AND mm.status = 'active' AND mm.member_role = 'leader'
       AND sm.is_active AND u.is_active IS NOT FALSE
       AND (g.ministry_id IS NULL OR g.ministry_id = sm.id));
$$;
\endif

-- ─────────────────────────────────────────────────────────────────────────────
-- Grants and RLS policies as on prod before 538
-- ─────────────────────────────────────────────────────────────────────────────
DO $grants$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('GRANT ALL ON public.%I TO authenticated, service_role', t);
  END LOOP;
  REVOKE ALL ON public.ops_reminder_log FROM authenticated;
END
$grants$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO authenticated, service_role;

-- contacts
CREATE POLICY "Admins and staff can read all contacts" ON public.contacts FOR SELECT
  USING (has_any_role(ARRAY['super_admin'::text, 'admin'::text, 'staff'::text, 'events_admin'::text])
         OR has_permission('contacts.view'::text) OR has_permission('contacts.read'::text));
CREATE POLICY "Users can read own contact record" ON public.contacts FOR SELECT
  USING (id = get_my_contact_id());
CREATE POLICY "Admins can update contacts" ON public.contacts FOR UPDATE
  USING (is_admin() OR has_role('events_admin'::text) OR has_permission('contacts.edit'::text) OR has_permission('contacts.write'::text));
-- contact_emails / contact_phones
CREATE POLICY contact_emails_select ON public.contact_emails FOR SELECT
  USING (has_any_role(ARRAY['super_admin'::text, 'admin'::text, 'staff'::text, 'events_admin'::text])
         OR has_permission('contacts.read'::text) OR has_permission('contacts.view'::text)
         OR (contact_id = get_my_contact_id()));
CREATE POLICY contact_emails_all ON public.contact_emails FOR ALL
  USING (is_admin() OR has_role('events_admin'::text) OR has_permission('contacts.write'::text) OR has_permission('contacts.edit'::text) OR has_permission('contacts.create'::text))
  WITH CHECK (is_admin() OR has_role('events_admin'::text) OR has_permission('contacts.write'::text) OR has_permission('contacts.edit'::text) OR has_permission('contacts.create'::text));
CREATE POLICY contact_phones_select ON public.contact_phones FOR SELECT
  USING (has_any_role(ARRAY['super_admin'::text, 'admin'::text, 'staff'::text, 'events_admin'::text])
         OR has_permission('contacts.read'::text) OR has_permission('contacts.view'::text)
         OR (contact_id = get_my_contact_id()));
CREATE POLICY contact_phones_all ON public.contact_phones FOR ALL
  USING (is_admin() OR has_role('events_admin'::text) OR has_permission('contacts.write'::text) OR has_permission('contacts.edit'::text) OR has_permission('contacts.create'::text))
  WITH CHECK (is_admin() OR has_role('events_admin'::text) OR has_permission('contacts.write'::text) OR has_permission('contacts.edit'::text) OR has_permission('contacts.create'::text));
-- contact_labels
CREATE POLICY "Staff can read contact labels" ON public.contact_labels FOR SELECT TO authenticated
  USING ((( SELECT auth.uid() AS uid) IS NOT NULL)
         AND (has_any_role(ARRAY['super_admin'::text, 'admin'::text, 'staff'::text, 'events_admin'::text])
              OR has_permission('contacts.view'::text) OR has_permission('contacts.read'::text)));
CREATE POLICY "Admins and comms can manage contact labels" ON public.contact_labels FOR ALL
  USING (is_admin() OR has_role('comms_admin'::text) OR has_role('events_admin'::text))
  WITH CHECK (is_admin() OR has_role('comms_admin'::text) OR has_role('events_admin'::text));
-- event_registrations
CREATE POLICY "Admins can read all registrations" ON public.event_registrations FOR SELECT
  USING ((( SELECT (is_admin() OR has_role('events_admin'::text) OR has_event_permission('events.view'::text, NULL::uuid))))
         OR (event_id IN ( SELECT permitted_event_ids('events.view'::text) AS permitted_event_ids)));
CREATE POLICY "Users can read own registrations" ON public.event_registrations FOR SELECT
  USING (contact_id = get_my_contact_id());
-- ops_items / updates
CREATE POLICY ops_items_select ON public.ops_items FOR SELECT TO authenticated
  USING (is_ops_team() OR (owner_user_id = auth.uid()));
CREATE POLICY ops_items_update ON public.ops_items FOR UPDATE TO authenticated
  USING (is_ops_team() OR (owner_user_id = auth.uid()))
  WITH CHECK (is_ops_team() OR (owner_user_id = auth.uid()));
CREATE POLICY ops_item_updates_select ON public.ops_item_updates FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM ops_items i WHERE i.id = ops_item_updates.item_id
                   AND (is_ops_team() OR (i.owner_user_id = auth.uid()))));
CREATE POLICY ops_item_updates_insert ON public.ops_item_updates FOR INSERT TO authenticated
  WITH CHECK ((author_user_id = auth.uid())
              AND EXISTS (SELECT 1 FROM ops_items i WHERE i.id = ops_item_updates.item_id
                            AND (is_ops_team() OR (i.owner_user_id = auth.uid()))));
-- visiting teams / rooms
CREATE POLICY visiting_teams_select ON public.visiting_teams FOR SELECT TO authenticated
  USING (is_visiting_teams_lead() OR (host_user_id = auth.uid()));
CREATE POLICY visiting_teams_update ON public.visiting_teams FOR UPDATE TO authenticated
  USING (is_visiting_teams_lead() OR (host_user_id = auth.uid()))
  WITH CHECK (is_visiting_teams_lead() OR (host_user_id = auth.uid()));
CREATE POLICY ops_room_messages_insert ON public.ops_room_messages FOR INSERT TO authenticated
  WITH CHECK (is_ops_hospitality() AND (sent_by = auth.uid()));
CREATE POLICY ops_room_messages_select ON public.ops_room_messages FOR SELECT TO authenticated
  USING (is_ops_hospitality());
CREATE POLICY ops_room_message_recipients_insert ON public.ops_room_message_recipients FOR INSERT TO authenticated
  WITH CHECK (is_ops_hospitality() AND EXISTS (SELECT 1 FROM ops_room_messages m
                                                WHERE m.id = ops_room_message_recipients.message_id
                                                  AND (m.sent_by = auth.uid())));
-- staff ministries
CREATE POLICY "Staff ministries are readable" ON public.staff_ministries FOR SELECT USING (auth.uid() IS NOT NULL);
CREATE POLICY "Admins manage staff ministries" ON public.staff_ministries FOR ALL USING (is_admin()) WITH CHECK (is_admin());
CREATE POLICY "Staff ministry members are readable" ON public.staff_ministry_members FOR SELECT
  USING (is_admin() OR (user_id = auth.uid()) OR leads_staff_ministry(staff_ministry_id));
CREATE POLICY "Ministry leaders manage members" ON public.staff_ministry_members FOR ALL
  USING (leads_staff_ministry(staff_ministry_id)) WITH CHECK (leads_staff_ministry(staff_ministry_id));
CREATE POLICY "Member sub-categories are readable" ON public.staff_ministry_member_subcategories FOR SELECT USING (auth.uid() IS NOT NULL);
CREATE POLICY "Ministry leaders manage member sub-categories" ON public.staff_ministry_member_subcategories FOR ALL
  USING (EXISTS (SELECT 1 FROM staff_ministry_members m WHERE m.id = staff_ministry_member_subcategories.membership_id AND leads_staff_ministry(m.staff_ministry_id)))
  WITH CHECK (EXISTS (SELECT 1 FROM staff_ministry_members m WHERE m.id = staff_ministry_member_subcategories.membership_id AND leads_staff_ministry(m.staff_ministry_id)));
CREATE POLICY "Staff ministry sub-categories are readable" ON public.staff_ministry_subcategories FOR SELECT USING (auth.uid() IS NOT NULL);
CREATE POLICY "Admins manage staff ministry sub-categories" ON public.staff_ministry_subcategories FOR ALL USING (is_admin()) WITH CHECK (is_admin());
CREATE POLICY "Membership history readable" ON public.staff_ministry_membership_history FOR SELECT TO authenticated
  USING ((user_id = auth.uid()) OR leads_staff_ministry(staff_ministry_id) OR has_org_chart_manage());

\if :ops_access
CREATE POLICY ops_access_acks_select ON public.ops_access_acks FOR SELECT TO authenticated
  USING (is_ops_access_admin() OR (signed_by = auth.uid())
         OR EXISTS (SELECT 1 FROM ops_access_members m WHERE m.id = ops_access_acks.member_id AND (m.user_id = auth.uid())));
CREATE POLICY ops_access_alarm_log_select ON public.ops_access_alarm_log FOR SELECT TO authenticated
  USING (is_ops_access_admin() OR (actor_id = auth.uid()));
CREATE POLICY ops_access_alarm_state_select ON public.ops_access_alarm_state FOR SELECT TO authenticated
  USING (is_ops_access_admin() OR ops_access_alarm_allowed(auth.uid()));
CREATE POLICY ops_access_failed_lockups_insert ON public.ops_access_failed_lockups FOR INSERT TO authenticated
  WITH CHECK (is_ops_access_admin() AND (recorded_by = auth.uid()));
CREATE POLICY ops_access_members_insert ON public.ops_access_members FOR INSERT TO authenticated
  WITH CHECK (((request_type = 'sponsored'::text) AND can_sponsor_ops_access(group_id) AND (sponsor_id = auth.uid())
               AND ((user_id IS NULL) OR (user_id <> auth.uid())))
              OR ((request_type = 'school_leader_self'::text) AND (user_id = auth.uid()) AND (sponsor_id IS NULL)
                  AND EXISTS (SELECT 1 FROM ops_access_groups g WHERE g.id = ops_access_members.group_id AND g.self_request_allowed)));
CREATE POLICY ops_access_members_select ON public.ops_access_members FOR SELECT TO authenticated
  USING (is_ops_access_admin() OR can_enrol_ops_access_face() OR can_signoff_ops_access_walkthrough()
         OR (sponsor_id = auth.uid()) OR (user_id = auth.uid()) OR ops_access_alarm_allowed(auth.uid()));
\endif

-- ─────────────────────────────────────────────────────────────────────────────
-- Seed (fixture UUIDs only; no real people)
-- ─────────────────────────────────────────────────────────────────────────────
INSERT INTO public.contacts (id, first_name, last_name) VALUES
  ('10000000-0000-0000-0000-000000000001', 'Stub', 'Registrant'),
  ('10000000-0000-0000-0000-000000000002', 'Stub', 'Nonregistrant'),
  ('10000000-0000-0000-0000-000000000003', 'Stub', 'Student');
INSERT INTO public.contact_emails (contact_id, email)
  SELECT id, 'c' || right(id::text, 1) || '@example.invalid' FROM public.contacts;
INSERT INTO public.contact_phones (contact_id, phone)
  SELECT id, '+2700000000' || right(id::text, 1) FROM public.contacts;
INSERT INTO public.labels (id, slug, name) VALUES ('11000000-0000-0000-0000-000000000001', 'stub', 'Stub');
INSERT INTO public.contact_labels (contact_id, label_id, added_via)
  SELECT id, '11000000-0000-0000-0000-000000000001', 'stub' FROM public.contacts;

INSERT INTO public.users (id, email, is_active, contact_id)
SELECT ('00000000-0000-0000-0000-' || lpad(to_hex(n), 12, '0'))::uuid, 'u' || n || '@example.invalid', n <> 16, NULL
  FROM generate_series(1, 20) n;
UPDATE public.users SET contact_id = '10000000-0000-0000-0000-000000000003' WHERE id = '00000000-0000-0000-0000-00000000000f';

INSERT INTO public.roles (name, display_name)
SELECT r, r FROM unnest(ARRAY['super_admin','admin','events_admin','staff','comms_admin']) r;
INSERT INTO public.permissions (module, key, display_name)
SELECT 'stub', k, k FROM unnest(ARRAY['contacts.read','contacts.view','events.view','operations.team','operations.hospitality','operations.visiting_teams.lead']) k;

INSERT INTO public.user_roles (user_id, role_id)
SELECT v.u::uuid, r.id FROM (VALUES
  ('00000000-0000-0000-0000-000000000001','super_admin'),
  ('00000000-0000-0000-0000-000000000002','admin'),
  ('00000000-0000-0000-0000-000000000003','events_admin'),
  ('00000000-0000-0000-0000-000000000004','staff'),
  ('00000000-0000-0000-0000-000000000005','staff'),
  ('00000000-0000-0000-0000-000000000008','comms_admin'),
  ('00000000-0000-0000-0000-000000000013','staff')
) v(u, rn) JOIN public.roles r ON r.name = v.rn;

INSERT INTO public.user_permissions (user_id, permission_id, scope_type, scope_id)
SELECT v.u::uuid, p.id, v.st, v.sid::uuid FROM (VALUES
  ('00000000-0000-0000-0000-000000000006','contacts.read', NULL, NULL),
  ('00000000-0000-0000-0000-000000000007','contacts.view', NULL, NULL),
  ('00000000-0000-0000-0000-000000000009','operations.team', NULL, NULL),
  ('00000000-0000-0000-0000-00000000000c','operations.hospitality', NULL, NULL),
  ('00000000-0000-0000-0000-000000000013','events.view', NULL, NULL),
  ('00000000-0000-0000-0000-000000000014','events.view', 'event', 'e0000000-0000-0000-0000-000000000001')
) v(u, k, st, sid) JOIN public.permissions p ON p.key = v.k;

INSERT INTO public.events (id, title, start_date, created_by) VALUES
  ('e0000000-0000-0000-0000-000000000001', 'Stub event', '2026-12-01', '00000000-0000-0000-0000-000000000002');
INSERT INTO public.event_registrations (contact_id, event_id) VALUES
  ('10000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001');

INSERT INTO public.staff_ministries (id, name, slug, is_active) VALUES
  ('20000000-0000-0000-0000-000000000001', 'Stub Dept', 'stub_dept', true),
  ('20000000-0000-0000-0000-000000000002', 'Stub Inactive', 'stub_inactive', false),
  ('20000000-0000-0000-0000-000000000003', 'Operations', 'operations', true),
  ('20000000-0000-0000-0000-000000000004', 'Stub Budget', 'stub_budget', true);
INSERT INTO public.staff_ministry_members (staff_ministry_id, user_id, member_role, is_point_leader, status) VALUES
  ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000005', 'leader', true, 'active'),
  ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000d', 'leader', false, 'active'),
  ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000e', 'member', false, 'active'),
  ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000010', 'leader', true, 'inactive'),
  ('20000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000011', 'leader', true, 'active'),
  ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000012', 'leader', true, 'pending');
INSERT INTO public.staff_ministry_subcategories (id, staff_ministry_id, name) VALUES
  ('21000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'Stub sub');
INSERT INTO public.staff_ministry_member_subcategories (membership_id, subcategory_id)
  SELECT id, '21000000-0000-0000-0000-000000000001' FROM public.staff_ministry_members WHERE user_id = '00000000-0000-0000-0000-00000000000e';
INSERT INTO public.staff_ministry_membership_history (membership_id, staff_ministry_id, user_id, member_role)
  SELECT id, staff_ministry_id, user_id, member_role FROM public.staff_ministry_members;

INSERT INTO public.ops_items (id, area, title, owner_user_id) VALUES
  ('40000000-0000-0000-0000-000000000001', 'maintenance', 'Owned by a', '00000000-0000-0000-0000-00000000000a'),
  ('40000000-0000-0000-0000-000000000002', 'maintenance', 'Unowned', NULL);
INSERT INTO public.ops_item_updates (item_id, author_user_id, kind) VALUES
  ('40000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'note');
INSERT INTO public.visiting_teams (id, name, host_user_id) VALUES
  ('50000000-0000-0000-0000-000000000001', 'Hosted by b', '00000000-0000-0000-0000-00000000000b'),
  ('50000000-0000-0000-0000-000000000002', 'No host', NULL);
INSERT INTO public.ops_rooms (id, code) VALUES ('60000000-0000-0000-0000-000000000001', 'R1');
INSERT INTO public.ops_room_messages (id, room_id, sent_by, body) VALUES
  ('70000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000c', 'stub');
INSERT INTO public.ops_settings (id) VALUES (true);

INSERT INTO public.finance_orgs (id, key, name) VALUES
  ('b0000000-0000-0000-0000-000000000001', 'npc', 'FFSA NPC'),
  ('b0000000-0000-0000-0000-000000000002', 'usa', 'FF USA');
INSERT INTO public.finance_projects (id, org_id, name) VALUES
  ('a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 'NPC project 1'),
  ('a0000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000001', 'NPC project 2'),
  ('a0000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000002', 'USA project');
INSERT INTO public.department_budget_links (staff_ministry_id, finance_project_id, currency) VALUES
  ('20000000-0000-0000-0000-000000000004', 'a0000000-0000-0000-0000-000000000001', 'ZAR');

-- ─────────────────────────────────────────────────────────────────────────────
-- Drive the phases
-- ─────────────────────────────────────────────────────────────────────────────
\set phase before
\ir departments_rls_index_hardening.sql

\ir ../../migrations/538_departments_rls_index_hardening.sql
\set phase after
\ir departments_rls_index_hardening.sql

\ir ../../migrations/538_departments_rls_index_hardening.sql
\set phase after_reapply
\ir departments_rls_index_hardening.sql

\ir ../../rollbacks/538_departments_rls_index_hardening_rollback.sql
\set phase rolledback
\ir departments_rls_index_hardening.sql

SELECT CASE WHEN count(*) FILTER (WHERE NOT ok) = 0 THEN 'ALL PASS' ELSE 'FAILURES' END AS summary,
       count(*) FILTER (WHERE ok) AS passed, count(*) FILTER (WHERE NOT ok) AS failed, count(*) AS total
  FROM t.checks;
SELECT phase, count(*) FILTER (WHERE ok) AS passed, count(*) AS total FROM t.checks GROUP BY phase ORDER BY min(phase);
