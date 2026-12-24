-- 536: Prayer Burn Module (prayer_burns & prayer_burn_slots)
-- 24/7 Prayer Burn / Prayer Watch events with hourly/2-hour slots,
-- worship leader + intercessor seats, self-claim/release, and 1-hour reminder tracking.

-- ============================================================================
-- 1. public.prayer_burns
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.prayer_burns (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title            text NOT NULL,
  description      text,
  starts_at        timestamptz NOT NULL,
  ends_at          timestamptz NOT NULL,
  slot_minutes     integer NOT NULL DEFAULT 60,
  status           text NOT NULL DEFAULT 'draft',
  location         text,
  slack_channel_id text,
  created_by       uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT prayer_burns_title_check
    CHECK (char_length(trim(title)) BETWEEN 1 AND 200),
  CONSTRAINT prayer_burns_time_window_check
    CHECK (ends_at > starts_at),
  CONSTRAINT prayer_burns_slot_minutes_check
    CHECK (slot_minutes BETWEEN 15 AND 360 AND mod(slot_minutes, 15) = 0),
  CONSTRAINT prayer_burns_status_check
    CHECK (status IN ('draft', 'open', 'live', 'completed', 'cancelled'))
);

COMMENT ON TABLE public.prayer_burns IS
  '24/7 Prayer Burn / Prayer Watch events.';

CREATE INDEX IF NOT EXISTS prayer_burns_status_starts_idx
  ON public.prayer_burns (status, starts_at DESC);

CREATE INDEX IF NOT EXISTS prayer_burns_created_by_idx
  ON public.prayer_burns (created_by)
  WHERE created_by IS NOT NULL;

DROP TRIGGER IF EXISTS prayer_burns_set_updated_at ON public.prayer_burns;
CREATE TRIGGER prayer_burns_set_updated_at
  BEFORE UPDATE ON public.prayer_burns
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.prayer_burns ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.prayer_burns FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.prayer_burns TO authenticated;

DROP POLICY IF EXISTS "Prayer burns select" ON public.prayer_burns;
CREATE POLICY "Prayer burns select"
  ON public.prayer_burns
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.dept_caller_is_active())
    AND (
      status <> 'draft'
      OR (SELECT public.is_prayer_room_staff())
      OR (SELECT public.is_admin())
    )
  );

DROP POLICY IF EXISTS "Prayer burns insert" ON public.prayer_burns;
CREATE POLICY "Prayer burns insert"
  ON public.prayer_burns
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT public.dept_caller_is_active())
    AND (
      (SELECT public.is_prayer_room_staff())
      OR (SELECT public.is_admin())
    )
  );

DROP POLICY IF EXISTS "Prayer burns update" ON public.prayer_burns;
CREATE POLICY "Prayer burns update"
  ON public.prayer_burns
  FOR UPDATE
  TO authenticated
  USING (
    (SELECT public.dept_caller_is_active())
    AND (
      (SELECT public.is_prayer_room_staff())
      OR (SELECT public.is_admin())
    )
  )
  WITH CHECK (
    (SELECT public.dept_caller_is_active())
    AND (
      (SELECT public.is_prayer_room_staff())
      OR (SELECT public.is_admin())
    )
  );

DROP POLICY IF EXISTS "Prayer burns delete" ON public.prayer_burns;
CREATE POLICY "Prayer burns delete"
  ON public.prayer_burns
  FOR DELETE
  TO authenticated
  USING (
    (SELECT public.dept_caller_is_active())
    AND (
      (SELECT public.is_prayer_room_staff())
      OR (SELECT public.is_admin())
    )
  );

-- ============================================================================
-- 2. public.prayer_burn_slots
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.prayer_burn_slots (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  burn_id           uuid NOT NULL REFERENCES public.prayer_burns(id) ON DELETE CASCADE,
  starts_at         timestamptz NOT NULL,
  ends_at           timestamptz NOT NULL,
  worship_leader_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  intercessor_id    uuid REFERENCES public.users(id) ON DELETE SET NULL,
  notes             text,
  reminder_sent_at  timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT prayer_burn_slots_time_window_check
    CHECK (ends_at > starts_at),
  CONSTRAINT prayer_burn_slots_burn_starts_key
    UNIQUE (burn_id, starts_at)
);

COMMENT ON TABLE public.prayer_burn_slots IS
  'Individual watch slots within a Prayer Burn event (worship leader + intercessor seats).';

CREATE INDEX IF NOT EXISTS prayer_burn_slots_burn_starts_idx
  ON public.prayer_burn_slots (burn_id, starts_at);

CREATE INDEX IF NOT EXISTS prayer_burn_slots_worship_leader_idx
  ON public.prayer_burn_slots (worship_leader_id)
  WHERE worship_leader_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS prayer_burn_slots_intercessor_idx
  ON public.prayer_burn_slots (intercessor_id)
  WHERE intercessor_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS prayer_burn_slots_reminder_due_idx
  ON public.prayer_burn_slots (starts_at)
  WHERE reminder_sent_at IS NULL
    AND (worship_leader_id IS NOT NULL OR intercessor_id IS NOT NULL);

