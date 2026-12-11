-- ============================================================
-- 517 — Prayer Set Scheduling: rotations and availability
-- ============================================================
-- Jaden Scholtz's Prayer Set Scheduling, Stream 1 (schema). Part 2 of 3.
-- Needs 516 (can_manage_prayer_sets(), prayer_set_my_*_person_id(), prayer_set_people).
--
--   prayer_set_rotations       one rotation (a block of weeks Jaden schedules).
--                              status: draft -> availability_open -> building
--                              -> final -> archived. week1_colour is the colour of
--                              week 1 (blue / red), alternating after that.
--   prayer_set_rotation_dates  the set dates in a rotation (Tue-Fri only), each
--                              with its colour. weekday must match set_date.
--   prayer_set_availability    one availability answer per person per rotation.
--   prayer_set_pending_availability()
--                              SECURITY DEFINER: the caller's OWN open-gate
--                              rotation(s) still waiting for an answer, so the app
--                              can show the availability gate. Nothing else.
--
-- Access model (514 pattern: revoke everything, grant back explicitly)
--   * anon / PUBLIC: nothing.
--   * managers (can_manage_prayer_sets()): read/write every row of all three.
--   * linked users (a prayer_set_people row with user_id = auth.uid()):
--       rotations + dates: read rotations in availability_open, building or final
--                          (never draft or archived) and their dates;
--       availability:      read, insert and update ONLY their own row, and ONLY
--                          while that rotation is availability_open; inserts and
--                          updates also need their list row to be eligible and
--                          source = 'hub'. No delete. Nobody but managers ever
--                          reads another person's row (so their concerns).
--                          A trigger keeps reminder_sent_at (written by the
--                          reminder job / managers) out of a member's hands.
--   * service_role: ALL (bypasses RLS).
--
-- Additive and safe to re-run. Nothing existing is altered.
-- Rollback: supabase/rollbacks/517_prayer_set_rotations_and_availability.sql
-- Local check: supabase/tests/prayer_set_scheduling.sql
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

