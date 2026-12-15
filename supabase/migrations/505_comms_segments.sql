-- ============================================================
-- FFSA Hub — Migration 505: segments, campaign lists/segments, audience v2
--                           with "excluded and why", contact engagement
-- ------------------------------------------------------------
-- Stream 1A of the comms and contacts plan. Stacked on 502 (needs
-- contacts.consent_basis). Contract for UI and Backend:
-- docs/contracts/comms-segments.md
--
-- WHAT IT ADDS
--   segments                             saved sentence-style rules (jsonb, validated)
--   segment_rule_is_valid(jsonb)         the shape check used by the CHECK constraint
--   segment_rule_contacts(jsonb)         evaluates a rule -> contact ids
--   segment_members(uuid)                contact ids of a saved segment
--   segment_members_preview(jsonb, int)  count + first N ids for the builder
--   campaign_lists, campaign_segments    audience = labels + lists + segments
--                                        + hand-picked (campaign_contacts)
--   campaigns.require_consent_basis      per-campaign switch, default false
--   v_campaign_audience_candidates       every candidate + exclusion_reason
--   v_campaign_audience_v2               candidates with no exclusion reason
--   campaign_audience_breakdown(uuid)    per-reason counts
--   v_contact_engagement                 last opened/clicked/delivered, 90-day counts
--
-- v_campaign_audience (v1) is NOT touched: current senders keep using it.
--
-- NO DYNAMIC SQL. A rule is walked by a plpgsql function whose every leaf is a
-- fixed, parameterised query; ids from the rule are cast to uuid and compared,
-- never concatenated into SQL. Labels are matched by id, so an event label
-- whose name contains an apostrophe or quotes cannot matter.
--
-- SECURITY. Every function is SECURITY INVOKER with search_path = '' and fully
-- qualified names, so a rule only finds the contacts, labels, messages,
-- applications, tickets and registrations the CALLER may read under existing
-- RLS. The send path (service role) sees everything. Views are
-- security_invoker.
--
-- EXCLUSION REASONS (first match wins, in this order):
--   no_email               email or email_normalized is NULL
--   suppressed_hard_bounce email_suppressions reason hard_bounce
--   suppressed_complaint   email_suppressions reason complaint
--   suppressed_manual      email_suppressions reason manual
--   unsubscribed           global opt-out (unsubscribes.label_id IS NULL)
--   not_subscribed         marketing_status <> 'subscribed'
--   unsubscribed_label     reached ONLY through campaign labels the contact
--                          opted out of (a list, segment or hand-pick still
--                          reaches them, as v1 treats hand-picks)
--   no_consent_basis       only when campaigns.require_consent_basis: basis
--                          NULL or 'legacy_unverified'
-- With require_consent_basis = false (the default), v2 = v1 for labels and
-- hand-picked contacts.
--
-- Idempotent. Rollback: supabase/rollbacks/505_comms_segments.sql.
-- ============================================================

-- ── 1. Rule shape ──
--   {"op":"and"|"or", "rules":[rule, ...]}   1..50 children
--   {"op":"not", "rule": rule}
--   {"type":"has_label",         "label_id":"<uuid>"}
--   {"type":"attended_event",    "event_id":"<uuid>", "include_registered":bool?}
--   {"type":"applied_to_school", "program_id":"<uuid>"|null?, "statuses":[text]?}
--   {"type":"in_country",        "countries":[text]}   (case- and space-insensitive)
--   {"type":"opened_within",     "days":1..3650}
--   {"type":"clicked_within",    "days":1..3650}
--   {"type":"in_list",           "list_id":"<uuid>"}    ("not in list" = not + in_list)
--   {"type":"consent_basis",     "values":["consent"|"existing_relationship"|"legacy_unverified"|"unknown"]}
-- Unknown keys are rejected. At most 5 levels of nesting.
CREATE OR REPLACE FUNCTION public.segment_rule_is_valid(p_rule jsonb, p_depth integer DEFAULT 0)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
DECLARE
  v_uuid constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_keys text[];
  v_child jsonb;
  v_n integer;
