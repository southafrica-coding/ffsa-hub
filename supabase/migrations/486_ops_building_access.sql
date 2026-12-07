-- ============================================================
-- FFSA Hub — Migration 486: OPS Building Access (phases 1–3, 4 stubbed, 5 light)
-- ============================================================
-- A service under the Operations department (/departments/operations/access):
-- the out-of-hours list, sponsor requests with a cap, onboarding gates that
-- switch alarm permission on, an alarm action log (Olarm is a MOCK until
-- Jack supplies the token), failed lockups, and versioned lockup checklists.
--
-- NOT APPLIED ANYWHERE. Previews share the production database; the Hub
-- shows a DEMO (in-memory, fake names) until this and 487 are applied with
-- Jack's OK. RLS is in 487.
--
-- Needs 126 (staff_ministries), 438 (has_unscoped_permission, is_ops_team)
-- and the users/permissions tables. 438 is on feat/departments-services, not
-- main, so this lands AFTER the departments merge.
--
-- Rules the database enforces (the app checks them too):
--   · a sponsored group at its cap never gets another live row (trigger);
--   · no self-nomination: the person (user_id) is never the sponsor, and
--     only access admins add people to core groups;
--   · status 'active' (alarm on) only when the row is linked to a Hub user
--     AND signed + walkthrough + face are all stamped AND the walkthrough and
--     the face were done by someone other than the person — computed by
--     trigger, nobody can set it by hand;
--   · user_id is frozen once any onboarding stamp exists (guard trigger AND
--     the 487 update policy), so an unlinked row can't be onboarded and then
--     relinked to whoever did the onboarding;
--   · onboarding stamps only through the three SECURITY DEFINER RPCs below,
--     each checking who is calling and refusing unlinked rows; nobody can
--     tick their own walkthrough or enrol their own face; the face step is
--     the face-enroller permission only (H E), not every admin;
--   · nobody decides a request they are the person or the sponsor of, on
--     any path (the Slack service-role path included);
--   · acknowledgements and the alarm log are append-only; alarm log rows
--     come only from ops_access_log_alarm(), which sets the actor itself.
--
-- Two permissions (granted by Jack, not seeded to anyone):
--   operations.access.admin      — the five access admins
--   operations.access.face_enrol — H E, who enrols faces
--
-- ROLLBACK: supabase/rollbacks/486_ops_building_access.sql (run 487's
-- rollback first). It drops can_sponsor_ops_access (487) too, and removes
-- the permission grants (user_permissions, role_permissions) before the
-- permission keys, so the FK can't stop it once someone has been granted.
-- ============================================================

INSERT INTO public.permissions (module, key, display_name, sort_order) VALUES
  ('operations', 'operations.access.admin', 'Building access admin: decide requests, set caps, remove people, record failed lockups', 20),
  ('operations', 'operations.access.face_enrol', 'Building access: mark face enrolment done (side door)', 21)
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

-- ── Groups ──────────────────────────────────────────────────
-- core: auto-approved, no cap. sponsored: capped (default 3, admins edit).
-- ministry_id set: only that staff ministry's leaders (and admins) sponsor.
CREATE TABLE IF NOT EXISTS public.ops_access_groups (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL UNIQUE CHECK (length(trim(name)) > 0),
  kind        text NOT NULL CHECK (kind IN ('core', 'sponsored')),
  cap         integer CHECK (cap IS NULL OR cap BETWEEN 0 AND 200),
  seasonal    boolean NOT NULL DEFAULT false,
  ministry_id uuid REFERENCES public.staff_ministries (id) ON DELETE SET NULL,
  sort_order  integer NOT NULL DEFAULT 100,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ops_access_groups_cap_kind CHECK ((kind = 'core') = (cap IS NULL))
);

-- Starting groups (Jack can change them). Not people: no person is seeded.
INSERT INTO public.ops_access_groups (name, kind, cap, seasonal, sort_order) VALUES
  ('OPS', 'core', NULL, false, 10),
  ('Prayer & Worship (whole team)', 'core', NULL, false, 20),
  ('LT', 'core', NULL, false, 30),
  ('Tosca', 'core', NULL, false, 40),
  ('Missio Men', 'sponsored', 3, false, 50),
  ('Missio Women', 'sponsored', 3, false, 60),
  ('Schools (seasonal)', 'sponsored', 3, true, 70)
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
  created_by            uuid DEFAULT auth.uid() REFERENCES public.users (id) ON DELETE SET NULL,
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ops_access_members_group ON public.ops_access_members (group_id, status);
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

