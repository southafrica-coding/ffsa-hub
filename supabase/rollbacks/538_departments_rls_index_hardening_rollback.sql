-- 538_departments_rls_index_hardening_rollback.sql
-- Reverts supabase/migrations/538_departments_rls_index_hardening.sql to the
-- definitions read from prod (thodakhvkcodfystnkxa) on 23 Dec 2026.
-- Draft only. Do not run on production without Jack's OK.
-- Idempotent. No bare BEGIN/COMMIT.

-- 1. ops_items / ops_item_updates
ALTER POLICY ops_items_select ON public.ops_items
  USING (is_ops_team() OR (owner_user_id = auth.uid()));

ALTER POLICY ops_items_update ON public.ops_items
  USING (is_ops_team() OR (owner_user_id = auth.uid()))
  WITH CHECK (is_ops_team() OR (owner_user_id = auth.uid()));

ALTER POLICY ops_item_updates_select ON public.ops_item_updates
  USING (EXISTS (
    SELECT 1
      FROM ops_items i
     WHERE i.id = ops_item_updates.item_id
       AND (is_ops_team() OR (i.owner_user_id = auth.uid()))
  ));

ALTER POLICY ops_item_updates_insert ON public.ops_item_updates
  WITH CHECK (
    (author_user_id = auth.uid())
    AND EXISTS (
      SELECT 1
        FROM ops_items i
       WHERE i.id = ops_item_updates.item_id
         AND (is_ops_team() OR (i.owner_user_id = auth.uid()))
    )
  );

-- 2. visiting_teams, room messages
ALTER POLICY visiting_teams_select ON public.visiting_teams
  USING (is_visiting_teams_lead() OR (host_user_id = auth.uid()));

ALTER POLICY visiting_teams_update ON public.visiting_teams
  USING (is_visiting_teams_lead() OR (host_user_id = auth.uid()))
  WITH CHECK (is_visiting_teams_lead() OR (host_user_id = auth.uid()));

ALTER POLICY ops_room_messages_insert ON public.ops_room_messages
  WITH CHECK (is_ops_hospitality() AND (sent_by = auth.uid()));

ALTER POLICY ops_room_message_recipients_insert ON public.ops_room_message_recipients
  WITH CHECK (
    is_ops_hospitality()
    AND EXISTS (
      SELECT 1
        FROM ops_room_messages m
       WHERE m.id = ops_room_message_recipients.message_id
         AND (m.sent_by = auth.uid())
    )
  );

-- 3. staff_ministries and staff_ministry_* : restore TO public and bare auth.uid()
ALTER POLICY "Staff ministries are readable" ON public.staff_ministries
  TO public
  USING (auth.uid() IS NOT NULL);

ALTER POLICY "Admins manage staff ministries" ON public.staff_ministries
  TO public
  USING (is_admin())
  WITH CHECK (is_admin());

ALTER POLICY "Staff ministry members are readable" ON public.staff_ministry_members
  TO public
  USING (is_admin() OR (user_id = auth.uid()) OR leads_staff_ministry(staff_ministry_id));

ALTER POLICY "Ministry leaders manage members" ON public.staff_ministry_members
  TO public
  USING (leads_staff_ministry(staff_ministry_id))
  WITH CHECK (leads_staff_ministry(staff_ministry_id));

ALTER POLICY "Member sub-categories are readable" ON public.staff_ministry_member_subcategories
  TO public
  USING (auth.uid() IS NOT NULL);

ALTER POLICY "Ministry leaders manage member sub-categories" ON public.staff_ministry_member_subcategories
  TO public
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
  TO public
  USING (auth.uid() IS NOT NULL);

ALTER POLICY "Admins manage staff ministry sub-categories" ON public.staff_ministry_subcategories
  TO public
  USING (is_admin())
  WITH CHECK (is_admin());

ALTER POLICY "Membership history readable" ON public.staff_ministry_membership_history
  USING ((user_id = auth.uid()) OR leads_staff_ministry(staff_ministry_id) OR has_org_chart_manage());

