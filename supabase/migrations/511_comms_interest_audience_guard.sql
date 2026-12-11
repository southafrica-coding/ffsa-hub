-- ============================================================
-- FFSA Hub — Migration 511: interest sign-up consent guard and topic-only
-- re-subscribe on v_campaign_audience
--
-- STACKED ON #859 (migration 510). Needs public.comms_interest_pages and
-- public.comms_interest_signups. Not applied anywhere.
-- Contract: docs/contracts/comms-interest-pages.md, section 10.
--
-- A. GUARD. A person who signed up on an interest page WITHOUT ticking
-- "Keep me updated" has no marketing consent for that page's topic (label).
-- Every sign-up still gets the label, so a campaign aimed at that label must
-- skip them unless something else gives consent. For campaign label L,
-- contact C is skipped when ALL hold:
--   1. C's membership of L came from an interest sign-up:
--        contact_labels.added_via = 'interest_page'  (older contract wording)
--        or starts with 'interest:'                    (Backend: 'interest:<slug>')
--      The label row keeps the FIRST source that added it (every writer is an
--      INSERT ... ON CONFLICT DO NOTHING / ignoreDuplicates; nothing updates
--      added_via; a merge only re-points contact_id). So a person who already
--      held L from a staff add, import, ticket, form or the subscribe form keeps
--      that added_via and is NOT affected: an unticked sign-up is not a withdrawal.
--   2. no sign-up of C on ANY page that uses L has keep_updated = true (this
--      holds when C has no sign-up row at all, e.g. after a contact merge or a
--      failed sign-up insert: fails closed), AND
--   3. C has no in-force opt-in for L in consent_events: kind opted_in or
--      confirmed with label_id = L, earlier or later than the sign-up, not
--      undone by a later muted_topic / unsubscribed / objected / deleted_request
--      for L, or a later unsubscribed / objected / deleted_request for everything.
--
-- B. TOPIC-ONLY RE-SUBSCRIBE (design D). Someone who unsubscribed from
-- everything and then ticks on a page gets THAT topic only. Their
-- marketing_status ('unsubscribed_all') and the global unsubscribes row stay as
-- they are, so every other path (other labels, hand-picks) still sees them as
-- unsubscribed. The server (service role) writes one public.contact_topic_optins
-- row (contact, label) on the tick; no double opt-in. The view honours it only
-- for that label, and only while:
--      marketing_status is 'subscribed' or 'unsubscribed_all' (never bounced or pending),
--      there is no per-label unsubscribes row for L (the label branch already checks),
--      the address is not in email_suppressions (outer check, unchanged), and
--      no unsubscribed / objected / deleted_request (any label or none) or
--      muted_topic for L was recorded in consent_events at or after granted_at
--      (backstop for flows that do not insert a new unsubscribes row, e.g. a
--      second "unsubscribe from all" is a no-op on the unique global row).
--      no unsubscribes row with source complaint or bounce_threshold (any scope).
-- Revocation: triggers delete allow rows on (a) an unsubscribes insert, global
-- (all rows) or for L (that row); (b) contacts.marketing_status changing to
-- unsubscribed_all or bounced; (c) a consent_events insert of a withdrawal kind.
--
-- WHERE IT APPLIES (v_campaign_audience, the view every send reads):
--   * label branch: guard per (C, L); allow per (C, L).
--   * hand-picked branch (campaign_contacts): a hand-pick's topics are the
--     campaign's labels; skip C when the guard holds for ANY of them. A
--     hand-picked-only campaign with no labels has no topic, so the guard skips
--     nobody there. A topic allow never applies to a hand-pick.
--   Unchanged: per-topic opt-out for label members, suppressions, the global
--   gates for everyone without a valid allow row. Transactional mail does not
--   read this view and is out of scope.
--
-- ACCESS. The view stays security_invoker. The helpers are SECURITY DEFINER with
-- search_path = '' and answer only the service role, a direct admin connection,
-- or campaign staff (anyone else gets 42501); EXECUTE is revoked from PUBLIC and
-- anon. The view calls them only for the few rows that need them (CASE).
--
-- Unchanged: the view's columns, security_invoker = true, owner and grants.
-- Only its comment is extended. Rollback restores the exact original view and
-- drops everything below (including contact_topic_optins rows). Idempotent.
-- ============================================================

