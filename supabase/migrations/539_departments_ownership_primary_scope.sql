-- ============================================================
-- 539: Departments ownership, canonical primary department, and
--      cross-department RBAC scope
-- ============================================================
-- Draft only. Do NOT apply to production without Jack's explicit OK.
-- Idempotent: safe to run twice. No bare BEGIN/COMMIT (the migration
-- runner wraps the file in one transaction).
--
-- 1. Zero orphan services: every public.services row must keep at least
--    one public.service_owners row with capability = 'own' and
--    staff_ministry_id IS NOT NULL. Enforced by DEFERRABLE INITIALLY
--    DEFERRED constraint triggers, so a new service and its owner row
--    can be inserted in either order inside one transaction; the check
--    runs at COMMIT. Multi-owner services (evangelism, contacts,
--    gear_hire) stay valid.
-- 2. Canonical primary department: staff_ministry_members.is_primary,
--    at most one active primary per user, with a safe backfill.
-- 3. RBAC layering: user_roles.scope_type / user_permissions.scope_type
--    also accept 'staff_ministry' (scope_id = staff_ministries.id).
--
-- Contract: docs/contracts/departments-539-ownership-primary-scope.md
-- Rollback: supabase/scripts/rollbacks/539_departments_ownership_primary_scope_rollback.sql
-- Tests:    supabase/scripts/tests/departments_539_ownership_primary_scope.sql
-- ============================================================


-- ------------------------------------------------------------
-- 1. Zero orphan services
-- ------------------------------------------------------------

