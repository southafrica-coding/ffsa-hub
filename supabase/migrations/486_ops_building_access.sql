-- ============================================================
-- FFSA Hub — Migration 486: OPS Building Access (phases 1–3, 4 stubbed, 5 light)
-- ============================================================
-- Building access for Operations (standalone at /operations/access and
-- /alarm on main; carved out of #852, which mounted it at
-- /departments/operations/access):
-- the out-of-hours list, sponsor requests with a cap, onboarding gates that
-- switch alarm permission on, an alarm action log (Olarm is a MOCK until
-- Jack supplies the token), failed lockups, and versioned lockup checklists.
--
-- NOT APPLIED ANYWHERE. Previews share the production database; the Hub
-- shows a DEMO (in-memory, fake names) until this and 487 are applied with
-- Jack's OK. RLS is in 487.
--
-- Needs 126 (staff_ministries) and the users/permissions tables.
-- CARVE-OUT (Jack, 9 Dec 2026: building access goes to main on its own):
-- has_unscoped_permission() and is_ops_team() come from 438, which is on
-- feat/departments-services, not main. So this file defines them itself
-- (section 0), byte-for-byte the same bodies as 438. CREATE OR REPLACE both
-- ways round, so 486 before 438 (main first) or after (live 415 already
-- has both) is safe. 486's rollback does NOT drop them (438 owns them).
--
-- Rules the database enforces (the app checks them too):
--   · a sponsored group at its cap never gets another live row (trigger);
--   · no self-nomination: the person (user_id) is never the sponsor, and
--     only access admins add people to core groups;
--   · status 'active' (alarm on) only when the row is linked to a Hub user
--     AND signed + walkthrough + face are all stamped AND the walkthrough and
--     the face were not done by the person themselves — computed by trigger,
--     nobody can set it by hand. Exceptions: someone who holds
--     operations.access.face_enrol may enrol their OWN face, and someone who
--     holds operations.access.walkthrough_signoff may sign off their OWN
--     walkthrough (r6). Lose the key and the self-done step stops counting.
--     The same person may do both steps (no two-person rule);
--   · only holders of operations.access.walkthrough_signoff tick a lockup
--     walkthrough, for anyone (themselves included); nobody else can, not
--     even admins without the key (r6; RPC AND guard trigger);
--   · reinstating a revoked row means redoing ALL of onboarding: the
--     signature (r8), walkthrough and face stamps are cleared, reinstated_at
--     is set, and the row lands on approved (r6/r8). The person re-signs;
--   · every Olarm call (r8, live arm/stay/sleep/disarm and the state read)
--     takes a slot from ops_access_olarm_claim(): alarm-allowed people
--     only; presses one per 20 s globally and 4 per 2 min per person; reads
--     on their own budget (r9) so opening the page never blocks a press;
--   · the alarm log, the call slot and the cached alarm state are written
--     ONLY by the Hub server with the service role (r9): anon and
--     authenticated can't execute those functions or write the state;
--   · school leaders may request access for THEMSELVES (request_type
--     'school_leader_self', only into a group with self_request_allowed):
--     always pending, never auto-approved, no sponsor, decided by an admin
--     who is not them;
--   · user_id is frozen once any onboarding stamp exists (guard trigger AND
--     the 487 update policy), so an unlinked row can't be onboarded and then
--     relinked to whoever did the onboarding;
--   · onboarding stamps only through the three SECURITY DEFINER RPCs below,
--     each checking who is calling and refusing unlinked rows; the
--     walkthrough is the walkthrough_signoff permission only, the face step
--     the face_enrol permission only, not every admin;
--   · nobody decides a request they are the person or the sponsor of, on
--     any path (the Slack service-role path included);
--   · acknowledgements and the alarm log are append-only; alarm log rows
--     come only from ops_access_log_alarm() (server-only since r9).
--
-- Three permissions (granted by Jack, not seeded to anyone):
--   operations.access.admin                — the five access admins
--   operations.access.face_enrol           — H E Steyn and Gideon Botha, who enrol faces
--   operations.access.walkthrough_signoff  — H E Steyn, Gideon Botha and Jack Kilman, who sign off lockup walkthroughs
-- NO grants and NO people are seeded here (previews share the production
-- database and this only takes effect when Jack applies it). Grants are a
-- documented post-apply admin step (see the PR body).
--
-- ROLLBACK: supabase/rollbacks/486_ops_building_access.sql (run 487's
-- rollback first). It drops can_sponsor_ops_access (487) too, and removes
-- the permission grants (user_permissions, role_permissions) before the
-- permission keys, so the FK can't stop it once someone has been granted.
-- ============================================================

-- ── 0. Prerequisites from 438 (carve-out) ──────────────────
-- Identical to 438 (feat/departments-services). has_permission() counts a
-- grant at any scope; operations keys only count when given for
-- everything. Keep in step with 438 until the Departments merge; after it,
-- 438 is the owner and this block is a harmless re-statement.
CREATE OR REPLACE FUNCTION public.has_unscoped_permission(required_permission text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = auth.uid() AND u.is_active IS NOT FALSE
  )
  AND (
    EXISTS (
      SELECT 1
      FROM public.user_permissions up
      JOIN public.permissions p ON p.id = up.permission_id
      WHERE up.user_id = auth.uid()
        AND p.key = required_permission
        AND up.scope_type IS NULL
    )
    OR EXISTS (
      SELECT 1
      FROM public.user_roles ur
      JOIN public.role_permissions rp ON rp.role_id = ur.role_id
      JOIN public.permissions p ON p.id = rp.permission_id
      WHERE ur.user_id = auth.uid()
        AND p.key = required_permission
        AND ur.scope_type IS NULL
    )
  );
