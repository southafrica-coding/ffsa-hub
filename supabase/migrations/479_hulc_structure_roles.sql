-- ============================================================
-- FFSA Hub — Migration 479: HULC structure and area-scoped roles
-- ============================================================
-- HULC phase 1, Data lane, part 1 of 5 (479–483). Plan:
-- /workspace/hulc-plan/plan.md §3.3, §3.4 and Phase 1 D1.
--
--   hulc_regions    Gauteng, Free State, Western Cape, ... Admin-
--                   editable. Nothing hard-coded; rows come from
--                   the seed file (not applied) or an admin screen.
--   hulc_campuses   Campus or community inside a region. Kind,
--                   five statuses, colour, and the 24 h / 48 h /
--                   7-day follow-up rule columns.
--   hulc_roles      One row per (user, role, area). Roles:
--                   national_admin, captain, core_team, host,
--                   follow_up_helper, member. Area scope is
--                   national, region or campus. A row is "live"
--                   while revoked_at IS NULL and expires_at is
--                   NULL or in the future.
--
-- Scope inheritance: a national row covers every region and
-- campus; a region row covers the region and every campus in
-- it; a campus row covers that campus only.
--
-- Role / scope shapes (CHECK hulc_roles_role_scope):
--   national_admin                    national only
--   captain                           region or campus
--   core_team, host, follow_up_helper, member   campus only
--
-- 'member' is a phase 2 role: it carries no reads in phase 1. A NULL
-- p_roles argument to the helpers below means "any role except
-- member"; ask for ARRAY['member'] explicitly to match it. A user
-- can still read their own grant row (Backend lists own roles).
-- Deactivated users (users.is_active = false) hold nothing: every
-- helper below returns false for them, and they cannot be assigned
-- as an owner.
--
-- Expired grants: the live-grant unique index cannot test expires_at
-- (now() is not allowed in an index predicate), so a BEFORE INSERT
-- trigger revokes any expired-but-unrevoked grant for the same
-- user, role and area first (revoked_at = now(), revoked_by NULL).
-- That keeps the audit trail and lets a captain re-grant a host
-- whose old grant ran out, with no cron job.
--
-- Department membership (staff_ministry_members) and Leadership
-- Team do NOT grant anything here. FFSA admin / super_admin pass
-- through public.is_admin() (unscoped user_roles), per Jack's
-- decision D1 (2 Dec 2026). org_staff_roles (Missio) is not used.
--
-- Access model
--   * anon / PUBLIC: no table privileges, no function EXECUTE.
--   * authenticated: SELECT only, gated by RLS. Every policy is
--       (SELECT public.is_active_hub_user())
--       AND ((SELECT public.is_admin()) OR <hulc helper>)
--   * Writes (regions, campuses, role grants and revokes) are
--     service-role only (Backend, after its own checks), the
--     same stance as Missio grants. No write policies.
--
-- Helpers (SECURITY DEFINER, search_path = '', fully qualified):
--   hulc_user_role_covers(user, campus, region, roles[])  internal,
--       service_role only (used by triggers and other helpers).
--   hulc_role_covers(campus, region, roles[])  caller version.
--   hulc_caller_has_role(roles[])  any live row (NULL = any role).
--   hulc_core_team_cap()  the cap of 5 (Jack: core team only).
--
-- Numbered 479: highest on origin/main and on
-- origin/feat/departments-services is 478 (checked 2 Dec 2026).
-- 463–469 are reserved for Gideon. 500–501 are used by open
-- visa PRs. No 479–482 file on any remote branch.
--
-- NOT APPLIED. Vercel previews share the production database,
-- so applying this anywhere is Jack's call.
-- Rollback: supabase/rollbacks/479_hulc_structure_roles.sql
-- Tests:    supabase/tests/hulc_phase1_rls.sql (disposable DB)
-- ============================================================

BEGIN;

