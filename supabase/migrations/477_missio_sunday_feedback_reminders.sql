-- ============================================================
-- FFSA Hub — Migration 477: Missio Sunday feedback, team reminders
-- ============================================================
-- One row per reminder a pastor or staff member sends to a team's
-- lead from Volunteers > Team feedback (POST
-- /api/missio/sunday-feedback/remind). It is the audit log AND the
-- cooldown (one reminder per team per Sunday every 6 hours) AND the
-- source of lastRemindedAt on the read path.
--
-- Why a new table: the existing candidates don't fit.
--   * missio_sunday_feedback_invites.reminded_at (472) belongs to a
--     personal WhatsApp invite (plan + team + PCO person) and is
--     tied to its status machine and token rotation. The open link
--     has no invite for a team that hasn't answered.
--   * missio_sunday_feedback (472/475) holds answers, not reminders.
-- Appending a row per send keeps the audit trail; "last reminded"
-- is the newest row with channels set.
--
-- Stores no phone, email or name: only the org, the Sunday, the
-- team key (one of the 9), when, who sent it (a Hub user id) and
-- which channels were used (email, notification, whatsapp).
-- channels is empty while a send is in flight and is set once it
-- has gone out; a failed send deletes its row.
--
-- Access model (same as 472): RLS ENABLE + FORCE, pastors and org
-- admins SELECT, service_role ALL, anon and authenticated no writes.
--
-- Numbered 477: 475 is the open link (#829), 476 is #831. NOT
-- APPLIED. Applying it needs Jack. Until it is applied the read path
-- returns lastRemindedAt = null for every team and the Remind route
-- answers 500 server_error (it can't record the reminder, so it
-- sends nothing).
--
-- Rollback: supabase/rollbacks/477_missio_sunday_feedback_reminders.sql
-- Idempotent. One transaction. No DO blocks.
-- ============================================================

BEGIN;

SET LOCAL search_path = '';
SET LOCAL lock_timeout = '5s';  -- as 473: the two foreign keys lock organisations and users briefly

CREATE TABLE IF NOT EXISTS public.missio_sunday_feedback_reminders (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id        uuid NOT NULL REFERENCES public.organisations (id) ON DELETE RESTRICT,
  service_date  date NOT NULL,
  team_kind     text NOT NULL
                CONSTRAINT missio_sunday_feedback_reminders_team_kind_check
                CHECK (team_kind IN (
                  'tech-team', 'setup-and-set-down', 'welcoming', 'kids-church', 'intercession',
                  'hospitality', 'worship', 'service-leaders', 'host'
                )),
  reminded_at   timestamptz NOT NULL DEFAULT now(),
  reminded_by   uuid NULL REFERENCES public.users (id) ON DELETE SET NULL,
  channels      text[] NOT NULL DEFAULT '{}'
                CONSTRAINT missio_sunday_feedback_reminders_channels_check
                CHECK (channels <@ ARRAY['email', 'notification', 'whatsapp']::text[]),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS missio_sunday_feedback_reminders_team_idx
  ON public.missio_sunday_feedback_reminders (org_id, service_date, team_kind, reminded_at DESC);

COMMENT ON TABLE public.missio_sunday_feedback_reminders IS
  'Reminders sent to a Missio team lead to fill in the Sunday feedback (477). Audit log, 6-hour cooldown and lastRemindedAt. No phone, email or name. Pastors and org admins read; the service role writes.';
COMMENT ON COLUMN public.missio_sunday_feedback_reminders.channels IS
  'Channels used: email, notification, whatsapp. Empty while the send is in flight.';

ALTER TABLE public.missio_sunday_feedback_reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.missio_sunday_feedback_reminders FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Missio pastors and admins read Sunday feedback reminders"
  ON public.missio_sunday_feedback_reminders;
CREATE POLICY "Missio pastors and admins read Sunday feedback reminders"
  ON public.missio_sunday_feedback_reminders
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_active_hub_user())
    AND public.has_org_role_id(org_id, ARRAY['pastor', 'admin'])
  );

REVOKE ALL ON TABLE public.missio_sunday_feedback_reminders FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.missio_sunday_feedback_reminders TO authenticated;
GRANT ALL ON TABLE public.missio_sunday_feedback_reminders TO service_role;

COMMIT;

-- ============================================================
-- Validation (run after applying; read-only)
-- ------------------------------------------------------------
--   SELECT relname, relrowsecurity, relforcerowsecurity
--     FROM pg_class WHERE relname = 'missio_sunday_feedback_reminders';
--   SELECT service_date, team_kind, reminded_at, channels
--     FROM public.missio_sunday_feedback_reminders ORDER BY reminded_at DESC LIMIT 20;
-- ============================================================