DROP TRIGGER IF EXISTS prayer_burn_slots_set_updated_at ON public.prayer_burn_slots;
CREATE TRIGGER prayer_burn_slots_set_updated_at
  BEFORE UPDATE ON public.prayer_burn_slots
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

-- Guard trigger so non-staff self-claim/release cannot mutate schedule metadata
-- or staff-owned notes, or overwrite another user's seat.
CREATE OR REPLACE FUNCTION public.prayer_burn_slots_self_claim_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  -- Service role / admin / prayer room staff have full update rights.
  IF v_uid IS NULL OR public.is_prayer_room_staff() OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.burn_id IS DISTINCT FROM OLD.burn_id
     OR NEW.starts_at IS DISTINCT FROM OLD.starts_at
     OR NEW.ends_at IS DISTINCT FROM OLD.ends_at
     OR NEW.reminder_sent_at IS DISTINCT FROM OLD.reminder_sent_at
     OR NEW.notes IS DISTINCT FROM OLD.notes THEN
    RAISE EXCEPTION 'Only prayer room staff may modify burn slot schedule metadata'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.worship_leader_id IS DISTINCT FROM OLD.worship_leader_id THEN
    IF NOT (
      (OLD.worship_leader_id IS NULL AND NEW.worship_leader_id = v_uid)
      OR (OLD.worship_leader_id = v_uid AND NEW.worship_leader_id IS NULL)
    ) THEN
      RAISE EXCEPTION 'You may only claim an open worship leader seat or release your own'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.intercessor_id IS DISTINCT FROM OLD.intercessor_id THEN
    IF NOT (
      (OLD.intercessor_id IS NULL AND NEW.intercessor_id = v_uid)
      OR (OLD.intercessor_id = v_uid AND NEW.intercessor_id IS NULL)
    ) THEN
      RAISE EXCEPTION 'You may only claim an open intercessor seat or release your own'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.prayer_burn_slots_self_claim_guard() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.prayer_burn_slots_self_claim_guard() TO authenticated;

DROP TRIGGER IF EXISTS prayer_burn_slots_self_claim_guard_trg ON public.prayer_burn_slots;
CREATE TRIGGER prayer_burn_slots_self_claim_guard_trg
  BEFORE UPDATE ON public.prayer_burn_slots
  FOR EACH ROW
  EXECUTE FUNCTION public.prayer_burn_slots_self_claim_guard();

ALTER TABLE public.prayer_burn_slots ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.prayer_burn_slots FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.prayer_burn_slots TO authenticated;

DROP POLICY IF EXISTS "Prayer burn slots select" ON public.prayer_burn_slots;
CREATE POLICY "Prayer burn slots select"
  ON public.prayer_burn_slots
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.dept_caller_is_active())
    AND EXISTS (
      SELECT 1
        FROM public.prayer_burns b
       WHERE b.id = burn_id
         AND (
           b.status <> 'draft'
           OR (SELECT public.is_prayer_room_staff())
           OR (SELECT public.is_admin())
         )
    )
  );

DROP POLICY IF EXISTS "Prayer burn slots insert" ON public.prayer_burn_slots;
CREATE POLICY "Prayer burn slots insert"
  ON public.prayer_burn_slots
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT public.dept_caller_is_active())
    AND (
      (SELECT public.is_prayer_room_staff())
      OR (SELECT public.is_admin())
    )
  );

DROP POLICY IF EXISTS "Prayer burn slots staff update" ON public.prayer_burn_slots;
CREATE POLICY "Prayer burn slots staff update"
  ON public.prayer_burn_slots
  FOR UPDATE
  TO authenticated
  USING (
    (SELECT public.dept_caller_is_active())
    AND (
      (SELECT public.is_prayer_room_staff())
      OR (SELECT public.is_admin())
    )
  )
  WITH CHECK (
    (SELECT public.dept_caller_is_active())
    AND (
      (SELECT public.is_prayer_room_staff())
      OR (SELECT public.is_admin())
    )
  );

DROP POLICY IF EXISTS "Prayer burn slots self claim update" ON public.prayer_burn_slots;
CREATE POLICY "Prayer burn slots self claim update"
  ON public.prayer_burn_slots
  FOR UPDATE
  TO authenticated
  USING (
    (SELECT public.dept_caller_is_active())
    AND EXISTS (
      SELECT 1
        FROM public.prayer_burns b
       WHERE b.id = burn_id
         AND b.status IN ('open', 'live')
    )
    AND (
      worship_leader_id IS NULL
      OR worship_leader_id = (SELECT auth.uid())
      OR intercessor_id IS NULL
      OR intercessor_id = (SELECT auth.uid())
    )
  )
  WITH CHECK (
    (SELECT public.dept_caller_is_active())
    AND EXISTS (
      SELECT 1
        FROM public.prayer_burns b
       WHERE b.id = burn_id
         AND b.status IN ('open', 'live')
    )
  );

DROP POLICY IF EXISTS "Prayer burn slots delete" ON public.prayer_burn_slots;
CREATE POLICY "Prayer burn slots delete"
  ON public.prayer_burn_slots
  FOR DELETE
  TO authenticated
  USING (
    (SELECT public.dept_caller_is_active())
    AND (
      (SELECT public.is_prayer_room_staff())
      OR (SELECT public.is_admin())
    )
  );
