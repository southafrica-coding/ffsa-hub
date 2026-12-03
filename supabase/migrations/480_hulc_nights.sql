-- ============================================================
-- FFSA Hub — Migration 480: HULC nights, counters, gaps, QR links
-- ============================================================
-- HULC phase 1, Data lane, part 2 of 5 (479–483). Plan §3.4
-- "Nights" and Phase 1 D3. Needs 479.
--
--   hulc_night_types    Admin-editable list. Seeded here with
--                       jesus_night, living_room_night, other.
--   hulc_nights         One row per night at a campus. Status
--                       scheduled / open / ended / closed. Optional
--                       event_id for ticketed national Events.
--   hulc_night_hosts    Who hosts a night (user ids).
--   hulc_night_counts   Live counters: in_room, gave_life,
--                       recommitted, healed, need_prayer. One row
--                       per (night, kind); the value is absolute so
--                       offline retries are idempotent.
--   hulc_night_gaps     Explanations for "counted but not added"
--                       (close-night check, mockup 03).
--   hulc_connect_links  QR tokens (the token IS the credential, as
--                       event_scan_links 214). Service role only:
--                       no authenticated grant, no policy.
--
-- Rhythms, tours, attendance and guide pages are Phase 2.
--
-- Access model
--   * anon / PUBLIC: nothing.
--   * authenticated: SELECT on types, nights, hosts, counts, gaps:
--       (SELECT public.is_active_hub_user())
--       AND ((SELECT public.is_admin()) OR public.hulc_can_see_night(night))
--     hulc_can_see_night: national admin, captain or core team whose
--     area covers the night's campus, or a host of that night who
--     still holds a live role covering the campus.
--   * Counter and gap writes go through RPCs in 482
--     (hulc_set_count, hulc_explain_gap, hulc_close_night).
--     Nights and hosts are written by the service role (Backend).
--
-- NOT APPLIED. Applying anywhere is Jack's call.
-- Rollback: supabase/rollbacks/480_hulc_nights.sql
-- ============================================================

BEGIN;