-- Shared check for one service key. A key whose services row is gone
-- (deleted; its owners were removed by ON DELETE CASCADE) passes.
CREATE OR REPLACE FUNCTION public.services_assert_department_owner(p_service_key text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_service_key IS NULL THEN
    RETURN;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.services s WHERE s.service_key = p_service_key
  ) THEN
    RETURN;
  END IF;
  IF NOT EXISTS (
    SELECT 1
      FROM public.service_owners o
     WHERE o.service_key = p_service_key
       AND o.capability = 'own'
       AND o.staff_ministry_id IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'service "%" must keep at least one owning department (service_owners row with capability = ''own'' and staff_ministry_id set)', p_service_key
      USING ERRCODE = '23514',
            CONSTRAINT = 'services_require_department_owner',
            HINT = 'Insert the services row and its own row in the same transaction, or move ownership to another department before removing the last owner.';
  END IF;
END;
$$;

COMMENT ON FUNCTION public.services_assert_department_owner(text) IS
  '539: raises 23514 when a services row exists for p_service_key but has no service_owners row with capability = own and staff_ministry_id set. Passes when the services row is gone.';

-- AFTER INSERT on public.services.
CREATE OR REPLACE FUNCTION public.services_require_department_owner_ins()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.services_assert_department_owner(NEW.service_key);
  RETURN NULL;
END;
$$;

-- AFTER DELETE on public.service_owners (including cascade deletes from
-- public.services and public.staff_ministries).
CREATE OR REPLACE FUNCTION public.service_owners_require_department_owner_del()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.services_assert_department_owner(OLD.service_key);
  RETURN NULL;
END;
$$;

-- AFTER UPDATE on public.service_owners. Checks the new key, and the old
-- key as well whenever service_key, capability or staff_ministry_id
-- changed, so moving or downgrading the last owner cannot orphan the
-- service it left.
CREATE OR REPLACE FUNCTION public.service_owners_require_department_owner_upd()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.services_assert_department_owner(NEW.service_key);
  IF OLD.service_key IS DISTINCT FROM NEW.service_key
     OR OLD.capability IS DISTINCT FROM NEW.capability
     OR OLD.staff_ministry_id IS DISTINCT FROM NEW.staff_ministry_id THEN
    PERFORM public.services_assert_department_owner(OLD.service_key);
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.services_assert_department_owner(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.services_require_department_owner_ins() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.service_owners_require_department_owner_del() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.service_owners_require_department_owner_upd() FROM PUBLIC;

DO $revoke$
DECLARE
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.services_assert_department_owner(text) FROM %I', r);
      EXECUTE format('REVOKE ALL ON FUNCTION public.services_require_department_owner_ins() FROM %I', r);
      EXECUTE format('REVOKE ALL ON FUNCTION public.service_owners_require_department_owner_del() FROM %I', r);
      EXECUTE format('REVOKE ALL ON FUNCTION public.service_owners_require_department_owner_upd() FROM %I', r);
    END IF;
  END LOOP;
END
$revoke$;

-- Fail closed if the data already breaks the rule (prod had 0 orphans on
-- 23 Dec 2026). Triggers only guard later writes.
DO $precheck$
DECLARE
  v_orphans text;
BEGIN
  SELECT string_agg(s.service_key, ', ' ORDER BY s.service_key)
    INTO v_orphans
    FROM public.services s
   WHERE NOT EXISTS (
     SELECT 1 FROM public.service_owners o
      WHERE o.service_key = s.service_key
        AND o.capability = 'own'
        AND o.staff_ministry_id IS NOT NULL
   );
  IF v_orphans IS NOT NULL THEN
    RAISE EXCEPTION '539: services without an owning department: %', v_orphans
      USING ERRCODE = '23514';
  END IF;
END
$precheck$;

DROP TRIGGER IF EXISTS services_require_department_owner ON public.services;
CREATE CONSTRAINT TRIGGER services_require_department_owner
  AFTER INSERT ON public.services
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION public.services_require_department_owner_ins();

-- Also covers UPDATE OF service_key on public.services (the FK does not
-- cascade key updates, so this only matters for a service with no owners).
DROP TRIGGER IF EXISTS services_require_department_owner_upd ON public.services;
CREATE CONSTRAINT TRIGGER services_require_department_owner_upd
  AFTER UPDATE OF service_key ON public.services
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION public.services_require_department_owner_ins();

DROP TRIGGER IF EXISTS service_owners_require_department_owner_del ON public.service_owners;
CREATE CONSTRAINT TRIGGER service_owners_require_department_owner_del
  AFTER DELETE ON public.service_owners
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION public.service_owners_require_department_owner_del();

DROP TRIGGER IF EXISTS service_owners_require_department_owner_upd ON public.service_owners;
CREATE CONSTRAINT TRIGGER service_owners_require_department_owner_upd
  AFTER UPDATE ON public.service_owners
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION public.service_owners_require_department_owner_upd();


-- ------------------------------------------------------------
-- 2. Canonical primary department
-- ------------------------------------------------------------

ALTER TABLE public.staff_ministry_members
  ADD COLUMN IF NOT EXISTS is_primary boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.staff_ministry_members.is_primary IS
  '539: true on the user''s canonical (home) department membership. At most one active primary per user (idx_staff_ministry_members_one_active_primary). Separate from users.job_title / users.job_description and from role_title.';

CREATE UNIQUE INDEX IF NOT EXISTS idx_staff_ministry_members_one_active_primary
  ON public.staff_ministry_members (user_id)
  WHERE is_primary AND status = 'active';

-- Backfill: only users with at least one active row and no active
-- is_primary row yet. Picks exactly one active row per such user:
-- highest share_pct, then earliest starts_on, then earliest created_at,
-- then id. Re-running changes nothing.
WITH eligible AS (
  SELECT m.user_id
    FROM public.staff_ministry_members m
   WHERE m.status = 'active'
   GROUP BY m.user_id
  HAVING NOT bool_or(m.is_primary)
),
pick AS (
  SELECT DISTINCT ON (m.user_id) m.id
    FROM public.staff_ministry_members m
    JOIN eligible e ON e.user_id = m.user_id
   WHERE m.status = 'active'
   ORDER BY m.user_id,
            m.share_pct DESC NULLS LAST,
            m.starts_on ASC NULLS LAST,
            m.created_at ASC,
            m.id ASC
)
UPDATE public.staff_ministry_members m
   SET is_primary = true
  FROM pick p
 WHERE m.id = p.id
   AND NOT m.is_primary;


-- ------------------------------------------------------------
-- 3. Cross-department RBAC scope
-- ------------------------------------------------------------

ALTER TABLE public.user_roles
  DROP CONSTRAINT IF EXISTS user_roles_scope_type_check;
ALTER TABLE public.user_roles
  ADD CONSTRAINT user_roles_scope_type_check
  CHECK (scope_type IS NULL OR scope_type = ANY (ARRAY['program'::text, 'team'::text, 'event'::text, 'staff_ministry'::text]));

ALTER TABLE public.user_permissions
  DROP CONSTRAINT IF EXISTS user_permissions_scope_type_check;
ALTER TABLE public.user_permissions
  ADD CONSTRAINT user_permissions_scope_type_check
  CHECK (scope_type IS NULL OR scope_type = ANY (ARRAY['program'::text, 'team'::text, 'event'::text, 'staff_ministry'::text]));

COMMENT ON COLUMN public.user_roles.scope_type IS
  'NULL = org-wide. Otherwise program | team | event | staff_ministry (539). For staff_ministry, scope_id = staff_ministries.id.';
COMMENT ON COLUMN public.user_permissions.scope_type IS
  'NULL = org-wide. Otherwise program | team | event | staff_ministry (539). For staff_ministry, scope_id = staff_ministries.id.';
