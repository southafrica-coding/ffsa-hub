-- ============================================================
-- FFSA Hub — Consent backfill for existing contacts (NOT a migration)
-- ------------------------------------------------------------
-- Fills contacts.consent_basis / consent_source / consent_at (migration 502)
-- for contacts that predate consent tracking. Lives in supabase/scripts/, so
-- it never runs automatically. DO NOT RUN until Jack has decided how legacy
-- consent is handled; the switches below exist for exactly that decision.
--
-- Safe by construction:
--   * DRY RUN BY DEFAULT: it ends in ROLLBACK and prints the counts it would
--     have written. It only commits when you pass  -v apply=1
--   * Idempotent: every step updates only rows where consent_basis IS NULL, so
--     a second run changes nothing and never overwrites a value that staff or
--     the subscribe flow set.
--   * One transaction. Contacts without an email address are skipped (they
--     cannot be mailed, so a consent label would mean nothing).
--   * updated_at is NOT bumped (the set_updated_at trigger is disabled for the
--     transaction): this is provenance metadata, not an edit by a person.
--
-- Usage (psql; every switch is optional, defaults shown):
--
--   psql "$DB" -v ON_ERROR_STOP=1 \
--        -v use_event_evidence=on \
--        -v use_order_consent=on \
--        -v mark_existing_relationship=off \
--        -v mark_remaining_legacy=off \
--        -v apply=0 \
--        -f supabase/scripts/comms/consent_backfill.sql
--
-- Steps, in precedence order (a contact is labelled by the FIRST step that
-- matches; the later steps only see what is still NULL):
--
--   1. use_event_evidence (default on)
--        Earliest consent_events row of kind opted_in / confirmed.
--        basis 'consent', source mapped from consent_events.source
--        (web_form->form_opt_in, event_signup->event_checkin,
--         application->school_application, donation->donation,
--         staff_entry->admin, import->import; anything else -> no source),
--        at = that event's time.
--   2. use_order_consent (default on)
--        Contacts who ticked the marketing box on a ticket order
--        (orders.marketing_consent = true, any status except cancelled):
--        basis 'consent', source 'ticket_purchase', at = their earliest such
--        order's created_at. This is a recorded opt-in, so it is evidence
--        rather than an assumption.
--   3. mark_existing_relationship (default OFF - Jack's decision)
--        Contacts with a paid/invoiced ticket order, a confirmed event
--        registration, an attendance record, or a submitted school
--        application (matched on email), or whose import source says
--        ticket:/application: : basis 'existing_relationship', source
--        ticket_purchase / event_checkin / school_application, at = the
--        earliest such record.
--   4. mark_remaining_legacy (default OFF - Jack's decision)
--        Everyone still NULL: basis 'legacy_unverified'; source 'import' for
--        contacts whose source starts with csv:, otherwise none; at stays NULL.
--
-- What stays NULL when steps 3 and 4 are off is the honest "unknown".
-- No real data is stored in this file.
-- ============================================================

\if :{?use_event_evidence}
\else
  \set use_event_evidence on
\endif
\if :{?use_order_consent}
\else
  \set use_order_consent on
\endif
\if :{?mark_existing_relationship}
\else
  \set mark_existing_relationship off
\endif
\if :{?mark_remaining_legacy}
\else
  \set mark_remaining_legacy off
\endif
\if :{?apply}
\else
  \set apply 0
\endif

BEGIN;

-- Keep updated_at honest (re-enabled before COMMIT/ROLLBACK).
ALTER TABLE public.contacts DISABLE TRIGGER set_updated_at;

-- ── Classify every contact that has an email and no basis yet ──
CREATE TEMP TABLE _cb_class ON COMMIT DROP AS
WITH
ev AS (
  SELECT DISTINCT ON (e.contact_id)
         e.contact_id,
         e.at,
         CASE e.source
           WHEN 'web_form'     THEN 'form_opt_in'
           WHEN 'event_signup' THEN 'event_checkin'
           WHEN 'application'  THEN 'school_application'
           WHEN 'donation'     THEN 'donation'
           WHEN 'staff_entry'  THEN 'admin'
           WHEN 'import'       THEN 'import'
           ELSE NULL
         END AS src
  FROM public.consent_events e
  WHERE e.kind IN ('opted_in', 'confirmed')
  ORDER BY e.contact_id, e.at, e.created_at
),
ord AS (
  SELECT o.buyer_contact_id AS contact_id, min(o.created_at) AS at
  FROM public.orders o
  WHERE o.marketing_consent IS TRUE
    AND o.status <> 'cancelled'
    AND o.buyer_contact_id IS NOT NULL
  GROUP BY o.buyer_contact_id
),
rel AS (
  SELECT DISTINCT ON (contact_id) contact_id, at, src
  FROM (
    SELECT o.buyer_contact_id AS contact_id,
           COALESCE(o.paid_at, o.created_at) AS at,
           'ticket_purchase'::text AS src, 1 AS pri
      FROM public.orders o
     WHERE o.status IN ('paid', 'invoiced') AND o.buyer_contact_id IS NOT NULL
    UNION ALL
    SELECT r.contact_id, r.registered_at, 'ticket_purchase', 2
      FROM public.event_registrations r
     WHERE r.status = 'confirmed' AND r.contact_id IS NOT NULL
    UNION ALL
    SELECT a.contact_id, a.checked_in_at, 'event_checkin', 3
      FROM public.attendance_records a
     WHERE a.contact_id IS NOT NULL AND a.checked_in_at IS NOT NULL
    UNION ALL
    SELECT c.id, ar.submitted_at, 'school_application', 4
      FROM public.application_responses ar
      JOIN public.contacts c
        ON c.email_normalized = lower(btrim(ar.applicant_email))
     WHERE ar.submitted_at IS NOT NULL AND ar.removed_at IS NULL
    UNION ALL
    SELECT c.id, c.created_at, 'ticket_purchase', 5
      FROM public.contacts c WHERE c.source LIKE 'ticket:%'
    UNION ALL
    SELECT c.id, c.created_at, 'school_application', 6
      FROM public.contacts c WHERE c.source LIKE 'application:%'
  ) x
  ORDER BY contact_id, at, pri
)
SELECT
  c.id AS contact_id,
  CASE
    WHEN ev.contact_id  IS NOT NULL THEN 'event_evidence'
    WHEN ord.contact_id IS NOT NULL THEN 'order_consent'
    WHEN rel.contact_id IS NOT NULL THEN 'existing_relationship'
    ELSE 'legacy'
  END AS bucket,
  CASE
    WHEN ev.contact_id  IS NOT NULL THEN 'consent'
    WHEN ord.contact_id IS NOT NULL THEN 'consent'
    WHEN rel.contact_id IS NOT NULL THEN 'existing_relationship'
    ELSE 'legacy_unverified'
  END AS basis,
  CASE
    WHEN ev.contact_id  IS NOT NULL THEN ev.src
    WHEN ord.contact_id IS NOT NULL THEN 'ticket_purchase'
    WHEN rel.contact_id IS NOT NULL THEN rel.src
    WHEN c.source LIKE 'csv:%'      THEN 'import'
    ELSE NULL
  END AS src,
  CASE
    WHEN ev.contact_id  IS NOT NULL THEN ev.at
    WHEN ord.contact_id IS NOT NULL THEN ord.at
    WHEN rel.contact_id IS NOT NULL THEN rel.at
    ELSE NULL
  END AS at
FROM public.contacts c
LEFT JOIN ev  ON ev.contact_id  = c.id
LEFT JOIN ord ON ord.contact_id = c.id
LEFT JOIN rel ON rel.contact_id = c.id
WHERE c.consent_basis IS NULL
  AND c.email IS NOT NULL;

-- ── Apply the steps the switches allow ──
UPDATE public.contacts c
   SET consent_basis = k.basis, consent_source = k.src, consent_at = k.at
  FROM _cb_class k
 WHERE c.id = k.contact_id
   AND c.consent_basis IS NULL
   AND k.bucket = 'event_evidence'
   AND :'use_event_evidence' = 'on';

UPDATE public.contacts c
   SET consent_basis = k.basis, consent_source = k.src, consent_at = k.at
  FROM _cb_class k
 WHERE c.id = k.contact_id
   AND c.consent_basis IS NULL
   AND k.bucket = 'order_consent'
   AND :'use_order_consent' = 'on';

UPDATE public.contacts c
   SET consent_basis = k.basis, consent_source = k.src, consent_at = k.at
  FROM _cb_class k
 WHERE c.id = k.contact_id
   AND c.consent_basis IS NULL
   AND k.bucket = 'existing_relationship'
   AND :'mark_existing_relationship' = 'on';

UPDATE public.contacts c
   SET consent_basis = k.basis, consent_source = k.src, consent_at = k.at
  FROM _cb_class k
 WHERE c.id = k.contact_id
   AND c.consent_basis IS NULL
   AND k.bucket = 'legacy'
   AND :'mark_remaining_legacy' = 'on';

ALTER TABLE public.contacts ENABLE TRIGGER set_updated_at;

-- ── Report (counts only) ──
\echo 'Candidates by bucket (contacts with an email and no basis before this run):'
SELECT bucket, count(*) AS contacts FROM _cb_class GROUP BY bucket ORDER BY bucket;

\echo 'Contacts by consent_basis / consent_source after this run (before commit):'
SELECT consent_basis, consent_source, count(*) AS contacts
  FROM public.contacts GROUP BY 1, 2 ORDER BY 1 NULLS FIRST, 2 NULLS FIRST;

\if :apply
  \echo 'apply=1: COMMIT'
  COMMIT;
\else
  \echo 'DRY RUN (apply not set): ROLLBACK. Re-run with -v apply=1 to keep these changes.'
  ROLLBACK;
\endif
