-- ============================================================
-- FFSA Hub — Migration 470: the holiday break, public holidays and "For sale"
-- ============================================================
-- Requires 350, 357, 365 (and 359 if applied: see vehicle_availability below).
--
-- Gideon, 1 Dec 2026:
-- 1. FFSA closes for the holiday break (this year Fri 11 Dec – Sun 10 Jan). Break days,
--    like weekends and public holidays, aren't working days. The dates live in
--    fleet_settings.closures so they can be changed in Fleet → Settings each year.
-- 2. The International Team hold still counts 3 working days after the due-back day, so
--    the break doesn't use it up. But during the break the hold doesn't block another
--    team's booking: "if another team needs vehicles during the break they should be able
--    to take them". Bookings themselves are never affected by holidays or the break.
-- 3. A vehicle marked "For sale" in Fleet can still be booked, but only for days within
--    the next 10 days: no booking (pending or approved) may have a vehicle for sale on a
--    day further than 10 days from today. Checked when a vehicle is put on a booking and
--    when a booking's dates change; vehicle_availability doesn't count it further out.
-- 4. During the break, the person who booked and the Vehicle Coordinator are both told
--    on pick-up and due-back days that the inspection still needs doing: two new message
--    kinds.
--
-- New functions: ffsa_in_closure(date), ffsa_working_day(date). vehicle_hold_end() now
-- reads the closures, so it is STABLE (was IMMUTABLE). The TypeScript side is
-- src/lib/vehicles/closures.ts and hold.ts; hold.test.ts keeps them in step.
--
-- Number: main is at 459 and open PRs use 460–462, so this takes 470.
-- Safe to re-run, one transaction; no anon or PUBLIC grants.
-- ============================================================

BEGIN;

-- ── 1. The break dates ────────────────────────────────────────
ALTER TABLE public.fleet_settings
  ADD COLUMN IF NOT EXISTS closures jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.fleet_settings DROP CONSTRAINT IF EXISTS fleet_settings_closures_check;
ALTER TABLE public.fleet_settings ADD CONSTRAINT fleet_settings_closures_check
  CHECK (jsonb_typeof(closures) = 'array');

-- This year's break, if none is set yet.
INSERT INTO public.fleet_settings (id) VALUES ('global') ON CONFLICT (id) DO NOTHING;
UPDATE public.fleet_settings
   SET closures = '[{"from": "2026-12-11", "to": "2027-01-10", "label": "Holiday break"}]'::jsonb
 WHERE id = 'global' AND closures = '[]'::jsonb;

-- Is this day inside a closure? Entries are {from, to, label} with ISO dates; a bad
-- entry is ignored rather than breaking every booking check.
CREATE OR REPLACE FUNCTION public.ffsa_in_closure(p_day date)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.fleet_settings s,
         jsonb_array_elements(s.closures) AS c(e)
    WHERE s.id = 'global'
      AND (c.e->>'from') ~ '^\d{4}-\d{2}-\d{2}$'
      AND (c.e->>'to')   ~ '^\d{4}-\d{2}-\d{2}$'
      AND p_day BETWEEN (c.e->>'from')::date AND (c.e->>'to')::date
  );
$$;

-- A working day: Mon–Fri, not a public holiday, not in a closure.
CREATE OR REPLACE FUNCTION public.ffsa_working_day(p_day date)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT extract(isodow FROM p_day) < 6
     AND NOT public.sa_public_holiday(p_day)
     AND NOT public.ffsa_in_closure(p_day);
$$;

REVOKE EXECUTE ON FUNCTION public.ffsa_in_closure(date) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.ffsa_working_day(date) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.ffsa_in_closure(date) TO authenticated, service_role;
GRANT  EXECUTE ON FUNCTION public.ffsa_working_day(date) TO authenticated, service_role;

-- ── 2. The hold counts working days, break days not included ──
-- Same as 365 with ffsa_working_day(), and looking further ahead (a hold that meets the
-- break runs past it: due back 15 Dec → held to Wed 13 Jan).
CREATE OR REPLACE FUNCTION public.vehicle_hold_end(p_return date)
RETURNS date
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT g.d::date
  FROM generate_series(p_return + 1, p_return + 120, interval '1 day') AS g(d)
  WHERE public.ffsa_working_day(g.d::date)
  ORDER BY g.d
  OFFSET 2
  LIMIT 1;
$$;

REVOKE EXECUTE ON FUNCTION public.vehicle_hold_end(date) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.vehicle_hold_end(date) TO authenticated, service_role;

-- ── 3. "For sale": nothing further than 10 days ahead ─────────
-- Today in South Africa, plus 10: the last day a vehicle for sale may be booked for.
CREATE OR REPLACE FUNCTION public.fleet_for_sale_limit()
RETURNS date
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT (now() AT TIME ZONE 'Africa/Johannesburg')::date + 10;
$$;

-- A booking's last day with the vehicle is the day before it's due back (the due-back
-- day is the morning it comes home, lib/vehicles/return-day.ts).
CREATE OR REPLACE FUNCTION public.vehicle_bookings_guard_for_sale()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_name text;
  v_limit date := public.fleet_for_sale_limit();
