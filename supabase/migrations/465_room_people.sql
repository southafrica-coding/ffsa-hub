-- ============================================================
-- FFSA Hub — Migration 465: who lives in a room, and room messages
-- ============================================================
-- Gideon, 1 Dec 2026 (docs/operations-plan.md, "Buildings & spaces").
--
--   • A room's page lists who lives there (and a kitchen's kitchen
--     parents), linked to their Hub account where there is one.
--   • The Housing Mastersheet stays in use for now: an upload updates the
--     Hub, and where the two disagree the Mastersheet wins. Later the Hub
--     becomes the only list.
--   • The operations team, and Hospitality (a new role for people outside
--     the Operations team), see it and message everyone in a room on Slack,
--     each person on their own. Nothing is sent without a tap. People who
--     can't be reached are listed, and their visiting team's host and the
--     Hospitality person in charge are told.
--   • In charge: a shared space can have its own person; one Hospitality
--     person oversees all the base buildings (ops_settings). One person per
--     block may come later.
--
-- This is personal information (who lives where). It lives only in these
-- tables, behind RLS; never in the repo, seeds, logs or URLs.
--
-- NOT APPLIED. Applying it anywhere is Jack's call; run it by hand in the
-- SQL Editor after 464. Numbered 465: main is at 459 plus Fleet's 470;
-- 460, 461 and 463 are open PRs, 464 is the base map (checked 1 Dec 2026).
--
-- ROLLBACK:
--   DROP TABLE IF EXISTS public.ops_room_message_recipients, public.ops_room_messages, public.ops_room_people;
--   ALTER TABLE public.ops_rooms DROP COLUMN IF EXISTS in_charge_user_id;
--   ALTER TABLE public.ops_settings DROP COLUMN IF EXISTS hospitality_lead_user_id;
--   DROP FUNCTION IF EXISTS public.is_ops_hospitality();
--   DELETE FROM public.permissions WHERE key = 'operations.hospitality';
--   (and put 464's ops_rooms / ops_buildings select policies back)
-- ============================================================

-- ── 1. Hospitality ──────────────────────────────────────────
-- Given on the Hub profile (Users & Roles), for everything: a grant scoped
-- to one program doesn't count (has_unscoped_permission, 438).
INSERT INTO public.permissions (module, key, display_name, sort_order) VALUES
  ('operations', 'operations.hospitality', 'Hospitality: see who lives in each base room and message a room', 30)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.is_ops_hospitality()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.is_ops_team() OR public.has_unscoped_permission('operations.hospitality');
$$;
REVOKE ALL ON FUNCTION public.is_ops_hospitality() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_ops_hospitality() TO authenticated;

-- Hospitality reads the base map too (464 gave it to the team only).
DROP POLICY IF EXISTS ops_buildings_select ON public.ops_buildings;
CREATE POLICY ops_buildings_select ON public.ops_buildings
  FOR SELECT TO authenticated USING (public.is_ops_hospitality());
DROP POLICY IF EXISTS ops_rooms_select ON public.ops_rooms;
CREATE POLICY ops_rooms_select ON public.ops_rooms
  FOR SELECT TO authenticated USING (public.is_ops_hospitality());

-- ── 2. Who is in charge ─────────────────────────────────────
ALTER TABLE public.ops_rooms
  ADD COLUMN IF NOT EXISTS in_charge_user_id uuid REFERENCES public.users (id) ON DELETE SET NULL;
ALTER TABLE public.ops_settings
  ADD COLUMN IF NOT EXISTS hospitality_lead_user_id uuid REFERENCES public.users (id) ON DELETE SET NULL;

-- ── 3. Who lives in a room ──────────────────────────────────
-- role: resident (sleeps there) or kitchen_parent (on a kitchen space).
-- name is always set, so someone with no Hub account can be listed.
-- source: mastersheet (came from the upload; the next upload replaces it)
-- or hub (added on the room's page).
CREATE TABLE IF NOT EXISTS public.ops_room_people (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id           uuid NOT NULL REFERENCES public.ops_rooms (id) ON DELETE CASCADE,
  role              text NOT NULL DEFAULT 'resident',
  user_id           uuid REFERENCES public.users (id) ON DELETE SET NULL,
  name              text NOT NULL,
  visiting_team_id  uuid REFERENCES public.visiting_teams (id) ON DELETE SET NULL,
  from_on           date,
  to_on             date,
  source            text NOT NULL DEFAULT 'hub',
  created_by        uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ops_room_people_role CHECK (role IN ('resident', 'kitchen_parent')),
  CONSTRAINT ops_room_people_source CHECK (source IN ('hub', 'mastersheet')),
  CONSTRAINT ops_room_people_name_len CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  CONSTRAINT ops_room_people_dates CHECK (to_on IS NULL OR from_on IS NULL OR to_on >= from_on)
);
CREATE INDEX IF NOT EXISTS ops_room_people_room ON public.ops_room_people (room_id, role);
CREATE INDEX IF NOT EXISTS ops_room_people_user ON public.ops_room_people (user_id) WHERE user_id IS NOT NULL;

DROP TRIGGER IF EXISTS ops_room_people_touch ON public.ops_room_people;
CREATE TRIGGER ops_room_people_touch BEFORE UPDATE ON public.ops_room_people
  FOR EACH ROW EXECUTE FUNCTION public.ops_rooms_touch();

-- ── 4. Room messages (the record) ───────────────────────────
-- What was sent, by whom, and to whom; who couldn't be reached and who
-- was told instead. Written by the send route; never edited.
CREATE TABLE IF NOT EXISTS public.ops_room_messages (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id       uuid NOT NULL REFERENCES public.ops_rooms (id) ON DELETE CASCADE,
  sent_by       uuid REFERENCES public.users (id) ON DELETE SET NULL,
  sent_by_name  text,
  body          text NOT NULL,
  sent_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ops_room_messages_body_len CHECK (char_length(btrim(body)) BETWEEN 1 AND 3000)
);
CREATE INDEX IF NOT EXISTS ops_room_messages_room ON public.ops_room_messages (room_id, sent_at DESC);

CREATE TABLE IF NOT EXISTS public.ops_room_message_recipients (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id  uuid NOT NULL REFERENCES public.ops_room_messages (id) ON DELETE CASCADE,
  user_id     uuid REFERENCES public.users (id) ON DELETE SET NULL,
  name        text NOT NULL,
  why         text NOT NULL,   -- resident, kitchen_parent, kitchen_user, host, in_charge
  delivered   boolean NOT NULL,
  CONSTRAINT ops_room_message_recipients_why CHECK (why IN ('resident', 'kitchen_parent', 'kitchen_user', 'host', 'in_charge'))
);
CREATE INDEX IF NOT EXISTS ops_room_message_recipients_message ON public.ops_room_message_recipients (message_id);

-- ── 5. RLS: the operations team and Hospitality only ────────
ALTER TABLE public.ops_room_people              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ops_room_messages            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ops_room_message_recipients  ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ops_room_people, public.ops_room_messages, public.ops_room_message_recipients FROM anon;

DROP POLICY IF EXISTS ops_room_people_select ON public.ops_room_people;
CREATE POLICY ops_room_people_select ON public.ops_room_people
  FOR SELECT TO authenticated USING (public.is_ops_hospitality());
DROP POLICY IF EXISTS ops_room_people_insert ON public.ops_room_people;
CREATE POLICY ops_room_people_insert ON public.ops_room_people
  FOR INSERT TO authenticated WITH CHECK (public.is_ops_hospitality());
DROP POLICY IF EXISTS ops_room_people_update ON public.ops_room_people;
CREATE POLICY ops_room_people_update ON public.ops_room_people
  FOR UPDATE TO authenticated USING (public.is_ops_hospitality()) WITH CHECK (public.is_ops_hospitality());
DROP POLICY IF EXISTS ops_room_people_delete ON public.ops_room_people;
CREATE POLICY ops_room_people_delete ON public.ops_room_people
  FOR DELETE TO authenticated USING (public.is_ops_hospitality());

DROP POLICY IF EXISTS ops_room_messages_select ON public.ops_room_messages;
CREATE POLICY ops_room_messages_select ON public.ops_room_messages
  FOR SELECT TO authenticated USING (public.is_ops_hospitality());
DROP POLICY IF EXISTS ops_room_messages_insert ON public.ops_room_messages;
CREATE POLICY ops_room_messages_insert ON public.ops_room_messages
  FOR INSERT TO authenticated WITH CHECK (public.is_ops_hospitality() AND sent_by = auth.uid());

DROP POLICY IF EXISTS ops_room_message_recipients_select ON public.ops_room_message_recipients;
CREATE POLICY ops_room_message_recipients_select ON public.ops_room_message_recipients
  FOR SELECT TO authenticated USING (public.is_ops_hospitality());
DROP POLICY IF EXISTS ops_room_message_recipients_insert ON public.ops_room_message_recipients;
CREATE POLICY ops_room_message_recipients_insert ON public.ops_room_message_recipients
  FOR INSERT TO authenticated WITH CHECK (
    public.is_ops_hospitality()
    AND EXISTS (SELECT 1 FROM public.ops_room_messages m WHERE m.id = message_id AND m.sent_by = auth.uid()));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.ops_room_people TO authenticated;
GRANT SELECT, INSERT ON public.ops_room_messages, public.ops_room_message_recipients TO authenticated;
