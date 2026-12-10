-- ============================================================
-- FFSA Hub — Migration 512: mirror the 511 interest guard and topic-only
-- allow into audience v2 (v_campaign_audience_candidates, and through it
-- v_campaign_audience_v2 and campaign_audience_breakdown)
--
-- NEEDS 505 (#860: candidates / v2 / breakdown) AND 511 (#862: helpers and
-- contact_topic_optins, on top of 510). Not applied anywhere.
--
-- Only v_campaign_audience_candidates is replaced: v_campaign_audience_v2 and
-- campaign_audience_breakdown(uuid) read it and pick the change up unchanged.
-- Columns (campaign_id, contact_id, via, exclusion_reason), security_invoker and
-- grants are unchanged; the comment is extended.
--
-- SAME RULES AS v1 (511):
--   * label path (C, L): blocked when interest_topic_unconsented(C, L)
--     (only asked when the label came from an interest sign-up).
--   * list, segment and hand-picked paths: a person reached that way is blocked
--     when the guard holds for ANY of the campaign's labels (the campaign's topic).
--     A campaign with no labels has no topic, so the guard blocks nobody there.
--   * topic-only allow: a globally unsubscribed contact with a valid
--     contact_topic_optins row for a campaign label L that reaches them (and that
--     they did not mute) is not 'unsubscribed' / 'not_subscribed' for this campaign.
--
-- EXCLUSION REASONS (first match wins; NEW reason marked):
--   no_email, suppressed_<reason>                      unchanged (always win)
--   unsubscribed       global opt-out, unless a topic allow applies   (changed)
--   not_subscribed     marketing_status <> 'subscribed', unless a topic allow applies (changed)
--   unsubscribed_label reached ONLY through labels they muted          unchanged
--   no_topic_consent   NEW: every path that reaches them is muted or blocked by
--                      the guard (unticked interest sign-up, no other consent)
--   no_consent_basis   unchanged
-- With no interest sign-ups and no allow rows, every row is exactly as in 505.
--
-- Idempotent. Rollback (restores 505's view exactly):
-- supabase/rollbacks/512_comms_interest_audience_guard_v2.sql
-- ============================================================

BEGIN;

CREATE OR REPLACE VIEW public.v_campaign_audience_candidates
WITH (security_invoker = true) AS
WITH paths AS (
  SELECT ccl.campaign_id, cl.contact_id, 'label'::text AS via,
         EXISTS (SELECT 1 FROM public.unsubscribes u
                  WHERE u.contact_id = cl.contact_id AND u.label_id = ccl.label_id) AS muted,
         -- NEW (512): guard, asked only for labels that came from an interest sign-up
         CASE WHEN cl.added_via = 'interest_page' OR left(cl.added_via, 9) = 'interest:'
              THEN public.interest_topic_unconsented(cl.contact_id, ccl.label_id)
              ELSE false
         END AS unconsented,
         -- NEW (512): topic-only allow, asked only for globally unsubscribed contacts
         CASE WHEN EXISTS (SELECT 1 FROM public.contacts c0
                            WHERE c0.id = cl.contact_id AND c0.marketing_status = 'unsubscribed_all')
                OR EXISTS (SELECT 1 FROM public.unsubscribes ug
                            WHERE ug.contact_id = cl.contact_id AND ug.label_id IS NULL)
              THEN public.interest_topic_allowed(cl.contact_id, ccl.label_id)
              ELSE false
         END AS allowed
    FROM public.campaign_labels ccl
    JOIN public.contact_labels cl ON cl.label_id = ccl.label_id
  UNION ALL
  SELECT cls.campaign_id, m.contact_id, 'list', false, false, false
    FROM public.campaign_lists cls
    JOIN public.contact_list_members m ON m.list_id = cls.list_id
  UNION ALL
  SELECT cs.campaign_id, sm.contact_id, 'segment', false, false, false
    FROM public.campaign_segments cs
   CROSS JOIN LATERAL public.segment_members(cs.segment_id) sm
  UNION ALL
  SELECT cc.campaign_id, cc.contact_id, 'contact', false, false, false
    FROM public.campaign_contacts cc
),
per AS (
  SELECT campaign_id, contact_id,
         array_agg(DISTINCT via ORDER BY via) AS via,
         bool_and(muted) AS only_muted_labels,
         bool_or(via = 'label' AND NOT muted AND NOT unconsented) AS label_ok,      -- NEW (512)
         bool_or(via <> 'label') AS has_other,                                      -- NEW (512)
         bool_or(allowed AND NOT muted) AS topic_allowed                            -- NEW (512)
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
    WHEN NOT p.topic_allowed
         AND EXISTS (SELECT 1 FROM public.unsubscribes u
                      WHERE u.contact_id = p.contact_id AND u.label_id IS NULL) THEN 'unsubscribed'
    WHEN NOT p.topic_allowed AND c.marketing_status <> 'subscribed' THEN 'not_subscribed'
    WHEN p.only_muted_labels THEN 'unsubscribed_label'
    -- NEW (512): no label path is usable, and any list / segment / hand-pick
    -- path is blocked by the guard on one of the campaign's labels.
    WHEN NOT p.label_ok
         AND CASE WHEN p.has_other
                  THEN EXISTS (SELECT 1
                                 FROM public.campaign_labels ccl2
                                 JOIN public.contact_labels cl2
                                   ON cl2.label_id = ccl2.label_id AND cl2.contact_id = p.contact_id
                                WHERE ccl2.campaign_id = p.campaign_id
                                  AND CASE WHEN cl2.added_via = 'interest_page' OR left(cl2.added_via, 9) = 'interest:'
                                           THEN public.interest_topic_unconsented(p.contact_id, ccl2.label_id)
                                           ELSE false
                                      END)
                  ELSE true
             END THEN 'no_topic_consent'
    WHEN cmp.require_consent_basis
         AND (c.consent_basis IS NULL OR c.consent_basis = 'legacy_unverified') THEN 'no_consent_basis'
    ELSE NULL
  END AS exclusion_reason
FROM per p
JOIN public.contacts c    ON c.id = p.contact_id
JOIN public.campaigns cmp ON cmp.id = p.campaign_id
LEFT JOIN public.email_suppressions s ON s.email_normalized = c.email_normalized;

COMMENT ON VIEW public.v_campaign_audience_candidates IS
  'Every contact a campaign''s labels, lists, segments and hand-picks reach, with via (which sources) and exclusion_reason (NULL = will be sent). Reasons and order: migration 505, plus no_topic_consent and the topic-only allow from 512. security_invoker.';

COMMIT;