BEGIN;

-- ── 1. Who may ask the helpers ──
CREATE OR REPLACE FUNCTION public.comms_audience_caller_ok()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  -- current_setting('role') is the role PostgREST switched to from the verified
  -- JWT and stays the caller's role inside SECURITY DEFINER bodies.
  -- 'none' = a direct admin connection (SQL editor, migrations).
  SELECT coalesce(current_setting('role', true), 'none') IN ('service_role', 'none')
      OR (SELECT public.has_any_role(ARRAY['super_admin', 'admin', 'comms_admin']))
      OR (SELECT public.has_permission('campaigns.read'))
      OR (SELECT public.has_permission('campaigns.draft'))
      OR (SELECT public.has_permission('campaigns.send'))
      OR (SELECT public.has_permission('communications.send_emails'))
      OR (SELECT public.has_permission('communications.manage_labels'));
$$;

COMMENT ON FUNCTION public.comms_audience_caller_ok() IS
  'TRUE for the service role, a direct admin connection and campaign staff. Access check for the 511 audience helpers.';

-- ── 2. Topic-only allow rows ──
CREATE TABLE IF NOT EXISTS public.contact_topic_optins (
  contact_id       uuid        NOT NULL REFERENCES public.contacts (id) ON DELETE CASCADE,
  label_id         uuid        NOT NULL REFERENCES public.labels (id) ON DELETE CASCADE,
  granted_at       timestamptz NOT NULL DEFAULT now(),
  source           text        NOT NULL CHECK (length(source) BETWEEN 1 AND 200),
  consent_event_id uuid        REFERENCES public.consent_events (id) ON DELETE SET NULL,
  PRIMARY KEY (contact_id, label_id)
);

CREATE INDEX IF NOT EXISTS idx_contact_topic_optins_label ON public.contact_topic_optins (label_id);
CREATE INDEX IF NOT EXISTS idx_contact_topic_optins_event ON public.contact_topic_optins (consent_event_id) WHERE consent_event_id IS NOT NULL;

COMMENT ON TABLE public.contact_topic_optins IS
  'Topic-only re-subscribe (511): a contact who unsubscribed from everything and later ticked "Keep me updated" may receive campaigns for THIS label only. marketing_status and the global opt-out stay. Written by the server (service role) only; removed by triggers on later opt-outs.';

ALTER TABLE public.contact_topic_optins ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can read topic opt-ins" ON public.contact_topic_optins;
CREATE POLICY "Staff can read topic opt-ins"
  ON public.contact_topic_optins
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_admin())
    OR (SELECT public.has_role('comms_admin'))
    OR (SELECT public.has_permission('campaigns.read'))
    OR (SELECT public.has_permission('communications.manage_labels'))
    OR (SELECT public.has_permission('contacts.view'))
  );
-- No INSERT / UPDATE / DELETE policy: only the service role (bypasses RLS) writes.

REVOKE ALL ON public.contact_topic_optins FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.contact_topic_optins TO authenticated;
GRANT ALL ON public.contact_topic_optins TO service_role;

