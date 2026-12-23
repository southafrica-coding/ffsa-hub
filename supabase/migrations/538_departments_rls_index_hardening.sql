-- 538_departments_rls_index_hardening.sql
-- Departments audit hardening (draft; DO NOT APPLY to production without Jack's OK).
--
-- Scope:
--   1. Wrap bare auth.uid() as (select auth.uid()) in the audited RLS policies so
--      Postgres evaluates it once per statement (InitPlan) instead of once per row.
--      Boolean semantics are unchanged. No policy is loosened.
--   2. Scope the staff_ministr* policies that are TO public to TO authenticated.
--      anon holds no privilege on these tables on prod (checked 23 Dec 2026), so
--      anon already gets "permission denied" before RLS; authenticated is unaffected.
--   3. Add missing foreign-key indexes.
--   4. Add set_updated_at triggers on ops_settings and staff_ministries.
--   5. Tighten contacts / contact_emails / contact_phones / contact_labels SELECT:
--      remove broad 'staff' access; keep super_admin, admin, events_admin,
--      contacts.read / contacts.view holders, comms_admin, active point leaders,
--      and (for the email/phone tables) the caller's own contact rows.
--      events.view holders (Hub Review #888 M1) additionally read ONLY contacts
--      that have an event_registrations row, plus those contacts' emails, phones
--      and labels, so the Events pages keep showing registrant names.
--   6. department_budget_links: reject links to finance projects that are not
--      FFSA NPC (finance_orgs.key = 'npc').
--   7. ops_access_* policies (from main's 486/487/515): wrapped only when those
--      tables exist, so this file also runs on feat/departments-services before
--      the main sync.
--
-- Idempotent: ALTER POLICY sets the full definition, CREATE INDEX IF NOT EXISTS,
-- DROP TRIGGER IF EXISTS + CREATE TRIGGER, CREATE OR REPLACE FUNCTION.
-- No bare BEGIN/COMMIT.
-- Rollback: supabase/rollbacks/538_departments_rls_index_hardening_rollback.sql

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. ops_items / ops_item_updates (authenticated)
-- ─────────────────────────────────────────────────────────────────────────────
ALTER POLICY ops_items_select ON public.ops_items
  USING (is_ops_team() OR (owner_user_id = (select auth.uid())));

ALTER POLICY ops_items_update ON public.ops_items
  USING (is_ops_team() OR (owner_user_id = (select auth.uid())))
  WITH CHECK (is_ops_team() OR (owner_user_id = (select auth.uid())));

ALTER POLICY ops_item_updates_select ON public.ops_item_updates
  USING (EXISTS (
    SELECT 1
      FROM ops_items i
     WHERE i.id = ops_item_updates.item_id
       AND (is_ops_team() OR (i.owner_user_id = (select auth.uid())))
  ));

ALTER POLICY ops_item_updates_insert ON public.ops_item_updates
  WITH CHECK (
    (author_user_id = (select auth.uid()))
    AND EXISTS (
      SELECT 1
        FROM ops_items i
       WHERE i.id = ops_item_updates.item_id
         AND (is_ops_team() OR (i.owner_user_id = (select auth.uid())))
    )
  );

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. visiting_teams, ops_room_messages, ops_room_message_recipients (authenticated)
-- ─────────────────────────────────────────────────────────────────────────────
ALTER POLICY visiting_teams_select ON public.visiting_teams
  USING (is_visiting_teams_lead() OR (host_user_id = (select auth.uid())));

ALTER POLICY visiting_teams_update ON public.visiting_teams
  USING (is_visiting_teams_lead() OR (host_user_id = (select auth.uid())))
  WITH CHECK (is_visiting_teams_lead() OR (host_user_id = (select auth.uid())));

ALTER POLICY ops_room_messages_insert ON public.ops_room_messages
  WITH CHECK (is_ops_hospitality() AND (sent_by = (select auth.uid())));

ALTER POLICY ops_room_message_recipients_insert ON public.ops_room_message_recipients
  WITH CHECK (
    is_ops_hospitality()
    AND EXISTS (
      SELECT 1
        FROM ops_room_messages m
       WHERE m.id = ops_room_message_recipients.message_id
         AND (m.sent_by = (select auth.uid()))
    )
  );

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. staff_ministries and staff_ministry_* : wrap auth.uid(), TO public -> TO authenticated
--    Expressions of policies without auth.uid() are restated exactly as on prod.
-- ─────────────────────────────────────────────────────────────────────────────
ALTER POLICY "Staff ministries are readable" ON public.staff_ministries
  TO authenticated
  USING ((select auth.uid()) IS NOT NULL);

ALTER POLICY "Admins manage staff ministries" ON public.staff_ministries
  TO authenticated
  USING (is_admin())
  WITH CHECK (is_admin());

ALTER POLICY "Staff ministry members are readable" ON public.staff_ministry_members
  TO authenticated
  USING (is_admin() OR (user_id = (select auth.uid())) OR leads_staff_ministry(staff_ministry_id));

ALTER POLICY "Ministry leaders manage members" ON public.staff_ministry_members
  TO authenticated
  USING (leads_staff_ministry(staff_ministry_id))
  WITH CHECK (leads_staff_ministry(staff_ministry_id));

ALTER POLICY "Member sub-categories are readable" ON public.staff_ministry_member_subcategories
  TO authenticated
  USING ((select auth.uid()) IS NOT NULL);

ALTER POLICY "Ministry leaders manage member sub-categories" ON public.staff_ministry_member_subcategories
  TO authenticated
  USING (EXISTS (
    SELECT 1
      FROM staff_ministry_members m
     WHERE m.id = staff_ministry_member_subcategories.membership_id
       AND leads_staff_ministry(m.staff_ministry_id)
  ))
  WITH CHECK (EXISTS (
    SELECT 1
      FROM staff_ministry_members m
     WHERE m.id = staff_ministry_member_subcategories.membership_id
       AND leads_staff_ministry(m.staff_ministry_id)
  ));

ALTER POLICY "Staff ministry sub-categories are readable" ON public.staff_ministry_subcategories
  TO authenticated
  USING ((select auth.uid()) IS NOT NULL);

ALTER POLICY "Admins manage staff ministry sub-categories" ON public.staff_ministry_subcategories
  TO authenticated
  USING (is_admin())
  WITH CHECK (is_admin());

-- Already TO authenticated on prod; only the auth.uid() wrap changes.
ALTER POLICY "Membership history readable" ON public.staff_ministry_membership_history
  USING ((user_id = (select auth.uid())) OR leads_staff_ministry(staff_ministry_id) OR has_org_chart_manage());

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. ops_access_* (main's 486/487/515). Guarded: skipped when the tables are absent.
-- ─────────────────────────────────────────────────────────────────────────────
DO $ops_access$
BEGIN
  IF to_regclass('public.ops_access_acks') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'ops_access_acks' AND policyname = 'ops_access_acks_select') THEN
    ALTER POLICY ops_access_acks_select ON public.ops_access_acks
      USING (
        is_ops_access_admin()
        OR (signed_by = (select auth.uid()))
        OR EXISTS (
          SELECT 1
            FROM ops_access_members m
           WHERE m.id = ops_access_acks.member_id
             AND (m.user_id = (select auth.uid()))
        )
      );
  END IF;

  IF to_regclass('public.ops_access_alarm_log') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'ops_access_alarm_log' AND policyname = 'ops_access_alarm_log_select') THEN
    ALTER POLICY ops_access_alarm_log_select ON public.ops_access_alarm_log
      USING (is_ops_access_admin() OR (actor_id = (select auth.uid())));
  END IF;

  IF to_regclass('public.ops_access_alarm_state') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'ops_access_alarm_state' AND policyname = 'ops_access_alarm_state_select') THEN
    ALTER POLICY ops_access_alarm_state_select ON public.ops_access_alarm_state
      USING (is_ops_access_admin() OR ops_access_alarm_allowed((select auth.uid())));
  END IF;

  IF to_regclass('public.ops_access_failed_lockups') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'ops_access_failed_lockups' AND policyname = 'ops_access_failed_lockups_insert') THEN
    ALTER POLICY ops_access_failed_lockups_insert ON public.ops_access_failed_lockups
      WITH CHECK (is_ops_access_admin() AND (recorded_by = (select auth.uid())));
  END IF;

  IF to_regclass('public.ops_access_members') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'ops_access_members' AND policyname = 'ops_access_members_insert') THEN
    ALTER POLICY ops_access_members_insert ON public.ops_access_members
      WITH CHECK (
        (
          (request_type = 'sponsored'::text)
          AND can_sponsor_ops_access(group_id)
          AND (sponsor_id = (select auth.uid()))
          AND ((user_id IS NULL) OR (user_id <> (select auth.uid())))
        )
        OR (
          (request_type = 'school_leader_self'::text)
          AND (user_id = (select auth.uid()))
          AND (sponsor_id IS NULL)
          AND EXISTS (
            SELECT 1
              FROM ops_access_groups g
             WHERE g.id = ops_access_members.group_id
               AND g.self_request_allowed
          )
        )
      );
  END IF;

  IF to_regclass('public.ops_access_members') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'ops_access_members' AND policyname = 'ops_access_members_select') THEN
    ALTER POLICY ops_access_members_select ON public.ops_access_members
      USING (
        is_ops_access_admin()
        OR can_enrol_ops_access_face()
        OR can_signoff_ops_access_walkthrough()
        OR (sponsor_id = (select auth.uid()))
        OR (user_id = (select auth.uid()))
        OR ops_access_alarm_allowed((select auth.uid()))
      );
  END IF;
