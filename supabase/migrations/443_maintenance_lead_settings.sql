-- ============================================================
-- FFSA Hub — Migration 443: the Maintenance lead runs maintenance settings
-- Was 420 (never applied anywhere; 420 is taken on feat/departments-services).
-- Every policy and trigger is dropped if it exists first, so it can run again.
-- ============================================================
-- Gideon, 30 Nov 2026. Until now only admins could open Operations → Slack
-- settings, so the person who runs maintenance requests couldn't set the
-- channels, the people who change statuses, the rules or the crew hours.
--
-- Now the Maintenance lead (operations.maintenance.lead given with no scope,
-- or an admin: public.is_ops_area_lead('maintenance'), migration 441) can
-- read ops_settings and change the MAINTENANCE fields. The rest of the row
-- (the weekly summary channel and each area's 07:00 channel) stays admins
-- only: a trigger refuses a non-admin who changes it. The service role
-- (Slack import, crons) is unaffected.
--
-- Needs 438, 439 and 441. Changes two policies and adds one trigger; no data.
--
-- ROLLBACK:
--   DROP TRIGGER IF EXISTS ops_settings_lead_guard ON public.ops_settings;
--   DROP FUNCTION IF EXISTS public.ops_settings_lead_guard();
--   DROP POLICY IF EXISTS ops_settings_select ON public.ops_settings;
--   CREATE POLICY ops_settings_select ON public.ops_settings
--     FOR SELECT TO authenticated USING (public.is_ops_team());
--   DROP POLICY IF EXISTS ops_settings_update ON public.ops_settings;
--   CREATE POLICY ops_settings_update ON public.ops_settings
--     FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
-- ============================================================

DROP POLICY IF EXISTS ops_settings_select ON public.ops_settings;
CREATE POLICY ops_settings_select ON public.ops_settings
  FOR SELECT TO authenticated
  USING (public.is_ops_team() OR public.is_ops_area_lead('maintenance'));

DROP POLICY IF EXISTS ops_settings_update ON public.ops_settings;
CREATE POLICY ops_settings_update ON public.ops_settings
  FOR UPDATE TO authenticated
  USING (public.is_ops_area_lead('maintenance'))
  WITH CHECK (public.is_ops_area_lead('maintenance'));

-- is_ops_area_lead() already lets admins through; this keeps the
-- non-maintenance channels theirs alone.
CREATE OR REPLACE FUNCTION public.ops_settings_lead_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR public.is_admin() THEN
    RETURN NEW;
  END IF;
  IF NEW.ops_channel IS DISTINCT FROM OLD.ops_channel
     OR NEW.area_channels IS DISTINCT FROM OLD.area_channels
     OR NEW.last_intake_ts IS DISTINCT FROM OLD.last_intake_ts THEN
    RAISE EXCEPTION 'Only an admin can change the Operations channels';
  END IF;
  RETURN NEW;
END;
$$;
-- A trigger function: nobody calls it directly (Jack, 1 Dec, as in 451–459).
REVOKE ALL ON FUNCTION public.ops_settings_lead_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS ops_settings_lead_guard ON public.ops_settings;
CREATE TRIGGER ops_settings_lead_guard BEFORE UPDATE ON public.ops_settings
  FOR EACH ROW EXECUTE FUNCTION public.ops_settings_lead_guard();
