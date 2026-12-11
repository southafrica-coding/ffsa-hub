-- ============================================================
-- 518 — Prayer Set Scheduling: rotation grid and sub requests
-- ============================================================
-- Jaden Scholtz's Prayer Set Scheduling, Stream 1 (schema). Part 3 of 3.
-- Needs 516 (positions, people, helpers) and 517 (rotations, rotation dates).
--
--   prayer_set_slots         the rotation grid: one cell per date x section
--                            (leading | band) x position x slot_index (vocals 1
--                            and 2 ...). person_id NULL = empty. A composite
--                            foreign key makes a slot's date belong to the
--                            slot's own rotation.
--   prayer_set_sub_requests  "I need a sub" for a slot. At most ONE open request
--                            per slot (partial unique index); after it is
--                            cancelled or filled a new one can be opened.
--                            open -> claimed -> filled, or -> cancelled.
--
-- Access model (514 pattern: revoke everything, grant back explicitly)
--   * anon / PUBLIC: nothing.
--   * managers (can_manage_prayer_sets()): read/write everything.
--   * linked users (on prayer_set_people with user_id = auth.uid()):
--       slots:        read slots of FINAL rotations (the published schedule).
--       sub requests: read requests on final rotations, plus their own;
--                     open a request for a slot assigned to them on a final
--                     rotation (status open, requested_by = themselves);
--                     cancel their own open request;
--                     claim someone else's open request (-> claimed, as
--                     themselves; eligible list row needed).
--                     Only managers mark filled, or change slot, rotation or
--                     requester (a trigger blocks members from re-pointing a
--                     request).
--   * service_role: ALL (bypasses RLS).
--
-- requested_by is NULLable with ON DELETE SET NULL (a deleted Hub account must
-- not take the history with it, or block the delete); members must set it to
-- themselves.
--
-- Additive and safe to re-run. Nothing existing is altered.
-- Rollback: supabase/rollbacks/518_prayer_set_slots_and_sub_requests.sql
-- Local check: supabase/tests/prayer_set_scheduling.sql
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