$$;
REVOKE ALL ON FUNCTION public.has_unscoped_permission(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_unscoped_permission(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.is_ops_team()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.is_admin()
      OR public.has_unscoped_permission('operations.team')
      OR EXISTS (
           SELECT 1
             FROM public.staff_ministry_members mm
             JOIN public.staff_ministries sm ON sm.id = mm.staff_ministry_id
             JOIN public.users u ON u.id = mm.user_id
            WHERE mm.user_id = auth.uid()
              AND mm.status = 'active'
              AND sm.slug = 'operations'
              AND sm.is_active
              AND u.is_active IS NOT FALSE);
$$;
REVOKE ALL ON FUNCTION public.is_ops_team() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_ops_team() TO authenticated;

INSERT INTO public.permissions (module, key, display_name, sort_order) VALUES
  ('operations', 'operations.access.admin', 'Building access admin: decide requests, set caps, remove people, record failed lockups', 20),
  ('operations', 'operations.access.face_enrol', 'Building access: mark face enrolment done (side door)', 21),
  ('operations', 'operations.access.walkthrough_signoff', 'Building access: sign off a lockup walkthrough (anyone, own included)', 22)
ON CONFLICT (key) DO NOTHING;

-- ── Who decides ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.is_ops_access_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT public.is_admin() OR public.has_unscoped_permission('operations.access.admin');
$$;
REVOKE ALL ON FUNCTION public.is_ops_access_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_ops_access_admin() TO authenticated;

CREATE OR REPLACE FUNCTION public.can_enrol_ops_access_face()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  -- The face-enroller permission only (H E). Admins do NOT pass by being
  -- admins: Jack grants the key to whoever enrols faces.
  SELECT public.has_unscoped_permission('operations.access.face_enrol');
$$;
REVOKE ALL ON FUNCTION public.can_enrol_ops_access_face() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_enrol_ops_access_face() TO authenticated;

-- Does THIS user (not the caller) hold face_enrol? Same rule as
-- has_unscoped_permission (438): unscoped grant, directly or through a role,
-- active account. Internal: only the SECURITY DEFINER functions below use it.
CREATE OR REPLACE FUNCTION public.ops_access_holds_face_enrol(p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p_user IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user AND u.is_active IS NOT FALSE)
    AND (
      EXISTS (SELECT 1 FROM public.user_permissions up JOIN public.permissions p ON p.id = up.permission_id
               WHERE up.user_id = p_user AND p.key = 'operations.access.face_enrol' AND up.scope_type IS NULL)
      OR EXISTS (SELECT 1 FROM public.user_roles ur
                  JOIN public.role_permissions rp ON rp.role_id = ur.role_id
                  JOIN public.permissions p ON p.id = rp.permission_id
                 WHERE ur.user_id = p_user AND p.key = 'operations.access.face_enrol' AND ur.scope_type IS NULL)
    );
$$;
REVOKE ALL ON FUNCTION public.ops_access_holds_face_enrol(uuid) FROM PUBLIC, anon, authenticated;

-- r6: walkthrough sign-off is its own permission. Holders tick a lockup
-- walkthrough for anyone, themselves included; nobody else can.
CREATE OR REPLACE FUNCTION public.can_signoff_ops_access_walkthrough()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT public.has_unscoped_permission('operations.access.walkthrough_signoff');
$$;
REVOKE ALL ON FUNCTION public.can_signoff_ops_access_walkthrough() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_signoff_ops_access_walkthrough() TO authenticated;

-- Does THIS user hold walkthrough_signoff? Same rule as above. Internal.
CREATE OR REPLACE FUNCTION public.ops_access_holds_walkthrough_signoff(p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p_user IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user AND u.is_active IS NOT FALSE)
    AND (
      EXISTS (SELECT 1 FROM public.user_permissions up JOIN public.permissions p ON p.id = up.permission_id
               WHERE up.user_id = p_user AND p.key = 'operations.access.walkthrough_signoff' AND up.scope_type IS NULL)
      OR EXISTS (SELECT 1 FROM public.user_roles ur
                  JOIN public.role_permissions rp ON rp.role_id = ur.role_id
                  JOIN public.permissions p ON p.id = rp.permission_id
                 WHERE ur.user_id = p_user AND p.key = 'operations.access.walkthrough_signoff' AND ur.scope_type IS NULL)
    );
$$;
REVOKE ALL ON FUNCTION public.ops_access_holds_walkthrough_signoff(uuid) FROM PUBLIC, anon, authenticated;

-- Who holds face_enrol (for the screen: which rows may self-enrol). Access
-- admins and the service role get everyone who holds it; anyone else gets at
-- most their OWN id (so a face enroller's own screen is right) and learns
-- nothing about other people.
CREATE OR REPLACE FUNCTION public.ops_access_face_enroller_ids()
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT coalesce(array_agg(u.id), '{}'::uuid[]) FROM public.users u
   WHERE public.ops_access_holds_face_enrol(u.id)
     AND (auth.uid() IS NULL OR u.id = auth.uid() OR public.is_ops_access_admin());
$$;
REVOKE ALL ON FUNCTION public.ops_access_face_enroller_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ops_access_face_enroller_ids() TO authenticated, service_role;

-- Who holds walkthrough_signoff, scoped the same way (admins/service: all;
-- anyone else: at most themselves).
CREATE OR REPLACE FUNCTION public.ops_access_walkthrough_signoff_ids()
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT coalesce(array_agg(u.id), '{}'::uuid[]) FROM public.users u
   WHERE public.ops_access_holds_walkthrough_signoff(u.id)
     AND (auth.uid() IS NULL OR u.id = auth.uid() OR public.is_ops_access_admin());
$$;
REVOKE ALL ON FUNCTION public.ops_access_walkthrough_signoff_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ops_access_walkthrough_signoff_ids() TO authenticated, service_role;

-- ── Groups ──────────────────────────────────────────────────
-- core: only admins add people (auto-approved). sponsored: ministry leaders
-- sponsor their own people (pending until an admin decides).
-- cap: NULL = exempt (no cap). New groups default to 3; admins edit it per
-- group. Every starting group is predetermined, so all seven are exempt.
-- ministry_id set: only that staff ministry's leaders (and admins) sponsor.
-- self_request_allowed: people may request this group for THEMSELVES (the
-- school-leader funnel); the request always needs an admin decision.
CREATE TABLE IF NOT EXISTS public.ops_access_groups (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL UNIQUE CHECK (length(trim(name)) > 0),
  kind        text NOT NULL CHECK (kind IN ('core', 'sponsored')),
  cap         integer DEFAULT 3 CHECK (cap IS NULL OR cap BETWEEN 0 AND 200),
  self_request_allowed boolean NOT NULL DEFAULT false,
  seasonal    boolean NOT NULL DEFAULT false,
  ministry_id uuid REFERENCES public.staff_ministries (id) ON DELETE SET NULL,
  sort_order  integer NOT NULL DEFAULT 100,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ops_access_groups_self_request_sponsored CHECK (NOT self_request_allowed OR kind = 'sponsored')
);

-- Starting groups (Jack can change them). Not people: no person is seeded.
INSERT INTO public.ops_access_groups (name, kind, cap, seasonal, self_request_allowed, sort_order) VALUES
  ('OPS', 'core', NULL, false, false, 10),
  ('Prayer & Worship (whole team)', 'core', NULL, false, false, 20),
  ('LT', 'core', NULL, false, false, 30),
  ('Tosca', 'core', NULL, false, false, 40),
  ('Missio Men', 'sponsored', NULL, false, false, 50),
  ('Missio Women', 'sponsored', NULL, false, false, 60),
  ('Schools (seasonal)', 'sponsored', NULL, true, true, 70)
ON CONFLICT (name) DO NOTHING;

-- ── List rows ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.ops_access_members (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id              uuid NOT NULL REFERENCES public.ops_access_groups (id) ON DELETE RESTRICT,
  user_id               uuid REFERENCES public.users (id) ON DELETE SET NULL,
  full_name             text NOT NULL CHECK (length(trim(full_name)) > 0),
  email                 text,
  phone                 text,
  sponsor_id            uuid REFERENCES public.users (id) ON DELETE SET NULL,
  sponsor_name          text,
  -- 'sponsored': a leader or admin put them forward. 'school_leader_self':
  -- the person asked for themselves (no sponsor); never auto-approved.
  request_type          text NOT NULL DEFAULT 'sponsored' CHECK (request_type IN ('sponsored', 'school_leader_self')),
  reason                text,
  status                text NOT NULL DEFAULT 'pending'
                          CHECK (status IN ('pending', 'approved', 'active', 'declined', 'revoked')),
  season_end            date,                  -- a field only: no cron acts on it yet
  requested_at          timestamptz NOT NULL DEFAULT now(),
  decided_at            timestamptz,
  decided_by            uuid REFERENCES public.users (id) ON DELETE SET NULL,
  decided_by_name       text,
  signed_at             timestamptz,
  signed_name           text,
  conditions_version    text,
  walkthrough_at        timestamptz,
  walkthrough_by        uuid REFERENCES public.users (id) ON DELETE SET NULL,
  walkthrough_by_name   text,
  face_enrolled_at      timestamptz,
  face_enrolled_by      uuid REFERENCES public.users (id) ON DELETE SET NULL,
  face_enrolled_by_name text,
  revoked_at            timestamptz,
  revoked_reason        text CHECK (revoked_reason IS NULL OR revoked_reason IN
                          ('failed_lockup', 'season_end', 'sponsor_request', 'left_group')),
  -- r8: set by the guard (only) when a revoked row is reinstated; the app
  -- uses it to tell the person to sign the conditions again.
  reinstated_at         timestamptz,
  created_by            uuid DEFAULT auth.uid() REFERENCES public.users (id) ON DELETE SET NULL,
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ops_access_members_group ON public.ops_access_members (group_id, status);
-- One live row per person per group: a school leader can't flood the queue.
CREATE UNIQUE INDEX IF NOT EXISTS ops_access_members_one_live_per_group
  ON public.ops_access_members (group_id, user_id)
  WHERE user_id IS NOT NULL AND status IN ('pending', 'approved', 'active');
CREATE INDEX IF NOT EXISTS ops_access_members_user ON public.ops_access_members (user_id) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ops_access_members_sponsor ON public.ops_access_members (sponsor_id);

-- Cap: lock the group row so two sponsors can't both take the last place.
CREATE OR REPLACE FUNCTION public.ops_access_members_cap()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  g_cap integer;
  used  integer;
BEGIN
  IF NEW.status NOT IN ('pending', 'approved', 'active') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IN ('pending', 'approved', 'active') AND OLD.group_id = NEW.group_id THEN
    RETURN NEW;  -- already holds its place
  END IF;
  SELECT cap INTO g_cap FROM public.ops_access_groups WHERE id = NEW.group_id FOR UPDATE;
  IF g_cap IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT count(*) INTO used FROM public.ops_access_members
   WHERE group_id = NEW.group_id AND status IN ('pending', 'approved', 'active') AND id <> NEW.id;
  IF used >= g_cap THEN
    RAISE EXCEPTION 'ops_access_cap_reached' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.ops_access_members_cap() FROM PUBLIC, anon, authenticated;

-- Named "z_" so it fires AFTER the guard below (BEFORE triggers run in name
-- order): the cap is checked on the status the guard settles on.
DROP TRIGGER IF EXISTS ops_access_members_z_cap ON public.ops_access_members;
CREATE TRIGGER ops_access_members_z_cap
  BEFORE INSERT OR UPDATE ON public.ops_access_members
  FOR EACH ROW EXECUTE FUNCTION public.ops_access_members_cap();

-- A cap can't go below the places already held, enforced here (the app check
-- is only a friendly message). The group row is locked first, exactly like the
-- insert-side trigger above, so an insert that is mid-flight either commits
-- before the count (and is counted) or waits for the cap change and is then
-- checked against the new cap. NULL (exempt) is always fine.
CREATE OR REPLACE FUNCTION public.ops_access_groups_cap_floor()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  held integer;
BEGIN
  IF NEW.cap IS NULL OR NEW.cap IS NOT DISTINCT FROM OLD.cap THEN
    RETURN NEW;
  END IF;
  PERFORM 1 FROM public.ops_access_groups WHERE id = OLD.id FOR UPDATE;
  SELECT count(*) INTO held FROM public.ops_access_members
   WHERE group_id = OLD.id AND status IN ('pending', 'approved', 'active');
  IF NEW.cap < held THEN
    RAISE EXCEPTION 'ops_access_cap_below_held' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.ops_access_groups_cap_floor() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS ops_access_groups_cap_floor ON public.ops_access_groups;
CREATE TRIGGER ops_access_groups_cap_floor
  BEFORE UPDATE OF cap ON public.ops_access_groups
  FOR EACH ROW EXECUTE FUNCTION public.ops_access_groups_cap_floor();

-- The one definition of "all three gates done AND valid", used by the guard
-- (to compute 'active') and by ops_access_alarm_allowed (to re-check it).
--   · linked to a Hub user, and signed + walkthrough + face all stamped;
--   · the walkthrough was not the person's own, EXCEPT someone who holds
--     operations.access.walkthrough_signoff (r6; checked live, so losing the
--     key switches a self-signed row off);
--   · the face was not the person's own, EXCEPT a face enroller (anyone
--     holding operations.access.face_enrol may enrol their OWN face).
-- There is no rule between the walkthrough giver and the face giver: the
-- same other person may do both.
CREATE OR REPLACE FUNCTION public.ops_access_gates_valid(
  p_user uuid, p_signed_at timestamptz, p_walk_at timestamptz, p_walk_by uuid, p_face_at timestamptz, p_face_by uuid
) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p_user IS NOT NULL
    AND p_signed_at IS NOT NULL AND p_walk_at IS NOT NULL AND p_face_at IS NOT NULL
    AND p_walk_by IS NOT NULL AND p_face_by IS NOT NULL
    AND (p_walk_by <> p_user OR public.ops_access_holds_walkthrough_signoff(p_user))
    AND (p_face_by <> p_user OR public.ops_access_holds_face_enrol(p_user));
$$;
REVOKE ALL ON FUNCTION public.ops_access_gates_valid(uuid, timestamptz, timestamptz, uuid, timestamptz, uuid) FROM PUBLIC, anon, authenticated;

-- How the guard recognises its own RPCs (r5). It used to read a GUC
-- (app.ops_access_rpc) that ANY session can set with set_config, so a direct
-- SQL session could forge "I am an RPC" and write stamps. Now an RPC writes a
-- row to this private table (this transaction's id + the member it is
-- stamping), does its one UPDATE, and deletes the row again. The table has no
-- grants and RLS with no policies, so only the SECURITY DEFINER functions
-- below (owned by the migration role) can write it; the guard, also
-- SECURITY DEFINER, reads it. The marker is per transaction AND per member,
-- is rolled back with the transaction, and never outlives the UPDATE. No role
-- creation or ownership change is needed (works the same on Supabase).
CREATE TABLE IF NOT EXISTS public.ops_access_rpc_ctx (
  xid       bigint NOT NULL,
  member_id uuid   NOT NULL,
  PRIMARY KEY (xid, member_id)
);
ALTER TABLE public.ops_access_rpc_ctx ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ops_access_rpc_ctx FROM PUBLIC, anon, authenticated, service_role;

-- Guard: who may set what, and the computed alarm status.
-- auth.uid() IS NULL is the service role (Slack buttons); the RPCs mark their
-- UPDATE in ops_access_rpc_ctx so their stamps pass. The user_id freeze, the
-- no-self-nomination rule, the no-self-decide rule and the computed status
-- apply to EVERY caller, the service role and the RPCs included.
CREATE OR REPLACE FUNCTION public.ops_access_members_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  -- Unforgeable: only the RPCs below can write this table (see above).
  is_rpc boolean := EXISTS (SELECT 1 FROM public.ops_access_rpc_ctx WHERE xid = txid_current() AND member_id = NEW.id);
  g_kind text;
  g_self boolean;
  is_decision boolean := false;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF auth.uid() IS NOT NULL AND NOT is_rpc THEN
      -- A new row never arrives already onboarded or decided by hand.
      NEW.signed_at := NULL; NEW.signed_name := NULL; NEW.conditions_version := NULL;
      NEW.walkthrough_at := NULL; NEW.walkthrough_by := NULL; NEW.walkthrough_by_name := NULL;
      NEW.face_enrolled_at := NULL; NEW.face_enrolled_by := NULL; NEW.face_enrolled_by_name := NULL;
      NEW.revoked_at := NULL; NEW.revoked_reason := NULL; NEW.reinstated_at := NULL;
      NEW.created_by := auth.uid();
      SELECT kind, self_request_allowed INTO g_kind, g_self FROM public.ops_access_groups WHERE id = NEW.group_id;
      IF NEW.request_type = 'school_leader_self' THEN
        -- The school-leader funnel: asking for yourself, into a group that
        -- allows it. Always pending, no sponsor, never auto-approved; an
        -- admin who is not them decides it.
        IF NOT coalesce(g_self, false) THEN
          RAISE EXCEPTION 'ops_access_self_request_not_allowed' USING ERRCODE = '42501';
        END IF;
        IF NEW.user_id IS NOT NULL AND NEW.user_id <> auth.uid() THEN
          RAISE EXCEPTION 'ops_access_self_request_own_only' USING ERRCODE = '42501';
        END IF;
        NEW.user_id := auth.uid();
        NEW.sponsor_id := NULL; NEW.sponsor_name := NULL;
        NEW.status := 'pending'; NEW.decided_at := NULL; NEW.decided_by := NULL; NEW.decided_by_name := NULL;
      ELSE
        NEW.sponsor_id := auth.uid();
        IF g_kind = 'core' THEN
          -- Only access admins add people to core groups (auto-approved).
          IF NOT public.is_ops_access_admin() THEN
            RAISE EXCEPTION 'ops_access_core_admins_only' USING ERRCODE = '42501';
          END IF;
          NEW.status := 'approved'; NEW.decided_at := now(); NEW.decided_by := NULL;
          NEW.decided_by_name := 'Auto-approved (core group)';
        ELSE
          NEW.status := 'pending'; NEW.decided_at := NULL; NEW.decided_by := NULL; NEW.decided_by_name := NULL;
        END IF;
      END IF;
    END IF;
  ELSE
    -- The kind of request never changes, and a self-request stays the
    -- requester's own row.
    IF NEW.request_type IS DISTINCT FROM OLD.request_type THEN
      RAISE EXCEPTION 'ops_access_request_type_frozen' USING ERRCODE = '42501';
    END IF;
    IF OLD.request_type = 'school_leader_self' AND NEW.user_id IS NOT NULL AND NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'ops_access_self_request_user_frozen' USING ERRCODE = '42501';
    END IF;
    -- B1: user_id is frozen once any onboarding stamp exists. Otherwise an
    -- unlinked row could be onboarded and then linked to whoever did it.
    -- Unlinking (NULL, e.g. the user is deleted) is allowed: it can't
    -- grant anyone anything, and the status below drops back to approved.
    IF NEW.user_id IS NOT NULL AND NEW.user_id IS DISTINCT FROM OLD.user_id
       AND (OLD.signed_at IS NOT NULL OR OLD.walkthrough_at IS NOT NULL OR OLD.face_enrolled_at IS NOT NULL) THEN
      RAISE EXCEPTION 'ops_access_user_frozen' USING ERRCODE = '42501';
    END IF;
    -- Nobody links a row to themselves (another admin does it).
    IF NEW.user_id IS DISTINCT FROM OLD.user_id AND auth.uid() IS NOT NULL AND NEW.user_id = auth.uid() THEN
      RAISE EXCEPTION 'ops_access_no_self_link' USING ERRCODE = '42501';
    END IF;
    IF auth.uid() IS NOT NULL AND NOT is_rpc THEN
      -- Direct updates (admins only, by RLS) may not touch the stamps.
      IF NEW.signed_at IS DISTINCT FROM OLD.signed_at
         OR NEW.signed_name IS DISTINCT FROM OLD.signed_name
         OR NEW.conditions_version IS DISTINCT FROM OLD.conditions_version
         OR NEW.walkthrough_at IS DISTINCT FROM OLD.walkthrough_at
         OR NEW.walkthrough_by IS DISTINCT FROM OLD.walkthrough_by
         OR NEW.face_enrolled_at IS DISTINCT FROM OLD.face_enrolled_at
         OR NEW.face_enrolled_by IS DISTINCT FROM OLD.face_enrolled_by
         OR NEW.sponsor_id IS DISTINCT FROM OLD.sponsor_id
         OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
        RAISE EXCEPTION 'ops_access_stamps_rpc_only' USING ERRCODE = '42501';
      END IF;
    END IF;

    -- Decisions. ANY move into approved, active or declined from pending,
    -- declined or revoked is a decision (or, from revoked, a reinstatement),
    -- however it is spelled: pending -> active, declined -> approved and
    -- revoked -> approved are the same thing as pending -> approved. (r3's
    -- guard only looked at pending -> approved/declined.)
    --   · a decision is made by an access admin, never through an RPC;
    --   · the session decides on the authenticated path (decided_by is set
    --     here from auth.uid(), never trusted from the client); the
    --     service-role (Slack) path MUST pass decided_by;
    --   · the decider is never the person or the sponsor (old or new link):
    --     no_self_decide, on every path, service role included;
    --   · reinstating a revoked row clears the revoked marks;
    --   · nothing moves back to pending (that is only how a row starts).
    -- r8: reinstated_at is the guard's alone (set below on a reinstatement).
    NEW.reinstated_at := OLD.reinstated_at;
    IF NEW.status = 'pending' AND OLD.status <> 'pending' THEN
      RAISE EXCEPTION 'ops_access_bad_status_move' USING ERRCODE = '42501';
    END IF;
    is_decision := NEW.status IN ('approved', 'active', 'declined')
                   AND OLD.status IN ('pending', 'declined', 'revoked')
                   AND NEW.status <> OLD.status;
    IF is_decision THEN
      IF is_rpc THEN
        RAISE EXCEPTION 'ops_access_decision_not_rpc' USING ERRCODE = '42501';
      END IF;
      IF auth.uid() IS NOT NULL THEN
        IF NOT public.is_ops_access_admin() THEN
          RAISE EXCEPTION 'ops_access_admin_only' USING ERRCODE = '42501';
        END IF;
        NEW.decided_by := auth.uid();
        NEW.decided_by_name := public.ops_access_caller_name();
      ELSIF NEW.decided_by IS NULL OR NEW.decided_by IS NOT DISTINCT FROM OLD.decided_by THEN
        -- r7 (Review S1): on the service path a decision must name its decider
        -- in THIS update. Otherwise NEW.decided_by is simply OLD's value (e.g.
        -- the admin who approved before a revoke), and the new decision would
        -- be recorded under them with a fresh timestamp.
        RAISE EXCEPTION 'ops_access_decider_required' USING ERRCODE = '42501';
      END IF;
      NEW.decided_at := now();
      IF NEW.decided_by IN (OLD.user_id, NEW.user_id, OLD.sponsor_id, NEW.sponsor_id) THEN
        RAISE EXCEPTION 'ops_access_no_self_decide' USING ERRCODE = '42501';
      END IF;
      IF OLD.status = 'revoked' THEN
        -- r6/r8: reinstating means redoing ALL of onboarding. The signature
        -- (r8), walkthrough and face are cleared whatever the UPDATE says
        -- (re-asserting the old values included), so the row lands on
        -- approved (no alarm) until the person re-signs and both steps are
        -- done again. The acks table keeps the old signature as history.
        NEW.revoked_at := NULL; NEW.revoked_reason := NULL;
        NEW.reinstated_at := now();
        NEW.signed_at := NULL; NEW.signed_name := NULL; NEW.conditions_version := NULL;
        NEW.walkthrough_at := NULL; NEW.walkthrough_by := NULL; NEW.walkthrough_by_name := NULL;
        NEW.face_enrolled_at := NULL; NEW.face_enrolled_by := NULL; NEW.face_enrolled_by_name := NULL;
      END IF;
    ELSIF auth.uid() IS NOT NULL THEN
      -- Not a decision: the decision record can't be rewritten by hand.
      NEW.decided_by := OLD.decided_by;
      NEW.decided_at := OLD.decided_at;
      NEW.decided_by_name := OLD.decided_by_name;
    END IF;
    IF NEW.status = 'revoked' AND OLD.status <> 'revoked' THEN
      NEW.revoked_at := coalesce(NEW.revoked_at, now());
    END IF;
    NEW.updated_at := now();
  END IF;

  -- No self-nomination: the person is never their own sponsor.
  IF NEW.user_id IS NOT NULL AND NEW.user_id = NEW.sponsor_id THEN
    RAISE EXCEPTION 'ops_access_no_self_nomination' USING ERRCODE = '42501';
  END IF;

  -- r6: a walkthrough stamp is only ever by a walkthrough_signoff holder, on
  -- every path (the service role and the owner included); through the RPC
  -- it is the caller's own stamp.
  IF NEW.walkthrough_by IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.walkthrough_by IS DISTINCT FROM OLD.walkthrough_by
          OR NEW.walkthrough_at IS DISTINCT FROM OLD.walkthrough_at) THEN
    IF NOT public.ops_access_holds_walkthrough_signoff(NEW.walkthrough_by) THEN
      RAISE EXCEPTION 'ops_access_walkthrough_signoff_only' USING ERRCODE = '42501';
    END IF;
    IF auth.uid() IS NOT NULL AND NEW.walkthrough_by <> auth.uid() THEN
      RAISE EXCEPTION 'ops_access_walkthrough_signoff_only' USING ERRCODE = '42501';
    END IF;
  END IF;

  -- A self-request has no sponsor, ever.
  IF NEW.request_type = 'school_leader_self' AND NEW.sponsor_id IS NOT NULL THEN
    RAISE EXCEPTION 'ops_access_self_request_no_sponsor' USING ERRCODE = '42501';
  END IF;

  -- Alarm on only when linked and the gates are valid (see
  -- ops_access_gates_valid). Nobody sets 'active' by hand.
  IF NEW.status IN ('approved', 'active') THEN
    IF public.ops_access_gates_valid(NEW.user_id, NEW.signed_at, NEW.walkthrough_at, NEW.walkthrough_by,
                                      NEW.face_enrolled_at, NEW.face_enrolled_by) THEN
      NEW.status := 'active';
    ELSE
      NEW.status := 'approved';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.ops_access_members_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS ops_access_members_guard ON public.ops_access_members;
