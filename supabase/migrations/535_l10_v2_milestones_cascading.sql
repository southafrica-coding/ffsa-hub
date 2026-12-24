-- 535: L10 v2 — Rock Milestones, Cascading Messages, and 13-Week Scorecard / History Indexes
-- Adds dated milestones for quarterly rocks, cross-department cascading messages
-- captured during L10 Conclude, and supporting indexes for 13-week rolling
-- Scorecard grids and meeting history/KPI aggregates.

-- lock_timeout (Hub Review #887 S7): the foreign keys below briefly lock
-- staff_ministries, users, rocks, l10_teams and l10_meetings, and the four
-- indexes at the end lock existing L10 tables. Session-level SET (not SET
-- LOCAL) because 534-537 are applied by hand in the Supabase SQL Editor as
-- plain scripts without a BEGIN/COMMIT wrapper, where SET LOCAL is a no-op.
-- RESET at the end of the file so the setting does not leak to later statements.
SET lock_timeout = '5s';

-- ============================================================================
-- 1. Rock access helper functions (mirror public.rocks RLS for milestones)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.l10_can_read_rock(p_rock_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.rocks r
     WHERE r.id = p_rock_id
       AND CASE
             WHEN r.team_id IS NULL THEN public.dept_can_read_rock(r.staff_ministry_id)
             ELSE public.l10_can_access_team(r.team_id)
           END
  );
$$;

REVOKE ALL ON FUNCTION public.l10_can_read_rock(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.l10_can_read_rock(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.l10_can_write_rock(p_rock_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.rocks r
     WHERE r.id = p_rock_id
       AND CASE
             WHEN r.team_id IS NULL THEN public.dept_can_write_rock(r.staff_ministry_id)
             ELSE public.l10_can_access_team(r.team_id)
           END
  );
$$;

REVOKE ALL ON FUNCTION public.l10_can_write_rock(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.l10_can_write_rock(uuid) TO authenticated;

-- ============================================================================
-- 2. public.l10_rock_milestones
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.l10_rock_milestones (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rock_id     uuid NOT NULL REFERENCES public.rocks(id) ON DELETE CASCADE,
  title       text NOT NULL,
  due_on      date,
  done        boolean NOT NULL DEFAULT false,
  done_at     timestamptz,
  sort_order  integer NOT NULL DEFAULT 0,
  created_by  uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT l10_rock_milestones_title_check
    CHECK (char_length(trim(title)) BETWEEN 1 AND 200)
);

COMMENT ON TABLE public.l10_rock_milestones IS
  'Dated milestones for quarterly rocks, enabling % complete calculation.';

CREATE INDEX IF NOT EXISTS l10_rock_milestones_rock_sort_idx
  ON public.l10_rock_milestones (rock_id, sort_order, due_on);

CREATE INDEX IF NOT EXISTS l10_rock_milestones_created_by_idx
  ON public.l10_rock_milestones (created_by)
  WHERE created_by IS NOT NULL;

DROP TRIGGER IF EXISTS l10_rock_milestones_set_updated_at ON public.l10_rock_milestones;
CREATE TRIGGER l10_rock_milestones_set_updated_at
  BEFORE UPDATE ON public.l10_rock_milestones
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.l10_rock_milestones ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.l10_rock_milestones FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.l10_rock_milestones TO authenticated;

DROP POLICY IF EXISTS "L10 rock milestones select" ON public.l10_rock_milestones;
CREATE POLICY "L10 rock milestones select"
  ON public.l10_rock_milestones
  FOR SELECT
  TO authenticated
  USING ((SELECT public.l10_can_read_rock(rock_id)));

DROP POLICY IF EXISTS "L10 rock milestones insert" ON public.l10_rock_milestones;
CREATE POLICY "L10 rock milestones insert"
  ON public.l10_rock_milestones
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT public.l10_can_write_rock(rock_id))
    -- S1: audit column must be the caller (NULL is filled with auth.uid() by trigger)
    AND created_by = (SELECT auth.uid())
  );

DROP POLICY IF EXISTS "L10 rock milestones update" ON public.l10_rock_milestones;
CREATE POLICY "L10 rock milestones update"
  ON public.l10_rock_milestones
  FOR UPDATE
  TO authenticated
  USING ((SELECT public.l10_can_write_rock(rock_id)))
  WITH CHECK ((SELECT public.l10_can_write_rock(rock_id)));

DROP POLICY IF EXISTS "L10 rock milestones delete" ON public.l10_rock_milestones;
CREATE POLICY "L10 rock milestones delete"
  ON public.l10_rock_milestones
  FOR DELETE
  TO authenticated
  USING ((SELECT public.l10_can_write_rock(rock_id)));

-- ============================================================================
-- 3. public.l10_cascading_messages
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.l10_cascading_messages (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id           uuid NOT NULL,
  from_team_id         uuid NOT NULL REFERENCES public.l10_teams(id) ON DELETE CASCADE,
  target_department_id uuid REFERENCES public.staff_ministries(id) ON DELETE SET NULL,
  message              text NOT NULL,
  created_by           uuid REFERENCES public.users(id) ON DELETE SET NULL,
  acknowledged_at      timestamptz,
  acknowledged_by      uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT l10_cascading_messages_meeting_team_fkey
    FOREIGN KEY (from_team_id, meeting_id)
    REFERENCES public.l10_meetings (team_id, id)
    ON DELETE CASCADE,
  CONSTRAINT l10_cascading_messages_message_check
    CHECK (char_length(trim(message)) BETWEEN 1 AND 2000)
);

COMMENT ON TABLE public.l10_cascading_messages IS
  'Cross-department or base-wide cascading messages captured during L10 Conclude. NULL target_department_id denotes a base-wide announcement.';

CREATE INDEX IF NOT EXISTS l10_cascading_messages_meeting_idx
  ON public.l10_cascading_messages (meeting_id, created_at DESC);

CREATE INDEX IF NOT EXISTS l10_cascading_messages_from_team_idx
  ON public.l10_cascading_messages (from_team_id, created_at DESC);

CREATE INDEX IF NOT EXISTS l10_cascading_messages_target_dept_idx
  ON public.l10_cascading_messages (target_department_id, created_at DESC)
  WHERE target_department_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS l10_cascading_messages_created_by_idx
  ON public.l10_cascading_messages (created_by)
  WHERE created_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS l10_cascading_messages_ack_by_idx
  ON public.l10_cascading_messages (acknowledged_by)
  WHERE acknowledged_by IS NOT NULL;

DROP TRIGGER IF EXISTS l10_cascading_messages_set_updated_at ON public.l10_cascading_messages;
CREATE TRIGGER l10_cascading_messages_set_updated_at
  BEFORE UPDATE ON public.l10_cascading_messages
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.l10_cascading_messages ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.l10_cascading_messages FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.l10_cascading_messages TO authenticated;

DROP POLICY IF EXISTS "L10 cascading messages select" ON public.l10_cascading_messages;
CREATE POLICY "L10 cascading messages select"
  ON public.l10_cascading_messages
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.l10_can_access_team(from_team_id))
    OR (
      target_department_id IS NOT NULL
      AND (SELECT public.dept_is_ministry_member(target_department_id, false))
    )
    OR (
      target_department_id IS NULL
      AND (SELECT public.dept_caller_is_active())
    )
    OR (SELECT public.dept_is_leadership_reader())
    OR (SELECT public.is_admin())
  );