-- ── hulc_regions ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.hulc_regions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug        text NOT NULL UNIQUE
              CONSTRAINT hulc_regions_slug_format
              CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(slug) <= 60),
  name        text NOT NULL
              CONSTRAINT hulc_regions_name_len
              CHECK (
                name = btrim(name, U&' \0009\000A\000D\00A0\200B\200C\200D\2060\FEFF')
                AND char_length(name) BETWEEN 1 AND 80
                AND translate(name, U&' \0009\000A\000D\00A0\200B\200C\200D\2060\FEFF', '') <> ''
              ),
  sort_order  integer NOT NULL DEFAULT 0,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS hulc_regions_updated_at ON public.hulc_regions;
CREATE TRIGGER hulc_regions_updated_at
  BEFORE UPDATE ON public.hulc_regions
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ── hulc_campuses ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.hulc_campuses (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  region_id           uuid NOT NULL REFERENCES public.hulc_regions (id) ON DELETE RESTRICT,
  slug                text NOT NULL UNIQUE
                      CONSTRAINT hulc_campuses_slug_format
                      CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(slug) <= 60),
  name                text NOT NULL
                      CONSTRAINT hulc_campuses_name_len
                      CHECK (
                        name = btrim(name, U&' \0009\000A\000D\00A0\200B\200C\200D\2060\FEFF')
                        AND char_length(name) BETWEEN 1 AND 80
                        AND translate(name, U&' \0009\000A\000D\00A0\200B\200C\200D\2060\FEFF', '') <> ''
                      ),
  kind                text NOT NULL DEFAULT 'university'
                      CONSTRAINT hulc_campuses_kind
                      CHECK (kind IN ('university', 'community', 'high_school')),
  status              text NOT NULL DEFAULT 'scouting'
                      CONSTRAINT hulc_campuses_status
                      CHECK (status IN ('scouting', 'catalysts_found', 'planted', 'established', 'paused')),
  city                text CONSTRAINT hulc_campuses_city_len CHECK (city IS NULL OR char_length(city) BETWEEN 1 AND 80),
  colour              text CONSTRAINT hulc_campuses_colour_hex CHECK (colour IS NULL OR colour ~ '^#[0-9A-Fa-f]{6}$'),
  logo_url            text CONSTRAINT hulc_campuses_logo_url CHECK (logo_url IS NULL OR (logo_url ~ '^https://' AND char_length(logo_url) <= 500)),
  first_owner_hours   smallint NOT NULL DEFAULT 24 CONSTRAINT hulc_campuses_first_owner_hours CHECK (first_owner_hours BETWEEN 1 AND 168),
  first_message_hours smallint NOT NULL DEFAULT 48 CONSTRAINT hulc_campuses_first_message_hours CHECK (first_message_hours BETWEEN 1 AND 336),
  stuck_days          smallint NOT NULL DEFAULT 7  CONSTRAINT hulc_campuses_stuck_days CHECK (stuck_days BETWEEN 1 AND 60),
  sort_order          integer NOT NULL DEFAULT 0,
  is_active           boolean NOT NULL DEFAULT true,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS hulc_campuses_region_id_idx ON public.hulc_campuses (region_id);

DROP TRIGGER IF EXISTS hulc_campuses_updated_at ON public.hulc_campuses;
CREATE TRIGGER hulc_campuses_updated_at
  BEFORE UPDATE ON public.hulc_campuses
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ── hulc_roles ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.hulc_roles (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  role        text NOT NULL
              CONSTRAINT hulc_roles_role
              CHECK (role IN ('national_admin', 'captain', 'core_team', 'host', 'follow_up_helper', 'member')),
  scope_type  text NOT NULL
              CONSTRAINT hulc_roles_scope_type
              CHECK (scope_type IN ('national', 'region', 'campus')),
  region_id   uuid REFERENCES public.hulc_regions (id) ON DELETE CASCADE,
  campus_id   uuid REFERENCES public.hulc_campuses (id) ON DELETE CASCADE,
  granted_by  uuid REFERENCES public.users (id) ON DELETE SET NULL,
  granted_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz,
  revoked_at  timestamptz,
  revoked_by  uuid REFERENCES public.users (id) ON DELETE SET NULL,
  note        text CONSTRAINT hulc_roles_note_len CHECK (note IS NULL OR char_length(note) <= 500),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hulc_roles_scope_shape CHECK (
       (scope_type = 'national' AND region_id IS NULL     AND campus_id IS NULL)
    OR (scope_type = 'region'   AND region_id IS NOT NULL AND campus_id IS NULL)
    OR (scope_type = 'campus'   AND region_id IS NULL     AND campus_id IS NOT NULL)
  ),
  CONSTRAINT hulc_roles_role_scope CHECK (
       (role = 'national_admin' AND scope_type = 'national')
    OR (role = 'captain'        AND scope_type IN ('region', 'campus'))
    OR (role IN ('core_team', 'host', 'follow_up_helper', 'member') AND scope_type = 'campus')
  ),
  CONSTRAINT hulc_roles_expiry_after_grant CHECK (expires_at IS NULL OR expires_at > granted_at),
  CONSTRAINT hulc_roles_revoked_by_needs_revoked_at CHECK (revoked_by IS NULL OR revoked_at IS NOT NULL)
);

