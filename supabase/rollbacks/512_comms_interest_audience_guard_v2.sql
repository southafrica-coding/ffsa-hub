-- ============================================================
-- FFSA Hub — Rollback 512: interest guard and topic-only allow in audience v2
--
-- Restores v_campaign_audience_candidates to migration 505's definition and
-- comment exactly. v_campaign_audience_v2 and campaign_audience_breakdown were
-- not replaced by 512 and are left as they are. Roll this back BEFORE 511
-- (512's view uses 511's helpers). Idempotent.
-- ============================================================

BEGIN;

CREATE OR REPLACE VIEW public.v_campaign_audience_candidates
WITH (security_invoker = true) AS
WITH paths AS (
  SELECT ccl.campaign_id, cl.contact_id, 'label'::text AS via,
         EXISTS (SELECT 1 FROM public.unsubscribes u
                  WHERE u.contact_id = cl.contact_id AND u.label_id = ccl.label_id) AS muted
    FROM public.campaign_labels ccl
    JOIN public.contact_labels cl ON cl.label_id = ccl.label_id
  UNION ALL
  SELECT cls.campaign_id, m.contact_id, 'list', false
    FROM public.campaign_lists cls
    JOIN public.contact_list_members m ON m.list_id = cls.list_id
  UNION ALL
  SELECT cs.campaign_id, sm.contact_id, 'segment', false
    FROM public.campaign_segments cs
   CROSS JOIN LATERAL public.segment_members(cs.segment_id) sm
  UNION ALL
  SELECT cc.campaign_id, cc.contact_id, 'contact', false
    FROM public.campaign_contacts cc
),
per AS (
  SELECT campaign_id, contact_id,
         array_agg(DISTINCT via ORDER BY via) AS via,
         bool_and(muted) AS only_muted_labels
    FROM paths
   GROUP BY campaign_id, contact_id
)
SELECT
  p.campaign_id,
  p.contact_id,
  p.via,
  CASE
    WHEN c.email IS NULL OR c.email_normalized IS NULL THEN 'no_email'
    WHEN s.reason IS NOT NULL THEN 'suppressed_' || s.reason
    WHEN EXISTS (SELECT 1 FROM public.unsubscribes u
                  WHERE u.contact_id = p.contact_id AND u.label_id IS NULL) THEN 'unsubscribed'
    WHEN c.marketing_status <> 'subscribed' THEN 'not_subscribed'
    WHEN p.only_muted_labels THEN 'unsubscribed_label'
    WHEN cmp.require_consent_basis
         AND (c.consent_basis IS NULL OR c.consent_basis = 'legacy_unverified') THEN 'no_consent_basis'
    ELSE NULL
  END AS exclusion_reason
FROM per p
JOIN public.contacts c    ON c.id = p.contact_id
JOIN public.campaigns cmp ON cmp.id = p.campaign_id
LEFT JOIN public.email_suppressions s ON s.email_normalized = c.email_normalized;

COMMENT ON VIEW public.v_campaign_audience_candidates IS
  'Every contact a campaign''s labels, lists, segments and hand-picks reach, with via (which sources) and exclusion_reason (NULL = will be sent). Reasons and order: migration 505. security_invoker.';

COMMIT;