-- 4. ops_access_* (guarded)
DO $ops_access$
BEGIN
  IF to_regclass('public.ops_access_acks') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'ops_access_acks' AND policyname = 'ops_access_acks_select') THEN
    ALTER POLICY ops_access_acks_select ON public.ops_access_acks
      USING (
        is_ops_access_admin()
        OR (signed_by = auth.uid())
        OR EXISTS (
          SELECT 1
            FROM ops_access_members m
           WHERE m.id = ops_access_acks.member_id
             AND (m.user_id = auth.uid())
        )
      );
  END IF;

  IF to_regclass('public.ops_access_alarm_log') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'ops_access_alarm_log' AND policyname = 'ops_access_alarm_log_select') THEN
    ALTER POLICY ops_access_alarm_log_select ON public.ops_access_alarm_log
      USING (is_ops_access_admin() OR (actor_id = auth.uid()));
  END IF;

  IF to_regclass('public.ops_access_alarm_state') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'ops_access_alarm_state' AND policyname = 'ops_access_alarm_state_select') THEN
    ALTER POLICY ops_access_alarm_state_select ON public.ops_access_alarm_state
      USING (is_ops_access_admin() OR ops_access_alarm_allowed(auth.uid()));
  END IF;

  IF to_regclass('public.ops_access_failed_lockups') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'ops_access_failed_lockups' AND policyname = 'ops_access_failed_lockups_insert') THEN
    ALTER POLICY ops_access_failed_lockups_insert ON public.ops_access_failed_lockups
      WITH CHECK (is_ops_access_admin() AND (recorded_by = auth.uid()));
  END IF;

  IF to_regclass('public.ops_access_members') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'ops_access_members' AND policyname = 'ops_access_members_insert') THEN
    ALTER POLICY ops_access_members_insert ON public.ops_access_members
      WITH CHECK (
        (
          (request_type = 'sponsored'::text)
          AND can_sponsor_ops_access(group_id)
          AND (sponsor_id = auth.uid())
          AND ((user_id IS NULL) OR (user_id <> auth.uid()))
        )
        OR (
          (request_type = 'school_leader_self'::text)
          AND (user_id = auth.uid())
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
        OR (sponsor_id = auth.uid())
        OR (user_id = auth.uid())
        OR ops_access_alarm_allowed(auth.uid())
      );
  END IF;
END
$ops_access$;

-- 5. Indexes added by 538 (only these names; pre-existing indexes are untouched)
DROP INDEX IF EXISTS public.l10_headlines_department_id_idx;
DROP INDEX IF EXISTS public.staff_ministry_members_added_by_idx;
DROP INDEX IF EXISTS public.staff_ministry_members_approved_by_idx;
DROP INDEX IF EXISTS public.ops_reminder_log_user_id_idx;
DROP INDEX IF EXISTS public.ops_room_people_visiting_team_id_idx;
DROP INDEX IF EXISTS public.staff_ministries_parent_id_idx;

-- 6. updated_at triggers added by 538
DROP TRIGGER IF EXISTS set_updated_at ON public.ops_settings;
DROP TRIGGER IF EXISTS set_updated_at ON public.staff_ministries;

-- 7. Contacts SELECT: restore the prod policies (broad staff access, TO public)
ALTER POLICY "Admins and staff can read all contacts" ON public.contacts
  TO public
  USING (
    has_any_role(ARRAY['super_admin'::text, 'admin'::text, 'staff'::text, 'events_admin'::text])
    OR has_permission('contacts.view'::text)
    OR has_permission('contacts.read'::text)
  );

ALTER POLICY contact_emails_select ON public.contact_emails
  TO public
  USING (
    has_any_role(ARRAY['super_admin'::text, 'admin'::text, 'staff'::text, 'events_admin'::text])
    OR has_permission('contacts.read'::text)
    OR has_permission('contacts.view'::text)
    OR (contact_id = get_my_contact_id())
  );

ALTER POLICY contact_phones_select ON public.contact_phones
  TO public
  USING (
    has_any_role(ARRAY['super_admin'::text, 'admin'::text, 'staff'::text, 'events_admin'::text])
    OR has_permission('contacts.read'::text)
    OR has_permission('contacts.view'::text)
    OR (contact_id = get_my_contact_id())
  );

ALTER POLICY "Staff can read contact labels" ON public.contact_labels
  TO authenticated
  USING (
    (( SELECT auth.uid() AS uid) IS NOT NULL)
    AND (
      has_any_role(ARRAY['super_admin'::text, 'admin'::text, 'staff'::text, 'events_admin'::text])
      OR has_permission('contacts.view'::text)
      OR has_permission('contacts.read'::text)
    )
  );

DROP FUNCTION IF EXISTS public.dept_is_any_point_leader();

-- 8. department_budget_links NPC guard
DROP TRIGGER IF EXISTS department_budget_links_npc_guard ON public.department_budget_links;
DROP FUNCTION IF EXISTS public.department_budget_links_npc_guard();
