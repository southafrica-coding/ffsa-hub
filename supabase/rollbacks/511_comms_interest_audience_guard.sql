-- ============================================================
-- FFSA Hub — Rollback 511: interest sign-up consent guard
--
-- Restores v_campaign_audience to its migration 234 definition, with the same
-- security_invoker option and the original comment, then drops the triggers,
-- helpers and public.contact_topic_optins. ACL and owner are untouched by
-- CREATE OR REPLACE. Idempotent.
--
-- WARNING: dropping contact_topic_optins deletes the topic-only re-subscribes.
-- Export it first if 511 has been live; the ticks themselves stay in
-- comms_interest_signups.keep_updated and consent_events.
-- ============================================================

BEGIN;

CREATE OR REPLACE VIEW public.v_campaign_audience
WITH (security_invoker = true) AS
SELECT DISTINCT campaign_id, contact_id, email, email_normalized, first_name, last_name
FROM (
  -- Everyone in the campaign's labels.
  SELECT
    ccl.campaign_id,
    c.id AS contact_id,
    c.email,
    c.email_normalized,
    c.first_name,
    c.last_name
  FROM public.campaign_labels ccl
  JOIN public.contact_labels cl ON cl.label_id = ccl.label_id
  JOIN public.contacts c        ON c.id = cl.contact_id
  WHERE NOT EXISTS (
    SELECT 1 FROM public.unsubscribes u
    WHERE u.contact_id = c.id
      AND u.label_id = ccl.label_id
  )

  UNION

  -- Hand-picked contacts.
  SELECT
    cc.campaign_id,
    c.id AS contact_id,
    c.email,
    c.email_normalized,
    c.first_name,
    c.last_name
  FROM public.campaign_contacts cc
  JOIN public.contacts c ON c.id = cc.contact_id
) a
WHERE a.email IS NOT NULL
  AND a.email_normalized IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM public.contacts c
    WHERE c.id = a.contact_id AND c.marketing_status = 'subscribed'
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.unsubscribes u
    WHERE u.contact_id = a.contact_id
      AND u.label_id IS NULL
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.email_suppressions s
    WHERE s.email_normalized = a.email_normalized
  );

COMMENT ON VIEW public.v_campaign_audience IS
  'Resolved recipient list per campaign, minus unsubscribes (global AND per-topic), suppressions and non-subscribed marketing_status. security_invoker: runs as the caller. The send path uses the service-role client and is unaffected.';

DROP TRIGGER IF EXISTS trg_unsubscribes_revoke_topic_optins ON public.unsubscribes;
DROP TRIGGER IF EXISTS trg_contacts_revoke_topic_optins ON public.contacts;
DROP TRIGGER IF EXISTS trg_consent_events_revoke_topic_optins ON public.consent_events;
DROP FUNCTION IF EXISTS public.contact_topic_optins_revoke_on_unsubscribe();
DROP FUNCTION IF EXISTS public.contact_topic_optins_revoke_on_status();
DROP FUNCTION IF EXISTS public.contact_topic_optins_revoke_on_consent_event();
DROP FUNCTION IF EXISTS public.interest_topic_unconsented(uuid, uuid);
DROP FUNCTION IF EXISTS public.interest_topic_allowed(uuid, uuid);
DROP TABLE IF EXISTS public.contact_topic_optins;
DROP FUNCTION IF EXISTS public.comms_audience_caller_ok();

COMMIT;