CREATE TRIGGER ops_access_members_guard
  BEFORE INSERT OR UPDATE ON public.ops_access_members
  FOR EACH ROW EXECUTE FUNCTION public.ops_access_members_guard();

-- ── Acknowledgements (e-sign, vehicle-agreement pattern; append-only) ──
CREATE TABLE IF NOT EXISTS public.ops_access_acks (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id          uuid NOT NULL REFERENCES public.ops_access_members (id) ON DELETE CASCADE,
  signer_name        text NOT NULL,
  typed_signature    text NOT NULL,
  conditions_version text NOT NULL,
  ip_address         text,
  signed_by          uuid REFERENCES public.users (id) ON DELETE SET NULL,
  signed_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ops_access_acks_member ON public.ops_access_acks (member_id);

-- ── Alarm: log (append-only) and last known state per area ──
CREATE TABLE IF NOT EXISTS public.ops_access_alarm_log (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id   uuid DEFAULT auth.uid() REFERENCES public.users (id) ON DELETE SET NULL,
  actor_name text NOT NULL,
  -- r8: 'read' = a failed state read on page open (logged so a broken
  -- connection shows up in the log; successful reads are not logged).
  command    text NOT NULL CHECK (command IN ('arm', 'disarm', 'stay', 'sleep', 'read', 'unknown')),
  area       integer NOT NULL CHECK (area BETWEEN 0 AND 8),   -- 0 = no / an unknown area (r9: never above 8)
  -- r8: 'unconfirmed' = Olarm took the command but the state read back
  -- afterwards isn't what was asked for (or couldn't be read).
  result     text NOT NULL CHECK (result IN ('ok', 'refused', 'error', 'unconfirmed')),
  detail     text,                                 -- why / the safe error text; never a token or PIN
  olarm_status integer CHECK (olarm_status IS NULL OR olarm_status BETWEEN 100 AND 599),
  state_after  text CHECK (state_after IS NULL OR state_after IN
                 ('armed', 'disarmed', 'notready', 'stay', 'sleep', 'partial', 'pending', 'alarm', 'unknown')),
  mock       boolean NOT NULL DEFAULT true,
  at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ops_access_alarm_log_at ON public.ops_access_alarm_log (at DESC);
CREATE INDEX IF NOT EXISTS ops_access_alarm_log_actor ON public.ops_access_alarm_log (actor_id, at DESC);
-- No PIN, no token: none is ever stored.

CREATE TABLE IF NOT EXISTS public.ops_access_alarm_state (
  area       integer PRIMARY KEY CHECK (area BETWEEN 1 AND 8),
  label      text NOT NULL DEFAULT '',
  state      text NOT NULL DEFAULT 'unknown' CHECK (state IN
               ('armed', 'disarmed', 'notready', 'stay', 'sleep', 'partial', 'pending', 'alarm', 'unknown')),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- r8/r9: the Olarm call budget (Olarm reportedly blocks a key that calls
-- more often than every ~20 s). r9 (Review S2): one row per KIND, so a
-- page-open state read never takes the slot a press needs: 'action' = one
-- arm/stay/sleep/disarm (plus its own read-back) per 20 s for everyone;
-- 'read' = at most one shared state refresh per 20 s, and none while the
-- cached state is under 20 s old. r9 (S1): records who took the slot and
-- when. Only ops_access_olarm_claim() touches it. RLS on, no policies, no
-- grants.
CREATE TABLE IF NOT EXISTS public.ops_access_olarm_throttle (
  kind         text PRIMARY KEY CHECK (kind IN ('action', 'read')),
  last_call_at timestamptz,
  last_by      uuid REFERENCES public.users (id) ON DELETE SET NULL
);
ALTER TABLE public.ops_access_olarm_throttle ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ops_access_olarm_throttle FROM PUBLIC, anon, authenticated, service_role;

-- ── Lockup checklist versions and failed lockups ────────────
CREATE TABLE IF NOT EXISTS public.ops_access_lockup_checklists (
  version    text PRIMARY KEY,
  items      jsonb NOT NULL CHECK (jsonb_typeof(items) = 'array'),
  created_by uuid DEFAULT auth.uid() REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ops_access_failed_lockups (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  occurred_on       date NOT NULL,
  member_id         uuid REFERENCES public.ops_access_members (id) ON DELETE SET NULL,
  person_name       text NOT NULL,
  note              text,
  missed            text[] NOT NULL DEFAULT '{}',
  checklist_version text NOT NULL,
  recorded_by       uuid DEFAULT auth.uid() REFERENCES public.users (id) ON DELETE SET NULL,
  recorded_by_name  text NOT NULL,
  recorded_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ops_access_failed_lockups_on ON public.ops_access_failed_lockups (occurred_on DESC);

-- ── Server check for the alarm route ────────────────────────
-- r9: the rule itself, for any user id. Not executable by any API role: only
-- the definer functions below (and ops_access_alarm_allowed) call it.
CREATE OR REPLACE FUNCTION public.ops_access_alarm_allowed_for(p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p_user IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.ops_access_members m
     JOIN public.users u ON u.id = m.user_id
     WHERE m.user_id = p_user
       AND m.status = 'active'
       AND public.ops_access_gates_valid(m.user_id, m.signed_at, m.walkthrough_at, m.walkthrough_by,
                                          m.face_enrolled_at, m.face_enrolled_by)
       AND u.is_active IS NOT FALSE);
$$;
REVOKE ALL ON FUNCTION public.ops_access_alarm_allowed_for(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- The session's own check (the app asks "may I use the alarm?").
CREATE OR REPLACE FUNCTION public.ops_access_alarm_allowed(p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p_user IS NOT NULL AND p_user = auth.uid() AND public.ops_access_alarm_allowed_for(p_user);
$$;
REVOKE ALL ON FUNCTION public.ops_access_alarm_allowed(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ops_access_alarm_allowed(uuid) TO authenticated;

-- ── The three onboarding RPCs ───────────────────────────────
CREATE OR REPLACE FUNCTION public.ops_access_caller_name()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT coalesce(nullif(trim(u.preferred_name), ''), nullif(trim(concat_ws(' ', u.first_name, u.last_name)), ''), 'Someone')
    FROM public.users u WHERE u.id = auth.uid();
$$;
REVOKE ALL ON FUNCTION public.ops_access_caller_name() FROM PUBLIC, anon, authenticated;

-- r9: the same name for a given user (the server-only alarm functions).
CREATE OR REPLACE FUNCTION public.ops_access_user_name(p_user uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT coalesce(nullif(trim(u.preferred_name), ''), nullif(trim(concat_ws(' ', u.first_name, u.last_name)), ''), 'Someone')
    FROM public.users u WHERE u.id = p_user;
$$;
REVOKE ALL ON FUNCTION public.ops_access_user_name(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- (E) The person signs the conditions (an admin may capture it in person).
CREATE OR REPLACE FUNCTION public.ops_access_sign(
  p_member_id uuid, p_signer_name text, p_typed_signature text, p_version text, p_ip text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE m public.ops_access_members;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501'; END IF;
  SELECT * INTO m FROM public.ops_access_members WHERE id = p_member_id FOR UPDATE;
  IF NOT FOUND OR m.status NOT IN ('approved', 'active') THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002'; END IF;
  -- Unlinked rows can't be onboarded: link the Hub account first (B1).
  IF m.user_id IS NULL THEN RAISE EXCEPTION 'link_hub_account_first' USING ERRCODE = '42501'; END IF;
  IF NOT (m.user_id = auth.uid() OR public.is_ops_access_admin()) THEN RAISE EXCEPTION 'denied' USING ERRCODE = '42501'; END IF;
  IF m.signed_at IS NOT NULL THEN RAISE EXCEPTION 'already_signed' USING ERRCODE = 'P0001'; END IF;
  IF length(trim(coalesce(p_typed_signature, ''))) = 0 OR length(trim(coalesce(p_signer_name, ''))) = 0 THEN
    RAISE EXCEPTION 'signature_required' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.ops_access_acks (member_id, signer_name, typed_signature, conditions_version, ip_address, signed_by)
  VALUES (p_member_id, trim(p_signer_name), trim(p_typed_signature), p_version, p_ip, auth.uid());
  INSERT INTO public.ops_access_rpc_ctx (xid, member_id) VALUES (txid_current(), p_member_id) ON CONFLICT DO NOTHING;
  UPDATE public.ops_access_members
     SET signed_at = now(), signed_name = trim(p_typed_signature), conditions_version = p_version
   WHERE id = p_member_id;
  DELETE FROM public.ops_access_rpc_ctx WHERE xid = txid_current() AND member_id = p_member_id;
END;
$$;
REVOKE ALL ON FUNCTION public.ops_access_sign(uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ops_access_sign(uuid, text, text, text, text) TO authenticated;

-- (F) r6: a walkthrough_signoff holder (H E, Gideon, Jack) ticks the lockup
-- walkthrough, for anyone, themselves included. Nobody else can: not list
-- members, not admins without the key.
CREATE OR REPLACE FUNCTION public.ops_access_tick_walkthrough(p_member_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE m public.ops_access_members;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501'; END IF;
  IF NOT public.can_signoff_ops_access_walkthrough() THEN RAISE EXCEPTION 'denied' USING ERRCODE = '42501'; END IF;
  SELECT * INTO m FROM public.ops_access_members WHERE id = p_member_id FOR UPDATE;
  IF NOT FOUND OR m.status NOT IN ('approved', 'active') THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002'; END IF;
  -- Unlinked rows can't be onboarded: link the Hub account first (B1).
  IF m.user_id IS NULL THEN RAISE EXCEPTION 'link_hub_account_first' USING ERRCODE = '42501'; END IF;
  IF m.walkthrough_at IS NOT NULL THEN RAISE EXCEPTION 'already_done' USING ERRCODE = 'P0001'; END IF;
  INSERT INTO public.ops_access_rpc_ctx (xid, member_id) VALUES (txid_current(), p_member_id) ON CONFLICT DO NOTHING;
  UPDATE public.ops_access_members
     SET walkthrough_at = now(), walkthrough_by = auth.uid(), walkthrough_by_name = public.ops_access_caller_name()
   WHERE id = p_member_id;
  DELETE FROM public.ops_access_rpc_ctx WHERE xid = txid_current() AND member_id = p_member_id;
END;
$$;
REVOKE ALL ON FUNCTION public.ops_access_tick_walkthrough(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ops_access_tick_walkthrough(uuid) TO authenticated;

-- (G) A face enroller (operations.access.face_enrol only) marks the face enrolled at the side door, their own included.
CREATE OR REPLACE FUNCTION public.ops_access_mark_face(p_member_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE m public.ops_access_members;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501'; END IF;
  IF NOT public.can_enrol_ops_access_face() THEN RAISE EXCEPTION 'denied' USING ERRCODE = '42501'; END IF;
  SELECT * INTO m FROM public.ops_access_members WHERE id = p_member_id FOR UPDATE;
  IF NOT FOUND OR m.status NOT IN ('approved', 'active') THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002'; END IF;
  -- Unlinked rows can't be onboarded: link the Hub account first (B1).
  IF m.user_id IS NULL THEN RAISE EXCEPTION 'link_hub_account_first' USING ERRCODE = '42501'; END IF;
  -- Holding face_enrol is enough to enrol your OWN face (r6: the walkthrough
  -- no longer depends on who enrolled the face).
  IF m.face_enrolled_at IS NOT NULL THEN RAISE EXCEPTION 'already_done' USING ERRCODE = 'P0001'; END IF;
  INSERT INTO public.ops_access_rpc_ctx (xid, member_id) VALUES (txid_current(), p_member_id) ON CONFLICT DO NOTHING;
  UPDATE public.ops_access_members
     SET face_enrolled_at = now(), face_enrolled_by = auth.uid(), face_enrolled_by_name = public.ops_access_caller_name()
   WHERE id = p_member_id;
  DELETE FROM public.ops_access_rpc_ctx WHERE xid = txid_current() AND member_id = p_member_id;
END;
$$;
REVOKE ALL ON FUNCTION public.ops_access_mark_face(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ops_access_mark_face(uuid) TO authenticated;


-- ── Alarm log, call slot and cached state: SERVER-ONLY (r9, Review S1) ──
-- Before r9 an onboarded person could call these through PostgREST with
-- their own session and write a "real-looking" log row, spoof the cached
-- state or burn the shared Olarm slot. Now none of them is executable by
-- anon or authenticated. Only the Hub server calls them, with the service
-- role, passing the actor id from the session it has verified
-- (getAuthedUser). 487 drops the alarm_state write policy too. Every check
-- that matters is repeated here against p_actor: the user must exist, and
-- anything other than a refusal needs ops_access_alarm_allowed_for(p_actor).
-- Olarm keeps no per-user audit, so this log is the only record.

-- Log one attempt. Refusals are capped per person (20 per 10 minutes;
-- beyond that the row is dropped and NULL comes back, no error), detail is
-- capped at 200 characters, areas outside 0–8 become 0 (the server already
-- maps anything outside OLARM_AREAS to 0: the database can't see the env).
CREATE OR REPLACE FUNCTION public.ops_access_log_alarm(
  p_actor uuid, p_command text, p_area integer, p_result text, p_detail text,
  p_olarm_status integer, p_state_after text, p_mock boolean
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  new_id uuid;
  refusals integer;
BEGIN
  IF p_actor IS NULL OR NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_actor) THEN
    RAISE EXCEPTION 'unknown_actor' USING ERRCODE = '22023';
  END IF;
  IF p_result IS NULL OR p_result NOT IN ('ok', 'refused', 'error', 'unconfirmed') THEN RAISE EXCEPTION 'bad_result' USING ERRCODE = '22023'; END IF;
  IF p_result <> 'refused' AND NOT public.ops_access_alarm_allowed_for(p_actor) THEN
    RAISE EXCEPTION 'denied' USING ERRCODE = '42501';
  END IF;
  IF p_result = 'refused' THEN
    SELECT count(*) INTO refusals FROM public.ops_access_alarm_log
     WHERE actor_id = p_actor AND result = 'refused' AND at > clock_timestamp() - interval '10 minutes';
    IF refusals >= 20 THEN RETURN NULL; END IF;
  END IF;
  INSERT INTO public.ops_access_alarm_log (actor_id, actor_name, command, area, result, detail, olarm_status, state_after, mock)
  VALUES (
    p_actor,
    public.ops_access_user_name(p_actor),
    CASE WHEN p_command IN ('arm', 'disarm', 'stay', 'sleep', 'read') THEN p_command ELSE 'unknown' END,
    CASE WHEN p_area BETWEEN 1 AND 8 THEN p_area ELSE 0 END,
    p_result,
    left(p_detail, 200),
    CASE WHEN p_olarm_status BETWEEN 100 AND 599 THEN p_olarm_status END,
    CASE WHEN p_state_after IN ('armed', 'disarmed', 'notready', 'stay', 'sleep', 'partial', 'pending', 'alarm', 'unknown') THEN p_state_after END,
    coalesce(p_mock, true)
  )
  RETURNING id INTO new_id;
  RETURN new_id;
END;
$$;
REVOKE ALL ON FUNCTION public.ops_access_log_alarm(uuid, text, integer, text, text, integer, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ops_access_log_alarm(uuid, text, integer, text, text, integer, text, boolean) TO service_role;

-- The Olarm call budget. Called by the server before EVERY Olarm call.
--   'action' (arm/stay/sleep/disarm, plus its own read-back):
--     · per person: at most 4 presses that reached Olarm in 2 minutes. A
--       press refused here (busy, limit) is not counted (r9, S2);
--     · global: one every 20 s, for everyone, on every server instance
--       (the row lock makes it race-free). Reads never take this slot.
--   'read' (the shared state refresh when the alarm page opens):
--     · 'fresh' when the cached state is under 20 s old (everyone shares
--       the cache, so no call is needed);
--     · global: one every 20 s, on its own row, so it never blocks a press.
-- Records who took the slot. Returns {"ok": true} or {"ok": false,
-- "reason": "busy"|"user_limit"|"fresh", "retry_after": seconds}.
CREATE OR REPLACE FUNCTION public.ops_access_olarm_claim(p_actor uuid, p_kind text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  last_at timestamptz;
  recent integer;
  fresh_at timestamptz;
  gap constant interval := interval '20 seconds';
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('action', 'read') THEN RAISE EXCEPTION 'bad_kind' USING ERRCODE = '22023'; END IF;
  IF NOT public.ops_access_alarm_allowed_for(p_actor) THEN RAISE EXCEPTION 'denied' USING ERRCODE = '42501'; END IF;
  IF p_kind = 'action' THEN
    SELECT count(*) INTO recent FROM public.ops_access_alarm_log
     WHERE actor_id = p_actor AND command IN ('arm', 'disarm', 'stay', 'sleep')
       AND result <> 'refused' AND at > clock_timestamp() - interval '2 minutes';
    IF recent >= 4 THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'user_limit', 'retry_after', 120);
    END IF;
  ELSE
    SELECT max(updated_at) INTO fresh_at FROM public.ops_access_alarm_state;
    IF fresh_at IS NOT NULL AND fresh_at > clock_timestamp() - gap THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'fresh',
        'retry_after', greatest(1, ceil(extract(epoch FROM (fresh_at + gap - clock_timestamp())))::integer));
    END IF;
  END IF;
  INSERT INTO public.ops_access_olarm_throttle (kind, last_call_at) VALUES (p_kind, NULL) ON CONFLICT (kind) DO NOTHING;
  SELECT last_call_at INTO last_at FROM public.ops_access_olarm_throttle WHERE kind = p_kind FOR UPDATE;
  IF last_at IS NOT NULL AND last_at > clock_timestamp() - gap THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'busy',
      'retry_after', greatest(1, ceil(extract(epoch FROM (last_at + gap - clock_timestamp())))::integer));
  END IF;
  UPDATE public.ops_access_olarm_throttle SET last_call_at = clock_timestamp(), last_by = p_actor WHERE kind = p_kind;
  RETURN jsonb_build_object('ok', true);
END;
$$;
REVOKE ALL ON FUNCTION public.ops_access_olarm_claim(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ops_access_olarm_claim(uuid, text) TO service_role;

-- Cache what Olarm reported for one area (after a press's read-back or the
-- page-open read). Areas 1–8 only (the server passes only OLARM_AREAS ones);
-- the actor must be alarm-allowed. The label is only replaced when given.
CREATE OR REPLACE FUNCTION public.ops_access_set_area_state(p_actor uuid, p_area integer, p_state text, p_label text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NOT public.ops_access_alarm_allowed_for(p_actor) THEN RAISE EXCEPTION 'denied' USING ERRCODE = '42501'; END IF;
  IF p_area IS NULL OR p_area NOT BETWEEN 1 AND 8 THEN RAISE EXCEPTION 'bad_area' USING ERRCODE = '22023'; END IF;
  IF p_state IS NULL OR p_state NOT IN ('armed', 'disarmed', 'notready', 'stay', 'sleep', 'partial', 'pending', 'alarm', 'unknown') THEN
    RAISE EXCEPTION 'bad_state' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.ops_access_alarm_state (area, label, state, updated_at)
  VALUES (p_area, coalesce(left(nullif(trim(p_label), ''), 60), ''), p_state, clock_timestamp())
  ON CONFLICT (area) DO UPDATE
    SET state = EXCLUDED.state,
        updated_at = EXCLUDED.updated_at,
        label = CASE WHEN nullif(trim(p_label), '') IS NULL THEN public.ops_access_alarm_state.label ELSE EXCLUDED.label END;
END;
$$;
REVOKE ALL ON FUNCTION public.ops_access_set_area_state(uuid, integer, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ops_access_set_area_state(uuid, integer, text, text) TO service_role;

-- ============================================================
-- Validation (after apply)
--   SELECT name, kind, cap FROM public.ops_access_groups ORDER BY sort_order;
--   SELECT key FROM public.permissions WHERE key LIKE 'operations.access.%';
-- ============================================================
