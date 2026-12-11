-- ============================================================
-- 516 — Prayer Set Scheduling: access and the eligible list
-- ============================================================
-- Jaden Scholtz's Prayer Set Scheduling, Stream 1 (schema). Part 1 of 3:
--   516  access (permission + helpers), positions, people (the eligible list)
--   517  rotations, rotation dates, availability, pending-availability gate
--   518  rotation grid (slots) and sub requests
-- Scope is ONLY Jaden's confirmed items: no rule-check, load-overview,
-- Monday-check or "My sets" tables.
--
-- This migration:
--   1. adds the permission prayer_set.schedule (module 'prayer-room', so it is
--      listed under Prayer Room in the permission manager, like 102);
--   2. grants it DIRECTLY to two people, Jaden Scholtz and Lizaan (not a role).
--      Same shape as 102's backfill: NOT EXISTS guard on an unscoped grant (the
--      unique key treats NULL scope columns as distinct, so ON CONFLICT cannot be
--      relied on), and the user ids are matched against public.users so a DB that
--      lacks either account (local, branch) simply grants nothing;
--   3. public.can_manage_prayer_sets(): signed in AND (prayer_set.schedule OR
--      public.is_prayer_room_staff()). is_prayer_room_staff() is the existing
--      prayer-room staff rule (is_admin() OR role prayer_room_admin OR
--      prayer_room.manage), reused unchanged, not copied;
--   4. public.prayer_set_my_person_id() / prayer_set_my_eligible_person_id():
--      the caller's own prayer_set_people id (NULL if none), for RLS in 517/518;
--   5. prayer_set_positions (the 8 lineup positions, each mapped to an existing
--      prayer_room_seat_types id; violin -> strings) and prayer_set_people (the
--      eligible list; people with or without a Hub account).
--
-- Nothing existing is altered: users, evaluations and prayer_room_* tables are
-- only referenced by foreign keys. Additive and safe to re-run.
--
-- Access model (same 514 pattern: revoke everything, grant back explicitly)
--   * anon / PUBLIC: no table privilege, no policy.
--   * authenticated:
--       prayer_set_positions  read by every signed-in user; written by managers.
--       prayer_set_people     managers read/write every row; a linked user
--                             (user_id = auth.uid()) reads ONLY their own row.
--                             So nobody but managers reads anyone else's
--                             carry_over_notes. (Per-row RLS, not a column REVOKE:
--                             managers use the same authenticated role, so a column
--                             revoke would hide the notes from managers too.)
--   * service_role: ALL (bypasses RLS).
--
-- Locks: new tables only, plus brief locks on users / prayer_room_seat_types for
-- the foreign keys. lock_timeout fails fast instead of queueing: just re-run.
--
-- Rollback: supabase/rollbacks/516_prayer_set_access_and_people.sql
--           (roll back 518 -> 517 -> 516)
-- Local check: supabase/tests/prayer_set_scheduling.sql
-- ============================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

-- ────────────────────────────────────────────────────────────
-- 1. The permission (idempotent)
-- ────────────────────────────────────────────────────────────
INSERT INTO public.permissions (module, key, display_name, sort_order)
VALUES ('prayer-room', 'prayer_set.schedule', 'Schedule Prayer Sets (rotations, availability, subs)', 30)
ON CONFLICT (key) DO NOTHING;

-- ────────────────────────────────────────────────────────────
-- 2. Direct grants to Jaden Scholtz and Lizaan (unscoped, granted_by NULL)
-- ────────────────────────────────────────────────────────────
INSERT INTO public.user_permissions (user_id, permission_id)
SELECT u.id, p.id
  FROM public.users u
  CROSS JOIN public.permissions p
 WHERE p.key = 'prayer_set.schedule'
   AND u.id IN (
     '3faec837-0db3-4809-9872-b865195ae24e'::uuid,  -- Jaden Scholtz
     '8dca6ce2-3007-4d69-9162-e4bbf67436d6'::uuid   -- Lizaan
   )
   AND NOT EXISTS (
     SELECT 1 FROM public.user_permissions up
      WHERE up.user_id = u.id
        AND up.permission_id = p.id
        AND up.scope_type IS NULL
        AND up.scope_id IS NULL
   );

