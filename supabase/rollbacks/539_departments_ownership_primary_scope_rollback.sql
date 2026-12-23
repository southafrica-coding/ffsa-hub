-- ============================================================
-- Rollback for 539_departments_ownership_primary_scope.sql
-- ============================================================
-- Draft only. Do NOT run on production without Jack's explicit OK.
-- Idempotent.
--
-- The whole rollback is ONE DO statement, so it is atomic under any
-- client or ON_ERROR_STOP setting: if the guard refuses, or any step
-- fails, nothing is changed.
--
-- Refuses (before changing anything) if any user_roles or
-- user_permissions row uses scope_type = 'staff_ministry': restoring the
-- old CHECK would fail anyway, and silently deleting grants is not a
-- rollback. Remove or re-scope those rows first if a rollback is approved.
-- Dropping is_primary discards any primary-department choices made after
-- 539 ran.
-- ============================================================

DO $rollback539$
DECLARE
  v_roles bigint := 0;
  v_perms bigint := 0;
BEGIN
  -- Guard
  SELECT count(*) INTO v_roles FROM public.user_roles WHERE scope_type = 'staff_ministry';
  SELECT count(*) INTO v_perms FROM public.user_permissions WHERE scope_type = 'staff_ministry';
  IF v_roles + v_perms > 0 THEN
    RAISE EXCEPTION 'rollback 539 refused: % user_roles and % user_permissions rows use scope_type = staff_ministry', v_roles, v_perms
      USING ERRCODE = '23514';
  END IF;

  -- 1. Ownership triggers and functions
  DROP TRIGGER IF EXISTS services_require_department_owner ON public.services;
  DROP TRIGGER IF EXISTS services_require_department_owner_upd ON public.services;
  DROP TRIGGER IF EXISTS service_owners_require_department_owner_del ON public.service_owners;
  DROP TRIGGER IF EXISTS service_owners_require_department_owner_upd ON public.service_owners;

  DROP FUNCTION IF EXISTS public.services_require_department_owner_ins();
  DROP FUNCTION IF EXISTS public.service_owners_require_department_owner_del();
  DROP FUNCTION IF EXISTS public.service_owners_require_department_owner_upd();
  DROP FUNCTION IF EXISTS public.services_assert_department_owner(text);

  -- 2. Primary department
  DROP INDEX IF EXISTS public.idx_staff_ministry_members_one_active_primary;
  ALTER TABLE public.staff_ministry_members DROP COLUMN IF EXISTS is_primary;

  -- 3. RBAC scope checks back to prod definitions (23 Dec 2026)
  ALTER TABLE public.user_roles
    DROP CONSTRAINT IF EXISTS user_roles_scope_type_check;
  ALTER TABLE public.user_roles
    ADD CONSTRAINT user_roles_scope_type_check
    CHECK (scope_type IS NULL OR scope_type = ANY (ARRAY['program'::text, 'team'::text, 'event'::text]));

  ALTER TABLE public.user_permissions
    DROP CONSTRAINT IF EXISTS user_permissions_scope_type_check;
  ALTER TABLE public.user_permissions
    ADD CONSTRAINT user_permissions_scope_type_check
    CHECK (scope_type IS NULL OR scope_type = ANY (ARRAY['program'::text, 'team'::text, 'event'::text]));

  COMMENT ON COLUMN public.user_roles.scope_type IS NULL;
  COMMENT ON COLUMN public.user_permissions.scope_type IS NULL;
END
$rollback539$;
