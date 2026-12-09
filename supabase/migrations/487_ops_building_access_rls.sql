-- ============================================================
-- FFSA Hub — Migration 487: OPS Building Access RLS
-- ============================================================
-- Needs 486, 126 (staff_ministries / staff_ministry_members) and 438
-- (has_unscoped_permission, is_ops_team). 438 is on
-- feat/departments-services, not main: this lands AFTER the departments
-- merge. NOT APPLIED ANYWHERE. Apply with 486, only with Jack's OK.
--
--   · access admins (is_ops_access_admin()) see and manage everything;
--   · any signed-in person may request the school-leader group for
--     THEMSELVES (request_type 'school_leader_self'): pending, no sponsor,
--     decided by an admin who is not them;
--   · sponsors (active ministry leaders) add rows to SPONSORED groups only
--     (core groups are access admins only), never for themselves, and see
--     the rows they sponsored;
--   · a list member sees their own row, signature and alarm log;
--   · fully onboarded list members see the list (to tick walkthroughs);
--   · the operations team sees failed lockups (the OPS dashboard).
-- Nobody can turn on their own alarm permission: 486's guard trigger
-- computes 'active', and stamps only come through its RPCs.
--
-- ROLLBACK: supabase/rollbacks/487_ops_building_access_rls.sql (drops the
-- policies, can_sponsor_ops_access and ops_access_user_link_ok), then 486's.
-- ============================================================

ALTER TABLE public.ops_access_groups            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ops_access_members           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ops_access_acks              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ops_access_alarm_log         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ops_access_alarm_state       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ops_access_lockup_checklists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ops_access_failed_lockups    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ops_access_rpc_ctx           ENABLE ROW LEVEL SECURITY;  -- no policies, no grants: only the 486 RPCs write it
ALTER TABLE public.ops_access_olarm_throttle    ENABLE ROW LEVEL SECURITY;  -- r8: no policies, no grants: only ops_access_olarm_claim()

REVOKE ALL ON public.ops_access_groups, public.ops_access_members, public.ops_access_acks,
  public.ops_access_alarm_log, public.ops_access_alarm_state, public.ops_access_lockup_checklists,
  public.ops_access_failed_lockups, public.ops_access_rpc_ctx FROM anon;
REVOKE ALL ON public.ops_access_rpc_ctx FROM PUBLIC, authenticated, service_role;
-- r8: the Olarm throttle row is ops_access_olarm_claim()'s alone (RLS on, no policies).
REVOKE ALL ON public.ops_access_olarm_throttle FROM PUBLIC, anon, authenticated, service_role;
-- Append-only: no UPDATE or DELETE for the app role on these two.
REVOKE UPDATE, DELETE, TRUNCATE ON public.ops_access_acks, public.ops_access_alarm_log FROM authenticated;
-- Acks are written only by ops_access_sign(); alarm log rows only by
-- ops_access_log_alarm() (S4: no direct INSERT for the app role).
REVOKE INSERT ON public.ops_access_acks, public.ops_access_alarm_log FROM authenticated;

