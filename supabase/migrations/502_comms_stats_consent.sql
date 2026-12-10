-- ============================================================
-- FFSA Hub — Migration 502: campaign stats that count each recipient
--                           once, and consent provenance on contacts
-- ------------------------------------------------------------
-- Stream 0C of the comms and contacts plan. Two independent changes in one
-- file because both are small and both feed the same reports:
--
--   1. v_campaign_stats: every recipient lands in exactly ONE terminal
--      status, decided by one function (recipient_terminal_status) that the
--      app and later reports can share.
--   2. contacts.consent_basis / consent_source / consent_at: WHY and HOW we
--      may email a contact, readable by audience queries. NULL = unknown.
--
-- Idempotent (safe to run twice). Rollback: supabase/rollbacks/502_comms_stats_consent.sql.
--
-- 1. STATUS PRECEDENCE — what the data says
-- ------------------------------------------------------------
-- campaign_recipients carries independent timestamps: sent_at, delivered_at,
-- bounced_at, complained_at (plus opened_at / first_clicked_at as engagement).
-- On 6 Aug 2026 one campaign has 3,772 rows with BOTH delivered_at and
-- bounced_at set. Every one of them has bounced_at EARLIER than delivered_at;
-- 3,762 carry the provider reason hourly_rate_exceeded (a throttle) and the
-- other ten are temporary failures (try again later, greylisting, resource
-- unavailable). About 1,240 of those recipients went on to open the email. They bounced on
-- the first attempt and were delivered on a retry. They are DELIVERED, not bounced. (The ledger
-- email_messages marks the same rows status='bounced' because its webhook rank
-- lets a bounce outrank a later delivery regardless of order; that is a
-- separate, Hub Backend, problem and is not changed here.)
--
-- So "a bounce beats a delivery" is only right when the bounce is the LATER
-- event. The rule used here:
--
--   complained   complained_at is set (a spam complaint is the worst outcome
--                and always wins)
--   bounced      bounced_at is set and there is no delivered_at at or after it
--                (a bounce AFTER delivery, e.g. mailbox full or address later
--                disabled, therefore wins over the delivery; ties go to the
--                bounce)
--   delivered    delivered_at is set and no later bounce
--   sent         handed to the provider, no outcome yet
--   queued       not handed over yet
--
-- opened / clicked / unsubscribed stay engagement flags and are counted
-- independently, exactly as before. They are NOT used to infer delivery: that
-- would make the campaigns list disagree with getCampaignStats (which counts
-- delivered_at), and 97 recipients have an open but no delivered_at.
--
-- v_campaign_stats keeps its eight existing columns, in order, with the same
-- types. `delivered` and `bounced` now mean "final status" so they can never
-- overlap. Three columns are APPENDED: complained, pending, bounce_recovered.
-- On today's data the eight existing columns come out identical for every
-- campaign (no recipient has a bounce AFTER a delivery, and none complained);
-- the change is the guarantee, plus bounce_recovered, which makes the 3,772
-- transient bounces visible instead of silently folded into "delivered".
-- Invariant: delivered + bounced + complained + pending + queued = total.
--
-- security_invoker stays on: callers' own RLS on campaigns /
-- campaign_recipients still decides what they can count.
--
-- 2. CONSENT PROVENANCE
-- ------------------------------------------------------------
--   consent_basis   consent | existing_relationship | legacy_unverified
--                   (NULL = unknown, which is the honest answer for most of
--                   the ~7,700 contacts imported before consent was recorded)
--   consent_source  the on-ramp the contact came through. Required to have a
--                   basis. Mapping from consent_events.source (187), which
--                   records the mechanism of a consent CHANGE:
--                     web_form -> form_opt_in      application -> school_application
--                     staff_entry -> admin         import -> import
--                     donation -> donation         event_signup -> event_checkin
--                   (event_signup is the nearest fit; a sign-up and a check-in
--                   are not identical). email_footer, preferences_page,
--                   bounce_threshold, complaint and backfill describe leaving
--                   or system actions, not how someone joined, so have no
--                   on-ramp value.
--   consent_at      when consent was given / the relationship began, if known.
--
-- No index: audience queries already filter on marketing_status and the label
-- join; consent_basis has three values over ~7.7k rows, so an index would not
-- be chosen. Add one if/when audience queries start filtering on it at scale.
--
-- RLS / grants: contacts keeps its row-level policies (they are not column
-- specific) and authenticated has table-level grants with no column-level
-- restrictions, so the new columns are covered by the existing rules: staff
-- read per "Admins and staff can read all contacts", write per "Admins can
-- update contacts". Nothing new to grant. Note: anyone allowed to UPDATE a
-- contact can edit these columns, as with marketing_status.
-- ============================================================

-- ── 1a. One definition of "terminal status" ──
CREATE OR REPLACE FUNCTION public.recipient_terminal_status(
  p_sent_at       timestamptz,
  p_delivered_at  timestamptz,
  p_bounced_at    timestamptz,
  p_complained_at timestamptz
)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_complained_at IS NOT NULL THEN 'complained'
    WHEN p_bounced_at IS NOT NULL
         AND (p_delivered_at IS NULL OR p_bounced_at >= p_delivered_at) THEN 'bounced'
    WHEN p_delivered_at IS NOT NULL THEN 'delivered'
    WHEN p_sent_at IS NOT NULL THEN 'sent'
    ELSE 'queued'
  END
