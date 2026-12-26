-- 546_canonical_people_linking_phase1.sql
-- Canonical People Linking — Phase 1 (Additive, Non-Breaking; DO NOT APPLY to prod without Jack's OK)
--
-- Scope:
--   1. Add nullable contact_id (or hub_contact_id / referee_contact_id) UUID FKs
--      referencing public.contacts(id) ON DELETE SET NULL + partial B-tree indexes
--      on 11 disconnected module tables:
--        - library_persons.contact_id
--        - store_orders.contact_id
--        - store_entitlements.contact_id
--        - store_paperback_interests.contact_id
--        - missio_serve_people.contact_id
--        - prayer_set_people.contact_id
--        - household_members.contact_id
--        - donor_statement_lines.hub_contact_id (preserves existing text Xero contact_id)
--        - vehicle_booking_drivers.contact_id
--        - reference_requests.referee_contact_id
--        - ffx_track_intent_surveys.contact_id
--   2. Add missing partial indexes on existing contact link columns:
--        - users.contact_id
--        - missio_serve_submissions.contact_id
--      (orders.buyer_contact_id already has idx_orders_buyer_contact from 057;
--       no duplicate index is created.)
--   3. Create read-only aggregate view public.v_canonical_contact_link_coverage
--      (security_invoker = true, aggregate counts only, zero PII).
--   4. Create opt-in safe backfill RPC public.backfill_canonical_contact_links(
--      p_dry_run boolean DEFAULT true, p_tables text[] DEFAULT NULL)
--      - NEVER runs automatically during migration apply.
--      - Admin / service_role only.
--      - Strictly exact 1:1 normalized email matches via public.contact_emails
--        (plus transitive user_id -> users.contact_id where applicable).
--      - Skips ambiguous (>1 contact) emails and already-linked rows.
--      - household_members: never links children (relationship = 'child') or
--        rows whose date_of_birth is under 18 (POPIA minor invariant).
--      - Dry run projects users.contact_id that the users step of the same call
--        would set, so transitive counts match the real run.
--      - Caller gate uses only unspoofable role state (session_user, the role
--        GUC set by SET ROLE) or public.is_admin(); JWT claim GUCs are ignored.
--      - Never creates, deletes, or merges contacts automatically.
--
-- Idempotent. No bare BEGIN/COMMIT.
-- Rollback: supabase/rollbacks/546_canonical_people_linking_phase1.sql

SET lock_timeout = '5s';

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. Additive nullable contact FK columns + partial indexes
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE public.library_persons
  ADD COLUMN IF NOT EXISTS contact_id uuid REFERENCES public.contacts (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_library_persons_contact_id
  ON public.library_persons (contact_id) WHERE contact_id IS NOT NULL;

ALTER TABLE public.store_orders
  ADD COLUMN IF NOT EXISTS contact_id uuid REFERENCES public.contacts (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_store_orders_contact_id
  ON public.store_orders (contact_id) WHERE contact_id IS NOT NULL;

ALTER TABLE public.store_entitlements
  ADD COLUMN IF NOT EXISTS contact_id uuid REFERENCES public.contacts (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_store_entitlements_contact_id
  ON public.store_entitlements (contact_id) WHERE contact_id IS NOT NULL;

ALTER TABLE public.store_paperback_interests
  ADD COLUMN IF NOT EXISTS contact_id uuid REFERENCES public.contacts (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_store_paperback_interests_contact_id
  ON public.store_paperback_interests (contact_id) WHERE contact_id IS NOT NULL;

ALTER TABLE public.missio_serve_people
  ADD COLUMN IF NOT EXISTS contact_id uuid REFERENCES public.contacts (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_missio_serve_people_contact_id
  ON public.missio_serve_people (contact_id) WHERE contact_id IS NOT NULL;

ALTER TABLE public.prayer_set_people
  ADD COLUMN IF NOT EXISTS contact_id uuid REFERENCES public.contacts (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_prayer_set_people_contact_id
  ON public.prayer_set_people (contact_id) WHERE contact_id IS NOT NULL;

ALTER TABLE public.household_members
  ADD COLUMN IF NOT EXISTS contact_id uuid REFERENCES public.contacts (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_household_members_contact_id
  ON public.household_members (contact_id) WHERE contact_id IS NOT NULL;

-- donor_statement_lines.contact_id is TEXT holding the Xero Contact UUID;
-- use hub_contact_id for the FK to public.contacts(id) so zero existing queries break.
ALTER TABLE public.donor_statement_lines
  ADD COLUMN IF NOT EXISTS hub_contact_id uuid REFERENCES public.contacts (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_donor_statement_lines_hub_contact_id
  ON public.donor_statement_lines (hub_contact_id) WHERE hub_contact_id IS NOT NULL;

ALTER TABLE public.vehicle_booking_drivers
  ADD COLUMN IF NOT EXISTS contact_id uuid REFERENCES public.contacts (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_vehicle_booking_drivers_contact_id
  ON public.vehicle_booking_drivers (contact_id) WHERE contact_id IS NOT NULL;

ALTER TABLE public.reference_requests
  ADD COLUMN IF NOT EXISTS referee_contact_id uuid REFERENCES public.contacts (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_reference_requests_referee_contact_id
  ON public.reference_requests (referee_contact_id) WHERE referee_contact_id IS NOT NULL;

ALTER TABLE public.ffx_track_intent_surveys
  ADD COLUMN IF NOT EXISTS contact_id uuid REFERENCES public.contacts (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_ffx_track_intent_surveys_contact_id
  ON public.ffx_track_intent_surveys (contact_id) WHERE contact_id IS NOT NULL;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. Partial indexes on existing contact link columns
-- ─────────────────────────────────────────────────────────────────────────────

CREATE INDEX IF NOT EXISTS idx_users_contact_id
  ON public.users (contact_id) WHERE contact_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_missio_serve_submissions_contact_id
  ON public.missio_serve_submissions (contact_id) WHERE contact_id IS NOT NULL;

-- idx_orders_buyer_contact (057) already covers orders (buyer_contact_id)
-- WHERE buyer_contact_id IS NOT NULL. Drop the duplicate if an earlier copy of
-- this migration created it on a local/branch database.
DROP INDEX IF EXISTS public.idx_orders_buyer_contact_id;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Read-only aggregate coverage view (security_invoker = true, ZERO PII)
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE VIEW public.v_canonical_contact_link_coverage
WITH (security_invoker = true) AS
WITH email_map AS (
  SELECT
    email_normalized,
    count(DISTINCT contact_id) AS contact_count
  FROM public.contact_emails
  WHERE email_normalized IS NOT NULL AND email_normalized <> ''
  GROUP BY email_normalized
)
SELECT
  'users'::text AS table_name,
  'contact_id'::text AS link_column,
  count(*)::bigint AS total_rows,
  count(u.contact_id)::bigint AS linked_rows,
  count(*) FILTER (WHERE u.contact_id IS NULL)::bigint AS unlinked_rows,
  count(*) FILTER (WHERE u.contact_id IS NULL AND em.contact_count = 1)::bigint AS exact_email_matchable,
  count(*) FILTER (WHERE u.contact_id IS NULL AND em.contact_count > 1)::bigint AS ambiguous_email_matches
FROM public.users u
LEFT JOIN email_map em ON em.email_normalized = lower(trim(u.email))

UNION ALL
SELECT
  'library_persons', 'contact_id',
  count(*)::bigint,
  count(lp.contact_id)::bigint,
  count(*) FILTER (WHERE lp.contact_id IS NULL)::bigint,
  count(*) FILTER (WHERE lp.contact_id IS NULL AND em.contact_count = 1)::bigint,
  count(*) FILTER (WHERE lp.contact_id IS NULL AND em.contact_count > 1)::bigint
FROM public.library_persons lp
LEFT JOIN email_map em ON em.email_normalized = lp.email_normalized

UNION ALL
SELECT
  'store_orders', 'contact_id',
  count(*)::bigint,
  count(so.contact_id)::bigint,
  count(*) FILTER (WHERE so.contact_id IS NULL)::bigint,
  count(*) FILTER (WHERE so.contact_id IS NULL AND em.contact_count = 1)::bigint,
  count(*) FILTER (WHERE so.contact_id IS NULL AND em.contact_count > 1)::bigint
FROM public.store_orders so
LEFT JOIN email_map em ON em.email_normalized = lower(trim(so.buyer_email))

UNION ALL
SELECT
  'store_entitlements', 'contact_id',
  count(*)::bigint,
  count(se.contact_id)::bigint,
  count(*) FILTER (WHERE se.contact_id IS NULL)::bigint,
  count(*) FILTER (WHERE se.contact_id IS NULL AND em.contact_count = 1)::bigint,
  count(*) FILTER (WHERE se.contact_id IS NULL AND em.contact_count > 1)::bigint
FROM public.store_entitlements se
LEFT JOIN email_map em ON em.email_normalized = lower(trim(se.email))

UNION ALL
SELECT
  'store_paperback_interests', 'contact_id',
  count(*)::bigint,
  count(spi.contact_id)::bigint,
  count(*) FILTER (WHERE spi.contact_id IS NULL)::bigint,
  count(*) FILTER (WHERE spi.contact_id IS NULL AND em.contact_count = 1)::bigint,
  count(*) FILTER (WHERE spi.contact_id IS NULL AND em.contact_count > 1)::bigint
FROM public.store_paperback_interests spi
LEFT JOIN email_map em ON em.email_normalized = lower(trim(spi.email))

UNION ALL
SELECT
  'missio_serve_submissions', 'contact_id',
  count(*)::bigint,
  count(mss.contact_id)::bigint,
  count(*) FILTER (WHERE mss.contact_id IS NULL)::bigint,
  count(*) FILTER (WHERE mss.contact_id IS NULL AND em.contact_count = 1)::bigint,
  count(*) FILTER (WHERE mss.contact_id IS NULL AND em.contact_count > 1)::bigint
FROM public.missio_serve_submissions mss
LEFT JOIN email_map em ON em.email_normalized = lower(trim(mss.submitter_email))

UNION ALL
SELECT
  'missio_serve_people', 'contact_id',
  count(*)::bigint,
  count(msp.contact_id)::bigint,
  count(*) FILTER (WHERE msp.contact_id IS NULL)::bigint,
  count(*) FILTER (WHERE msp.contact_id IS NULL AND em.contact_count = 1)::bigint,
  count(*) FILTER (WHERE msp.contact_id IS NULL AND em.contact_count > 1)::bigint
FROM public.missio_serve_people msp
LEFT JOIN email_map em ON em.email_normalized = lower(trim(msp.email))

UNION ALL
SELECT
  'orders', 'buyer_contact_id',
  count(*)::bigint,
  count(o.buyer_contact_id)::bigint,
  count(*) FILTER (WHERE o.buyer_contact_id IS NULL)::bigint,
  count(*) FILTER (WHERE o.buyer_contact_id IS NULL AND em.contact_count = 1)::bigint,
  count(*) FILTER (WHERE o.buyer_contact_id IS NULL AND em.contact_count > 1)::bigint
FROM public.orders o
LEFT JOIN email_map em ON em.email_normalized = lower(trim(o.buyer_email))

UNION ALL
SELECT
  'prayer_set_people', 'contact_id',
  count(*)::bigint,
  count(psp.contact_id)::bigint,
  count(*) FILTER (WHERE psp.contact_id IS NULL)::bigint,
  count(*) FILTER (WHERE psp.contact_id IS NULL AND em.contact_count = 1)::bigint,
  count(*) FILTER (WHERE psp.contact_id IS NULL AND em.contact_count > 1)::bigint
FROM public.prayer_set_people psp
LEFT JOIN email_map em ON em.email_normalized = lower(trim(psp.email))

UNION ALL
SELECT
  'household_members', 'contact_id',
  count(*)::bigint,
  count(hm.contact_id)::bigint,
  count(*) FILTER (WHERE hm.contact_id IS NULL)::bigint,
  count(*) FILTER (WHERE hm.contact_id IS NULL AND em.contact_count = 1
                     AND lower(btrim(coalesce(hm.relationship, ''))) <> 'child'
                     AND (hm.date_of_birth IS NULL OR hm.date_of_birth <= (current_date - interval '18 years')::date))::bigint,
  count(*) FILTER (WHERE hm.contact_id IS NULL AND em.contact_count > 1
                     AND lower(btrim(coalesce(hm.relationship, ''))) <> 'child'
                     AND (hm.date_of_birth IS NULL OR hm.date_of_birth <= (current_date - interval '18 years')::date))::bigint
FROM public.household_members hm
LEFT JOIN email_map em ON em.email_normalized = hm.email_normalized

UNION ALL
SELECT
  'donor_statement_lines', 'hub_contact_id',
  count(*)::bigint,
  count(dsl.hub_contact_id)::bigint,
  count(*) FILTER (WHERE dsl.hub_contact_id IS NULL)::bigint,
  count(*) FILTER (WHERE dsl.hub_contact_id IS NULL AND em.contact_count = 1)::bigint,
  count(*) FILTER (WHERE dsl.hub_contact_id IS NULL AND em.contact_count > 1)::bigint
FROM public.donor_statement_lines dsl
LEFT JOIN email_map em ON em.email_normalized = lower(trim(dsl.email))

UNION ALL
SELECT
  'vehicle_booking_drivers', 'contact_id',
  count(*)::bigint,
  count(vbd.contact_id)::bigint,
  count(*) FILTER (WHERE vbd.contact_id IS NULL)::bigint,
  count(*) FILTER (WHERE vbd.contact_id IS NULL AND em.contact_count = 1)::bigint,
  count(*) FILTER (WHERE vbd.contact_id IS NULL AND em.contact_count > 1)::bigint
FROM public.vehicle_booking_drivers vbd
LEFT JOIN email_map em ON em.email_normalized = lower(trim(vbd.email))

UNION ALL
SELECT
  'reference_requests', 'referee_contact_id',
  count(*)::bigint,
  count(rr.referee_contact_id)::bigint,
  count(*) FILTER (WHERE rr.referee_contact_id IS NULL)::bigint,
  count(*) FILTER (WHERE rr.referee_contact_id IS NULL AND em.contact_count = 1)::bigint,
  count(*) FILTER (WHERE rr.referee_contact_id IS NULL AND em.contact_count > 1)::bigint
FROM public.reference_requests rr
LEFT JOIN email_map em ON em.email_normalized = lower(trim(rr.referee_email))

UNION ALL
SELECT
  'ffx_track_intent_surveys', 'contact_id',
  count(*)::bigint,
  count(f.contact_id)::bigint,
  count(*) FILTER (WHERE f.contact_id IS NULL)::bigint,
  count(*) FILTER (WHERE f.contact_id IS NULL AND em.contact_count = 1)::bigint,
  count(*) FILTER (WHERE f.contact_id IS NULL AND em.contact_count > 1)::bigint
FROM public.ffx_track_intent_surveys f
LEFT JOIN email_map em ON em.email_normalized = lower(trim(f.email));

-- F7: aggregate counts across all 14 tables are for service_role / direct admin
-- SQL only. Default privileges would otherwise let every signed-in user read it.
REVOKE ALL ON public.v_canonical_contact_link_coverage FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.v_canonical_contact_link_coverage TO service_role;

COMMENT ON VIEW public.v_canonical_contact_link_coverage IS
  'Read-only aggregate contact link coverage across FFSAHUB modules (security_invoker = true, zero PII). SELECT granted to service_role only.';

-- ─────────────────────────────────────────────────────────────────────────────
-- 4. Opt-in safe backfill RPC (NEVER auto-run on apply; admin/service_role only)
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.backfill_canonical_contact_links(
  p_dry_run boolean DEFAULT true,
  p_tables  text[]  DEFAULT NULL
)
RETURNS TABLE (
  target_table       text,
  exact_matches      bigint,
  ambiguous_skipped  bigint,
  updated_rows       bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_allowed     boolean := false;
  v_caller_role text;
  v_exact   bigint;
  v_ambig   bigint;
  v_updated bigint;
  v_tbl     text;
  v_all_tables constant text[] := ARRAY[
    'users',
    'library_persons',
    'store_orders',
    'store_entitlements',
    'store_paperback_interests',
    'missio_serve_submissions',
    'missio_serve_people',
    'orders',
    'prayer_set_people',
    'household_members',
    'donor_statement_lines',
    'vehicle_booking_drivers',
    'reference_requests',
    'ffx_track_intent_surveys'
  ];
BEGIN
  -- Unspoofable caller identity only:
  --   * role GUC: 'none' unless SET ROLE ran; SET ROLE requires membership in
  --     the target role, so it cannot be forged. PostgREST uses SET ROLE.
  --   * session_user: the login role, used only when no SET ROLE is active.
  -- request.jwt.claim.role / request.jwt.claims are deliberately NOT trusted:
  -- any session can SET them.
  v_caller_role := CASE
    WHEN coalesce(current_setting('role', true), 'none') <> 'none' THEN current_setting('role', true)
    ELSE session_user
  END;
  -- Effective role = the SET ROLE role when one is active, otherwise the login
  -- role. session_user alone is NOT accepted: a superuser session that did
  -- SET ROLE authenticated must be judged as authenticated.
  IF v_caller_role IN ('postgres', 'supabase_admin', 'service_role')
     OR public.is_admin() THEN
    v_allowed := true;
  END IF;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Permission denied: admin or service_role required'
      USING ERRCODE = '42501';
  END IF;

  FOREACH v_tbl IN ARRAY v_all_tables LOOP
    IF p_tables IS NOT NULL AND NOT (v_tbl = ANY(p_tables)) THEN
      CONTINUE;
    END IF;

    v_exact := 0;
    v_ambig := 0;
    v_updated := 0;

    IF v_tbl = 'users' THEN
      WITH em AS (
        SELECT email_normalized, count(DISTINCT contact_id) AS cnt, min(contact_id::text)::uuid AS cid
        FROM public.contact_emails
        WHERE email_normalized IS NOT NULL AND email_normalized <> ''
        GROUP BY email_normalized
      )
      SELECT
        count(*) FILTER (WHERE em.cnt = 1),
        count(*) FILTER (WHERE em.cnt > 1)
      INTO v_exact, v_ambig
      FROM public.users u
      JOIN em ON em.email_normalized = lower(trim(u.email))
      WHERE u.contact_id IS NULL;

      IF NOT p_dry_run AND v_exact > 0 THEN
        WITH em AS (
          SELECT email_normalized, min(contact_id::text)::uuid AS cid
          FROM public.contact_emails
          WHERE email_normalized IS NOT NULL AND email_normalized <> ''
          GROUP BY email_normalized
          HAVING count(DISTINCT contact_id) = 1
        )
        UPDATE public.users u
           SET contact_id = em.cid
          FROM em
         WHERE u.contact_id IS NULL
           AND em.email_normalized = lower(trim(u.email));
        GET DIAGNOSTICS v_updated = ROW_COUNT;
      END IF;

    ELSIF v_tbl = 'library_persons' THEN
      WITH em AS (
        SELECT email_normalized, count(DISTINCT contact_id) AS cnt
        FROM public.contact_emails
        WHERE email_normalized IS NOT NULL AND email_normalized <> ''
        GROUP BY email_normalized
      )
      SELECT count(*) FILTER (WHERE em.cnt = 1), count(*) FILTER (WHERE em.cnt > 1)
      INTO v_exact, v_ambig
      FROM public.library_persons t
      JOIN em ON em.email_normalized = t.email_normalized
      WHERE t.contact_id IS NULL;

      IF NOT p_dry_run AND v_exact > 0 THEN
        WITH em AS (
          SELECT email_normalized, min(contact_id::text)::uuid AS cid
          FROM public.contact_emails
          WHERE email_normalized IS NOT NULL AND email_normalized <> ''
          GROUP BY email_normalized HAVING count(DISTINCT contact_id) = 1
        )
        UPDATE public.library_persons t
           SET contact_id = em.cid
          FROM em
         WHERE t.contact_id IS NULL AND em.email_normalized = t.email_normalized;
        GET DIAGNOSTICS v_updated = ROW_COUNT;
      END IF;

    ELSIF v_tbl = 'store_orders' THEN
      WITH em AS (
        SELECT email_normalized, count(DISTINCT contact_id) AS cnt
        FROM public.contact_emails
        WHERE email_normalized IS NOT NULL AND email_normalized <> ''
        GROUP BY email_normalized
      )
      SELECT count(*) FILTER (WHERE em.cnt = 1), count(*) FILTER (WHERE em.cnt > 1)
      INTO v_exact, v_ambig
      FROM public.store_orders t
      JOIN em ON em.email_normalized = lower(trim(t.buyer_email))
      WHERE t.contact_id IS NULL;

      IF NOT p_dry_run AND v_exact > 0 THEN
        WITH em AS (
          SELECT email_normalized, min(contact_id::text)::uuid AS cid
          FROM public.contact_emails
          WHERE email_normalized IS NOT NULL AND email_normalized <> ''
          GROUP BY email_normalized HAVING count(DISTINCT contact_id) = 1
        )
        UPDATE public.store_orders t
           SET contact_id = em.cid
          FROM em
         WHERE t.contact_id IS NULL AND em.email_normalized = lower(trim(t.buyer_email));
        GET DIAGNOSTICS v_updated = ROW_COUNT;
      END IF;

    ELSIF v_tbl = 'store_entitlements' THEN
      WITH em AS (
        SELECT email_normalized, count(DISTINCT contact_id) AS cnt
        FROM public.contact_emails
        WHERE email_normalized IS NOT NULL AND email_normalized <> ''
        GROUP BY email_normalized
      )
      SELECT count(*) FILTER (WHERE em.cnt = 1), count(*) FILTER (WHERE em.cnt > 1)
      INTO v_exact, v_ambig
      FROM public.store_entitlements t
      JOIN em ON em.email_normalized = lower(trim(t.email))
      WHERE t.contact_id IS NULL;

      IF NOT p_dry_run AND v_exact > 0 THEN
        WITH em AS (
          SELECT email_normalized, min(contact_id::text)::uuid AS cid
          FROM public.contact_emails
          WHERE email_normalized IS NOT NULL AND email_normalized <> ''
          GROUP BY email_normalized HAVING count(DISTINCT contact_id) = 1
        )
        UPDATE public.store_entitlements t
           SET contact_id = em.cid
          FROM em
         WHERE t.contact_id IS NULL AND em.email_normalized = lower(trim(t.email));
        GET DIAGNOSTICS v_updated = ROW_COUNT;
      END IF;

    ELSIF v_tbl = 'store_paperback_interests' THEN
      WITH em AS (
        SELECT email_normalized, count(DISTINCT contact_id) AS cnt
        FROM public.contact_emails
        WHERE email_normalized IS NOT NULL AND email_normalized <> ''
        GROUP BY email_normalized
      )
      SELECT count(*) FILTER (WHERE em.cnt = 1), count(*) FILTER (WHERE em.cnt > 1)
      INTO v_exact, v_ambig
      FROM public.store_paperback_interests t
      JOIN em ON em.email_normalized = lower(trim(t.email))
      WHERE t.contact_id IS NULL;

      IF NOT p_dry_run AND v_exact > 0 THEN
        WITH em AS (
          SELECT email_normalized, min(contact_id::text)::uuid AS cid
          FROM public.contact_emails
          WHERE email_normalized IS NOT NULL AND email_normalized <> ''
          GROUP BY email_normalized HAVING count(DISTINCT contact_id) = 1
        )
        UPDATE public.store_paperback_interests t
           SET contact_id = em.cid
          FROM em
         WHERE t.contact_id IS NULL AND em.email_normalized = lower(trim(t.email));
        GET DIAGNOSTICS v_updated = ROW_COUNT;
      END IF;

    ELSIF v_tbl = 'missio_serve_submissions' THEN
      WITH em AS (
        SELECT email_normalized, count(DISTINCT contact_id) AS cnt
        FROM public.contact_emails
        WHERE email_normalized IS NOT NULL AND email_normalized <> ''
        GROUP BY email_normalized
      )
      SELECT count(*) FILTER (WHERE em.cnt = 1), count(*) FILTER (WHERE em.cnt > 1)
      INTO v_exact, v_ambig
      FROM public.missio_serve_submissions t
      JOIN em ON em.email_normalized = lower(trim(t.submitter_email))
      WHERE t.contact_id IS NULL;

      IF NOT p_dry_run AND v_exact > 0 THEN
        WITH em AS (
          SELECT email_normalized, min(contact_id::text)::uuid AS cid
          FROM public.contact_emails
          WHERE email_normalized IS NOT NULL AND email_normalized <> ''
          GROUP BY email_normalized HAVING count(DISTINCT contact_id) = 1
        )
        UPDATE public.missio_serve_submissions t
           SET contact_id = em.cid
          FROM em
         WHERE t.contact_id IS NULL AND em.email_normalized = lower(trim(t.submitter_email));
        GET DIAGNOSTICS v_updated = ROW_COUNT;
      END IF;

    ELSIF v_tbl = 'missio_serve_people' THEN
      WITH em AS (
        SELECT email_normalized, count(DISTINCT contact_id) AS cnt
        FROM public.contact_emails
        WHERE email_normalized IS NOT NULL AND email_normalized <> ''
        GROUP BY email_normalized
      )
      SELECT count(*) FILTER (WHERE em.cnt = 1), count(*) FILTER (WHERE em.cnt > 1)
      INTO v_exact, v_ambig
      FROM public.missio_serve_people t
      JOIN em ON em.email_normalized = lower(trim(t.email))
      WHERE t.contact_id IS NULL;

      IF NOT p_dry_run AND v_exact > 0 THEN
        WITH em AS (
          SELECT email_normalized, min(contact_id::text)::uuid AS cid
          FROM public.contact_emails
          WHERE email_normalized IS NOT NULL AND email_normalized <> ''
          GROUP BY email_normalized HAVING count(DISTINCT contact_id) = 1
        )
        UPDATE public.missio_serve_people t
           SET contact_id = em.cid
          FROM em
         WHERE t.contact_id IS NULL AND em.email_normalized = lower(trim(t.email));
        GET DIAGNOSTICS v_updated = ROW_COUNT;
      END IF;

    ELSIF v_tbl = 'orders' THEN
      WITH em AS (
        SELECT email_normalized, count(DISTINCT contact_id) AS cnt
        FROM public.contact_emails
        WHERE email_normalized IS NOT NULL AND email_normalized <> ''
        GROUP BY email_normalized
      )
      SELECT count(*) FILTER (WHERE em.cnt = 1), count(*) FILTER (WHERE em.cnt > 1)
      INTO v_exact, v_ambig
      FROM public.orders t
      JOIN em ON em.email_normalized = lower(trim(t.buyer_email))
      WHERE t.buyer_contact_id IS NULL;

      IF NOT p_dry_run AND v_exact > 0 THEN
        WITH em AS (
          SELECT email_normalized, min(contact_id::text)::uuid AS cid
          FROM public.contact_emails
          WHERE email_normalized IS NOT NULL AND email_normalized <> ''
          GROUP BY email_normalized HAVING count(DISTINCT contact_id) = 1
        )
        UPDATE public.orders t
           SET buyer_contact_id = em.cid
          FROM em
         WHERE t.buyer_contact_id IS NULL AND em.email_normalized = lower(trim(t.buyer_email));
        GET DIAGNOSTICS v_updated = ROW_COUNT;
      END IF;

    ELSIF v_tbl = 'prayer_set_people' THEN
      WITH em AS (
        SELECT email_normalized, count(DISTINCT contact_id) AS cnt
        FROM public.contact_emails
        WHERE email_normalized IS NOT NULL AND email_normalized <> ''
        GROUP BY email_normalized
      ), uem AS (
        SELECT email_normalized, min(contact_id::text)::uuid AS cid
        FROM public.contact_emails
        WHERE email_normalized IS NOT NULL AND email_normalized <> ''
        GROUP BY email_normalized
        HAVING count(DISTINCT contact_id) = 1
      )
      -- Dry run: project the users.contact_id the users step of this same call
      -- would set (exact 1:1 email match), so counts match the real run.
      SELECT count(*) FILTER (WHERE em.cnt = 1 OR coalesce(
               u.contact_id,
               CASE WHEN p_dry_run IS DISTINCT FROM false
                      AND (p_tables IS NULL OR 'users' = ANY (p_tables))
                    THEN uem.cid END
             ) IS NOT NULL),
             count(*) FILTER (WHERE em.cnt > 1 AND coalesce(
               u.contact_id,
               CASE WHEN p_dry_run IS DISTINCT FROM false
                      AND (p_tables IS NULL OR 'users' = ANY (p_tables))
                    THEN uem.cid END
             ) IS NULL)
      INTO v_exact, v_ambig
      FROM public.prayer_set_people t
      LEFT JOIN public.users u ON u.id = t.user_id
      LEFT JOIN em ON em.email_normalized = lower(trim(t.email))
      LEFT JOIN uem ON uem.email_normalized = lower(trim(u.email))
      WHERE t.contact_id IS NULL;

      IF NOT p_dry_run AND v_exact > 0 THEN
        WITH em AS (
          SELECT email_normalized, min(contact_id::text)::uuid AS cid
          FROM public.contact_emails
          WHERE email_normalized IS NOT NULL AND email_normalized <> ''
          GROUP BY email_normalized HAVING count(DISTINCT contact_id) = 1
        )
        UPDATE public.prayer_set_people t
           SET contact_id = coalesce(u.contact_id, em.cid)
          FROM public.prayer_set_people t2
          LEFT JOIN public.users u ON u.id = t2.user_id
          LEFT JOIN em ON em.email_normalized = lower(trim(t2.email))
         WHERE t.id = t2.id
           AND t.contact_id IS NULL
           AND coalesce(u.contact_id, em.cid) IS NOT NULL;
        GET DIAGNOSTICS v_updated = ROW_COUNT;
      END IF;

    ELSIF v_tbl = 'household_members' THEN
      -- Adults with linked_user_id -> users.contact_id OR exact 1:1 email match.
      -- POPIA: children (relationship = 'child') and anyone with a
      -- date_of_birth under 18 stay contact_id NULL, even with an email or
      -- linked_user_id.
      WITH em AS (
        SELECT email_normalized, count(DISTINCT contact_id) AS cnt
        FROM public.contact_emails
        WHERE email_normalized IS NOT NULL AND email_normalized <> ''
        GROUP BY email_normalized
      ), uem AS (
        SELECT email_normalized, min(contact_id::text)::uuid AS cid
        FROM public.contact_emails
        WHERE email_normalized IS NOT NULL AND email_normalized <> ''
        GROUP BY email_normalized
        HAVING count(DISTINCT contact_id) = 1
      )
      -- Dry run: project the users.contact_id the users step of this same call
      -- would set (exact 1:1 email match), so counts match the real run.
      SELECT count(*) FILTER (WHERE em.cnt = 1 OR coalesce(
               u.contact_id,
               CASE WHEN p_dry_run IS DISTINCT FROM false
                      AND (p_tables IS NULL OR 'users' = ANY (p_tables))
                    THEN uem.cid END
             ) IS NOT NULL),
             count(*) FILTER (WHERE em.cnt > 1 AND coalesce(
               u.contact_id,
               CASE WHEN p_dry_run IS DISTINCT FROM false
                      AND (p_tables IS NULL OR 'users' = ANY (p_tables))
                    THEN uem.cid END
             ) IS NULL)
      INTO v_exact, v_ambig
      FROM public.household_members t
      LEFT JOIN public.users u ON u.id = t.linked_user_id
      LEFT JOIN em ON em.email_normalized = t.email_normalized
      LEFT JOIN uem ON uem.email_normalized = lower(trim(u.email))
      WHERE t.contact_id IS NULL
        AND lower(btrim(coalesce(t.relationship, ''))) <> 'child'
        AND (t.date_of_birth IS NULL OR t.date_of_birth <= (current_date - interval '18 years')::date);

      IF NOT p_dry_run AND v_exact > 0 THEN
        WITH em AS (
          SELECT email_normalized, min(contact_id::text)::uuid AS cid
          FROM public.contact_emails
          WHERE email_normalized IS NOT NULL AND email_normalized <> ''
          GROUP BY email_normalized HAVING count(DISTINCT contact_id) = 1
        )
        UPDATE public.household_members t
           SET contact_id = coalesce(u.contact_id, em.cid)
          FROM public.household_members t2
          LEFT JOIN public.users u ON u.id = t2.linked_user_id
          LEFT JOIN em ON em.email_normalized = t2.email_normalized
         WHERE t.id = t2.id
           AND t.contact_id IS NULL
           AND lower(btrim(coalesce(t.relationship, ''))) <> 'child'
           AND (t.date_of_birth IS NULL OR t.date_of_birth <= (current_date - interval '18 years')::date)
           AND coalesce(u.contact_id, em.cid) IS NOT NULL;
        GET DIAGNOSTICS v_updated = ROW_COUNT;
      END IF;

    ELSIF v_tbl = 'donor_statement_lines' THEN
      WITH em AS (
        SELECT email_normalized, count(DISTINCT contact_id) AS cnt
        FROM public.contact_emails
        WHERE email_normalized IS NOT NULL AND email_normalized <> ''
        GROUP BY email_normalized
      )
      SELECT count(*) FILTER (WHERE em.cnt = 1), count(*) FILTER (WHERE em.cnt > 1)
      INTO v_exact, v_ambig
      FROM public.donor_statement_lines t
      JOIN em ON em.email_normalized = lower(trim(t.email))
      WHERE t.hub_contact_id IS NULL;

      IF NOT p_dry_run AND v_exact > 0 THEN
        WITH em AS (
          SELECT email_normalized, min(contact_id::text)::uuid AS cid
          FROM public.contact_emails
          WHERE email_normalized IS NOT NULL AND email_normalized <> ''
          GROUP BY email_normalized HAVING count(DISTINCT contact_id) = 1
        )
        UPDATE public.donor_statement_lines t
           SET hub_contact_id = em.cid
          FROM em
         WHERE t.hub_contact_id IS NULL AND em.email_normalized = lower(trim(t.email));
        GET DIAGNOSTICS v_updated = ROW_COUNT;
      END IF;

    ELSIF v_tbl = 'vehicle_booking_drivers' THEN
      WITH em AS (
        SELECT email_normalized, count(DISTINCT contact_id) AS cnt
        FROM public.contact_emails
        WHERE email_normalized IS NOT NULL AND email_normalized <> ''
        GROUP BY email_normalized
      ), uem AS (
        SELECT email_normalized, min(contact_id::text)::uuid AS cid
        FROM public.contact_emails
        WHERE email_normalized IS NOT NULL AND email_normalized <> ''
        GROUP BY email_normalized
        HAVING count(DISTINCT contact_id) = 1
      )
      -- Dry run: project the users.contact_id the users step of this same call
      -- would set (exact 1:1 email match), so counts match the real run.
      SELECT count(*) FILTER (WHERE em.cnt = 1 OR coalesce(
               u.contact_id,
               CASE WHEN p_dry_run IS DISTINCT FROM false
                      AND (p_tables IS NULL OR 'users' = ANY (p_tables))
                    THEN uem.cid END
             ) IS NOT NULL),
             count(*) FILTER (WHERE em.cnt > 1 AND coalesce(
               u.contact_id,
               CASE WHEN p_dry_run IS DISTINCT FROM false
                      AND (p_tables IS NULL OR 'users' = ANY (p_tables))
                    THEN uem.cid END
             ) IS NULL)
      INTO v_exact, v_ambig
      FROM public.vehicle_booking_drivers t
      LEFT JOIN public.users u ON u.id = t.user_id
      LEFT JOIN em ON em.email_normalized = lower(trim(t.email))
      LEFT JOIN uem ON uem.email_normalized = lower(trim(u.email))
      WHERE t.contact_id IS NULL;

      IF NOT p_dry_run AND v_exact > 0 THEN
        WITH em AS (
          SELECT email_normalized, min(contact_id::text)::uuid AS cid
          FROM public.contact_emails
          WHERE email_normalized IS NOT NULL AND email_normalized <> ''
          GROUP BY email_normalized HAVING count(DISTINCT contact_id) = 1
        )
        UPDATE public.vehicle_booking_drivers t
           SET contact_id = coalesce(u.contact_id, em.cid)
          FROM public.vehicle_booking_drivers t2
          LEFT JOIN public.users u ON u.id = t2.user_id
          LEFT JOIN em ON em.email_normalized = lower(trim(t2.email))
         WHERE t.id = t2.id
           AND t.contact_id IS NULL
           AND coalesce(u.contact_id, em.cid) IS NOT NULL;
        GET DIAGNOSTICS v_updated = ROW_COUNT;
      END IF;

    ELSIF v_tbl = 'reference_requests' THEN
      WITH em AS (
        SELECT email_normalized, count(DISTINCT contact_id) AS cnt
        FROM public.contact_emails
        WHERE email_normalized IS NOT NULL AND email_normalized <> ''
        GROUP BY email_normalized
      )
      SELECT count(*) FILTER (WHERE em.cnt = 1), count(*) FILTER (WHERE em.cnt > 1)
      INTO v_exact, v_ambig
      FROM public.reference_requests t
      JOIN em ON em.email_normalized = lower(trim(t.referee_email))
      WHERE t.referee_contact_id IS NULL;

      IF NOT p_dry_run AND v_exact > 0 THEN
        WITH em AS (
          SELECT email_normalized, min(contact_id::text)::uuid AS cid
          FROM public.contact_emails
          WHERE email_normalized IS NOT NULL AND email_normalized <> ''
          GROUP BY email_normalized HAVING count(DISTINCT contact_id) = 1
        )
        UPDATE public.reference_requests t
           SET referee_contact_id = em.cid
          FROM em
         WHERE t.referee_contact_id IS NULL AND em.email_normalized = lower(trim(t.referee_email));
        GET DIAGNOSTICS v_updated = ROW_COUNT;
      END IF;

    ELSIF v_tbl = 'ffx_track_intent_surveys' THEN
      WITH em AS (
        SELECT email_normalized, count(DISTINCT contact_id) AS cnt
        FROM public.contact_emails
        WHERE email_normalized IS NOT NULL AND email_normalized <> ''
        GROUP BY email_normalized
      )
      SELECT count(*) FILTER (WHERE em.cnt = 1), count(*) FILTER (WHERE em.cnt > 1)
      INTO v_exact, v_ambig
      FROM public.ffx_track_intent_surveys t
      JOIN em ON em.email_normalized = lower(trim(t.email))
      WHERE t.contact_id IS NULL;

      IF NOT p_dry_run AND v_exact > 0 THEN
        WITH em AS (
          SELECT email_normalized, min(contact_id::text)::uuid AS cid
          FROM public.contact_emails
          WHERE email_normalized IS NOT NULL AND email_normalized <> ''
          GROUP BY email_normalized HAVING count(DISTINCT contact_id) = 1
        )
        UPDATE public.ffx_track_intent_surveys t
           SET contact_id = em.cid
          FROM em
         WHERE t.contact_id IS NULL AND em.email_normalized = lower(trim(t.email));
        GET DIAGNOSTICS v_updated = ROW_COUNT;
      END IF;
    END IF;

    target_table := v_tbl;
    exact_matches := coalesce(v_exact, 0);
    ambiguous_skipped := coalesce(v_ambig, 0);
    updated_rows := coalesce(v_updated, 0);
    RETURN NEXT;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.backfill_canonical_contact_links(boolean, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.backfill_canonical_contact_links(boolean, text[]) TO authenticated, service_role;

COMMENT ON FUNCTION public.backfill_canonical_contact_links(boolean, text[]) IS
  'Opt-in admin/service_role backfill of canonical contact_id links using exact 1:1 normalized email matches (and user_id->users.contact_id where applicable). Skips ambiguous emails and already-linked rows. Defaults to p_dry_run = true.';

RESET lock_timeout;