DROP POLICY IF EXISTS "L10 cascading messages insert" ON public.l10_cascading_messages;
CREATE POLICY "L10 cascading messages insert"
  ON public.l10_cascading_messages
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT public.l10_can_access_team(from_team_id))
    -- S1: audit column must be the caller (NULL is filled with auth.uid() by trigger)
    AND created_by = (SELECT auth.uid())
  );

DROP POLICY IF EXISTS "L10 cascading messages update" ON public.l10_cascading_messages;
CREATE POLICY "L10 cascading messages update"
  ON public.l10_cascading_messages
  FOR UPDATE
  TO authenticated
  USING (
    (SELECT public.l10_can_access_team(from_team_id))
    OR (
      target_department_id IS NOT NULL
      AND (SELECT public.dept_is_ministry_leader(target_department_id))
    )
  )
  WITH CHECK (
    (SELECT public.l10_can_access_team(from_team_id))
    OR (
      target_department_id IS NOT NULL
      AND (SELECT public.dept_is_ministry_leader(target_department_id))
    )
  );

DROP POLICY IF EXISTS "L10 cascading messages delete" ON public.l10_cascading_messages;
CREATE POLICY "L10 cascading messages delete"
  ON public.l10_cascading_messages
  FOR DELETE
  TO authenticated
  USING (
    (SELECT public.l10_can_manage_team(from_team_id))
    OR (
      created_by = (SELECT auth.uid())
      AND (SELECT public.l10_can_access_team(from_team_id))
    )
  );

