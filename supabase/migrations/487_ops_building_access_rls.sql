-- ============================================================
-- FFSA Hub — Migration 487: OPS Building Access RLS (needs 486)
-- ============================================================
-- NOT APPLIED ANYWHERE. Apply with 486, only with Jack's OK.
--
--   · access admins (is_ops_access_admin()) see and manage everything;
--   · sponsors (any active ministry leader) add rows for their groups and
--     see the rows they sponsored;
--   · a list member sees their own row, signature and alarm log;
--   · fully onboarded list members see the list (to tick walkthroughs);
--   · the operations team sees failed lockups (the OPS dashboard).
-- Nobody can turn on their own alarm permission: 486's guard trigger
-- computes 'active', and stamps only come through its RPCs.
--
-- ROLLBACK: DROP POLICY … on each table below.
-- ============================================================

ALTER TABLE public.ops_access_groups            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ops_access_members           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ops_access_acks              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ops_access_alarm_log         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ops_access_alarm_state       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ops_access_lockup_checklists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ops_access_failed_lockups    ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.ops_access_groups, public.ops_access_members, public.ops_access_acks,
  public.ops_access_alarm_log, public.ops_access_alarm_state, public.ops_access_lockup_checklists,
  public.ops_access_failed_lockups FROM anon;
-- Append-only: no UPDATE or DELETE for the app role on these two.
REVOKE UPDATE, DELETE, TRUNCATE ON public.ops_access_acks, public.ops_access_alarm_log FROM authenticated;
-- Acks are written only by ops_access_sign().
REVOKE INSERT ON public.ops_access_acks FROM authenticated;

-- A ministry leader (sponsor) for this group?
CREATE OR REPLACE FUNCTION public.can_sponsor_ops_access(p_group uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT public.is_ops_access_admin() OR EXISTS (
    SELECT 1 FROM public.staff_ministry_members mm
      JOIN public.staff_ministries sm ON sm.id = mm.staff_ministry_id
      JOIN public.users u ON u.id = mm.user_id
      JOIN public.ops_access_groups g ON g.id = p_group
     WHERE mm.user_id = auth.uid()
       AND mm.status = 'active' AND mm.member_role = 'leader'
       AND sm.is_active AND u.is_active IS NOT FALSE
       AND (g.ministry_id IS NULL OR g.ministry_id = sm.id));
$$;
REVOKE ALL ON FUNCTION public.can_sponsor_ops_access(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_sponsor_ops_access(uuid) TO authenticated;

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
    OR sponsor_id = auth.uid()
    OR user_id = auth.uid()
    OR public.ops_access_alarm_allowed(auth.uid())
  );

DROP POLICY IF EXISTS ops_access_members_insert ON public.ops_access_members;
CREATE POLICY ops_access_members_insert ON public.ops_access_members
  FOR INSERT TO authenticated
  WITH CHECK (public.can_sponsor_ops_access(group_id) AND sponsor_id = auth.uid());

DROP POLICY IF EXISTS ops_access_members_update ON public.ops_access_members;
CREATE POLICY ops_access_members_update ON public.ops_access_members
  FOR UPDATE TO authenticated
  USING (public.is_ops_access_admin()) WITH CHECK (public.is_ops_access_admin());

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

-- ── Alarm log: admins see all, members their own; insert as yourself ──
DROP POLICY IF EXISTS ops_access_alarm_log_select ON public.ops_access_alarm_log;
CREATE POLICY ops_access_alarm_log_select ON public.ops_access_alarm_log
  FOR SELECT TO authenticated USING (public.is_ops_access_admin() OR actor_id = auth.uid());
DROP POLICY IF EXISTS ops_access_alarm_log_insert ON public.ops_access_alarm_log;
CREATE POLICY ops_access_alarm_log_insert ON public.ops_access_alarm_log
  FOR INSERT TO authenticated WITH CHECK (actor_id = auth.uid());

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