BEGIN
  IF p_rule IS NULL OR jsonb_typeof(p_rule) <> 'object' OR p_depth > 5 THEN
    RETURN false;
  END IF;
  SELECT array_agg(k ORDER BY k) INTO v_keys FROM jsonb_object_keys(p_rule) AS k;

  IF p_rule ? 'op' THEN
    IF p_rule->>'op' IN ('and', 'or') THEN
      IF v_keys <> ARRAY['op', 'rules'] OR jsonb_typeof(p_rule->'rules') <> 'array' THEN
        RETURN false;
      END IF;
      v_n := jsonb_array_length(p_rule->'rules');
      IF v_n < 1 OR v_n > 50 THEN RETURN false; END IF;
      FOR v_child IN SELECT jsonb_array_elements(p_rule->'rules') LOOP
        IF NOT public.segment_rule_is_valid(v_child, p_depth + 1) THEN RETURN false; END IF;
      END LOOP;
      RETURN true;
    ELSIF p_rule->>'op' = 'not' THEN
      RETURN v_keys = ARRAY['op', 'rule'] AND public.segment_rule_is_valid(p_rule->'rule', p_depth + 1);
    END IF;
    RETURN false;
  END IF;

  CASE p_rule->>'type'
    WHEN 'has_label' THEN
      RETURN v_keys = ARRAY['label_id', 'type']
         AND jsonb_typeof(p_rule->'label_id') = 'string' AND (p_rule->>'label_id') ~ v_uuid;
    WHEN 'in_list' THEN
      RETURN v_keys = ARRAY['list_id', 'type']
         AND jsonb_typeof(p_rule->'list_id') = 'string' AND (p_rule->>'list_id') ~ v_uuid;
    WHEN 'attended_event' THEN
      RETURN v_keys <@ ARRAY['event_id', 'include_registered', 'type'] AND p_rule ? 'event_id'
         AND jsonb_typeof(p_rule->'event_id') = 'string' AND (p_rule->>'event_id') ~ v_uuid
         AND (NOT p_rule ? 'include_registered' OR jsonb_typeof(p_rule->'include_registered') = 'boolean');
    WHEN 'applied_to_school' THEN
      RETURN v_keys <@ ARRAY['program_id', 'statuses', 'type']
         AND (NOT p_rule ? 'program_id'
              OR jsonb_typeof(p_rule->'program_id') = 'null'
              OR (jsonb_typeof(p_rule->'program_id') = 'string' AND (p_rule->>'program_id') ~ v_uuid))
         AND (NOT p_rule ? 'statuses'
              OR (jsonb_typeof(p_rule->'statuses') = 'array'
                  AND jsonb_array_length(p_rule->'statuses') BETWEEN 1 AND 20
                  AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_rule->'statuses') e
                                   WHERE jsonb_typeof(e) <> 'string'
                                      OR length(e #>> '{}') NOT BETWEEN 1 AND 50)));
    WHEN 'in_country' THEN
      RETURN v_keys = ARRAY['countries', 'type']
         AND jsonb_typeof(p_rule->'countries') = 'array'
         AND jsonb_array_length(p_rule->'countries') BETWEEN 1 AND 50
         AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_rule->'countries') e
                          WHERE jsonb_typeof(e) <> 'string'
                             OR length(btrim(e #>> '{}')) NOT BETWEEN 1 AND 100);
    WHEN 'opened_within', 'clicked_within' THEN
      RETURN v_keys = ARRAY['days', 'type']
         AND jsonb_typeof(p_rule->'days') = 'number'
         AND (p_rule->>'days') ~ '^[0-9]+$'
         AND (p_rule->>'days')::numeric BETWEEN 1 AND 3650;
    WHEN 'consent_basis' THEN
      RETURN v_keys = ARRAY['type', 'values']
         AND jsonb_typeof(p_rule->'values') = 'array'
         AND jsonb_array_length(p_rule->'values') BETWEEN 1 AND 4
         AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_rule->'values') e
                          WHERE jsonb_typeof(e) <> 'string'
                             OR (e #>> '{}') NOT IN ('consent', 'existing_relationship', 'legacy_unverified', 'unknown'));
    ELSE
      RETURN false;
  END CASE;
END $$;

COMMENT ON FUNCTION public.segment_rule_is_valid(jsonb, integer) IS
  'True when a segment rule has the shape in migration 505 / docs/contracts/comms-segments.md. Used by segments_rule_valid.';

-- ── 2. segments ──
CREATE TABLE IF NOT EXISTS public.segments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  description text,
  rule        jsonb NOT NULL,
  archived    boolean NOT NULL DEFAULT false,
  created_by  uuid DEFAULT auth.uid() REFERENCES public.users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.segments DROP CONSTRAINT IF EXISTS segments_rule_valid;
ALTER TABLE public.segments ADD CONSTRAINT segments_rule_valid
  CHECK (public.segment_rule_is_valid(rule));

CREATE INDEX IF NOT EXISTS idx_segments_created_by ON public.segments (created_by) WHERE created_by IS NOT NULL;

DROP TRIGGER IF EXISTS set_updated_at ON public.segments;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.segments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.segments ENABLE ROW LEVEL SECURITY;

-- Read: the campaigns "manage" set plus campaigns.read. Narrower than
-- campaigns' own "any signed-in user" read on purpose: a rule says who is
-- targeted, and non-comms users have no use for it.
DROP POLICY IF EXISTS "Comms can read segments" ON public.segments;
CREATE POLICY "Comms can read segments"
  ON public.segments FOR SELECT
  TO authenticated
  USING ((SELECT public.is_admin() OR public.has_role('comms_admin')
          OR public.has_permission('campaigns.read')
          OR public.has_permission('communications.send_emails')
          OR public.has_permission('communications.send_announcements')
          OR public.has_permission('communications.manage_templates')
          OR public.has_permission('campaigns.draft')));

-- Write: exactly who may manage campaigns and campaign_labels.
DROP POLICY IF EXISTS "Comms can manage segments" ON public.segments;
CREATE POLICY "Comms can manage segments"
  ON public.segments FOR ALL
  TO authenticated
  USING ((SELECT public.is_admin() OR public.has_role('comms_admin')
          OR public.has_permission('communications.send_emails')
          OR public.has_permission('communications.send_announcements')
          OR public.has_permission('communications.manage_templates')
          OR public.has_permission('campaigns.draft')))
  WITH CHECK ((SELECT public.is_admin() OR public.has_role('comms_admin')
          OR public.has_permission('communications.send_emails')
          OR public.has_permission('communications.send_announcements')
          OR public.has_permission('communications.manage_templates')
          OR public.has_permission('campaigns.draft')));

REVOKE ALL ON public.segments FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.segments TO authenticated;
GRANT ALL ON public.segments TO service_role;

COMMENT ON TABLE public.segments IS
  'Saved audience rules (migration 505); rule shape in docs/contracts/comms-segments.md. Archive rather than delete once a campaign uses one (campaign_segments RESTRICTs deletes).';

-- ── 3. Evaluating a rule ──
CREATE OR REPLACE FUNCTION public.segment_rule_contacts(p_rule jsonb)
RETURNS uuid[]
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
  v_out   uuid[];
  v_child uuid[];
  v_r     jsonb;
  v_first boolean := true;
  v_since timestamptz;
BEGIN
  IF NOT public.segment_rule_is_valid(p_rule) THEN
    RAISE EXCEPTION 'invalid segment rule' USING ERRCODE = '22023';
  END IF;

  IF p_rule->>'op' IN ('and', 'or') THEN
    FOR v_r IN SELECT jsonb_array_elements(p_rule->'rules') LOOP
      v_child := public.segment_rule_contacts(v_r);
      IF v_first THEN
        v_out := v_child;
        v_first := false;
      ELSIF p_rule->>'op' = 'and' THEN
        v_out := ARRAY(SELECT unnest(v_out) INTERSECT SELECT unnest(v_child));
      ELSE
        v_out := ARRAY(SELECT unnest(v_out) UNION SELECT unnest(v_child));
      END IF;
    END LOOP;
    RETURN ARRAY(SELECT DISTINCT unnest(coalesce(v_out, '{}')));
  END IF;

  IF p_rule->>'op' = 'not' THEN
    v_child := public.segment_rule_contacts(p_rule->'rule');
    RETURN ARRAY(SELECT c.id FROM public.contacts c EXCEPT SELECT unnest(v_child));
  END IF;

  CASE p_rule->>'type'
    WHEN 'has_label' THEN
      RETURN ARRAY(
        SELECT cl.contact_id FROM public.contact_labels cl
         WHERE cl.label_id = (p_rule->>'label_id')::uuid);

    WHEN 'in_list' THEN
      RETURN ARRAY(
        SELECT m.contact_id FROM public.contact_list_members m
         WHERE m.list_id = (p_rule->>'list_id')::uuid);

    WHEN 'attended_event' THEN
      -- Checked in: an attendance record, or a checked-in ticket on an order
      -- the contact bought (tickets carry no holder contact). Optionally
      -- confirmed registrations as well.
      RETURN ARRAY(
        SELECT a.contact_id FROM public.attendance_records a
         WHERE a.event_id = (p_rule->>'event_id')::uuid
        UNION
        SELECT o.buyer_contact_id
          FROM public.tickets t JOIN public.orders o ON o.id = t.order_id
         WHERE t.event_id = (p_rule->>'event_id')::uuid
           AND t.checked_in_at IS NOT NULL
           AND o.buyer_contact_id IS NOT NULL
        UNION
        SELECT r.contact_id FROM public.event_registrations r
         WHERE r.event_id = (p_rule->>'event_id')::uuid
           AND r.status = 'confirmed'
           AND coalesce((p_rule->>'include_registered')::boolean, false));

    WHEN 'applied_to_school' THEN
      -- application_responses has no contact_id: matched on normalised email.
      RETURN ARRAY(
        SELECT DISTINCT c.id
          FROM public.application_responses ar
          JOIN public.contacts c ON c.email_normalized = lower(btrim(ar.applicant_email))
         WHERE ar.removed_at IS NULL
           AND (p_rule->>'program_id' IS NULL OR ar.program_id = (p_rule->>'program_id')::uuid)
           AND (NOT p_rule ? 'statuses'
                OR ar.status IN (SELECT jsonb_array_elements_text(p_rule->'statuses'))));

    WHEN 'in_country' THEN
      RETURN ARRAY(
        SELECT c.id FROM public.contacts c
         WHERE lower(btrim(c.country)) IN (
           SELECT lower(btrim(x)) FROM jsonb_array_elements_text(p_rule->'countries') x));

    WHEN 'opened_within', 'clicked_within' THEN
      v_since := now() - make_interval(days => (p_rule->>'days')::integer);
      RETURN ARRAY(
        SELECT DISTINCT m.contact_id FROM public.email_messages m
         WHERE m.contact_id IS NOT NULL
           AND m.channel = 'email'
           AND CASE WHEN p_rule->>'type' = 'opened_within'
                    THEN m.opened_at >= v_since
                    ELSE m.first_clicked_at >= v_since END);

    WHEN 'consent_basis' THEN
      RETURN ARRAY(
        SELECT c.id FROM public.contacts c
         WHERE c.consent_basis IN (SELECT jsonb_array_elements_text(p_rule->'values'))
            OR (c.consent_basis IS NULL AND p_rule->'values' ? 'unknown'));
    ELSE
      RETURN '{}';
  END CASE;
END $$;

COMMENT ON FUNCTION public.segment_rule_contacts(jsonb) IS
  'Contact ids matching a segment rule (no exclusions applied). SECURITY INVOKER: only rows the caller may read count. Raises 22023 on an invalid rule.';

CREATE OR REPLACE FUNCTION public.segment_members(p_segment_id uuid)
RETURNS TABLE (contact_id uuid)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT DISTINCT x.contact_id
    FROM public.segments s
   CROSS JOIN LATERAL unnest(public.segment_rule_contacts(s.rule)) AS x(contact_id)
   WHERE s.id = p_segment_id
$$;

COMMENT ON FUNCTION public.segment_members(uuid) IS
  'Contact ids in a saved segment (no exclusions). Empty if the caller cannot read the segment. Archived segments still resolve.';

CREATE OR REPLACE FUNCTION public.segment_members_preview(p_rule jsonb, p_limit integer DEFAULT 10)
RETURNS TABLE (total integer, contact_ids uuid[])
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH m AS (
    SELECT DISTINCT x.id FROM unnest(public.segment_rule_contacts(p_rule)) AS x(id)
  )
  SELECT
    (SELECT count(*)::integer FROM m),
    ARRAY(
      SELECT m.id
        FROM m JOIN public.contacts c ON c.id = m.id
       ORDER BY lower(c.last_name), lower(c.first_name), m.id
       LIMIT greatest(0, least(coalesce(p_limit, 10), 100)))
$$;

COMMENT ON FUNCTION public.segment_members_preview(jsonb, integer) IS
  'Builder preview: how many contacts match an UNSAVED rule (no exclusions), plus the first p_limit ids (0..100, default 10) by name. Ids only; the UI reads names through contacts RLS.';

-- ── 4. Campaign audience sources ──
ALTER TABLE public.campaigns ADD COLUMN IF NOT EXISTS require_consent_basis boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.campaigns.require_consent_basis IS
  'When true, contacts whose consent_basis is NULL or legacy_unverified are excluded (reason no_consent_basis). Default false until the legacy-consent decision.';

CREATE TABLE IF NOT EXISTS public.campaign_lists (
  campaign_id uuid NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  list_id     uuid NOT NULL REFERENCES public.contact_lists(id) ON DELETE CASCADE,
  added_by    uuid DEFAULT auth.uid() REFERENCES public.users(id) ON DELETE SET NULL,
  added_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (campaign_id, list_id)
);
CREATE INDEX IF NOT EXISTS idx_campaign_lists_list ON public.campaign_lists (list_id);

CREATE TABLE IF NOT EXISTS public.campaign_segments (
  campaign_id uuid NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  segment_id  uuid NOT NULL REFERENCES public.segments(id) ON DELETE RESTRICT,
  added_by    uuid DEFAULT auth.uid() REFERENCES public.users(id) ON DELETE SET NULL,
  added_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (campaign_id, segment_id)
);
CREATE INDEX IF NOT EXISTS idx_campaign_segments_segment ON public.campaign_segments (segment_id);

ALTER TABLE public.campaign_lists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campaign_segments ENABLE ROW LEVEL SECURITY;

-- Same gates as campaign_labels.
DROP POLICY IF EXISTS "Auth users can read campaign lists" ON public.campaign_lists;
CREATE POLICY "Auth users can read campaign lists"
  ON public.campaign_lists FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL);
DROP POLICY IF EXISTS "Comms can manage campaign lists" ON public.campaign_lists;
CREATE POLICY "Comms can manage campaign lists"
  ON public.campaign_lists FOR ALL TO authenticated
  USING ((SELECT public.is_admin() OR public.has_role('comms_admin')
          OR public.has_permission('communications.send_emails')
          OR public.has_permission('communications.send_announcements')
          OR public.has_permission('communications.manage_templates')
          OR public.has_permission('campaigns.draft')))
  WITH CHECK ((SELECT public.is_admin() OR public.has_role('comms_admin')
          OR public.has_permission('communications.send_emails')
          OR public.has_permission('communications.send_announcements')
          OR public.has_permission('communications.manage_templates')
          OR public.has_permission('campaigns.draft')));

DROP POLICY IF EXISTS "Auth users can read campaign segments" ON public.campaign_segments;
CREATE POLICY "Auth users can read campaign segments"
  ON public.campaign_segments FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) IS NOT NULL);