-- ----------------------------------------------------------------------------
-- 3b. Audit + update guards (Hub Review #887 S1 and M2)
-- ----------------------------------------------------------------------------

-- S1: default created_by to the caller when the client omits it. Runs BEFORE
-- INSERT, i.e. before the RLS WITH CHECK, so an omitted value passes
-- "created_by = auth.uid()" and a spoofed value fails it.
CREATE OR REPLACE FUNCTION public.l10_set_created_by()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.created_by IS NULL THEN
    NEW.created_by := (SELECT auth.uid());
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.l10_set_created_by() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS l10_rock_milestones_set_created_by ON public.l10_rock_milestones;
CREATE TRIGGER l10_rock_milestones_set_created_by
  BEFORE INSERT ON public.l10_rock_milestones
  FOR EACH ROW
  EXECUTE FUNCTION public.l10_set_created_by();

DROP TRIGGER IF EXISTS l10_cascading_messages_set_created_by ON public.l10_cascading_messages;
CREATE TRIGGER l10_cascading_messages_set_created_by
  BEFORE INSERT ON public.l10_cascading_messages
  FOR EACH ROW
  EXECUTE FUNCTION public.l10_set_created_by();

-- M2: cascading message UPDATE guard.
--   * Admins and trusted server-side sessions (auth.uid() IS NULL) are exempt.
--   * created_by is immutable for every non-admin caller.
--   * Sending-team editors (l10_can_access_team(from_team_id)) may edit the
--     message and acknowledgement, but cannot re-point meeting_id or
--     from_team_id.
--   * A target-department leader who is NOT a sending-team editor may only
--     change acknowledged_at / acknowledged_by. acknowledged_by is pinned to
--     the caller when acknowledging and may be cleared (NULL) to un-acknowledge.
CREATE OR REPLACE FUNCTION public.l10_cascading_messages_update_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
BEGIN
  IF v_uid IS NULL OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'l10_cascading_messages.created_by cannot be changed'
      USING ERRCODE = '42501';
  END IF;

  IF public.l10_can_access_team(OLD.from_team_id) THEN
    IF NEW.meeting_id IS DISTINCT FROM OLD.meeting_id
       OR NEW.from_team_id IS DISTINCT FROM OLD.from_team_id THEN
      RAISE EXCEPTION 'Cascading messages cannot be moved to another meeting or team'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  -- Target-department leader path (acknowledgement only).
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.meeting_id IS DISTINCT FROM OLD.meeting_id
     OR NEW.from_team_id IS DISTINCT FROM OLD.from_team_id
     OR NEW.target_department_id IS DISTINCT FROM OLD.target_department_id
     OR NEW.message IS DISTINCT FROM OLD.message
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Target department leaders may only acknowledge a cascading message'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.acknowledged_by IS DISTINCT FROM OLD.acknowledged_by
     AND NEW.acknowledged_by IS NOT NULL
     AND NEW.acknowledged_by IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'acknowledged_by must be the acknowledging user'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.acknowledged_at IS DISTINCT FROM OLD.acknowledged_at
     AND NEW.acknowledged_at IS NOT NULL
     AND NEW.acknowledged_by IS NULL THEN
    NEW.acknowledged_by := v_uid;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.l10_cascading_messages_update_guard() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS l10_cascading_messages_update_guard_trg ON public.l10_cascading_messages;
CREATE TRIGGER l10_cascading_messages_update_guard_trg
  BEFORE UPDATE ON public.l10_cascading_messages
  FOR EACH ROW
  EXECUTE FUNCTION public.l10_cascading_messages_update_guard();

-- ============================================================================
-- 4. 13-week rolling Scorecard & Meeting History KPI indexes
-- ============================================================================

-- 13-week rolling Scorecard range scan per team ordered by week_start DESC
CREATE INDEX IF NOT EXISTS l10_measurable_values_team_week_desc_idx
  ON public.l10_measurable_values (team_id, week_start DESC, measurable_id);

-- Completed L10 meeting history archive per team
CREATE INDEX IF NOT EXISTS l10_meetings_team_ended_idx
  ON public.l10_meetings (team_id, ended_at DESC)
  WHERE ended_at IS NOT NULL;

-- Average attendee rating aggregation across past meetings
CREATE INDEX IF NOT EXISTS l10_meeting_attendees_team_meeting_rating_idx
  ON public.l10_meeting_attendees (team_id, meeting_id, rating)
  WHERE rating IS NOT NULL;

-- To-Do completion % KPI over recent meetings/weeks
CREATE INDEX IF NOT EXISTS l10_todos_team_created_done_idx
  ON public.l10_todos (team_id, created_at DESC, done);

RESET lock_timeout;