-- ────────────────────────────────────────────────────────────
-- 1. Slots (the rotation grid)
-- ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.prayer_set_slots (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  rotation_id  uuid        NOT NULL REFERENCES public.prayer_set_rotations (id) ON DELETE CASCADE,
  date_id      uuid        NOT NULL,
  section      text        NOT NULL,
  position_id  text        NOT NULL REFERENCES public.prayer_set_positions (id) ON DELETE RESTRICT,
  slot_index   integer     NOT NULL DEFAULT 1,
  person_id    uuid        REFERENCES public.prayer_set_people (id) ON DELETE SET NULL,
  is_open      boolean     NOT NULL DEFAULT false,
  updated_by   uuid        REFERENCES public.users (id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  -- The date must be one of this slot's rotation's dates.
  CONSTRAINT prayer_set_slots_date_rotation_fkey FOREIGN KEY (date_id, rotation_id)
    REFERENCES public.prayer_set_rotation_dates (id, rotation_id) ON DELETE CASCADE,
  CONSTRAINT prayer_set_slots_cell_key UNIQUE (date_id, section, position_id, slot_index),
  -- Target for the sub requests' composite foreign key.
  CONSTRAINT prayer_set_slots_id_rotation_key UNIQUE (id, rotation_id)
);

COMMENT ON TABLE public.prayer_set_slots IS
  'Prayer-set rotation grid: date x section (leading/band) x position x slot_index. Managers read/write; linked prayer_set_people read slots of final rotations.';
COMMENT ON COLUMN public.prayer_set_slots.is_open IS
  'Marked open by the scheduler (needs someone). Independent of person_id; the app decides how to show it.';

ALTER TABLE public.prayer_set_slots DROP CONSTRAINT IF EXISTS prayer_set_slots_section_check;
ALTER TABLE public.prayer_set_slots ADD CONSTRAINT prayer_set_slots_section_check
  CHECK (section IN ('leading', 'band'));
ALTER TABLE public.prayer_set_slots DROP CONSTRAINT IF EXISTS prayer_set_slots_slot_index_check;
ALTER TABLE public.prayer_set_slots ADD CONSTRAINT prayer_set_slots_slot_index_check
  CHECK (slot_index BETWEEN 1 AND 20);

-- cell_key's leading date_id covers the date FK; index the rest.
CREATE INDEX IF NOT EXISTS prayer_set_slots_rotation_id_idx
  ON public.prayer_set_slots (rotation_id);
CREATE INDEX IF NOT EXISTS prayer_set_slots_position_id_idx
  ON public.prayer_set_slots (position_id);
CREATE INDEX IF NOT EXISTS prayer_set_slots_person_id_idx
  ON public.prayer_set_slots (person_id) WHERE person_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS prayer_set_slots_updated_by_idx
  ON public.prayer_set_slots (updated_by) WHERE updated_by IS NOT NULL;

DROP TRIGGER IF EXISTS set_updated_at ON public.prayer_set_slots;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.prayer_set_slots
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ────────────────────────────────────────────────────────────
-- 2. Sub requests
-- ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.prayer_set_sub_requests (
  id                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  rotation_id           uuid        NOT NULL REFERENCES public.prayer_set_rotations (id) ON DELETE CASCADE,
  slot_id               uuid        NOT NULL,
  requested_by          uuid        REFERENCES public.users (id) ON DELETE SET NULL,
  reason                text,
  status                text        NOT NULL DEFAULT 'open',
  claimed_by_person_id  uuid        REFERENCES public.prayer_set_people (id) ON DELETE SET NULL,
  resolved_by           uuid        REFERENCES public.users (id) ON DELETE SET NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  -- The slot must belong to this request's rotation.
  CONSTRAINT prayer_set_sub_requests_slot_rotation_fkey FOREIGN KEY (slot_id, rotation_id)
    REFERENCES public.prayer_set_slots (id, rotation_id) ON DELETE CASCADE
);

COMMENT ON TABLE public.prayer_set_sub_requests IS
  'Requests for a sub on a prayer-set slot. One open request per slot. Managers read/write; linked members open/cancel their own and claim others'' (see 518 header).';

ALTER TABLE public.prayer_set_sub_requests DROP CONSTRAINT IF EXISTS prayer_set_sub_requests_status_check;
ALTER TABLE public.prayer_set_sub_requests ADD CONSTRAINT prayer_set_sub_requests_status_check
  CHECK (status IN ('open', 'claimed', 'filled', 'cancelled'));
-- open has no claimant; claimed always has one. filled / cancelled may keep it.
ALTER TABLE public.prayer_set_sub_requests DROP CONSTRAINT IF EXISTS prayer_set_sub_requests_claim_check;
ALTER TABLE public.prayer_set_sub_requests ADD CONSTRAINT prayer_set_sub_requests_claim_check
  CHECK ((status = 'open' AND claimed_by_person_id IS NULL)
         OR (status = 'claimed' AND claimed_by_person_id IS NOT NULL)
         OR status IN ('filled', 'cancelled'));
ALTER TABLE public.prayer_set_sub_requests DROP CONSTRAINT IF EXISTS prayer_set_sub_requests_reason_check;
ALTER TABLE public.prayer_set_sub_requests ADD CONSTRAINT prayer_set_sub_requests_reason_check
  CHECK (reason IS NULL OR char_length(reason) <= 2000);

CREATE UNIQUE INDEX IF NOT EXISTS prayer_set_sub_requests_one_open_per_slot_idx
  ON public.prayer_set_sub_requests (slot_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS prayer_set_sub_requests_slot_id_idx
  ON public.prayer_set_sub_requests (slot_id);
CREATE INDEX IF NOT EXISTS prayer_set_sub_requests_rotation_status_idx
  ON public.prayer_set_sub_requests (rotation_id, status);
CREATE INDEX IF NOT EXISTS prayer_set_sub_requests_requested_by_idx
  ON public.prayer_set_sub_requests (requested_by) WHERE requested_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS prayer_set_sub_requests_claimed_by_idx
  ON public.prayer_set_sub_requests (claimed_by_person_id) WHERE claimed_by_person_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS prayer_set_sub_requests_resolved_by_idx
  ON public.prayer_set_sub_requests (resolved_by) WHERE resolved_by IS NOT NULL;

DROP TRIGGER IF EXISTS set_updated_at ON public.prayer_set_sub_requests;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.prayer_set_sub_requests
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- Members (signed in, not managers) cannot re-point a request: slot, rotation,
-- requester and reason stay as they were. service_role / managers unaffected.
CREATE OR REPLACE FUNCTION public.prayer_set_sub_requests_member_guard()
RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.can_manage_prayer_sets()
     AND (NEW.slot_id IS DISTINCT FROM OLD.slot_id
          OR NEW.rotation_id IS DISTINCT FROM OLD.rotation_id
          OR NEW.requested_by IS DISTINCT FROM OLD.requested_by
          OR NEW.reason IS DISTINCT FROM OLD.reason
          OR NEW.created_at IS DISTINCT FROM OLD.created_at) THEN
    RAISE EXCEPTION 'only prayer set managers can change a sub request''s slot, rotation, requester or reason'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.prayer_set_sub_requests_member_guard() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS prayer_set_sub_requests_member_guard ON public.prayer_set_sub_requests;
CREATE TRIGGER prayer_set_sub_requests_member_guard
  BEFORE UPDATE ON public.prayer_set_sub_requests
  FOR EACH ROW EXECUTE FUNCTION public.prayer_set_sub_requests_member_guard();

-- ────────────────────────────────────────────────────────────
-- 3. Helpers for RLS (definer: read past RLS, no policy recursion)
-- ────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.prayer_set_rotation_is_final(p_rotation uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.prayer_set_rotations r
     WHERE r.id = p_rotation AND r.status = 'final');
$$;
COMMENT ON FUNCTION public.prayer_set_rotation_is_final(uuid) IS
  'True when the rotation is final (published). For RLS on prayer_set_slots / prayer_set_sub_requests.';
REVOKE ALL ON FUNCTION public.prayer_set_rotation_is_final(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.prayer_set_rotation_is_final(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.prayer_set_slot_person_id(p_slot uuid)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT s.person_id FROM public.prayer_set_slots s WHERE s.id = p_slot;
$$;
COMMENT ON FUNCTION public.prayer_set_slot_person_id(uuid) IS
  'Who is on a slot (prayer_set_people id) or NULL. For RLS on prayer_set_sub_requests.';
REVOKE ALL ON FUNCTION public.prayer_set_slot_person_id(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.prayer_set_slot_person_id(uuid) TO authenticated, service_role;

-- ────────────────────────────────────────────────────────────
-- 4. RLS and grants
-- ────────────────────────────────────────────────────────────
ALTER TABLE public.prayer_set_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.prayer_set_sub_requests ENABLE ROW LEVEL SECURITY;

-- Slots
DROP POLICY IF EXISTS "prayer set slots: managers all" ON public.prayer_set_slots;
CREATE POLICY "prayer set slots: managers all"
  ON public.prayer_set_slots FOR ALL TO authenticated
  USING ((SELECT public.can_manage_prayer_sets()))
  WITH CHECK ((SELECT public.can_manage_prayer_sets()));

DROP POLICY IF EXISTS "prayer set slots: listed people read final" ON public.prayer_set_slots;
CREATE POLICY "prayer set slots: listed people read final"
  ON public.prayer_set_slots FOR SELECT TO authenticated
  USING ((SELECT public.prayer_set_my_person_id()) IS NOT NULL
         AND public.prayer_set_rotation_is_final(rotation_id));

-- Sub requests
DROP POLICY IF EXISTS "prayer set sub requests: managers all" ON public.prayer_set_sub_requests;
CREATE POLICY "prayer set sub requests: managers all"
  ON public.prayer_set_sub_requests FOR ALL TO authenticated
  USING ((SELECT public.can_manage_prayer_sets()))
  WITH CHECK ((SELECT public.can_manage_prayer_sets()));

DROP POLICY IF EXISTS "prayer set sub requests: listed people read" ON public.prayer_set_sub_requests;
CREATE POLICY "prayer set sub requests: listed people read"
  ON public.prayer_set_sub_requests FOR SELECT TO authenticated
  USING ((SELECT public.prayer_set_my_person_id()) IS NOT NULL
         AND (public.prayer_set_rotation_is_final(rotation_id)
              OR requested_by = (SELECT auth.uid())
              OR claimed_by_person_id = (SELECT public.prayer_set_my_person_id())));

DROP POLICY IF EXISTS "prayer set sub requests: open for own slot" ON public.prayer_set_sub_requests;
CREATE POLICY "prayer set sub requests: open for own slot"
  ON public.prayer_set_sub_requests FOR INSERT TO authenticated
  WITH CHECK (status = 'open'
              AND requested_by = (SELECT auth.uid())
              AND claimed_by_person_id IS NULL
              AND resolved_by IS NULL
              AND public.prayer_set_rotation_is_final(rotation_id)
              AND public.prayer_set_slot_person_id(slot_id) = (SELECT public.prayer_set_my_person_id()));

DROP POLICY IF EXISTS "prayer set sub requests: cancel own open" ON public.prayer_set_sub_requests;
CREATE POLICY "prayer set sub requests: cancel own open"
  ON public.prayer_set_sub_requests FOR UPDATE TO authenticated
  USING (status = 'open'
         AND requested_by = (SELECT auth.uid())
         AND (SELECT public.prayer_set_my_person_id()) IS NOT NULL)
  WITH CHECK (status IN ('open', 'cancelled')
              AND requested_by = (SELECT auth.uid())
              AND claimed_by_person_id IS NULL
              AND resolved_by IS NULL);

DROP POLICY IF EXISTS "prayer set sub requests: claim open" ON public.prayer_set_sub_requests;
CREATE POLICY "prayer set sub requests: claim open"
  ON public.prayer_set_sub_requests FOR UPDATE TO authenticated
  USING (status = 'open'
         AND requested_by IS DISTINCT FROM (SELECT auth.uid())
         AND (SELECT public.prayer_set_my_eligible_person_id()) IS NOT NULL
         AND public.prayer_set_rotation_is_final(rotation_id))
  WITH CHECK (status = 'claimed'
              AND claimed_by_person_id = (SELECT public.prayer_set_my_eligible_person_id())
              AND requested_by IS DISTINCT FROM (SELECT auth.uid())
              AND resolved_by IS NULL
              AND public.prayer_set_rotation_is_final(rotation_id));

REVOKE ALL ON TABLE public.prayer_set_slots FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.prayer_set_slots TO authenticated;
GRANT ALL ON TABLE public.prayer_set_slots TO service_role;

REVOKE ALL ON TABLE public.prayer_set_sub_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.prayer_set_sub_requests TO authenticated;
GRANT ALL ON TABLE public.prayer_set_sub_requests TO service_role;

COMMIT;

-- ============================================================
-- Validation (run after applying; read-only)
-- ------------------------------------------------------------
--   SELECT relname, relrowsecurity FROM pg_class
--    WHERE relname IN ('prayer_set_slots', 'prayer_set_sub_requests');          -- both true
--   SELECT tablename, policyname, cmd FROM pg_policies
--    WHERE tablename IN ('prayer_set_slots', 'prayer_set_sub_requests') ORDER BY 1, 2;  -- 2 + 5
--   SELECT indexdef FROM pg_indexes
--    WHERE indexname = 'prayer_set_sub_requests_one_open_per_slot_idx';         -- ... WHERE (status = 'open')
--   SELECT grantee, table_name, privilege_type FROM information_schema.role_table_grants
--    WHERE table_name LIKE 'prayer_set_%' AND grantee IN ('anon', 'PUBLIC');    -- 0 rows
-- ============================================================