-- ────────────────────────────────────────────────────────────
-- 3. Manager helper
-- ────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.can_manage_prayer_sets()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL
     AND (public.has_permission('prayer_set.schedule')
          OR public.is_prayer_room_staff());
$$;
COMMENT ON FUNCTION public.can_manage_prayer_sets() IS
  'Prayer set scheduling managers: prayer_set.schedule (direct or via a role) or existing prayer-room staff (is_prayer_room_staff(): admin, prayer_room_admin role or prayer_room.manage). False when signed out.';
REVOKE ALL ON FUNCTION public.can_manage_prayer_sets() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.can_manage_prayer_sets() TO authenticated, service_role;

-- ────────────────────────────────────────────────────────────
-- 4. Positions (reference data: the prayer-set lineup)
-- ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.prayer_set_positions (
  id            text    PRIMARY KEY,
  label         text    NOT NULL,
  -- Every position maps to an existing seat (verified on prod 11 Dec 2026), so
  -- NOT NULL. RESTRICT: a seat type in use here cannot be deleted from under it.
  seat_type_id  text    NOT NULL REFERENCES public.prayer_room_seat_types (id) ON DELETE RESTRICT,
  is_optional   boolean NOT NULL DEFAULT false,
  sort_order    integer NOT NULL DEFAULT 0
);

COMMENT ON TABLE public.prayer_set_positions IS
  'Prayer-set lineup positions Jaden schedules (worship lead, vocals, ...). Each maps to a prayer_room_seat_types seat. Read by every signed-in user; written by can_manage_prayer_sets().';
COMMENT ON COLUMN public.prayer_set_positions.is_optional IS
  'An optional position (bass guitar, violin) may be left empty in a set without it counting as a gap.';

ALTER TABLE public.prayer_set_positions DROP CONSTRAINT IF EXISTS prayer_set_positions_id_check;
ALTER TABLE public.prayer_set_positions ADD CONSTRAINT prayer_set_positions_id_check
  CHECK (id ~ '^[a-z][a-z0-9_]{0,39}$');
ALTER TABLE public.prayer_set_positions DROP CONSTRAINT IF EXISTS prayer_set_positions_label_check;
ALTER TABLE public.prayer_set_positions ADD CONSTRAINT prayer_set_positions_label_check
  CHECK (label = btrim(label) AND char_length(label) BETWEEN 1 AND 60);

CREATE INDEX IF NOT EXISTS prayer_set_positions_seat_type_id_idx
  ON public.prayer_set_positions (seat_type_id);

-- Seed. DO NOTHING so a re-run never overwrites a manager's later edits.
INSERT INTO public.prayer_set_positions (id, label, seat_type_id, is_optional, sort_order) VALUES
  ('worship_leader', 'Worship Leader',  'worship_leader', false, 10),
  ('vocals',         'Vocals',          'vocals',         false, 20),
  ('acoustic',       'Acoustic Guitar', 'acoustic',       false, 30),
  ('keys',           'Keys',            'keys',           false, 40),
  ('bass_guitar',    'Bass Guitar',     'bass_guitar',    true,  50),
  ('cajon',          'Cajon',           'cajon',          false, 60),
  ('md',             'MD',              'md',             false, 70),
  ('violin',         'Violin',          'strings',        true,  80)
ON CONFLICT (id) DO NOTHING;