-- Guard: who may set what, and the computed alarm status.
-- auth.uid() IS NULL is the service role (Slack buttons); RPCs set
-- app.ops_access_rpc so their stamps pass. The user_id freeze, the
-- no-self-nomination rule, the no-self-decide rule and the computed status
-- apply to EVERY caller, the service role and the RPCs included.
CREATE OR REPLACE FUNCTION public.ops_access_members_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  is_rpc boolean := coalesce(current_setting('app.ops_access_rpc', true), '') = 'on';
  core   boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF auth.uid() IS NOT NULL AND NOT is_rpc THEN
      -- A new row never arrives already onboarded or decided by hand.
      NEW.signed_at := NULL; NEW.signed_name := NULL; NEW.conditions_version := NULL;
      NEW.walkthrough_at := NULL; NEW.walkthrough_by := NULL; NEW.walkthrough_by_name := NULL;
      NEW.face_enrolled_at := NULL; NEW.face_enrolled_by := NULL; NEW.face_enrolled_by_name := NULL;
      NEW.revoked_at := NULL; NEW.revoked_reason := NULL;
      NEW.sponsor_id := auth.uid();
      NEW.created_by := auth.uid();
      SELECT kind = 'core' INTO core FROM public.ops_access_groups WHERE id = NEW.group_id;
      IF core THEN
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
  ELSE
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
         OR NEW.walkthrough_at IS DISTINCT FROM OLD.walkthrough_at
         OR NEW.walkthrough_by IS DISTINCT FROM OLD.walkthrough_by
         OR NEW.face_enrolled_at IS DISTINCT FROM OLD.face_enrolled_at
         OR NEW.face_enrolled_by IS DISTINCT FROM OLD.face_enrolled_by
         OR NEW.sponsor_id IS DISTINCT FROM OLD.sponsor_id
         OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
        RAISE EXCEPTION 'ops_access_stamps_rpc_only' USING ERRCODE = '42501';
      END IF;
      IF NEW.status IN ('approved', 'declined') AND OLD.status = 'pending' THEN
        NEW.decided_by := auth.uid();
        NEW.decided_at := now();
      END IF;
    END IF;
    -- No self-decide, on every path: the decider is never the person or the
    -- sponsor. The Slack service-role path sets decided_by itself.
    IF NEW.status IN ('approved', 'declined') AND OLD.status = 'pending' THEN
      IF NEW.decided_by IS NULL AND auth.uid() IS NULL THEN
        RAISE EXCEPTION 'ops_access_decider_required' USING ERRCODE = '42501';
      END IF;
      IF NEW.decided_by = OLD.user_id OR NEW.decided_by = OLD.sponsor_id THEN
        RAISE EXCEPTION 'ops_access_no_self_decide' USING ERRCODE = '42501';
      END IF;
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

  -- Alarm on only when linked, all three gates are done, and the walkthrough
  -- and the face were done by someone else. Nobody sets 'active' by hand.
  IF NEW.status IN ('approved', 'active') THEN
    IF NEW.user_id IS NOT NULL
       AND NEW.signed_at IS NOT NULL AND NEW.walkthrough_at IS NOT NULL AND NEW.face_enrolled_at IS NOT NULL
       AND NEW.walkthrough_by IS NOT NULL AND NEW.walkthrough_by <> NEW.user_id
       AND NEW.face_enrolled_by IS NOT NULL AND NEW.face_enrolled_by <> NEW.user_id THEN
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
  command    text NOT NULL CHECK (command IN ('arm', 'disarm', 'stay', 'unknown')),
  area       integer NOT NULL CHECK (area >= 0),   -- 0 = an unknown area (logged refusal)
  result     text NOT NULL CHECK (result IN ('ok', 'refused', 'error')),
  detail     text,
  mock       boolean NOT NULL DEFAULT true,
  at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ops_access_alarm_log_at ON public.ops_access_alarm_log (at DESC);
CREATE INDEX IF NOT EXISTS ops_access_alarm_log_actor ON public.ops_access_alarm_log (actor_id, at DESC);
-- No PIN, no token: none is ever stored.