$$;

COMMENT ON FUNCTION public.recipient_terminal_status(timestamptz, timestamptz, timestamptz, timestamptz) IS
  'One terminal status per campaign recipient: complained > bounced (only if no later delivery) > delivered > sent > queued. See migration 502.';

REVOKE ALL ON FUNCTION public.recipient_terminal_status(timestamptz, timestamptz, timestamptz, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.recipient_terminal_status(timestamptz, timestamptz, timestamptz, timestamptz) FROM anon;
GRANT EXECUTE ON FUNCTION public.recipient_terminal_status(timestamptz, timestamptz, timestamptz, timestamptz) TO authenticated, service_role;

-- ── 1b. v_campaign_stats: same eight columns, plus three appended ──
CREATE OR REPLACE VIEW public.v_campaign_stats
WITH (security_invoker = true) AS
SELECT
  c.id                                                   AS campaign_id,
  COUNT(r.id)::int                                       AS total,
  COUNT(r.sent_at)::int                                  AS sent,
  (COUNT(r.id) FILTER (WHERE r.terminal_status = 'delivered'))::int AS delivered,
  COUNT(r.opened_at)::int                                AS opened,
  COUNT(r.first_clicked_at)::int                         AS clicked,
  (COUNT(r.id) FILTER (WHERE r.terminal_status = 'bounced'))::int   AS bounced,
  COUNT(r.unsubscribed_at)::int                          AS unsubscribed,
  -- appended (migration 502)
  (COUNT(r.id) FILTER (WHERE r.terminal_status = 'complained'))::int AS complained,
  (COUNT(r.id) FILTER (WHERE r.terminal_status = 'sent'))::int       AS pending,
  (COUNT(r.id) FILTER (
     WHERE r.bounced_at IS NOT NULL
       AND r.terminal_status IN ('delivered', 'complained')
   ))::int                                               AS bounce_recovered
FROM public.campaigns c
LEFT JOIN (
  SELECT
    cr.id,
    cr.campaign_id,
    cr.sent_at,
    cr.opened_at,
    cr.first_clicked_at,
    cr.bounced_at,
    cr.unsubscribed_at,
    public.recipient_terminal_status(
      cr.sent_at, cr.delivered_at, cr.bounced_at, cr.complained_at
    ) AS terminal_status
  FROM public.campaign_recipients cr
) r ON r.campaign_id = c.id
GROUP BY c.id;

COMMENT ON VIEW public.v_campaign_stats IS
  'One row per campaign. delivered, bounced, complained and pending are mutually exclusive final statuses (recipient_terminal_status): delivered + bounced + complained + pending + queued = total. bounce_recovered counts recipients who bounced transiently and were then delivered (they are in delivered). opened/clicked/unsubscribed are independent engagement flags. security_invoker so the caller''s RLS applies.';

GRANT SELECT ON public.v_campaign_stats TO authenticated;
GRANT SELECT ON public.v_campaign_stats TO service_role;

-- ── 2. contacts: consent provenance ──
ALTER TABLE public.contacts ADD COLUMN IF NOT EXISTS consent_basis  text;
ALTER TABLE public.contacts ADD COLUMN IF NOT EXISTS consent_source text;
ALTER TABLE public.contacts ADD COLUMN IF NOT EXISTS consent_at     timestamptz;

ALTER TABLE public.contacts DROP CONSTRAINT IF EXISTS contacts_consent_basis_check;
ALTER TABLE public.contacts ADD CONSTRAINT contacts_consent_basis_check
  CHECK (consent_basis IS NULL OR consent_basis IN (
    'consent', 'existing_relationship', 'legacy_unverified'
  ));

ALTER TABLE public.contacts DROP CONSTRAINT IF EXISTS contacts_consent_source_check;
ALTER TABLE public.contacts ADD CONSTRAINT contacts_consent_source_check
  CHECK (consent_source IS NULL OR consent_source IN (
    'qr', 'share_link', 'event_checkin', 'form_opt_in', 'ticket_purchase',
    'school_application', 'donation', 'import', 'admin', 'api'
  ));

-- A source or a date means nothing without a basis.
ALTER TABLE public.contacts DROP CONSTRAINT IF EXISTS contacts_consent_needs_basis_check;
ALTER TABLE public.contacts ADD CONSTRAINT contacts_consent_needs_basis_check
  CHECK (consent_basis IS NOT NULL OR (consent_source IS NULL AND consent_at IS NULL));

COMMENT ON COLUMN public.contacts.consent_basis IS
  'Why we may email this contact: consent | existing_relationship | legacy_unverified. NULL = unknown.';
COMMENT ON COLUMN public.contacts.consent_source IS
  'On-ramp the contact came through (qr, share_link, event_checkin, form_opt_in, ticket_purchase, school_application, donation, import, admin, api). Requires consent_basis.';
COMMENT ON COLUMN public.contacts.consent_at IS
  'When consent was given or the relationship began, if known. Requires consent_basis.';
