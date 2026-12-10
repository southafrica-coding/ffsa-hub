-- ============================================================
-- FFSA Hub — Migration 511: interest sign-up consent guard on v_campaign_audience
--
-- STACKED ON #859 (migration 510). Needs public.comms_interest_pages and
-- public.comms_interest_signups. Not applied anywhere.
--
-- RULE. A person who signed up on an interest page WITHOUT ticking
-- "Keep me updated" has no marketing consent for that page's topic (label).
-- Every sign-up still gets the label (for counting and the sign-ups list), so
-- a campaign aimed at that label must skip them unless something else gives
-- consent. For a campaign label L, contact C is skipped when ALL hold:
--
--   1. C's membership of L came from an interest sign-up:
--        contact_labels.added_via = 'interest_page'  (older contract wording)
--        or starts with 'interest:'                    (Backend: 'interest:<slug>')
--      The label row keeps the FIRST source that added it (every writer goes
--      through an INSERT ... ON CONFLICT DO NOTHING / ignoreDuplicates), so a
--      person who already held L from a staff add, import, ticket, form or the
--      subscribe form is NOT affected: an unticked sign-up is not a withdrawal.
--      (added_via, not timestamps: the page adds the label just before it
--      inserts the sign-up row, so the order of events cannot tell a
--      moments-earlier staff add apart from the sign-up's own label.)
--   2. C has a sign-up on a page that uses L (the tie back to 510's data), AND
--   3. no sign-up of C on ANY page that uses L has keep_updated = true, AND
--   4. C has no in-force opt-in for L in consent_events: kind opted_in or
--      confirmed with label_id = L, earlier or later than the sign-up, not
--      undone by a later muted_topic / unsubscribed / objected /
--      deleted_request for L or for the whole relationship (label_id NULL).
--
-- WHERE IT APPLIES (v_campaign_audience, the view every send reads):
--   * label branch:  skip C for campaign label L when the rule holds for (C, L).
--   * hand-picked branch (campaign_contacts): a hand-picked person is chosen by
--     name, not by topic, so "that topic" = the topics the campaign targets.
--     Skip C when the rule holds for (C, L) for ANY label L on that campaign.
--     A hand-picked-only campaign with no labels has no topic, so nothing is
--     skipped by this guard (the contact's general mailability rules still
--     apply, and a brand-new unticked contact is 'pending' so is not mailable).
--   Everything else in the view is unchanged: global opt-out, per-topic opt-out
--   (for label members), suppressions, marketing_status = 'subscribed'.
--   Transactional mail does not read this view and is out of scope.
--
-- ACCESS. The view stays security_invoker (RLS of the caller applies). The helper
-- is SECURITY DEFINER with search_path = '' so it can read the sign-ups and
-- consent events whoever runs the view, but it only answers for the service
-- role, a direct admin connection, or staff (admin, comms_admin, or campaigns.read /
-- draft / send, communications.send_emails / manage_labels)
-- (anyone else gets 42501). EXECUTE is revoked from PUBLIC and anon.
--
-- Unchanged: the view's columns, security_invoker = true, owner and grants.
-- Only its comment is extended. Rollback restores the exact original view.
-- Idempotent.
-- ============================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.interest_topic_unconsented(p_contact_id uuid, p_label_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- Who may ask. current_setting('role') is the role PostgREST switched to from
  -- the verified JWT; it stays the caller's role inside a SECURITY DEFINER body.
  -- 'none' = a direct admin connection (SQL editor, migrations). Cheap checks first.
  IF NOT (
       coalesce(current_setting('role', true), 'none') IN ('service_role', 'none')
    OR (SELECT public.has_any_role(ARRAY['super_admin', 'admin', 'comms_admin']))
    OR (SELECT public.has_permission('campaigns.read'))
    OR (SELECT public.has_permission('campaigns.draft'))
    OR (SELECT public.has_permission('campaigns.send'))
    OR (SELECT public.has_permission('communications.send_emails'))
    OR (SELECT public.has_permission('communications.manage_labels'))
  ) THEN
    RAISE EXCEPTION 'interest_topic_unconsented: permission denied' USING ERRCODE = '42501';
  END IF;

  RETURN
    -- 1. the label came from an interest sign-up
    EXISTS (SELECT 1
              FROM public.contact_labels cl
             WHERE cl.contact_id = p_contact_id
               AND cl.label_id   = p_label_id
               AND (cl.added_via = 'interest_page' OR left(cl.added_via, 9) = 'interest:'))
    -- 2. and the person has a sign-up on a page that uses this label
    AND EXISTS (SELECT 1
              FROM public.comms_interest_signups s
              JOIN public.comms_interest_pages  p ON p.id = s.page_id
             WHERE s.contact_id = p_contact_id AND p.label_id = p_label_id)
    -- 3. never ticked on any page sharing the label
    AND NOT EXISTS (SELECT 1
              FROM public.comms_interest_signups s
              JOIN public.comms_interest_pages  p ON p.id = s.page_id
             WHERE s.contact_id = p_contact_id AND p.label_id = p_label_id
               AND s.keep_updated)
    -- 4. no in-force opt-in for the label from anywhere
    AND NOT EXISTS (SELECT 1
              FROM public.consent_events e
             WHERE e.contact_id = p_contact_id
               AND e.label_id   = p_label_id
               AND e.kind IN ('opted_in', 'confirmed')
               AND NOT EXISTS (SELECT 1
                         FROM public.consent_events w
                        WHERE w.contact_id = e.contact_id
                          AND (w.label_id = e.label_id OR w.label_id IS NULL)
                          AND w.kind IN ('muted_topic', 'unsubscribed', 'objected', 'deleted_request')
                          AND w.at > e.at));
END;
$$;

COMMENT ON FUNCTION public.interest_topic_unconsented(uuid, uuid) IS
  'TRUE when this contact''s membership of the label came from an UNTICKED interest sign-up and nothing else gives marketing consent for the topic (migration 511). Used by v_campaign_audience. Callable by the service role, a direct admin connection and campaign staff only.';

REVOKE ALL ON FUNCTION public.interest_topic_unconsented(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.interest_topic_unconsented(uuid, uuid) TO authenticated, service_role;

-- The view: migration 234's definition, plus the two NEW lines.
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
  -- NEW (511). CASE so the helper (and its access check) only runs for rows whose
  -- label really came from an interest sign-up: a handful, not every label member.
  AND CASE WHEN cl.added_via = 'interest_page' OR left(cl.added_via, 9) = 'interest:'
           THEN NOT public.interest_topic_unconsented(c.id, ccl.label_id)
           ELSE true
      END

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
  WHERE NOT EXISTS (                                                               -- NEW (511)
    SELECT 1
    FROM public.campaign_labels ccl2
    JOIN public.contact_labels cl2 ON cl2.label_id = ccl2.label_id AND cl2.contact_id = c.id
    WHERE ccl2.campaign_id = cc.campaign_id
      AND CASE WHEN cl2.added_via = 'interest_page' OR left(cl2.added_via, 9) = 'interest:'
               THEN public.interest_topic_unconsented(c.id, ccl2.label_id)
               ELSE false
          END
  )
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
  'Resolved recipient list per campaign, minus unsubscribes (global AND per-topic), suppressions and non-subscribed marketing_status, and minus people whose only link to a campaign topic is an unticked interest sign-up (511). security_invoker: runs as the caller. The send path uses the service-role client and is unaffected.';

COMMIT;