DROP POLICY IF EXISTS "Comms can manage campaign segments" ON public.campaign_segments;
CREATE POLICY "Comms can manage campaign segments"
  ON public.campaign_segments FOR ALL TO authenticated
  USING ((SELECT public.is_admin() OR public.has_role('comms_admin')
          OR public.has_permission('communications.send_emails')
          OR public.has_permission('communications.send_announcements')
          OR public.has_permission('communications.manage_templates')
          OR public.has_permission('campaigns.draft')))
  WITH CHECK ((SELECT public.is_admin() OR public.has_role('comms_admin')
          OR public.has_permission('communications.send_emails')
          OR public.has_permission('communications.send_announcements')
          OR public.has_permission('communications.manage_templates')
          OR public.has_permission('campaigns.draft')));

REVOKE ALL ON public.campaign_lists, public.campaign_segments FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.campaign_lists, public.campaign_segments TO authenticated;
GRANT ALL ON public.campaign_lists, public.campaign_segments TO service_role;

-- ── 5. Audience v2 with reasons ──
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

-- Same columns as v1, so a sender can switch by changing the view name.
CREATE OR REPLACE VIEW public.v_campaign_audience_v2
WITH (security_invoker = true) AS
SELECT k.campaign_id, k.contact_id, c.email, c.email_normalized, c.first_name, c.last_name
  FROM public.v_campaign_audience_candidates k
  JOIN public.contacts c ON c.id = k.contact_id
 WHERE k.exclusion_reason IS NULL;

