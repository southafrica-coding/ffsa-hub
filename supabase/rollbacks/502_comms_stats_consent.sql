-- ============================================================
-- FFSA Hub — Rollback 502: comms stats + contact consent columns
--
-- Restores v_campaign_stats to its migration 174 definition (eight columns),
-- drops recipient_terminal_status, and drops the three consent columns.
-- DESTRUCTIVE for contacts.consent_basis / consent_source / consent_at: any
-- values written since 502 are lost (the CHECK constraints go with them).
-- Idempotent.
-- ============================================================

BEGIN;

-- The appended columns cannot be removed with CREATE OR REPLACE, so drop and
-- recreate exactly as migration 174 defined it.
DROP VIEW IF EXISTS public.v_campaign_stats;

CREATE VIEW public.v_campaign_stats
WITH (security_invoker = true) AS
SELECT
  c.id                                AS campaign_id,
  COUNT(r.id)::int                    AS total,
  COUNT(r.sent_at)::int               AS sent,
  COUNT(r.delivered_at)::int          AS delivered,
  COUNT(r.opened_at)::int             AS opened,
  COUNT(r.first_clicked_at)::int      AS clicked,
  (COUNT(r.id) FILTER (
     WHERE r.bounced_at IS NOT NULL AND r.delivered_at IS NULL
   ))::int                            AS bounced,
  COUNT(r.unsubscribed_at)::int       AS unsubscribed
FROM public.campaigns c
LEFT JOIN public.campaign_recipients r ON r.campaign_id = c.id
GROUP BY c.id;

COMMENT ON VIEW public.v_campaign_stats IS
  'One row per campaign with its delivery counters (total/sent/delivered/opened/clicked/bounced/unsubscribed). Mirrors getCampaignStats exactly so the campaigns list and the campaign detail page can never disagree. security_invoker so the caller''s RLS on campaign_recipients still applies.';

GRANT SELECT ON public.v_campaign_stats TO authenticated;
GRANT SELECT ON public.v_campaign_stats TO service_role;

DROP FUNCTION IF EXISTS public.recipient_terminal_status(timestamptz, timestamptz, timestamptz, timestamptz);

ALTER TABLE public.contacts DROP CONSTRAINT IF EXISTS contacts_consent_needs_basis_check;
ALTER TABLE public.contacts DROP CONSTRAINT IF EXISTS contacts_consent_source_check;
ALTER TABLE public.contacts DROP CONSTRAINT IF EXISTS contacts_consent_basis_check;
ALTER TABLE public.contacts DROP COLUMN IF EXISTS consent_at;
ALTER TABLE public.contacts DROP COLUMN IF EXISTS consent_source;
ALTER TABLE public.contacts DROP COLUMN IF EXISTS consent_basis;

COMMIT;
