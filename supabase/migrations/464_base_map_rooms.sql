-- ============================================================
-- FFSA Hub — Migration 464: the base map (rooms register)
-- ============================================================
-- Gideon, 30 Nov 2026 (docs/operations-plan.md, "Buildings & spaces").
-- Every building, room and shared space on base, so a maintenance request
-- or a "needs fixing" note can belong to a room:
--
--   • the map (Operations → Buildings & spaces) shows each room with what
--     is still open there
--   • a room's page keeps everything ever logged for it, finished included
--   • the buildings report counts finished work by building and room
--
-- The rooms themselves are NOT in this file: they come in once, by hand,
-- from the FFSA Housing Mastersheet (the repo is public). Never key numbers
-- or who is in a room.
--
-- One list for the whole Hub: the Slack request form's location list
-- (463's ops_settings.maintenance_locations) moves onto ops_rooms later and
-- writes ops_items.room_id.
--
-- NOT APPLIED. Applying it anywhere is Jack's call (Vercel previews share
-- the production database); run it by hand in the SQL Editor after 463.
-- Numbered 464 (was 463 until #728's 462 became 463, Jack 1 Dec): main is
-- at 459 plus Fleet's 470; open PRs use 460, 461 and 463 (checked 1 Dec 2026).
--
-- Needs 438, 439 and 463 (the owner guard below is 463's plus room_id).
-- Safe to run twice: IF NOT EXISTS, OR REPLACE, DROP … IF EXISTS first.
--
-- ROLLBACK:
--   ALTER TABLE public.ops_items DROP COLUMN IF EXISTS room_id;
--   DROP TABLE IF EXISTS public.ops_rooms, public.ops_buildings;
--   (and re-run 463's ops_items_owner_guard)
-- ============================================================

-- ── 1. Buildings ────────────────────────────────────────────
-- A lettered accommodation block (A–I) or a named building (FFSA Building).
CREATE TABLE IF NOT EXISTS public.ops_buildings (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code        text NOT NULL,                 -- "A", "FFSA"
  name        text NOT NULL,                 -- "Building A"
  colour      text,                          -- what it's called on base: "Purple"
  colour_hex  text,
  kitchen     text,                          -- the kitchen its rooms eat at
  sort_order  integer NOT NULL DEFAULT 0,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ops_buildings_code_len CHECK (char_length(btrim(code)) BETWEEN 1 AND 20),
  CONSTRAINT ops_buildings_name_len CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  CONSTRAINT ops_buildings_hex CHECK (colour_hex IS NULL OR colour_hex ~ '^#[0-9A-Fa-f]{6}$')
);
CREATE UNIQUE INDEX IF NOT EXISTS ops_buildings_code ON public.ops_buildings (lower(code));

-- ── 2. Rooms and spaces ─────────────────────────────────────
-- A bedroom (A1), a kitchen, a classroom, a gate. building_id is null for
-- shared spaces that aren't in a lettered block (kitchens, gates, pool).
CREATE TABLE IF NOT EXISTS public.ops_rooms (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  building_id  uuid REFERENCES public.ops_buildings (id) ON DELETE SET NULL,
  code         text NOT NULL,                -- "A1", "OG Kitchen"
  kind         text NOT NULL DEFAULT 'room',
  use          text,                          -- who it's for, in groups
  who_for      text,                          -- "Staff: ladies" — never a name
  beds         smallint,
  kitchen      text,
  details      text,                          -- standing notes about the room
  aliases      text[] NOT NULL DEFAULT '{}',  -- other ways people write it, for matching
  sort_order   integer NOT NULL DEFAULT 0,
  is_active    boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ops_rooms_code_len CHECK (char_length(btrim(code)) BETWEEN 1 AND 60),
  CONSTRAINT ops_rooms_kind CHECK (kind IN (
    'room', 'kitchen', 'laundry', 'classroom', 'office', 'hall', 'storage', 'outside', 'other')),
  CONSTRAINT ops_rooms_use CHECK (use IS NULL OR use IN (
    'staff', 'training', 'sbs', 'outreach', 'guests', 'storage', 'closed', 'other')),
  CONSTRAINT ops_rooms_beds CHECK (beds IS NULL OR beds BETWEEN 0 AND 60),
  CONSTRAINT ops_rooms_who_len CHECK (who_for IS NULL OR char_length(who_for) <= 80),
  CONSTRAINT ops_rooms_details_len CHECK (details IS NULL OR char_length(details) <= 1000),
  CONSTRAINT ops_rooms_aliases CHECK (cardinality(aliases) <= 20)
);
CREATE UNIQUE INDEX IF NOT EXISTS ops_rooms_code ON public.ops_rooms (lower(code));
CREATE INDEX IF NOT EXISTS ops_rooms_building ON public.ops_rooms (building_id, sort_order);

-- ── 3. An item belongs to a room ────────────────────────────
-- location (text) stays: it's what the person wrote, and "Somewhere else"
-- has no room.
ALTER TABLE public.ops_items
  ADD COLUMN IF NOT EXISTS room_id uuid REFERENCES public.ops_rooms (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS ops_items_room ON public.ops_items (room_id, created_at DESC) WHERE room_id IS NOT NULL;

-- ── 4. Keep updated_at honest ───────────────────────────────
CREATE OR REPLACE FUNCTION public.ops_rooms_touch()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ops_buildings_touch ON public.ops_buildings;
CREATE TRIGGER ops_buildings_touch BEFORE UPDATE ON public.ops_buildings
  FOR EACH ROW EXECUTE FUNCTION public.ops_rooms_touch();
DROP TRIGGER IF EXISTS ops_rooms_touch ON public.ops_rooms;
CREATE TRIGGER ops_rooms_touch BEFORE UPDATE ON public.ops_rooms
  FOR EACH ROW EXECUTE FUNCTION public.ops_rooms_touch();
REVOKE ALL ON FUNCTION public.ops_rooms_touch() FROM PUBLIC, anon, authenticated;

-- ── 5. RLS ──────────────────────────────────────────────────
-- The operations team (is_ops_team(), 438) reads and keeps the register.
-- Slack (service role) reads it for the form. Nobody else sees it.
ALTER TABLE public.ops_buildings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ops_rooms     ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ops_buildings, public.ops_rooms FROM anon;

DROP POLICY IF EXISTS ops_buildings_select ON public.ops_buildings;
CREATE POLICY ops_buildings_select ON public.ops_buildings
  FOR SELECT TO authenticated USING (public.is_ops_team());
DROP POLICY IF EXISTS ops_buildings_insert ON public.ops_buildings;
CREATE POLICY ops_buildings_insert ON public.ops_buildings
  FOR INSERT TO authenticated WITH CHECK (public.is_ops_team());
DROP POLICY IF EXISTS ops_buildings_update ON public.ops_buildings;
CREATE POLICY ops_buildings_update ON public.ops_buildings
  FOR UPDATE TO authenticated USING (public.is_ops_team()) WITH CHECK (public.is_ops_team());
DROP POLICY IF EXISTS ops_buildings_delete ON public.ops_buildings;
CREATE POLICY ops_buildings_delete ON public.ops_buildings
  FOR DELETE TO authenticated USING (public.is_admin());

DROP POLICY IF EXISTS ops_rooms_select ON public.ops_rooms;
CREATE POLICY ops_rooms_select ON public.ops_rooms
  FOR SELECT TO authenticated USING (public.is_ops_team());
DROP POLICY IF EXISTS ops_rooms_insert ON public.ops_rooms;
CREATE POLICY ops_rooms_insert ON public.ops_rooms
  FOR INSERT TO authenticated WITH CHECK (public.is_ops_team());
DROP POLICY IF EXISTS ops_rooms_update ON public.ops_rooms;
CREATE POLICY ops_rooms_update ON public.ops_rooms
  FOR UPDATE TO authenticated USING (public.is_ops_team()) WITH CHECK (public.is_ops_team());
DROP POLICY IF EXISTS ops_rooms_delete ON public.ops_rooms;
CREATE POLICY ops_rooms_delete ON public.ops_rooms
  FOR DELETE TO authenticated USING (public.is_admin());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.ops_buildings, public.ops_rooms TO authenticated;

-- ── 6. Whoever an item is given to can't move it to another room ──
-- 463's guard, plus room_id.
CREATE OR REPLACE FUNCTION public.ops_items_owner_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR public.is_ops_team() THEN
    RETURN NEW;
  END IF;
  IF NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id
     OR NEW.due_on IS DISTINCT FROM OLD.due_on
     OR NEW.area IS DISTINCT FROM OLD.area
     OR NEW.title IS DISTINCT FROM OLD.title
     OR NEW.details IS DISTINCT FROM OLD.details
     OR NEW.location IS DISTINCT FROM OLD.location
     OR NEW.source IS DISTINCT FROM OLD.source
     OR NEW.requested_by_name IS DISTINCT FROM OLD.requested_by_name
     OR NEW.requested_by_slack_id IS DISTINCT FROM OLD.requested_by_slack_id
     OR NEW.requested_by_user_id IS DISTINCT FROM OLD.requested_by_user_id
     OR NEW.slack_channel IS DISTINCT FROM OLD.slack_channel
     OR NEW.slack_ts IS DISTINCT FROM OLD.slack_ts
     OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.urgency IS DISTINCT FROM OLD.urgency
     OR NEW.photo_count IS DISTINCT FROM OLD.photo_count
     OR NEW.out_of_hours IS DISTINCT FROM OLD.out_of_hours
     OR NEW.requester_dm_channel IS DISTINCT FROM OLD.requester_dm_channel
     OR NEW.requester_dm_ts IS DISTINCT FROM OLD.requester_dm_ts
     OR NEW.urgency_reason IS DISTINCT FROM OLD.urgency_reason
     OR NEW.urgency_source IS DISTINCT FROM OLD.urgency_source
     OR NEW.room_id IS DISTINCT FROM OLD.room_id THEN
    RAISE EXCEPTION 'Only the operations team can change this';
  END IF;
  RETURN NEW;
END;
$$;
-- Nobody calls the guard directly (as 463 and 451–459). OR REPLACE keeps
-- 463's grants; this says so in case 464 runs on its own.
REVOKE ALL ON FUNCTION public.ops_items_owner_guard() FROM PUBLIC, anon, authenticated;