BEGIN
  IF TG_TABLE_NAME = 'vehicle_booking_assignments' THEN
    SELECT v.name INTO v_name
    FROM public.vehicle_bookings b
    JOIN public.fleet_vehicle_details d ON d.vehicle_id = NEW.vehicle_id AND d.fleet_status = 'For sale'
    JOIN public.vehicles v ON v.id = NEW.vehicle_id
    WHERE b.id = NEW.vehicle_booking_id
      AND b.status IN ('pending', 'approved')
      AND b.return_date - 1 > v_limit;
  ELSE
    -- A booking's dates changed: any vehicle for sale on it?
    IF NEW.checkout_date IS NOT DISTINCT FROM OLD.checkout_date
       AND NEW.return_date IS NOT DISTINCT FROM OLD.return_date
       AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
      RETURN NEW;
    END IF;
    IF NEW.status NOT IN ('pending', 'approved') OR NEW.return_date - 1 <= v_limit THEN
      RETURN NEW;
    END IF;
    -- Only a change that makes it longer, or brings it back, is refused: an untouched old
    -- booking isn't, and moving one earlier always is allowed.
    IF NEW.return_date <= OLD.return_date AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
      RETURN NEW;
    END IF;
    SELECT v.name INTO v_name
    FROM public.vehicle_booking_assignments a
    JOIN public.fleet_vehicle_details d ON d.vehicle_id = a.vehicle_id AND d.fleet_status = 'For sale'
    JOIN public.vehicles v ON v.id = a.vehicle_id
    WHERE a.vehicle_booking_id = NEW.id
    LIMIT 1;
  END IF;
  IF v_name IS NOT NULL THEN
    RAISE EXCEPTION '% is for sale, so it can only be booked up to %', v_name, to_char(v_limit, 'FMDy DD Mon YYYY')
      USING ERRCODE = '23514', HINT = 'fleet_for_sale';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS vehicle_booking_assignments_guard_for_sale ON public.vehicle_booking_assignments;
CREATE TRIGGER vehicle_booking_assignments_guard_for_sale
  BEFORE INSERT OR UPDATE OF vehicle_id, vehicle_booking_id ON public.vehicle_booking_assignments
  FOR EACH ROW EXECUTE FUNCTION public.vehicle_bookings_guard_for_sale();

DROP TRIGGER IF EXISTS vehicle_bookings_guard_for_sale ON public.vehicle_bookings;
CREATE TRIGGER vehicle_bookings_guard_for_sale
  BEFORE UPDATE OF checkout_date, return_date, status ON public.vehicle_bookings
  FOR EACH ROW EXECUTE FUNCTION public.vehicle_bookings_guard_for_sale();

