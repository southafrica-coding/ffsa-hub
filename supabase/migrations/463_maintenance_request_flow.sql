-- ============================================================
-- FFSA Hub — Migration 463: the maintenance request flow, v2
-- ============================================================
-- Gideon, 30 Nov 2026 (docs/operations-plan.md, "Request flow v2").
--
--   • Rules only when needed: the rules screen shows when the person hasn't
--     used the request flow for maintenance_rules_days (10) or the rules
--     have changed since they last agreed. ops_maintenance_people keeps, per
--     Slack user, when they last used it and when they last agreed.
--   • A location list (simple, editable in Slack settings) for the form and
--     for the same-location duplicate check. Swapped for the rooms register
--     later.
--   • The requester's confirmation message keeps showing the current status:
--     its Slack channel and ts are kept on the item.
--   • A monthly post of the rules (1st Monday, 12:00), logged like the other
--     messages.
--   • Four statuses (Submitted, Noted, In progress, Finished) use the
--     existing values new / seen / in_progress / done: no status change here.
--   • Urgency (Gideon, 1 Dec): the Hub rates every request (fixed rules, then
--     Claude, then This week) and people no longer choose. Four levels:
--     urgent / asap / this_week / when_you_can. The reason and who decided
--     (rule, ai, default, lead) are kept; the Maintenance lead's changes are
--     logged as 'urgency' updates.
--
-- Renumbered 462 → 463 (Jack, 1 Dec: 462 is taken). Trigger functions are
-- revoked from PUBLIC, anon and authenticated, as in 451–459.
-- Needs 438 and 442. Nothing is granted to signed-in users: only the
-- service role (Slack interactions, crons) reads or writes
-- ops_maintenance_people.
--
-- ROLLBACK:
--   DROP TABLE IF EXISTS public.ops_maintenance_people;
--   DROP TRIGGER IF EXISTS ops_settings_rules_changed ON public.ops_settings;
--   DROP FUNCTION IF EXISTS public.ops_settings_rules_changed();
--   (re-run 442's ops_items_owner_guard, then)
--   ALTER TABLE public.ops_items DROP COLUMN IF EXISTS requester_dm_channel,
--     DROP COLUMN IF EXISTS requester_dm_ts, DROP COLUMN IF EXISTS urgency_reason,
--     DROP COLUMN IF EXISTS urgency_source;
--   (and put back 442's ops_items_urgency check and 438's ops_item_updates_kind check)
--   ALTER TABLE public.ops_settings DROP COLUMN IF EXISTS maintenance_locations,
--     DROP COLUMN IF EXISTS maintenance_rules_days, DROP COLUMN IF EXISTS maintenance_rules_changed_at,
--     DROP COLUMN IF EXISTS maintenance_rules_post;
--   (and put the ops_digest_log kind check back without 'rules_post')
-- ============================================================

-- ── 1. Settings ─────────────────────────────────────────────
-- maintenance_locations: [{"group": "Kitchens", "name": "OG Kitchen"}, …]
ALTER TABLE public.ops_settings
  ADD COLUMN IF NOT EXISTS maintenance_locations       jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS maintenance_rules_days      smallint NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS maintenance_rules_changed_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS maintenance_rules_post      boolean NOT NULL DEFAULT true;

DO $$ BEGIN
  ALTER TABLE public.ops_settings ADD CONSTRAINT ops_settings_locations_array
    CHECK (jsonb_typeof(maintenance_locations) = 'array' AND jsonb_array_length(maintenance_locations) <= 400);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE public.ops_settings ADD CONSTRAINT ops_settings_rules_days
    CHECK (maintenance_rules_days BETWEEN 0 AND 365);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Changing the rules shows them again to everyone, once.
CREATE OR REPLACE FUNCTION public.ops_settings_rules_changed()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.maintenance_rules IS DISTINCT FROM OLD.maintenance_rules THEN
    NEW.maintenance_rules_changed_at := now();
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.ops_settings_rules_changed() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS ops_settings_rules_changed ON public.ops_settings;
CREATE TRIGGER ops_settings_rules_changed BEFORE UPDATE ON public.ops_settings
  FOR EACH ROW EXECUTE FUNCTION public.ops_settings_rules_changed();

-- A starting list from the locations people wrote in the last three months
-- of requests. Edit it in Operations → Slack settings. Only fills an empty list.
UPDATE public.ops_settings
   SET maintenance_locations = '[
     {"group": "Block A", "name": "A block (whole block)"}, {"group": "Block A", "name": "A6"}, {"group": "Block A", "name": "A7"},
     {"group": "Block B", "name": "B block (whole block)"}, {"group": "Block B", "name": "B6"}, {"group": "Block B", "name": "B7"}, {"group": "Block B", "name": "B8"}, {"group": "Block B", "name": "B10"},
     {"group": "Block C", "name": "C block (whole block)"}, {"group": "Block C", "name": "C1"}, {"group": "Block C", "name": "C4"},
     {"group": "Block D", "name": "D block (whole block)"}, {"group": "Block D", "name": "D2"}, {"group": "Block D", "name": "D3"}, {"group": "Block D", "name": "D8"},
     {"group": "Block E", "name": "E block (whole block)"}, {"group": "Block E", "name": "E1"}, {"group": "Block E", "name": "E4"}, {"group": "Block E", "name": "E6"},
     {"group": "Block F", "name": "F block (whole block)"}, {"group": "Block F", "name": "F1"}, {"group": "Block F", "name": "F4"}, {"group": "Block F", "name": "F6"},
     {"group": "Block G", "name": "G block (whole block)"}, {"group": "Block G", "name": "G3"}, {"group": "Block G", "name": "G4"}, {"group": "Block G", "name": "G5"},
     {"group": "Block H", "name": "H block (whole block)"}, {"group": "Block H", "name": "H1"}, {"group": "Block H", "name": "H4"}, {"group": "Block H", "name": "H6"}, {"group": "Block H", "name": "H7"},
     {"group": "Block I", "name": "I block (whole block)"}, {"group": "Block I", "name": "I2"}, {"group": "Block I", "name": "I3"},
     {"group": "Kitchens & laundry", "name": "OG Kitchen"}, {"group": "Kitchens & laundry", "name": "LB Kitchen"}, {"group": "Kitchens & laundry", "name": "Container Kitchen"},
     {"group": "Kitchens & laundry", "name": "OG Laundry Room"}, {"group": "Kitchens & laundry", "name": "LB Laundry Room"},
     {"group": "Classrooms & buildings", "name": "Auditorium"}, {"group": "Classrooms & buildings", "name": "Upstairs Prayer Room / L-Track Classroom"},
     {"group": "Classrooms & buildings", "name": "Container Classroom"}, {"group": "Classrooms & buildings", "name": "Pool Classroom"},
     {"group": "Classrooms & buildings", "name": "SBS Classroom"}, {"group": "Classrooms & buildings", "name": "Music Room"},
     {"group": "Classrooms & buildings", "name": "FFSA Building (offices)"}, {"group": "Classrooms & buildings", "name": "Toro Nations"},
     {"group": "Outside", "name": "Pedestrian gate"}, {"group": "Outside", "name": "Main car gate (Lemon Blossom)"},
     {"group": "Outside", "name": "OG Kitchen gate / keypad"}, {"group": "Outside", "name": "Pool"}
   ]'::jsonb
 WHERE id AND maintenance_locations = '[]'::jsonb;