CREATE TABLE IF NOT EXISTS public.ops_access_alarm_state (
  area       integer PRIMARY KEY CHECK (area >= 1),
  label      text NOT NULL DEFAULT '',
  state      text NOT NULL DEFAULT 'unknown' CHECK (state IN ('armed', 'disarmed', 'stay', 'unknown')),
  updated_at timestamptz NOT NULL DEFAULT now()
);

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
CREATE OR REPLACE FUNCTION public.ops_access_alarm_allowed(p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p_user IS NOT NULL AND p_user = auth.uid() AND EXISTS (
    SELECT 1 FROM public.ops_access_members m
     JOIN public.users u ON u.id = m.user_id
     WHERE m.user_id = p_user
       AND m.user_id IS NOT NULL
       AND m.status = 'active'
       AND m.signed_at IS NOT NULL AND m.walkthrough_at IS NOT NULL AND m.face_enrolled_at IS NOT NULL
       AND m.walkthrough_by IS NOT NULL AND m.walkthrough_by <> m.user_id
       AND m.face_enrolled_by IS NOT NULL AND m.face_enrolled_by <> m.user_id
       AND u.is_active IS NOT FALSE);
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
  PERFORM set_config('app.ops_access_rpc', 'on', true);
  UPDATE public.ops_access_members
     SET signed_at = now(), signed_name = trim(p_typed_signature), conditions_version = p_version
   WHERE id = p_member_id;
  PERFORM set_config('app.ops_access_rpc', 'off', true);
END;
$$;
REVOKE ALL ON FUNCTION public.ops_access_sign(uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ops_access_sign(uuid, text, text, text, text) TO authenticated;

-- (F) A fully onboarded list member (never the person) ticks the walkthrough.
-- First wave: an access admin may sign it off (the one-time rule).
CREATE OR REPLACE FUNCTION public.ops_access_tick_walkthrough(p_member_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE m public.ops_access_members;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501'; END IF;
  SELECT * INTO m FROM public.ops_access_members WHERE id = p_member_id FOR UPDATE;
  IF NOT FOUND OR m.status NOT IN ('approved', 'active') THEN RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002'; END IF;
  -- Unlinked rows can't be onboarded: link the Hub account first (B1).
  IF m.user_id IS NULL THEN RAISE EXCEPTION 'link_hub_account_first' USING ERRCODE = '42501'; END IF;
  IF m.user_id = auth.uid() THEN RAISE EXCEPTION 'not_your_own' USING ERRCODE = '42501'; END IF;
  IF NOT (public.is_ops_access_admin() OR public.ops_access_alarm_allowed(auth.uid())) THEN
    RAISE EXCEPTION 'denied' USING ERRCODE = '42501';
  END IF;
  IF m.walkthrough_at IS NOT NULL THEN RAISE EXCEPTION 'already_done' USING ERRCODE = 'P0001'; END IF;
  PERFORM set_config('app.ops_access_rpc', 'on', true);
  UPDATE public.ops_access_members
     SET walkthrough_at = now(), walkthrough_by = auth.uid(), walkthrough_by_name = public.ops_access_caller_name()
   WHERE id = p_member_id;
  PERFORM set_config('app.ops_access_rpc', 'off', true);
END;
$$;
REVOKE ALL ON FUNCTION public.ops_access_tick_walkthrough(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ops_access_tick_walkthrough(uuid) TO authenticated;

-- (G) H E (operations.access.face_enrol only) marks the face enrolled at the side door.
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
  IF m.user_id = auth.uid() THEN RAISE EXCEPTION 'not_your_own' USING ERRCODE = '42501'; END IF;
  IF m.face_enrolled_at IS NOT NULL THEN RAISE EXCEPTION 'already_done' USING ERRCODE = 'P0001'; END IF;
  PERFORM set_config('app.ops_access_rpc', 'on', true);
  UPDATE public.ops_access_members
     SET face_enrolled_at = now(), face_enrolled_by = auth.uid(), face_enrolled_by_name = public.ops_access_caller_name()
   WHERE id = p_member_id;
  PERFORM set_config('app.ops_access_rpc', 'off', true);
END;
$$;
REVOKE ALL ON FUNCTION public.ops_access_mark_face(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ops_access_mark_face(uuid) TO authenticated;


-- ── Alarm log: the only way in (S4) ─────────────────────────
-- 487 gives authenticated no INSERT on the table. The actor is the caller
-- and their Hub name; mock is set here (true until the real Olarm client
-- lands with its own migration). An "ok" can only be logged by someone the
-- database itself says may use the alarm.
CREATE OR REPLACE FUNCTION public.ops_access_log_alarm(p_command text, p_area integer, p_result text, p_detail text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE new_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501'; END IF;
  IF p_result NOT IN ('ok', 'refused', 'error') THEN RAISE EXCEPTION 'bad_result' USING ERRCODE = '22023'; END IF;
  IF p_result <> 'refused' AND NOT public.ops_access_alarm_allowed(auth.uid()) THEN
    RAISE EXCEPTION 'denied' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.ops_access_alarm_log (actor_id, actor_name, command, area, result, detail, mock)
  VALUES (
    auth.uid(),
    public.ops_access_caller_name(),
    CASE WHEN p_command IN ('arm', 'disarm', 'stay') THEN p_command ELSE 'unknown' END,
    CASE WHEN p_area >= 1 THEN p_area ELSE 0 END,
    p_result,
    left(p_detail, 500),
    true
  )
  RETURNING id INTO new_id;
  RETURN new_id;
END;
$$;
REVOKE ALL ON FUNCTION public.ops_access_log_alarm(text, integer, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ops_access_log_alarm(text, integer, text, text) TO authenticated;

-- ============================================================
-- Validation (after apply)
--   SELECT name, kind, cap FROM public.ops_access_groups ORDER BY sort_order;
--   SELECT key FROM public.permissions WHERE key LIKE 'operations.access.%';
-- ============================================================