-- Trigger functions are never called directly (Jack's review of #712).
REVOKE EXECUTE ON FUNCTION public.vehicle_bookings_guard_for_sale() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.fleet_for_sale_limit() FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.fleet_for_sale_limit() TO authenticated, service_role;

-- ── 4. The two holiday-break booking messages (lib/vehicles/rental-messages.ts) ──
-- break-pickup and break-return go to the person who booked (the host) and the Vehicle
-- Coordinator during the break: one of them has to do the inspection. Same lists as 364,
-- plus the two.
ALTER TABLE public.vehicle_booking_messages DROP CONSTRAINT IF EXISTS vehicle_booking_messages_kind_check;
ALTER TABLE public.vehicle_booking_messages ADD CONSTRAINT vehicle_booking_messages_kind_check
  CHECK (kind IN (
    'message', 'submitted', 'approved', 'denied', 'reopened', 'changed', 'cancelled', 'completed',
    'pickup-point', 'pickup-driver', 'return-before', 'return-day', 'early-return',
    'break-pickup', 'break-return'
  ));
ALTER TABLE public.vehicle_rental_sends DROP CONSTRAINT IF EXISTS vehicle_rental_sends_kind_check;
ALTER TABLE public.vehicle_rental_sends ADD CONSTRAINT vehicle_rental_sends_kind_check
  CHECK (kind IN ('pickup-point', 'pickup-driver', 'return-before', 'return-day', 'due-back', 'break-pickup', 'break-return'));

-- ── 5. Availability: holds in the break, and vehicles for sale ─
-- Same as 365 (and 359's hidden-visit line when its column exists) except:
-- • a held day inside a closure isn't counted as taken;
-- • a vehicle for sale only counts towards the total up to fleet_for_sale_limit().
DO $outer$
DECLARE
  hidden_visits text := '';
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'fleet_workshop_visits' AND column_name = 'deleted_at'
  ) THEN
    hidden_visits := ' AND w.deleted_at IS NULL';
  END IF;

  EXECUTE format($fn$
CREATE OR REPLACE FUNCTION public.vehicle_availability(p_from date, p_to date)
RETURNS TABLE (
  day             date,
  vehicle_type    text,
  total           integer,
  confirmed_used  integer,
  pending_used    integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH days AS (
    SELECT d.d::date AS day
    FROM generate_series(
      p_from::timestamp, p_to::timestamp, interval '1 day'
    ) AS d(d)
  ),
  types AS (
    SELECT t.vehicle_type
    FROM unnest(ARRAY['van', 'car']::text[]) AS t(vehicle_type)
  ),
  -- Active vehicles, and which are for sale (they count only up to the limit).
  fleet AS (
    SELECT v.id, v.vehicle_type, coalesce(fd.fleet_status = 'For sale', false) AS for_sale
    FROM public.vehicles v
    LEFT JOIN public.fleet_vehicle_details fd ON fd.vehicle_id = v.id
    WHERE v.status = 'active'
  ),
  -- Which vehicle is taken on which day, and how: approved bookings (with an
  -- International Team booking's hold, except on days in a closure) and booked workshop
  -- visits are 'approved'; pending bookings are 'pending'.
  taken AS (
    -- The hold outlasts completion: the valet may not be done yet.
    SELECT dd.day, a.vehicle_id, CASE WHEN b.status = 'completed' THEN 'approved' ELSE b.status END
    FROM days dd
    JOIN public.vehicle_bookings b
      ON b.checkout_date <= dd.day
     AND (
          (b.status IN ('pending', 'approved') AND b.return_date >= dd.day)
       OR (b.status IN ('pending', 'approved', 'completed')
           AND b.purpose = 'international_team'
           AND b.hold_released_at IS NULL
           AND b.return_date < dd.day
           AND public.vehicle_hold_end(b.return_date) >= dd.day
           AND NOT public.ffsa_in_closure(dd.day))
     )
    JOIN public.vehicle_booking_assignments a
      ON a.vehicle_booking_id = b.id
    UNION
    SELECT dd.day, w.vehicle_id, 'approved'
    FROM days dd
    JOIN public.fleet_workshop_visits w
      ON w.status = 'booked'%s
     AND w.date <= dd.day
     AND COALESCE(GREATEST(w.until, w.date), w.date) >= dd.day
  ),
  used AS (
    SELECT t.day, v.vehicle_type, t.status, count(DISTINCT t.vehicle_id)::int AS n
    FROM taken t
    JOIN public.vehicles v
      ON v.id = t.vehicle_id
     AND v.status = 'active'
    -- A vehicle both pending and in the workshop counts once, as confirmed.
    WHERE t.status = 'approved'
       OR NOT EXISTS (
         SELECT 1 FROM taken t2
         WHERE t2.day = t.day AND t2.vehicle_id = t.vehicle_id AND t2.status = 'approved'
       )
    GROUP BY t.day, v.vehicle_type, t.status
  )
  SELECT
    dd.day,
    t.vehicle_type,
    (SELECT count(*)::int FROM fleet f
      WHERE f.vehicle_type = t.vehicle_type
        AND (NOT f.for_sale OR dd.day <= public.fleet_for_sale_limit())) AS total,
    COALESCE(
      (SELECT u.n FROM used u
        WHERE u.day = dd.day AND u.vehicle_type = t.vehicle_type
          AND u.status = 'approved'), 0
    ) AS confirmed_used,
    COALESCE(
      (SELECT u.n FROM used u
        WHERE u.day = dd.day AND u.vehicle_type = t.vehicle_type
          AND u.status = 'pending'), 0
    ) AS pending_used
  FROM days dd
  CROSS JOIN types t
  WHERE public.has_vehicles_access()
  ORDER BY dd.day, t.vehicle_type;
$$;
$fn$, hidden_visits);
END
$outer$;

REVOKE EXECUTE ON FUNCTION public.vehicle_availability(date, date) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.vehicle_availability(date, date) TO authenticated, service_role;

COMMIT;

-- ────────────────────────────────────────────────────────────
-- Validation
-- ────────────────────────────────────────────────────────────
--   SELECT closures FROM public.fleet_settings;                       -- this year's break
--   SELECT public.vehicle_hold_end('2026-12-15');                     -- 2027-01-13
--   SELECT public.vehicle_hold_end('2026-11-27');                     -- 2026-12-02 (as before)
--   SELECT public.ffsa_working_day('2026-12-21'), public.ffsa_working_day('2027-01-11');  -- f, t
--
-- Rollback: re-run 365 (it re-creates vehicle_hold_end and vehicle_availability as they
-- were), then:
--   DROP TRIGGER IF EXISTS vehicle_booking_assignments_guard_for_sale ON public.vehicle_booking_assignments;
--   DROP TRIGGER IF EXISTS vehicle_bookings_guard_for_sale ON public.vehicle_bookings;
--   DROP FUNCTION IF EXISTS public.vehicle_bookings_guard_for_sale();
--   DROP FUNCTION IF EXISTS public.fleet_for_sale_limit();
--   DROP FUNCTION IF EXISTS public.ffsa_working_day(date);
--   DROP FUNCTION IF EXISTS public.ffsa_in_closure(date);
--   ALTER TABLE public.fleet_settings DROP COLUMN IF EXISTS closures;
--   (and re-run 364's two kind constraints, once no break-* rows are left).