-- ── 3. Guard helper ──
CREATE OR REPLACE FUNCTION public.interest_topic_unconsented(p_contact_id uuid, p_label_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.comms_audience_caller_ok() THEN
    RAISE EXCEPTION 'interest_topic_unconsented: permission denied' USING ERRCODE = '42501';
  END IF;

  RETURN
    -- 1. the label came from an interest sign-up
    EXISTS (SELECT 1
              FROM public.contact_labels cl
             WHERE cl.contact_id = p_contact_id
               AND cl.label_id   = p_label_id
               AND (cl.added_via = 'interest_page' OR left(cl.added_via, 9) = 'interest:'))
    -- 2. never ticked on any page sharing the label. Deliberately does NOT
    --    require a sign-up row to exist: an interest label with no sign-up (a
    --    contact merge re-points labels but not sign-ups; a failed sign-up
    --    insert after the label was added) has no tick, so it fails closed.
    AND NOT EXISTS (SELECT 1
              FROM public.comms_interest_signups s
              JOIN public.comms_interest_pages  p ON p.id = s.page_id
             WHERE s.contact_id = p_contact_id AND p.label_id = p_label_id
               AND s.keep_updated)
    -- 3. no in-force opt-in for the label from anywhere
    AND NOT EXISTS (SELECT 1
              FROM public.consent_events e
             WHERE e.contact_id = p_contact_id
               AND e.label_id   = p_label_id
               AND e.kind IN ('opted_in', 'confirmed')
               AND NOT EXISTS (SELECT 1
                         FROM public.consent_events w
                        WHERE w.contact_id = e.contact_id
                          AND w.at > e.at
                          AND (   (w.kind IN ('muted_topic', 'unsubscribed', 'objected', 'deleted_request') AND w.label_id = e.label_id)
                               OR (w.kind IN ('unsubscribed', 'objected', 'deleted_request') AND w.label_id IS NULL))));
END;
$$;

COMMENT ON FUNCTION public.interest_topic_unconsented(uuid, uuid) IS
  'TRUE when this contact''s membership of the label came from an interest sign-up that was never ticked (or has no sign-up row left) and nothing else gives marketing consent for the topic (migration 511). Used by v_campaign_audience. Service role, direct admin connection and campaign staff only.';

-- ── 4. Allow helper ──
CREATE OR REPLACE FUNCTION public.interest_topic_allowed(p_contact_id uuid, p_label_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.comms_audience_caller_ok() THEN
    RAISE EXCEPTION 'interest_topic_allowed: permission denied' USING ERRCODE = '42501';
  END IF;

  RETURN EXISTS (
    SELECT 1
      FROM public.contact_topic_optins o
      JOIN public.contacts c ON c.id = o.contact_id
     WHERE o.contact_id = p_contact_id
       AND o.label_id   = p_label_id
       AND c.marketing_status IN ('subscribed', 'unsubscribed_all')
       -- DB backstop: a complaint or bounce-threshold unsubscribe (any scope) is
       -- final; no allow row can override it
       AND NOT EXISTS (SELECT 1
                 FROM public.unsubscribes u
                WHERE u.contact_id = o.contact_id
                  AND u.source IN ('complaint', 'bounce_threshold'))
       AND NOT EXISTS (SELECT 1
                 FROM public.consent_events w
                WHERE w.contact_id = o.contact_id
                  AND w.at >= o.granted_at
                  AND (   (w.kind IN ('muted_topic', 'unsubscribed', 'objected', 'deleted_request') AND w.label_id = o.label_id)
                       OR (w.kind IN ('unsubscribed', 'objected', 'deleted_request') AND w.label_id IS NULL))));
END;
$$;

COMMENT ON FUNCTION public.interest_topic_allowed(uuid, uuid) IS
  'TRUE when a valid contact_topic_optins row lets this globally unsubscribed contact receive campaigns for this one label (migration 511). Used by v_campaign_audience. Service role, direct admin connection and campaign staff only.';

REVOKE ALL ON FUNCTION public.comms_audience_caller_ok() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.interest_topic_unconsented(uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.interest_topic_allowed(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.comms_audience_caller_ok() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.interest_topic_unconsented(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.interest_topic_allowed(uuid, uuid) TO authenticated, service_role;

-- ── 5. Revocation triggers (no pg_trigger_depth guard on purpose: a label
--       removal's own unsubscribes insert, at depth 2, must still revoke) ──
CREATE OR REPLACE FUNCTION public.contact_topic_optins_revoke_on_unsubscribe()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.contact_topic_optins o
   WHERE o.contact_id = NEW.contact_id
     AND (NEW.label_id IS NULL OR o.label_id = NEW.label_id);
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.contact_topic_optins_revoke_on_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.contact_topic_optins o WHERE o.contact_id = NEW.id;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.contact_topic_optins_revoke_on_consent_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.contact_topic_optins o
   WHERE o.contact_id = NEW.contact_id
     AND o.granted_at <= NEW.at
     AND (   (NEW.label_id IS NOT NULL AND o.label_id = NEW.label_id)
          OR (NEW.label_id IS NULL AND NEW.kind IN ('unsubscribed', 'objected', 'deleted_request')));
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.contact_topic_optins_revoke_on_unsubscribe() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.contact_topic_optins_revoke_on_status() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.contact_topic_optins_revoke_on_consent_event() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_unsubscribes_revoke_topic_optins ON public.unsubscribes;
CREATE TRIGGER trg_unsubscribes_revoke_topic_optins
  AFTER INSERT ON public.unsubscribes
  FOR EACH ROW EXECUTE FUNCTION public.contact_topic_optins_revoke_on_unsubscribe();

DROP TRIGGER IF EXISTS trg_contacts_revoke_topic_optins ON public.contacts;
CREATE TRIGGER trg_contacts_revoke_topic_optins
  AFTER UPDATE OF marketing_status ON public.contacts
  FOR EACH ROW
  WHEN (NEW.marketing_status IN ('unsubscribed_all', 'bounced')
        AND OLD.marketing_status IS DISTINCT FROM NEW.marketing_status)
  EXECUTE FUNCTION public.contact_topic_optins_revoke_on_status();

DROP TRIGGER IF EXISTS trg_consent_events_revoke_topic_optins ON public.consent_events;
CREATE TRIGGER trg_consent_events_revoke_topic_optins
  AFTER INSERT ON public.consent_events
  FOR EACH ROW
  WHEN (NEW.kind IN ('muted_topic', 'unsubscribed', 'objected', 'deleted_request'))
  EXECUTE FUNCTION public.contact_topic_optins_revoke_on_consent_event();

-- ── 6. The view: migration 234's definition plus the lines marked NEW (511) ──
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
    c.last_name,
    -- NEW (511): topic-only allow, looked up only for globally unsubscribed contacts.
    CASE WHEN c.marketing_status = 'unsubscribed_all'
           OR EXISTS (SELECT 1 FROM public.unsubscribes ug
                       WHERE ug.contact_id = c.id AND ug.label_id IS NULL)
         THEN public.interest_topic_allowed(c.id, ccl.label_id)
         ELSE false
    END AS topic_allowed
  FROM public.campaign_labels ccl
  JOIN public.contact_labels cl ON cl.label_id = ccl.label_id
  JOIN public.contacts c        ON c.id = cl.contact_id
  WHERE NOT EXISTS (
    SELECT 1 FROM public.unsubscribes u
    WHERE u.contact_id = c.id
      AND u.label_id = ccl.label_id
  )
  -- NEW (511): the guard, run only for labels that came from an interest sign-up.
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
    c.last_name,
    false AS topic_allowed                                                         -- NEW (511)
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
  AND (a.topic_allowed                                                             -- NEW (511)
       OR (
  EXISTS (
    SELECT 1 FROM public.contacts c
    WHERE c.id = a.contact_id AND c.marketing_status = 'subscribed'
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.unsubscribes u
    WHERE u.contact_id = a.contact_id
      AND u.label_id IS NULL
  )
  ))
  AND NOT EXISTS (
    SELECT 1 FROM public.email_suppressions s
    WHERE s.email_normalized = a.email_normalized
  );

COMMENT ON VIEW public.v_campaign_audience IS
  'Resolved recipient list per campaign, minus unsubscribes (global AND per-topic), suppressions and non-subscribed marketing_status, and minus people whose only link to a campaign topic is an unticked interest sign-up; a globally unsubscribed person with a contact_topic_optins row gets that one label only (511). security_invoker: runs as the caller. The send path uses the service-role client and is unaffected.';

COMMIT;
