-- ============================================================
-- FFSA Hub — Migration 444: Fleet — a result logged on one point
-- ============================================================
-- Requires 350, 351 (views_fleet, manages_fleet) and 358.
--
-- Gideon, 30 Nov 2026: on a vehicle's Condition tab, tap any checklist point and log a
-- result for it (OK, Monitor, Fix now or N/A, with the date, who checked it, a note and
-- photos) without doing a whole inspection. The point's condition
-- (fleet_vehicle_details.condition) takes the new result; the next inspection that checks
-- the point replaces it, so the log itself is kept here: one row per log, never changed or
-- deleted, for the vehicle's History ("All history of the vehicles is kept", 23 Nov 2026).
-- A logged result isn't an inspection: it doesn't count as the vehicle's weekly or
-- monthly check.
--
-- Number: first written as 440 (OK'd by Jack, 30 Nov 2026), then moved to 444 because the
-- Operations stack was given 438–443 the same day. 400–437 are taken or reserved.
--
-- fleet_log_point() writes the log and the point together, or neither (as 410's
-- fleet_mark_fixed). SECURITY INVOKER: the caller's RLS applies to both writes, and
-- recorded_by is always the caller.
--
-- Add-only: Fleet users can read; Fleet managers can add; nobody can change or delete a
-- row. Safe to re-run, one transaction; no anon or PUBLIC grants.
-- ============================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.fleet_point_logs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vehicle_id   uuid NOT NULL REFERENCES public.vehicles(id) ON DELETE RESTRICT,
  item_id      text NOT NULL CHECK (char_length(item_id) BETWEEN 1 AND 60),     -- checklist point id
  point        text NOT NULL CHECK (char_length(point) BETWEEN 1 AND 200),      -- its wording at the time
  result       text NOT NULL CHECK (result IN ('ok', 'mon', 'fix', 'na')),
  value        numeric,                                                          -- a measurement, e.g. tread depth
  note         text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  photos       jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(photos) = 'array'),  -- fleet_files ids
  checked_on   date NOT NULL,
  checked_by   text NOT NULL CHECK (char_length(checked_by) BETWEEN 1 AND 80),
  was          jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(was) = 'object'),    -- {s, d, n, i}: the result it replaced
  recorded_by  uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_fleet_point_logs_vehicle ON public.fleet_point_logs (vehicle_id, checked_on DESC);

ALTER TABLE public.fleet_point_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS fleet_point_logs_read ON public.fleet_point_logs;
CREATE POLICY fleet_point_logs_read ON public.fleet_point_logs
  FOR SELECT TO authenticated
  USING (public.views_fleet());

DROP POLICY IF EXISTS fleet_point_logs_add ON public.fleet_point_logs;
CREATE POLICY fleet_point_logs_add ON public.fleet_point_logs
  FOR INSERT TO authenticated
  WITH CHECK (public.manages_fleet() AND (recorded_by IS NULL OR recorded_by = auth.uid()));

REVOKE ALL ON TABLE public.fleet_point_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.fleet_point_logs TO authenticated;
GRANT ALL ON TABLE public.fleet_point_logs TO service_role;

-- ── The log and the point, all or nothing ─────────────────────
CREATE OR REPLACE FUNCTION public.fleet_log_point(
  p_vehicle_id uuid,
  p_item_id    text,
  p_point      text,
  p_result     text,
  p_value      numeric,
  p_note       text,
  p_photos     jsonb,
  p_checked_on date,
  p_checked_by text,
  p_was        jsonb,
  p_entry      jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_log uuid;
  v_rows int;
BEGIN
  INSERT INTO public.fleet_point_logs (vehicle_id, item_id, point, result, value, note, photos, checked_on, checked_by, was, recorded_by)
  VALUES (p_vehicle_id, p_item_id, p_point, p_result, p_value, coalesce(p_note, ''), coalesce(p_photos, '[]'::jsonb),
          p_checked_on, p_checked_by, coalesce(p_was, '{}'::jsonb), auth.uid())
  RETURNING id INTO v_log;

  UPDATE public.fleet_vehicle_details
     SET condition  = coalesce(condition, '{}'::jsonb) || jsonb_build_object(p_item_id, p_entry),
         updated_by = auth.uid()
   WHERE vehicle_id = p_vehicle_id;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  -- No row updated (unknown vehicle, or RLS hid it): undo the log too.
  IF v_rows = 0 THEN
    RAISE EXCEPTION 'That vehicle''s condition couldn''t be saved' USING ERRCODE = 'P0002';
  END IF;

  RETURN v_log;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fleet_log_point(uuid, text, text, text, numeric, text, jsonb, date, text, jsonb, jsonb) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.fleet_log_point(uuid, text, text, text, numeric, text, jsonb, date, text, jsonb, jsonb) TO authenticated, service_role;

COMMIT;

-- ────────────────────────────────────────────────────────────
-- Validation
-- ────────────────────────────────────────────────────────────
--   SELECT relrowsecurity FROM pg_class WHERE relname = 'fleet_point_logs';          -- true
--   SELECT policyname, cmd FROM pg_policies WHERE tablename = 'fleet_point_logs';   -- read SELECT, add INSERT
--   SELECT privilege_type FROM information_schema.role_table_grants
--    WHERE table_name = 'fleet_point_logs' AND grantee = 'authenticated';           -- SELECT, INSERT only
--
-- Rollback (nothing else depends on it):
--   DROP FUNCTION IF EXISTS public.fleet_log_point(uuid, text, text, text, numeric, text, jsonb, date, text, jsonb, jsonb);
--   DROP TABLE IF EXISTS public.fleet_point_logs;