-- ────────────────────────────────────────────────────────────
-- 1. Rotations
-- ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.prayer_set_rotations (
  id                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  name                  text        NOT NULL,
  start_date            date        NOT NULL,
  end_date              date        NOT NULL,
  week1_colour          text        NOT NULL,
  status                text        NOT NULL DEFAULT 'draft',
  form_opens_at         timestamptz,
  form_closes_at        timestamptz,
  reminder_days_before  integer[]   NOT NULL DEFAULT '{3,1}'::integer[],
  gate_enabled          boolean     NOT NULL DEFAULT false,
  finalized_at          timestamptz,
  finalized_by          uuid        REFERENCES public.users (id) ON DELETE SET NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.prayer_set_rotations IS
  'A prayer-set rotation Jaden schedules. Managers read/write all; linked prayer_set_people read rotations in availability_open, building or final.';
COMMENT ON COLUMN public.prayer_set_rotations.gate_enabled IS
  'When true and the rotation is availability_open (inside the form window), eligible linked people who have not answered get the availability gate (prayer_set_pending_availability()).';
COMMENT ON COLUMN public.prayer_set_rotations.reminder_days_before IS
  'Days before form_closes_at to remind people who have not answered. Default {3,1}.';

ALTER TABLE public.prayer_set_rotations DROP CONSTRAINT IF EXISTS prayer_set_rotations_name_check;
ALTER TABLE public.prayer_set_rotations ADD CONSTRAINT prayer_set_rotations_name_check
  CHECK (name = btrim(name) AND char_length(name) BETWEEN 1 AND 120);
ALTER TABLE public.prayer_set_rotations DROP CONSTRAINT IF EXISTS prayer_set_rotations_dates_check;
ALTER TABLE public.prayer_set_rotations ADD CONSTRAINT prayer_set_rotations_dates_check
  CHECK (end_date >= start_date);
ALTER TABLE public.prayer_set_rotations DROP CONSTRAINT IF EXISTS prayer_set_rotations_week1_colour_check;
ALTER TABLE public.prayer_set_rotations ADD CONSTRAINT prayer_set_rotations_week1_colour_check
  CHECK (week1_colour IN ('blue', 'red'));
ALTER TABLE public.prayer_set_rotations DROP CONSTRAINT IF EXISTS prayer_set_rotations_status_check;
ALTER TABLE public.prayer_set_rotations ADD CONSTRAINT prayer_set_rotations_status_check
  CHECK (status IN ('draft', 'availability_open', 'building', 'final', 'archived'));
ALTER TABLE public.prayer_set_rotations DROP CONSTRAINT IF EXISTS prayer_set_rotations_form_window_check;
ALTER TABLE public.prayer_set_rotations ADD CONSTRAINT prayer_set_rotations_form_window_check
  CHECK (form_closes_at IS NULL OR form_opens_at IS NULL OR form_closes_at >= form_opens_at);
ALTER TABLE public.prayer_set_rotations DROP CONSTRAINT IF EXISTS prayer_set_rotations_reminder_days_check;
ALTER TABLE public.prayer_set_rotations ADD CONSTRAINT prayer_set_rotations_reminder_days_check
  CHECK (array_position(reminder_days_before, NULL) IS NULL
         AND 0 <= ALL (reminder_days_before)
         AND 60 >= ALL (reminder_days_before));

CREATE INDEX IF NOT EXISTS prayer_set_rotations_status_start_idx
  ON public.prayer_set_rotations (status, start_date DESC);
CREATE INDEX IF NOT EXISTS prayer_set_rotations_finalized_by_idx
  ON public.prayer_set_rotations (finalized_by);

DROP TRIGGER IF EXISTS set_updated_at ON public.prayer_set_rotations;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.prayer_set_rotations
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ────────────────────────────────────────────────────────────
-- 2. Rotation dates
-- ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.prayer_set_rotation_dates (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rotation_id  uuid NOT NULL REFERENCES public.prayer_set_rotations (id) ON DELETE CASCADE,
  set_date     date NOT NULL,
  weekday      text NOT NULL,
  colour       text NOT NULL,
  CONSTRAINT prayer_set_rotation_dates_rotation_date_key UNIQUE (rotation_id, set_date),
  -- Target for 518's composite foreign key (a slot's date must belong to the
  -- slot's rotation).
  CONSTRAINT prayer_set_rotation_dates_id_rotation_key UNIQUE (id, rotation_id)
);

COMMENT ON TABLE public.prayer_set_rotation_dates IS
  'Set dates in a rotation (Tue-Fri prayer sets) with their blue/red colour. Same visibility as the rotation.';

ALTER TABLE public.prayer_set_rotation_dates DROP CONSTRAINT IF EXISTS prayer_set_rotation_dates_weekday_check;
ALTER TABLE public.prayer_set_rotation_dates ADD CONSTRAINT prayer_set_rotation_dates_weekday_check
  CHECK (weekday IN ('tue', 'wed', 'thu', 'fri')
         -- and it really is that day (isodow: Mon = 1 ... Sun = 7)
         AND weekday = (ARRAY['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])[extract(isodow FROM set_date)::int]);
ALTER TABLE public.prayer_set_rotation_dates DROP CONSTRAINT IF EXISTS prayer_set_rotation_dates_colour_check;
ALTER TABLE public.prayer_set_rotation_dates ADD CONSTRAINT prayer_set_rotation_dates_colour_check
  CHECK (colour IN ('blue', 'red'));

-- (rotation_id, set_date) unique index covers rotation_id lookups and the FK.

-- ────────────────────────────────────────────────────────────
-- 3. Availability
-- ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.prayer_set_availability (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  rotation_id          uuid        NOT NULL REFERENCES public.prayer_set_rotations (id) ON DELETE CASCADE,
  person_id            uuid        NOT NULL REFERENCES public.prayer_set_people (id) ON DELETE CASCADE,
  can_serve            boolean     NOT NULL DEFAULT true,
  current_team         text,
  available_days       text[]      NOT NULL DEFAULT '{}'::text[],
  positions            text[]      NOT NULL DEFAULT '{}'::text[],
  away_note            text,
  away_ranges          daterange[] NOT NULL DEFAULT '{}'::daterange[],
  frequency            text,
  occasional_mondays   boolean     NOT NULL DEFAULT false,
  commitment_accepted  boolean     NOT NULL DEFAULT false,
  concerns             text,
  source               text        NOT NULL DEFAULT 'hub',
  submitted_at         timestamptz,
  entered_by           uuid        REFERENCES public.users (id) ON DELETE SET NULL,
  reminder_sent_at     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT prayer_set_availability_rotation_person_key UNIQUE (rotation_id, person_id)
);

COMMENT ON TABLE public.prayer_set_availability IS
  'One availability answer per person per rotation. Managers read/write all; a linked person reads/writes only their own row while the rotation is availability_open. concerns is never visible to other members.';
COMMENT ON COLUMN public.prayer_set_availability.positions IS
  'prayer_set_positions ids the person offers this rotation. Not a foreign key (arrays cannot be); the app validates.';
COMMENT ON COLUMN public.prayer_set_availability.source IS
  'hub (self-submitted in the Hub), slack, manual, or jaden_override. Members can only write hub.';
COMMENT ON COLUMN public.prayer_set_availability.submitted_at IS
  'NULL until the answer is submitted. A row with NULL submitted_at (a stub or draft) still counts as pending for the gate.';
COMMENT ON COLUMN public.prayer_set_availability.reminder_sent_at IS
  'JSON object of reminders sent, e.g. {"3": "<timestamptz>", "1": "..."}. Members cannot change it (trigger).';

ALTER TABLE public.prayer_set_availability DROP CONSTRAINT IF EXISTS prayer_set_availability_available_days_check;
ALTER TABLE public.prayer_set_availability ADD CONSTRAINT prayer_set_availability_available_days_check
  CHECK (available_days <@ ARRAY['tue', 'wed', 'thu', 'fri']::text[]);
ALTER TABLE public.prayer_set_availability DROP CONSTRAINT IF EXISTS prayer_set_availability_positions_check;
ALTER TABLE public.prayer_set_availability ADD CONSTRAINT prayer_set_availability_positions_check
  CHECK (array_position(positions, NULL) IS NULL);
ALTER TABLE public.prayer_set_availability DROP CONSTRAINT IF EXISTS prayer_set_availability_away_ranges_check;
ALTER TABLE public.prayer_set_availability ADD CONSTRAINT prayer_set_availability_away_ranges_check
  CHECK (array_position(away_ranges, NULL) IS NULL);
ALTER TABLE public.prayer_set_availability DROP CONSTRAINT IF EXISTS prayer_set_availability_source_check;
ALTER TABLE public.prayer_set_availability ADD CONSTRAINT prayer_set_availability_source_check
  CHECK (source IN ('hub', 'slack', 'manual', 'jaden_override'));
ALTER TABLE public.prayer_set_availability DROP CONSTRAINT IF EXISTS prayer_set_availability_reminder_sent_at_check;
ALTER TABLE public.prayer_set_availability ADD CONSTRAINT prayer_set_availability_reminder_sent_at_check
  CHECK (jsonb_typeof(reminder_sent_at) = 'object');

-- (rotation_id, person_id) unique index covers rotation_id; add the other FKs.
CREATE INDEX IF NOT EXISTS prayer_set_availability_person_id_idx
  ON public.prayer_set_availability (person_id);
CREATE INDEX IF NOT EXISTS prayer_set_availability_entered_by_idx
  ON public.prayer_set_availability (entered_by);

DROP TRIGGER IF EXISTS set_updated_at ON public.prayer_set_availability;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.prayer_set_availability
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- Members (signed in, not managers) cannot set or reset reminder_sent_at: on
-- insert it starts empty, on update it keeps its old value. The reminder job
-- (service_role, no auth.uid()) and managers are unaffected.
CREATE OR REPLACE FUNCTION public.prayer_set_availability_member_guard()
RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.can_manage_prayer_sets() THEN
    IF TG_OP = 'INSERT' THEN
      NEW.reminder_sent_at := '{}'::jsonb;
    ELSE
      NEW.reminder_sent_at := OLD.reminder_sent_at;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.prayer_set_availability_member_guard() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS prayer_set_availability_member_guard ON public.prayer_set_availability;
CREATE TRIGGER prayer_set_availability_member_guard
  BEFORE INSERT OR UPDATE ON public.prayer_set_availability
  FOR EACH ROW EXECUTE FUNCTION public.prayer_set_availability_member_guard();

-- ────────────────────────────────────────────────────────────
-- 4. Helper: may the caller self-submit for this rotation as this person?
--    (own list row, eligible, rotation availability_open). Definer so policies
--    do not depend on the rotation's own RLS.
-- ────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.prayer_set_rotation_open_for_availability(p_rotation uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.prayer_set_rotations r
     WHERE r.id = p_rotation AND r.status = 'availability_open');
$$;
COMMENT ON FUNCTION public.prayer_set_rotation_open_for_availability(uuid) IS
  'True when the rotation is availability_open. For RLS on prayer_set_availability.';
REVOKE ALL ON FUNCTION public.prayer_set_rotation_open_for_availability(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.prayer_set_rotation_open_for_availability(uuid) TO authenticated, service_role;

-- ────────────────────────────────────────────────────────────
-- 5. The availability gate: the caller's own pending rotation(s)
-- ────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.prayer_set_pending_availability()
RETURNS TABLE (
  rotation_id     uuid,
  rotation_name   text,
  start_date      date,
  end_date        date,
  form_opens_at   timestamptz,
  form_closes_at  timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT r.id, r.name, r.start_date, r.end_date, r.form_opens_at, r.form_closes_at
    FROM public.prayer_set_people p
    JOIN public.prayer_set_rotations r
      ON r.status = 'availability_open'
     AND r.gate_enabled
     AND (r.form_opens_at IS NULL OR r.form_opens_at <= now())
     AND (r.form_closes_at IS NULL OR r.form_closes_at >= now())
   WHERE auth.uid() IS NOT NULL
     AND p.user_id = auth.uid()
     AND p.eligible
     AND NOT EXISTS (
       SELECT 1 FROM public.prayer_set_availability a
        WHERE a.rotation_id = r.id
          AND a.person_id = p.id
          AND a.submitted_at IS NOT NULL)
   ORDER BY r.form_closes_at NULLS LAST, r.start_date;
$$;
COMMENT ON FUNCTION public.prayer_set_pending_availability() IS
  'The caller''s OWN open-gate rotations still waiting for a submitted availability answer (eligible list row; availability_open; gate_enabled; inside the form window). 0 rows when signed out or for service_role (no auth.uid()).';
REVOKE ALL ON FUNCTION public.prayer_set_pending_availability() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.prayer_set_pending_availability() TO authenticated, service_role;

-- ────────────────────────────────────────────────────────────
-- 6. RLS and grants
-- ────────────────────────────────────────────────────────────
ALTER TABLE public.prayer_set_rotations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.prayer_set_rotation_dates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.prayer_set_availability ENABLE ROW LEVEL SECURITY;

-- Rotations
DROP POLICY IF EXISTS "prayer set rotations: managers all" ON public.prayer_set_rotations;
CREATE POLICY "prayer set rotations: managers all"
  ON public.prayer_set_rotations FOR ALL TO authenticated
  USING ((SELECT public.can_manage_prayer_sets()))
  WITH CHECK ((SELECT public.can_manage_prayer_sets()));

DROP POLICY IF EXISTS "prayer set rotations: listed people read published" ON public.prayer_set_rotations;
CREATE POLICY "prayer set rotations: listed people read published"
  ON public.prayer_set_rotations FOR SELECT TO authenticated
  USING (status IN ('availability_open', 'building', 'final')
         AND (SELECT public.prayer_set_my_person_id()) IS NOT NULL);

-- Rotation dates
DROP POLICY IF EXISTS "prayer set rotation dates: managers all" ON public.prayer_set_rotation_dates;
CREATE POLICY "prayer set rotation dates: managers all"
  ON public.prayer_set_rotation_dates FOR ALL TO authenticated
  USING ((SELECT public.can_manage_prayer_sets()))
  WITH CHECK ((SELECT public.can_manage_prayer_sets()));

DROP POLICY IF EXISTS "prayer set rotation dates: listed people read published" ON public.prayer_set_rotation_dates;
CREATE POLICY "prayer set rotation dates: listed people read published"
  ON public.prayer_set_rotation_dates FOR SELECT TO authenticated
  USING ((SELECT public.prayer_set_my_person_id()) IS NOT NULL
         AND EXISTS (SELECT 1 FROM public.prayer_set_rotations r
                      WHERE r.id = rotation_id
                        AND r.status IN ('availability_open', 'building', 'final')));

-- Availability
DROP POLICY IF EXISTS "prayer set availability: managers all" ON public.prayer_set_availability;
CREATE POLICY "prayer set availability: managers all"
  ON public.prayer_set_availability FOR ALL TO authenticated
  USING ((SELECT public.can_manage_prayer_sets()))
  WITH CHECK ((SELECT public.can_manage_prayer_sets()));

DROP POLICY IF EXISTS "prayer set availability: own row while open" ON public.prayer_set_availability;
CREATE POLICY "prayer set availability: own row while open"
  ON public.prayer_set_availability FOR SELECT TO authenticated
  USING (person_id = (SELECT public.prayer_set_my_person_id())
         AND public.prayer_set_rotation_open_for_availability(rotation_id));

DROP POLICY IF EXISTS "prayer set availability: submit own while open" ON public.prayer_set_availability;
CREATE POLICY "prayer set availability: submit own while open"
  ON public.prayer_set_availability FOR INSERT TO authenticated
  WITH CHECK (person_id = (SELECT public.prayer_set_my_eligible_person_id())
              AND public.prayer_set_rotation_open_for_availability(rotation_id)
              AND source = 'hub'
              AND (entered_by IS NULL OR entered_by = (SELECT auth.uid())));

DROP POLICY IF EXISTS "prayer set availability: update own while open" ON public.prayer_set_availability;
CREATE POLICY "prayer set availability: update own while open"
  ON public.prayer_set_availability FOR UPDATE TO authenticated
  USING (person_id = (SELECT public.prayer_set_my_eligible_person_id())
         AND public.prayer_set_rotation_open_for_availability(rotation_id))
  WITH CHECK (person_id = (SELECT public.prayer_set_my_eligible_person_id())
              AND public.prayer_set_rotation_open_for_availability(rotation_id)
              AND source = 'hub'
              AND (entered_by IS NULL OR entered_by = (SELECT auth.uid())));

REVOKE ALL ON TABLE public.prayer_set_rotations FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.prayer_set_rotations TO authenticated;
GRANT ALL ON TABLE public.prayer_set_rotations TO service_role;

REVOKE ALL ON TABLE public.prayer_set_rotation_dates FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.prayer_set_rotation_dates TO authenticated;
GRANT ALL ON TABLE public.prayer_set_rotation_dates TO service_role;

REVOKE ALL ON TABLE public.prayer_set_availability FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.prayer_set_availability TO authenticated;
GRANT ALL ON TABLE public.prayer_set_availability TO service_role;

COMMIT;

-- ============================================================
-- Validation (run after applying; read-only)
-- ------------------------------------------------------------
--   SELECT relname, relrowsecurity FROM pg_class WHERE relname IN
--     ('prayer_set_rotations', 'prayer_set_rotation_dates', 'prayer_set_availability');  -- all true
--   SELECT tablename, policyname, cmd FROM pg_policies
--    WHERE tablename IN ('prayer_set_rotations', 'prayer_set_rotation_dates', 'prayer_set_availability')
--    ORDER BY 1, 2;                                                                       -- 2 + 2 + 4
--   SELECT grantee, table_name, privilege_type FROM information_schema.role_table_grants
--    WHERE table_name LIKE 'prayer_set_%' AND grantee IN ('anon', 'PUBLIC');              -- 0 rows
--   SELECT proname, prosecdef, proconfig FROM pg_proc
--    WHERE proname = 'prayer_set_pending_availability';                                  -- definer, search_path=""
-- ============================================================