-- ── 2. Who has used the request flow, and when ──────────────
CREATE TABLE IF NOT EXISTS public.ops_maintenance_people (
  slack_user_id    text PRIMARY KEY,
  last_used_at     timestamptz,   -- agreed to the rules or sent a request
  rules_agreed_at  timestamptz,
  updated_at       timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.ops_maintenance_people ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ops_maintenance_people FROM anon, authenticated;
-- No policies: only the service role uses it.

-- ── 3. The requester's confirmation message, and urgency ────
ALTER TABLE public.ops_items
  ADD COLUMN IF NOT EXISTS requester_dm_channel text,
  ADD COLUMN IF NOT EXISTS requester_dm_ts      text,
  ADD COLUMN IF NOT EXISTS urgency_reason       text,
  ADD COLUMN IF NOT EXISTS urgency_source       text;

ALTER TABLE public.ops_items DROP CONSTRAINT IF EXISTS ops_items_urgency;
ALTER TABLE public.ops_items ADD CONSTRAINT ops_items_urgency
  CHECK (urgency IS NULL OR urgency IN ('urgent', 'asap', 'this_week', 'when_you_can'));

DO $$ BEGIN
  ALTER TABLE public.ops_items ADD CONSTRAINT ops_items_urgency_source
    CHECK (urgency_source IS NULL OR urgency_source IN ('rule', 'ai', 'default', 'lead'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE public.ops_items ADD CONSTRAINT ops_items_urgency_reason_len
    CHECK (urgency_reason IS NULL OR char_length(urgency_reason) <= 200);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- The lead's urgency changes go in the item's log.
ALTER TABLE public.ops_item_updates DROP CONSTRAINT IF EXISTS ops_item_updates_kind;
ALTER TABLE public.ops_item_updates ADD CONSTRAINT ops_item_updates_kind
  CHECK (kind IN ('created', 'status', 'note', 'assign', 'due', 'urgency'));

-- Whoever a request is given to can't move its confirmation message either
-- (442's guard, plus the two new columns).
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
     OR NEW.urgency_source IS DISTINCT FROM OLD.urgency_source THEN
    RAISE EXCEPTION 'Only the operations team can change this';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.ops_items_owner_guard() FROM PUBLIC, anon, authenticated;

-- ── 4. The monthly rules post is logged like the others ────
ALTER TABLE public.ops_digest_log DROP CONSTRAINT IF EXISTS ops_digest_log_kind_check;
ALTER TABLE public.ops_digest_log ADD CONSTRAINT ops_digest_log_kind_check
  CHECK (kind IN ('morning', 'weekly', 'recap', 'followup', 'rules_post'));