-- One unrevoked grant per user + role + area.
CREATE UNIQUE INDEX IF NOT EXISTS hulc_roles_live_uidx
  ON public.hulc_roles (user_id, role, scope_type, COALESCE(campus_id, region_id, '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE revoked_at IS NULL;
-- RLS / helper lookup: live rows for one user.
CREATE INDEX IF NOT EXISTS hulc_roles_user_live_idx ON public.hulc_roles (user_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS hulc_roles_region_id_idx  ON public.hulc_roles (region_id) WHERE region_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS hulc_roles_campus_id_idx  ON public.hulc_roles (campus_id) WHERE campus_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS hulc_roles_granted_by_idx ON public.hulc_roles (granted_by) WHERE granted_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS hulc_roles_revoked_by_idx ON public.hulc_roles (revoked_by) WHERE revoked_by IS NOT NULL;

DROP TRIGGER IF EXISTS hulc_roles_updated_at ON public.hulc_roles;
CREATE TRIGGER hulc_roles_updated_at
  BEFORE UPDATE ON public.hulc_roles
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ── Helpers ──────────────────────────────────────────────────

-- Cap on active people per core team member. Captains, national
-- admins and FFSA admins have no cap (Jack, 2 Dec 2026).
CREATE OR REPLACE FUNCTION public.hulc_core_team_cap()
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$ SELECT 5 $$;

-- Does p_user_id hold a live role (optionally one of p_roles)
-- whose area covers the campus / region given? A NULL campus
-- and NULL region (national inbox) is covered by national rows
-- only. When p_campus_id is given, its region wins over
-- p_region_id.
CREATE OR REPLACE FUNCTION public.hulc_user_role_covers(
  p_user_id   uuid,
  p_campus_id uuid,
  p_region_id uuid,
  p_roles     text[] DEFAULT NULL
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_user_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user_id AND u.is_active IS NOT FALSE)
    AND EXISTS (
      SELECT 1
      FROM public.hulc_roles r
      WHERE r.user_id = p_user_id
        AND r.revoked_at IS NULL
        AND (r.expires_at IS NULL OR r.expires_at > now())
        AND ((p_roles IS NULL AND r.role <> 'member') OR r.role = ANY (p_roles))
        AND (
             r.scope_type = 'national'
          OR (r.scope_type = 'region'
              AND r.region_id = COALESCE(
                    (SELECT c.region_id FROM public.hulc_campuses c WHERE c.id = p_campus_id),
                    p_region_id))
          OR (r.scope_type = 'campus' AND p_campus_id IS NOT NULL AND r.campus_id = p_campus_id)
        )
    );
$$;

-- Caller version of hulc_user_role_covers.
CREATE OR REPLACE FUNCTION public.hulc_role_covers(
  p_campus_id uuid,
  p_region_id uuid DEFAULT NULL,
  p_roles     text[] DEFAULT NULL
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.hulc_user_role_covers((SELECT auth.uid()), p_campus_id, p_region_id, p_roles);
$$;

-- Does the caller hold any live HULC role (optionally one of
-- p_roles; NULL = any role except member)? False for a deactivated
-- user. Backend's viewerHasLiveHulcRole() wraps this.
CREATE OR REPLACE FUNCTION public.hulc_caller_has_role(p_roles text[] DEFAULT NULL)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = (SELECT auth.uid()) AND u.is_active IS NOT FALSE)
    AND EXISTS (
      SELECT 1
      FROM public.hulc_roles r
      WHERE r.user_id = (SELECT auth.uid())
        AND r.revoked_at IS NULL
        AND (r.expires_at IS NULL OR r.expires_at > now())
        AND ((p_roles IS NULL AND r.role <> 'member') OR r.role = ANY (p_roles))
    );
$$;

-- Re-grant after expiry: revoke expired-but-unrevoked grants for the
-- same user, role and area before the new row hits the unique index.
CREATE OR REPLACE FUNCTION public.hulc_roles_revoke_expired()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.hulc_roles r
     SET revoked_at = now()
   WHERE r.user_id = NEW.user_id
     AND r.role = NEW.role
     AND r.scope_type = NEW.scope_type
     AND r.region_id IS NOT DISTINCT FROM NEW.region_id
     AND r.campus_id IS NOT DISTINCT FROM NEW.campus_id
     AND r.revoked_at IS NULL
     AND r.expires_at IS NOT NULL
     AND r.expires_at <= now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS hulc_roles_revoke_expired ON public.hulc_roles;
CREATE TRIGGER hulc_roles_revoke_expired
  BEFORE INSERT ON public.hulc_roles
  FOR EACH ROW EXECUTE FUNCTION public.hulc_roles_revoke_expired();

REVOKE ALL ON FUNCTION public.hulc_roles_revoke_expired() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hulc_core_team_cap() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_user_role_covers(uuid, uuid, uuid, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.hulc_role_covers(uuid, uuid, text[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_caller_has_role(text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hulc_core_team_cap() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_user_role_covers(uuid, uuid, uuid, text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.hulc_role_covers(uuid, uuid, text[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_caller_has_role(text[]) TO authenticated, service_role;

-- ── RLS ──────────────────────────────────────────────────────
ALTER TABLE public.hulc_regions  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hulc_campuses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hulc_roles    ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "HULC role holders and admins read regions" ON public.hulc_regions;
CREATE POLICY "HULC role holders and admins read regions"
  ON public.hulc_regions
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_active_hub_user())
    AND ((SELECT public.is_admin()) OR (SELECT public.hulc_caller_has_role()))
  );

DROP POLICY IF EXISTS "HULC role holders and admins read campuses" ON public.hulc_campuses;
CREATE POLICY "HULC role holders and admins read campuses"
  ON public.hulc_campuses
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_active_hub_user())
    AND ((SELECT public.is_admin()) OR (SELECT public.hulc_caller_has_role()))
  );

-- Own grants (any role, member included); national admins and captains read grants in their
-- area; core team read the campus-scoped grants at their campus
-- (for the owner list). Hosts, helpers and members read only
-- their own rows.
DROP POLICY IF EXISTS "HULC roles readable by self, area leads and admins" ON public.hulc_roles;
CREATE POLICY "HULC roles readable by self, area leads and admins"
  ON public.hulc_roles
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_active_hub_user())
    AND (
      (SELECT public.is_admin())
      OR user_id = (SELECT auth.uid())
      OR public.hulc_role_covers(campus_id, region_id, ARRAY['national_admin', 'captain'])
      OR (scope_type = 'campus' AND public.hulc_role_covers(campus_id, NULL, ARRAY['core_team']))
    )
  );

REVOKE ALL ON TABLE public.hulc_regions  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.hulc_campuses FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.hulc_roles    FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE public.hulc_regions  TO authenticated;
GRANT SELECT ON TABLE public.hulc_campuses TO authenticated;
GRANT SELECT ON TABLE public.hulc_roles    TO authenticated;

GRANT ALL ON TABLE public.hulc_regions  TO service_role;
GRANT ALL ON TABLE public.hulc_campuses TO service_role;
GRANT ALL ON TABLE public.hulc_roles    TO service_role;

COMMIT;

-- ============================================================
-- Validation (run after applying; read-only)
--   SELECT relname, relrowsecurity FROM pg_class
--    WHERE relname IN ('hulc_regions','hulc_campuses','hulc_roles');
--   -- anon: no privilege on any of them. authenticated: SELECT only.
-- ============================================================