-- ── hulc_night_types ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.hulc_night_types (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug              text NOT NULL UNIQUE
                    CONSTRAINT hulc_night_types_slug_format
                    CHECK (slug ~ '^[a-z0-9]+(_[a-z0-9]+)*$' AND char_length(slug) <= 60),
  name              text NOT NULL
                    CONSTRAINT hulc_night_types_name_len
                    CHECK (
                      name = btrim(name, U&' \0009\000A\000D\00A0\200B\200C\200D\2060\FEFF')
                      AND char_length(name) BETWEEN 1 AND 80
                      AND translate(name, U&' \0009\000A\000D\00A0\200B\200C\200D\2060\FEFF', '') <> ''
                    ),
  counts_responses  boolean NOT NULL DEFAULT true,
  sort_order        integer NOT NULL DEFAULT 0,
  is_active         boolean NOT NULL DEFAULT true,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS hulc_night_types_updated_at ON public.hulc_night_types;
CREATE TRIGGER hulc_night_types_updated_at
  BEFORE UPDATE ON public.hulc_night_types
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

INSERT INTO public.hulc_night_types (slug, name, counts_responses, sort_order) VALUES
  ('jesus_night',       'Jesus Night',       true, 10),
  ('living_room_night', 'Living room night', true, 20),
  ('other',             'Other night',       true, 90)
ON CONFLICT (slug) DO NOTHING;

-- ── hulc_nights ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.hulc_nights (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campus_id      uuid NOT NULL REFERENCES public.hulc_campuses (id) ON DELETE RESTRICT,
  night_type_id  uuid NOT NULL REFERENCES public.hulc_night_types (id) ON DELETE RESTRICT,
  title          text CONSTRAINT hulc_nights_title_len CHECK (title IS NULL OR char_length(title) BETWEEN 1 AND 120),
  location       text CONSTRAINT hulc_nights_location_len CHECK (location IS NULL OR char_length(location) BETWEEN 1 AND 120),
  starts_at      timestamptz NOT NULL DEFAULT now(),
  status         text NOT NULL DEFAULT 'open'
                 CONSTRAINT hulc_nights_status
                 CHECK (status IN ('scheduled', 'open', 'ended', 'closed')),
  ended_at       timestamptz,
  closed_at      timestamptz,
  closed_by      uuid REFERENCES public.users (id) ON DELETE SET NULL,
  event_id       uuid REFERENCES public.events (id) ON DELETE SET NULL,
  created_by     uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hulc_nights_closed_shape CHECK ((status = 'closed') = (closed_at IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS hulc_nights_campus_starts_idx ON public.hulc_nights (campus_id, starts_at DESC);
CREATE INDEX IF NOT EXISTS hulc_nights_night_type_id_idx ON public.hulc_nights (night_type_id);
CREATE INDEX IF NOT EXISTS hulc_nights_event_id_idx      ON public.hulc_nights (event_id)   WHERE event_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS hulc_nights_closed_by_idx     ON public.hulc_nights (closed_by)  WHERE closed_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS hulc_nights_created_by_idx    ON public.hulc_nights (created_by) WHERE created_by IS NOT NULL;
-- "Nights not closed" (24 h rule / Overview counts).
CREATE INDEX IF NOT EXISTS hulc_nights_unclosed_idx      ON public.hulc_nights (starts_at) WHERE status <> 'closed';

DROP TRIGGER IF EXISTS hulc_nights_updated_at ON public.hulc_nights;
CREATE TRIGGER hulc_nights_updated_at
  BEFORE UPDATE ON public.hulc_nights
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ── hulc_night_hosts ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.hulc_night_hosts (
  night_id    uuid NOT NULL REFERENCES public.hulc_nights (id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  added_by    uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (night_id, user_id)
);

CREATE INDEX IF NOT EXISTS hulc_night_hosts_user_id_idx  ON public.hulc_night_hosts (user_id);
CREATE INDEX IF NOT EXISTS hulc_night_hosts_added_by_idx ON public.hulc_night_hosts (added_by) WHERE added_by IS NOT NULL;

-- ── hulc_night_counts ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.hulc_night_counts (
  night_id    uuid NOT NULL REFERENCES public.hulc_nights (id) ON DELETE CASCADE,
  kind        text NOT NULL
              CONSTRAINT hulc_night_counts_kind
              CHECK (kind IN ('in_room', 'gave_life', 'recommitted', 'healed', 'need_prayer')),
  value       integer NOT NULL DEFAULT 0
              CONSTRAINT hulc_night_counts_value CHECK (value BETWEEN 0 AND 100000),
  updated_by  uuid REFERENCES public.users (id) ON DELETE SET NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (night_id, kind)
);

CREATE INDEX IF NOT EXISTS hulc_night_counts_updated_by_idx ON public.hulc_night_counts (updated_by) WHERE updated_by IS NOT NULL;

-- ── hulc_night_gaps ──────────────────────────────────────────
-- reason counted_by_mistake lowers the counter (482 does that)
-- and is kept for the captain's audit; it is not counted again
-- as "explained" in the gap maths.
CREATE TABLE IF NOT EXISTS public.hulc_night_gaps (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  night_id     uuid NOT NULL REFERENCES public.hulc_nights (id) ON DELETE CASCADE,
  kind         text NOT NULL
               CONSTRAINT hulc_night_gaps_kind
               CHECK (kind IN ('gave_life', 'recommitted', 'healed', 'need_prayer')),
  reason       text NOT NULL
               CONSTRAINT hulc_night_gaps_reason
               CHECK (reason IN ('left_before_details', 'declined_number', 'counted_by_mistake')),
  quantity     integer NOT NULL DEFAULT 1 CONSTRAINT hulc_night_gaps_quantity CHECK (quantity BETWEEN 1 AND 1000),
  note         text CONSTRAINT hulc_night_gaps_note_len CHECK (note IS NULL OR char_length(note) <= 500),
  explained_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS hulc_night_gaps_night_kind_idx   ON public.hulc_night_gaps (night_id, kind);
CREATE INDEX IF NOT EXISTS hulc_night_gaps_explained_by_idx ON public.hulc_night_gaps (explained_by) WHERE explained_by IS NOT NULL;

-- ── hulc_connect_links ───────────────────────────────────────
-- Permanent campus QR (night_id NULL) or per-night QR. The token
-- is 24 random bytes, base64url (32 chars), minted by Backend.
-- Rotate = set revoked_at and insert a new row.
CREATE TABLE IF NOT EXISTS public.hulc_connect_links (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token       text NOT NULL UNIQUE
              CONSTRAINT hulc_connect_links_token_format
              CHECK (token ~ '^[A-Za-z0-9_-]{32,64}$'),
  campus_id   uuid NOT NULL REFERENCES public.hulc_campuses (id) ON DELETE CASCADE,
  night_id    uuid REFERENCES public.hulc_nights (id) ON DELETE CASCADE,
  created_by  uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  revoked_at  timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS hulc_connect_links_live_campus_uidx
  ON public.hulc_connect_links (campus_id) WHERE night_id IS NULL AND revoked_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS hulc_connect_links_live_night_uidx
  ON public.hulc_connect_links (night_id) WHERE night_id IS NOT NULL AND revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS hulc_connect_links_campus_id_idx  ON public.hulc_connect_links (campus_id);
CREATE INDEX IF NOT EXISTS hulc_connect_links_night_id_idx   ON public.hulc_connect_links (night_id)   WHERE night_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS hulc_connect_links_created_by_idx ON public.hulc_connect_links (created_by) WHERE created_by IS NOT NULL;

-- ── Helpers ──────────────────────────────────────────────────

-- Caller is listed as a host of the night AND still holds a live
-- *host* grant covering the night's campus (host grants expire; any
-- other role, member included, does not make a night_hosts row count).
CREATE OR REPLACE FUNCTION public.hulc_caller_hosts_night(p_night_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.hulc_night_hosts h
    JOIN public.hulc_nights n ON n.id = h.night_id
    WHERE h.night_id = p_night_id
      AND h.user_id = (SELECT auth.uid())
      AND public.hulc_user_role_covers(h.user_id, n.campus_id, NULL, ARRAY['host'])
  );
$$;

-- Read access to a night: FFSA admin; national admin, captain or
-- core team covering the campus; or a live host of the night.
CREATE OR REPLACE FUNCTION public.hulc_can_see_night(p_night_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.is_active_hub_user()
     AND (
          public.is_admin()
       OR EXISTS (
            SELECT 1 FROM public.hulc_nights n
            WHERE n.id = p_night_id
              AND public.hulc_role_covers(n.campus_id, NULL, ARRAY['national_admin', 'captain', 'core_team'])
          )
       OR public.hulc_caller_hosts_night(p_night_id)
     );
$$;

-- Run a night (counters, gaps, close, add guests): FFSA admin;
-- national admin or captain covering the campus; or a live host.
-- Backend calls this with the user's session before any service-
-- role write for a night (e.g. "host adds a guest").
CREATE OR REPLACE FUNCTION public.hulc_can_run_night(p_night_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.is_active_hub_user()
     AND (
          public.is_admin()
       OR EXISTS (
            SELECT 1 FROM public.hulc_nights n
            WHERE n.id = p_night_id
              AND public.hulc_role_covers(n.campus_id, NULL, ARRAY['national_admin', 'captain'])
          )
       OR public.hulc_caller_hosts_night(p_night_id)
     );
$$;

REVOKE ALL ON FUNCTION public.hulc_caller_hosts_night(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_can_see_night(uuid)      FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.hulc_can_run_night(uuid)      FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hulc_caller_hosts_night(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_can_see_night(uuid)      TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.hulc_can_run_night(uuid)      TO authenticated, service_role;

-- ── RLS ──────────────────────────────────────────────────────
ALTER TABLE public.hulc_night_types   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hulc_nights        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hulc_night_hosts   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hulc_night_counts  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hulc_night_gaps    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hulc_connect_links ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "HULC role holders and admins read night types" ON public.hulc_night_types;
CREATE POLICY "HULC role holders and admins read night types"
  ON public.hulc_night_types
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_active_hub_user())
    AND ((SELECT public.is_admin()) OR (SELECT public.hulc_caller_has_role()))
  );

DROP POLICY IF EXISTS "HULC night readers and admins read nights" ON public.hulc_nights;
CREATE POLICY "HULC night readers and admins read nights"
  ON public.hulc_nights
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_active_hub_user())
    AND ((SELECT public.is_admin()) OR public.hulc_can_see_night(id))
  );

DROP POLICY IF EXISTS "HULC night readers and admins read night hosts" ON public.hulc_night_hosts;
CREATE POLICY "HULC night readers and admins read night hosts"
  ON public.hulc_night_hosts
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_active_hub_user())
    AND ((SELECT public.is_admin()) OR public.hulc_can_see_night(night_id))
  );

DROP POLICY IF EXISTS "HULC night readers and admins read night counts" ON public.hulc_night_counts;
CREATE POLICY "HULC night readers and admins read night counts"
  ON public.hulc_night_counts
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_active_hub_user())
    AND ((SELECT public.is_admin()) OR public.hulc_can_see_night(night_id))
  );

DROP POLICY IF EXISTS "HULC night readers and admins read night gaps" ON public.hulc_night_gaps;
CREATE POLICY "HULC night readers and admins read night gaps"
  ON public.hulc_night_gaps
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_active_hub_user())
    AND ((SELECT public.is_admin()) OR public.hulc_can_see_night(night_id))
  );

-- hulc_connect_links: no policy on purpose (service role only).

REVOKE ALL ON TABLE public.hulc_night_types   FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.hulc_nights        FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.hulc_night_hosts   FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.hulc_night_counts  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.hulc_night_gaps    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.hulc_connect_links FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE public.hulc_night_types  TO authenticated;
GRANT SELECT ON TABLE public.hulc_nights       TO authenticated;
GRANT SELECT ON TABLE public.hulc_night_hosts  TO authenticated;
GRANT SELECT ON TABLE public.hulc_night_counts TO authenticated;
GRANT SELECT ON TABLE public.hulc_night_gaps   TO authenticated;

GRANT ALL ON TABLE public.hulc_night_types   TO service_role;
GRANT ALL ON TABLE public.hulc_nights        TO service_role;
GRANT ALL ON TABLE public.hulc_night_hosts   TO service_role;
GRANT ALL ON TABLE public.hulc_night_counts  TO service_role;
GRANT ALL ON TABLE public.hulc_night_gaps    TO service_role;
GRANT ALL ON TABLE public.hulc_connect_links TO service_role;

COMMIT;