-- May the caller add people to this group? Access admins: any group.
-- Ministry leaders: sponsored (capped) groups only — never core groups.
CREATE OR REPLACE FUNCTION public.can_sponsor_ops_access(p_group uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT public.is_ops_access_admin() OR EXISTS (
    SELECT 1 FROM public.staff_ministry_members mm
      JOIN public.staff_ministries sm ON sm.id = mm.staff_ministry_id
      JOIN public.users u ON u.id = mm.user_id
      JOIN public.ops_access_groups g ON g.id = p_group
     WHERE mm.user_id = auth.uid()
       AND g.kind = 'sponsored'
       AND mm.status = 'active' AND mm.member_role = 'leader'
       AND sm.is_active AND u.is_active IS NOT FALSE
       AND (g.ministry_id IS NULL OR g.ministry_id = sm.id));
$$;
REVOKE ALL ON FUNCTION public.can_sponsor_ops_access(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_sponsor_ops_access(uuid) TO authenticated;

-- B1, RLS side: an update may change user_id only while the stored row has
-- no onboarding stamp, and never to the caller (the guard trigger enforces
-- the same). Unlinking (NULL) is allowed. WITH CHECK
-- only sees the new row, so this reads the stored one.
CREATE OR REPLACE FUNCTION public.ops_access_user_link_ok(p_member uuid, p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.ops_access_members m
     WHERE m.id = p_member
       AND (m.user_id IS NOT DISTINCT FROM p_user
            OR p_user IS NULL                       -- unlinking grants nothing
            OR (m.signed_at IS NULL AND m.walkthrough_at IS NULL AND m.face_enrolled_at IS NULL
                AND p_user <> auth.uid())));
$$;
REVOKE ALL ON FUNCTION public.ops_access_user_link_ok(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ops_access_user_link_ok(uuid, uuid) TO authenticated;

-- ── Groups: everyone signed in reads (names + caps), admins change ──
DROP POLICY IF EXISTS ops_access_groups_select ON public.ops_access_groups;
CREATE POLICY ops_access_groups_select ON public.ops_access_groups
  FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS ops_access_groups_write ON public.ops_access_groups;
CREATE POLICY ops_access_groups_write ON public.ops_access_groups
  FOR ALL TO authenticated USING (public.is_ops_access_admin()) WITH CHECK (public.is_ops_access_admin());

-- ── Members ─────────────────────────────────────────────────
DROP POLICY IF EXISTS ops_access_members_select ON public.ops_access_members;
CREATE POLICY ops_access_members_select ON public.ops_access_members
  FOR SELECT TO authenticated
  USING (
    public.is_ops_access_admin()
    OR public.can_enrol_ops_access_face()
    -- r6: walkthrough sign-off holders see the rows they may sign off.
    OR public.can_signoff_ops_access_walkthrough()
    OR sponsor_id = auth.uid()
    OR user_id = auth.uid()
    OR public.ops_access_alarm_allowed(auth.uid())
  );

DROP POLICY IF EXISTS ops_access_members_insert ON public.ops_access_members;
CREATE POLICY ops_access_members_insert ON public.ops_access_members
  FOR INSERT TO authenticated
  WITH CHECK (
    -- A leader or admin puts someone else forward: never themselves.
    (
      request_type = 'sponsored'
      AND public.can_sponsor_ops_access(group_id)
      AND sponsor_id = auth.uid()
      AND (user_id IS NULL OR user_id <> auth.uid())   -- no self-nomination
    )
    -- The school-leader funnel: any signed-in person asks for THEMSELVES, only
    -- into a group that allows it, with no sponsor. 486's guard forces it to
    -- pending (never auto-approved); an admin who is not them decides it.
    OR (
      request_type = 'school_leader_self'
      AND user_id = auth.uid()
      AND sponsor_id IS NULL
      AND EXISTS (SELECT 1 FROM public.ops_access_groups g WHERE g.id = group_id AND g.self_request_allowed)
    )
  );

DROP POLICY IF EXISTS ops_access_members_update ON public.ops_access_members;
CREATE POLICY ops_access_members_update ON public.ops_access_members
  FOR UPDATE TO authenticated
  USING (public.is_ops_access_admin())
  WITH CHECK (
    public.is_ops_access_admin()
    AND public.ops_access_user_link_ok(id, user_id)   -- user_id frozen once stamped
    AND (user_id IS NULL OR sponsor_id IS NULL OR user_id <> sponsor_id)
  );

DROP POLICY IF EXISTS ops_access_members_delete ON public.ops_access_members;
CREATE POLICY ops_access_members_delete ON public.ops_access_members
  FOR DELETE TO authenticated USING (public.is_admin());

-- ── Acks: admins, the signer, and the person whose row it is ──
DROP POLICY IF EXISTS ops_access_acks_select ON public.ops_access_acks;
CREATE POLICY ops_access_acks_select ON public.ops_access_acks
  FOR SELECT TO authenticated
  USING (
    public.is_ops_access_admin()
    OR signed_by = auth.uid()
    OR EXISTS (SELECT 1 FROM public.ops_access_members m WHERE m.id = member_id AND m.user_id = auth.uid())
  );

-- ── Alarm log: admins see all, members their own. No INSERT policy: rows
-- come only from ops_access_log_alarm() (486), which sets actor and mock.
DROP POLICY IF EXISTS ops_access_alarm_log_select ON public.ops_access_alarm_log;
CREATE POLICY ops_access_alarm_log_select ON public.ops_access_alarm_log
  FOR SELECT TO authenticated USING (public.is_ops_access_admin() OR actor_id = auth.uid());
DROP POLICY IF EXISTS ops_access_alarm_log_insert ON public.ops_access_alarm_log;

-- ── Alarm state: onboarded members and admins read; onboarded members write ──
DROP POLICY IF EXISTS ops_access_alarm_state_select ON public.ops_access_alarm_state;
CREATE POLICY ops_access_alarm_state_select ON public.ops_access_alarm_state
  FOR SELECT TO authenticated USING (public.is_ops_access_admin() OR public.ops_access_alarm_allowed(auth.uid()));
DROP POLICY IF EXISTS ops_access_alarm_state_write ON public.ops_access_alarm_state;
CREATE POLICY ops_access_alarm_state_write ON public.ops_access_alarm_state
  FOR ALL TO authenticated
  USING (public.ops_access_alarm_allowed(auth.uid()))
  WITH CHECK (public.ops_access_alarm_allowed(auth.uid()));

-- ── Checklists: everyone signed in reads, admins add versions ──
DROP POLICY IF EXISTS ops_access_lockup_checklists_select ON public.ops_access_lockup_checklists;
CREATE POLICY ops_access_lockup_checklists_select ON public.ops_access_lockup_checklists
  FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS ops_access_lockup_checklists_insert ON public.ops_access_lockup_checklists;
CREATE POLICY ops_access_lockup_checklists_insert ON public.ops_access_lockup_checklists
  FOR INSERT TO authenticated WITH CHECK (public.is_ops_access_admin());

-- ── Failed lockups: admins record; admins and the OPS team read ──
DROP POLICY IF EXISTS ops_access_failed_lockups_select ON public.ops_access_failed_lockups;
CREATE POLICY ops_access_failed_lockups_select ON public.ops_access_failed_lockups
  FOR SELECT TO authenticated USING (public.is_ops_access_admin() OR public.is_ops_team());
DROP POLICY IF EXISTS ops_access_failed_lockups_insert ON public.ops_access_failed_lockups;
CREATE POLICY ops_access_failed_lockups_insert ON public.ops_access_failed_lockups
  FOR INSERT TO authenticated WITH CHECK (public.is_ops_access_admin() AND recorded_by = auth.uid());