END
$ops_access$;

-- ─────────────────────────────────────────────────────────────────────────────
-- 5. Missing foreign-key indexes
--    Skipped as redundant (Hub Review #888 S1): rocks(team_id) and
--    rocks(staff_ministry_id) already lead rocks_team_quarter_idx and
--    rocks_ministry_quarter_idx, and l10_headlines(recap_of_meeting_id) is
--    covered by the partial l10_headlines_recap_of_meeting_idx.
--    event_registrations(contact_id) already has idx_event_registrations_person
--    on prod, so the events.view EXISTS lookups below need no new index.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS l10_headlines_department_id_idx
  ON public.l10_headlines (department_id);
CREATE INDEX IF NOT EXISTS staff_ministry_members_added_by_idx
  ON public.staff_ministry_members (added_by);
CREATE INDEX IF NOT EXISTS staff_ministry_members_approved_by_idx
  ON public.staff_ministry_members (approved_by);
CREATE INDEX IF NOT EXISTS ops_reminder_log_user_id_idx
  ON public.ops_reminder_log (user_id);
CREATE INDEX IF NOT EXISTS ops_room_people_visiting_team_id_idx
  ON public.ops_room_people (visiting_team_id);
CREATE INDEX IF NOT EXISTS staff_ministries_parent_id_idx
  ON public.staff_ministries (parent_id);

-- ─────────────────────────────────────────────────────────────────────────────
-- 6. updated_at triggers (same name and function as the other Departments tables)
-- ─────────────────────────────────────────────────────────────────────────────
DROP TRIGGER IF EXISTS set_updated_at ON public.ops_settings;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.ops_settings
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

DROP TRIGGER IF EXISTS set_updated_at ON public.staff_ministries;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.staff_ministries
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ─────────────────────────────────────────────────────────────────────────────
-- 7. Contacts SELECT: remove broad staff access
--    Point leader = active staff_ministry_members row with member_role 'leader'
--    and is_point_leader, in an active ministry, active caller (same rule as
--    user_can_use_service's contacts any_point_leader branch in 319).
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.dept_is_any_point_leader()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.dept_caller_is_active()
     AND EXISTS (
       SELECT 1
         FROM public.staff_ministry_members mm
         JOIN public.staff_ministries sm
           ON sm.id = mm.staff_ministry_id
          AND sm.is_active
        WHERE mm.user_id = (SELECT auth.uid())
          AND mm.status = 'active'
          AND mm.member_role = 'leader'
          AND mm.is_point_leader
     );
$$;

REVOKE ALL ON FUNCTION public.dept_is_any_point_leader() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dept_is_any_point_leader() TO authenticated, service_role;

COMMENT ON FUNCTION public.dept_is_any_point_leader() IS
  'True when the active caller is an active point leader (member_role = leader and is_point_leader) of any active staff ministry. Used by the contacts SELECT policies (538).';

ALTER POLICY "Admins and staff can read all contacts" ON public.contacts
  TO authenticated
  USING (
    (select public.has_any_role(ARRAY['super_admin'::text, 'admin'::text, 'events_admin'::text]))
    OR (select public.has_permission('contacts.view'::text))
    OR (select public.has_permission('contacts.read'::text))
    OR (select public.has_role('comms_admin'::text))
    OR (select public.dept_is_any_point_leader())
    OR (
      (select public.has_permission('events.view'::text))
      AND EXISTS (
        SELECT 1
          FROM public.event_registrations er
         WHERE er.contact_id = contacts.id
      )
    )
  );

ALTER POLICY contact_emails_select ON public.contact_emails
  TO authenticated
  USING (
    (select public.has_any_role(ARRAY['super_admin'::text, 'admin'::text, 'events_admin'::text]))
    OR (select public.has_permission('contacts.read'::text))
    OR (select public.has_permission('contacts.view'::text))
    OR (select public.has_role('comms_admin'::text))
    OR (select public.dept_is_any_point_leader())
    OR (contact_id = (select public.get_my_contact_id()))
    OR (
      (select public.has_permission('events.view'::text))
      AND EXISTS (
        SELECT 1
          FROM public.event_registrations er
         WHERE er.contact_id = contact_emails.contact_id
      )
    )
  );

ALTER POLICY contact_phones_select ON public.contact_phones
  TO authenticated
  USING (
    (select public.has_any_role(ARRAY['super_admin'::text, 'admin'::text, 'events_admin'::text]))
    OR (select public.has_permission('contacts.read'::text))
    OR (select public.has_permission('contacts.view'::text))
    OR (select public.has_role('comms_admin'::text))
    OR (select public.dept_is_any_point_leader())
    OR (contact_id = (select public.get_my_contact_id()))
    OR (
      (select public.has_permission('events.view'::text))
      AND EXISTS (
        SELECT 1
          FROM public.event_registrations er
         WHERE er.contact_id = contact_phones.contact_id
      )
    )
  );

-- contact_labels (Hub Review #888 S3): same audience as contacts. Already TO
-- authenticated with (select auth.uid()) IS NOT NULL on prod; the NOT NULL
-- check is kept.
ALTER POLICY "Staff can read contact labels" ON public.contact_labels
  TO authenticated
  USING (
    (select auth.uid()) IS NOT NULL
    AND (
      (select public.has_any_role(ARRAY['super_admin'::text, 'admin'::text, 'events_admin'::text]))
      OR (select public.has_permission('contacts.view'::text))
      OR (select public.has_permission('contacts.read'::text))
      OR (select public.has_role('comms_admin'::text))
      OR (select public.dept_is_any_point_leader())
      OR (
        (select public.has_permission('events.view'::text))
        AND EXISTS (
          SELECT 1
            FROM public.event_registrations er
           WHERE er.contact_id = contact_labels.contact_id
        )
      )
    )
  );

-- ─────────────────────────────────────────────────────────────────────────────
-- 8. department_budget_links: NPC-only finance projects
--    A CHECK constraint cannot read finance_projects / finance_orgs, so a
--    BEFORE INSERT OR UPDATE trigger enforces it. NULL finance_project_id is
--    allowed because the FK is ON DELETE SET NULL.
--    SECURITY DEFINER so the org lookup does not depend on the writer's RLS
--    view of finance_projects.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.department_budget_links_npc_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.finance_project_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.finance_projects fp
      JOIN public.finance_orgs fo ON fo.id = fp.org_id
     WHERE fp.id = NEW.finance_project_id
       AND fo.key = 'npc'
  ) THEN
    RAISE EXCEPTION 'Department budgets can only link FFSA NPC finance projects'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.department_budget_links_npc_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS department_budget_links_npc_guard ON public.department_budget_links;
CREATE TRIGGER department_budget_links_npc_guard
  BEFORE INSERT OR UPDATE ON public.department_budget_links
  FOR EACH ROW EXECUTE FUNCTION public.department_budget_links_npc_guard();