COMMENT ON VIEW public.v_campaign_audience_v2 IS
  'Campaign audience from labels + lists + segments + hand-picked contacts, minus exclusions (see v_campaign_audience_candidates). Same columns as v_campaign_audience (v1, unchanged). security_invoker.';

CREATE OR REPLACE FUNCTION public.campaign_audience_breakdown(p_campaign_id uuid)
RETURNS TABLE (reason text, contacts integer)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT coalesce(k.exclusion_reason, 'included'), count(*)::integer
    FROM public.v_campaign_audience_candidates k
   WHERE k.campaign_id = p_campaign_id
   GROUP BY 1
   ORDER BY 1
$$;

COMMENT ON FUNCTION public.campaign_audience_breakdown(uuid) IS
  'Excluded-and-why for one campaign: one row per reason (plus ''included'') with a contact count. Reasons with no contacts are omitted.';

REVOKE ALL ON public.v_campaign_audience_candidates, public.v_campaign_audience_v2 FROM anon;
GRANT SELECT ON public.v_campaign_audience_candidates, public.v_campaign_audience_v2 TO authenticated, service_role;

-- ── 6. Engagement per contact ──
-- Plain view: email_messages is ~11k rows and already indexed on
-- (contact_id, sent_at). EXPLAIN timings are in the PR.
CREATE OR REPLACE VIEW public.v_contact_engagement
WITH (security_invoker = true) AS
SELECT
  m.contact_id,
  max(m.sent_at)          AS last_sent_at,
  max(m.delivered_at)     AS last_delivered_at,
  max(m.opened_at)        AS last_opened_at,
  max(m.first_clicked_at) AS last_clicked_at,
  max(m.bounced_at)       AS last_bounced_at,
  (count(*) FILTER (WHERE m.sent_at >= now() - interval '90 days'))::integer          AS emails_sent_90d,
  (count(*) FILTER (WHERE m.sent_at >= now() - interval '90 days'
                      AND m.category = 'campaign'))::integer                           AS campaign_emails_sent_90d,
  (count(*) FILTER (WHERE m.opened_at >= now() - interval '90 days'))::integer        AS emails_opened_90d,
  (count(*) FILTER (WHERE m.first_clicked_at >= now() - interval '90 days'))::integer AS emails_clicked_90d
FROM public.email_messages m
WHERE m.contact_id IS NOT NULL
  AND m.channel = 'email'
GROUP BY m.contact_id;

COMMENT ON VIEW public.v_contact_engagement IS
  'Per-contact email engagement from the email_messages ledger (all categories; campaign_emails_sent_90d counts campaigns only). Clicks use first_clicked_at per message. security_invoker.';

REVOKE ALL ON public.v_contact_engagement FROM anon;
GRANT SELECT ON public.v_contact_engagement TO authenticated, service_role;

-- ── 7. Function privileges: no anon ──
REVOKE ALL ON FUNCTION public.segment_rule_is_valid(jsonb, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.segment_rule_contacts(jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.segment_members(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.segment_members_preview(jsonb, integer) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.campaign_audience_breakdown(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.segment_rule_is_valid(jsonb, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.segment_rule_contacts(jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.segment_members(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.segment_members_preview(jsonb, integer) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.campaign_audience_breakdown(uuid) TO authenticated, service_role;