-- ────────────────────────────────────────────────────────────
-- 5. People (the eligible list; with or without a Hub account)
-- ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.prayer_set_people (
  id                 uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            uuid        REFERENCES public.users (id) ON DELETE SET NULL,
  display_name       text        NOT NULL,
  email              text,
  pco_person_id      text,
  in_pco             boolean     NOT NULL DEFAULT false,
  eligible           boolean     NOT NULL DEFAULT true,
  evaluation_level   text,
  cleared_positions  text[]      NOT NULL DEFAULT '{}'::text[],
  current_team       text,
  carry_over_notes   text,
  added_by           uuid        REFERENCES public.users (id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  -- One list row per Hub account. NULLs are distinct, so any number of people
  -- without an account can be on the list.
  CONSTRAINT prayer_set_people_user_id_key UNIQUE (user_id)
);

COMMENT ON TABLE public.prayer_set_people IS
  'Prayer-set eligible list. A person may have a Hub account (user_id) or not (user_id NULL). Managers (can_manage_prayer_sets()) read/write all rows; a linked user reads only their own row. Personal information (name, email): POPIA.';
COMMENT ON COLUMN public.prayer_set_people.evaluation_level IS
  'Highest evaluation passed: devo, prayer_set, ministry_night or event (NULL = not evaluated). Recorded by the scheduler; prayer_room evaluations are not changed.';
COMMENT ON COLUMN public.prayer_set_people.cleared_positions IS
  'prayer_set_positions ids this person may be scheduled on. Not a foreign key (arrays cannot be); the app validates against prayer_set_positions.';
COMMENT ON COLUMN public.prayer_set_people.carry_over_notes IS
  'Manager notes carried from one rotation to the next. Visible to managers and to the person themselves only (row-level RLS).';
COMMENT ON COLUMN public.prayer_set_people.pco_person_id IS
  'Planning Center person id (text, as in 426/472). Unique when set.';

ALTER TABLE public.prayer_set_people DROP CONSTRAINT IF EXISTS prayer_set_people_display_name_check;
ALTER TABLE public.prayer_set_people ADD CONSTRAINT prayer_set_people_display_name_check
  CHECK (display_name = btrim(display_name) AND char_length(display_name) BETWEEN 1 AND 120);
ALTER TABLE public.prayer_set_people DROP CONSTRAINT IF EXISTS prayer_set_people_email_check;
ALTER TABLE public.prayer_set_people ADD CONSTRAINT prayer_set_people_email_check
  CHECK (email IS NULL
         OR (email = lower(btrim(email))
             AND char_length(email) BETWEEN 3 AND 254
             AND position('@' IN email) > 1
             AND email !~ '[[:space:][:cntrl:]]'));
ALTER TABLE public.prayer_set_people DROP CONSTRAINT IF EXISTS prayer_set_people_pco_person_id_check;
ALTER TABLE public.prayer_set_people ADD CONSTRAINT prayer_set_people_pco_person_id_check
  CHECK (pco_person_id IS NULL OR char_length(pco_person_id) BETWEEN 1 AND 64);
ALTER TABLE public.prayer_set_people DROP CONSTRAINT IF EXISTS prayer_set_people_evaluation_level_check;
ALTER TABLE public.prayer_set_people ADD CONSTRAINT prayer_set_people_evaluation_level_check
  CHECK (evaluation_level IS NULL OR evaluation_level IN ('devo', 'prayer_set', 'ministry_night', 'event'));
ALTER TABLE public.prayer_set_people DROP CONSTRAINT IF EXISTS prayer_set_people_cleared_positions_check;
ALTER TABLE public.prayer_set_people ADD CONSTRAINT prayer_set_people_cleared_positions_check
  CHECK (array_position(cleared_positions, NULL) IS NULL);

CREATE UNIQUE INDEX IF NOT EXISTS prayer_set_people_pco_person_id_key
  ON public.prayer_set_people (pco_person_id) WHERE pco_person_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS prayer_set_people_added_by_idx
  ON public.prayer_set_people (added_by);
CREATE INDEX IF NOT EXISTS prayer_set_people_display_name_idx
  ON public.prayer_set_people (lower(display_name));

DROP TRIGGER IF EXISTS set_updated_at ON public.prayer_set_people;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.prayer_set_people
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ────────────────────────────────────────────────────────────
-- 6. "Who am I on the list" helpers (for RLS in 517/518). SECURITY DEFINER so
--    policies on other tables do not re-enter prayer_set_people's RLS.
-- ────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.prayer_set_my_person_id()
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p.id FROM public.prayer_set_people p
   WHERE p.user_id = auth.uid();
$$;
COMMENT ON FUNCTION public.prayer_set_my_person_id() IS
  'The caller''s own prayer_set_people id, or NULL (not on the list, or signed out). For RLS.';
REVOKE ALL ON FUNCTION public.prayer_set_my_person_id() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.prayer_set_my_person_id() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.prayer_set_my_eligible_person_id()
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p.id FROM public.prayer_set_people p
   WHERE p.user_id = auth.uid() AND p.eligible;
$$;
COMMENT ON FUNCTION public.prayer_set_my_eligible_person_id() IS
  'As prayer_set_my_person_id(), but NULL unless the caller''s list row is eligible. For RLS.';
REVOKE ALL ON FUNCTION public.prayer_set_my_eligible_person_id() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.prayer_set_my_eligible_person_id() TO authenticated, service_role;

-- ────────────────────────────────────────────────────────────
-- 7. RLS and grants
-- ────────────────────────────────────────────────────────────
ALTER TABLE public.prayer_set_positions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.prayer_set_people ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "prayer set positions: signed-in read" ON public.prayer_set_positions;
CREATE POLICY "prayer set positions: signed-in read"
  ON public.prayer_set_positions FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "prayer set positions: managers write" ON public.prayer_set_positions;
CREATE POLICY "prayer set positions: managers write"
  ON public.prayer_set_positions FOR ALL TO authenticated
  USING ((SELECT public.can_manage_prayer_sets()))
  WITH CHECK ((SELECT public.can_manage_prayer_sets()));

DROP POLICY IF EXISTS "prayer set people: managers all" ON public.prayer_set_people;
CREATE POLICY "prayer set people: managers all"
  ON public.prayer_set_people FOR ALL TO authenticated
  USING ((SELECT public.can_manage_prayer_sets()))
  WITH CHECK ((SELECT public.can_manage_prayer_sets()));

DROP POLICY IF EXISTS "prayer set people: read own row" ON public.prayer_set_people;
CREATE POLICY "prayer set people: read own row"
  ON public.prayer_set_people FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

REVOKE ALL ON TABLE public.prayer_set_positions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.prayer_set_positions TO authenticated;
GRANT ALL ON TABLE public.prayer_set_positions TO service_role;

REVOKE ALL ON TABLE public.prayer_set_people FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.prayer_set_people TO authenticated;
GRANT ALL ON TABLE public.prayer_set_people TO service_role;

COMMIT;

-- ============================================================
-- Validation (run after applying; read-only)
-- ------------------------------------------------------------
--   SELECT key, module FROM public.permissions WHERE key = 'prayer_set.schedule';          -- 1 row
--   SELECT up.user_id FROM public.user_permissions up JOIN public.permissions p ON p.id = up.permission_id
--    WHERE p.key = 'prayer_set.schedule';                                                  -- Jaden + Lizaan
--   SELECT id, seat_type_id, is_optional FROM public.prayer_set_positions ORDER BY sort_order;  -- 8 rows
--   SELECT relname, relrowsecurity FROM pg_class
--    WHERE oid IN ('public.prayer_set_positions'::regclass, 'public.prayer_set_people'::regclass);  -- both true
--   SELECT grantee, table_name, privilege_type FROM information_schema.role_table_grants
--    WHERE table_name LIKE 'prayer_set_p%' AND grantee IN ('anon', 'PUBLIC');             -- 0 rows
-- ============================================================
