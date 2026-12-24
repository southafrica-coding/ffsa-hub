-- 545_base_receipts_budgets_xero.sql
-- ============================================================
-- 545: Base Receipts + #receipts Slack intake + Ministry Budgets
--      + Live Xero auto-mapping cache
--      + needs_info funnel, duplicate flags, reimbursement payout,
--        split receipts, finance settings singleton, audit log
-- ============================================================
-- Builds on 537 (department_receipts). Additive and idempotent.
-- Nothing here is applied to any Supabase project by this file's author.
--
-- Existing budget object: 321 created public.department_budget_links (a
-- ministry <-> finance project link). It is NOT touched. The ministry
-- budgets people build are new tables department_budgets /
-- department_budget_lines.
--
-- Existing Xero mirror: 275 created xero_accounts / xero_tracking_categories
-- / xero_tracking_options (finance-only read, per org_region + tenant).
-- The 545 caches are separate, staff-readable lookup tables for the receipt
-- form. See docs/contracts/base-receipts-budgets-545.md.
--
-- Rollback: supabase/rollbacks/545_base_receipts_budgets_xero.sql
-- ============================================================

SET lock_timeout = '5s';

-- ============================================================================
-- 1. Helpers
-- ============================================================================

-- Finance staff (Coreen / finance role or permission holders) or admin.
-- Active caller required. Mirrors the finance branches of 537
-- dept_can_review_receipt, plus unscoped finance.approve.
CREATE OR REPLACE FUNCTION public.dept_is_finance_staff()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.dept_caller_is_active()
     AND (
       public.is_admin()
       OR public.has_role('finance_admin')
       OR public.dept_holds_unscoped_permission('finance.edit')
       OR public.dept_holds_unscoped_permission('finance.approve')
     );
$$;

-- Any active finance reader (finance staff, unscoped finance.view, or an
-- active Finances & Legal member) or admin. Same finance set as 321
-- dept_can_read_budget.
CREATE OR REPLACE FUNCTION public.dept_is_finance_reader()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.dept_caller_is_active()
     AND (
       public.is_admin()
       OR public.has_role('finance_admin')
       OR public.dept_holds_unscoped_permission('finance.view')
       OR public.dept_holds_unscoped_permission('finance.edit')
       OR public.dept_holds_unscoped_permission('finance.approve')
       OR EXISTS (
         SELECT 1
           FROM public.staff_ministry_members mm
           JOIN public.staff_ministries sm ON sm.id = mm.staff_ministry_id
          WHERE sm.slug = 'finances_legal'
            AND mm.user_id = (SELECT auth.uid())
            AND mm.status = 'active'
       )
     );
$$;

REVOKE ALL ON FUNCTION public.dept_is_finance_staff() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.dept_is_finance_reader() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dept_is_finance_staff() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.dept_is_finance_reader() TO authenticated, service_role;

-- Pin helpers (BEFORE INSERT / UPDATE). SECURITY DEFINER triggers; callers
-- never EXECUTE them directly.
CREATE OR REPLACE FUNCTION public.dept_pin_created_by()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF (SELECT auth.uid()) IS NOT NULL THEN
    NEW.created_by := (SELECT auth.uid());
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.dept_pin_updated_by()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF (SELECT auth.uid()) IS NOT NULL THEN
    NEW.updated_by := (SELECT auth.uid());
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.dept_pin_created_by() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.dept_pin_updated_by() FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 2. public.base_payment_cards
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.base_payment_cards (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label                  text NOT NULL,
  last4                  text,
  bank_name              text,
  xero_bank_account_code text,
  xero_bank_account_id   text,
  department_id          uuid REFERENCES public.staff_ministries(id) ON DELETE SET NULL,
  is_active              boolean NOT NULL DEFAULT true,
  created_by             uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT base_payment_cards_label_check
    CHECK (char_length(btrim(label)) BETWEEN 1 AND 100),
  CONSTRAINT base_payment_cards_last4_check
    CHECK (last4 IS NULL OR last4 ~ '^[0-9]{4}$')
);

CREATE INDEX IF NOT EXISTS base_payment_cards_department_idx
  ON public.base_payment_cards (department_id) WHERE department_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS base_payment_cards_created_by_idx
  ON public.base_payment_cards (created_by) WHERE created_by IS NOT NULL;

DROP TRIGGER IF EXISTS base_payment_cards_set_updated_at ON public.base_payment_cards;
CREATE TRIGGER base_payment_cards_set_updated_at
  BEFORE UPDATE ON public.base_payment_cards
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

DROP TRIGGER IF EXISTS base_payment_cards_pin_created_by ON public.base_payment_cards;
CREATE TRIGGER base_payment_cards_pin_created_by
  BEFORE INSERT ON public.base_payment_cards
  FOR EACH ROW EXECUTE FUNCTION public.dept_pin_created_by();

ALTER TABLE public.base_payment_cards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.base_payment_cards FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.base_payment_cards TO authenticated, service_role;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.base_payment_cards FROM authenticated;

DROP POLICY IF EXISTS "Base payment cards select" ON public.base_payment_cards;
CREATE POLICY "Base payment cards select"
  ON public.base_payment_cards FOR SELECT TO authenticated
  USING (
    (SELECT public.dept_caller_is_active())
    AND (is_active OR (SELECT public.dept_is_finance_staff()))
  );

DROP POLICY IF EXISTS "Base payment cards insert" ON public.base_payment_cards;
CREATE POLICY "Base payment cards insert"
  ON public.base_payment_cards FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.dept_is_finance_staff()));

DROP POLICY IF EXISTS "Base payment cards update" ON public.base_payment_cards;
CREATE POLICY "Base payment cards update"
  ON public.base_payment_cards FOR UPDATE TO authenticated
  USING ((SELECT public.dept_is_finance_staff()))
  WITH CHECK ((SELECT public.dept_is_finance_staff()));

DROP POLICY IF EXISTS "Base payment cards delete" ON public.base_payment_cards;
CREATE POLICY "Base payment cards delete"
  ON public.base_payment_cards FOR DELETE TO authenticated
  USING ((SELECT public.dept_is_finance_staff()));

-- ============================================================================
-- 3. Ministry budgets and budget lines
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.department_budgets (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id       uuid NOT NULL REFERENCES public.staff_ministries(id) ON DELETE CASCADE,
  name                text NOT NULL,
  fiscal_year         integer NOT NULL,
  period_type         text NOT NULL,
  status              text NOT NULL DEFAULT 'draft',
  total_planned_cents bigint NOT NULL DEFAULT 0,
  created_by          uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT department_budgets_name_check
    CHECK (char_length(btrim(name)) BETWEEN 1 AND 200),
  CONSTRAINT department_budgets_fiscal_year_check
    CHECK (fiscal_year BETWEEN 2020 AND 2100),
  CONSTRAINT department_budgets_period_type_check
    CHECK (period_type IN ('annual', 'quarterly', 'monthly', 'event')),
  CONSTRAINT department_budgets_status_check
    CHECK (status IN ('draft', 'active', 'closed')),
  CONSTRAINT department_budgets_total_planned_check
    CHECK (total_planned_cents >= 0)
);

CREATE INDEX IF NOT EXISTS department_budgets_department_year_idx
  ON public.department_budgets (department_id, fiscal_year);
CREATE INDEX IF NOT EXISTS department_budgets_created_by_idx
  ON public.department_budgets (created_by) WHERE created_by IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.department_budget_lines (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  budget_id           uuid NOT NULL REFERENCES public.department_budgets(id) ON DELETE CASCADE,
  department_id       uuid NOT NULL REFERENCES public.staff_ministries(id) ON DELETE CASCADE,
  name                text NOT NULL,
  category            text,
  planned_cents       bigint NOT NULL DEFAULT 0,
  xero_account_code   text,
  xero_tracking_option text,
  sort_order          integer NOT NULL DEFAULT 0,
  is_active           boolean NOT NULL DEFAULT true,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT department_budget_lines_name_check
    CHECK (char_length(btrim(name)) BETWEEN 1 AND 200),
  CONSTRAINT department_budget_lines_planned_check
    CHECK (planned_cents >= 0)
);

CREATE INDEX IF NOT EXISTS department_budget_lines_budget_idx
  ON public.department_budget_lines (budget_id, sort_order);
CREATE INDEX IF NOT EXISTS department_budget_lines_department_idx
  ON public.department_budget_lines (department_id);

-- Line department must equal its budget's department; no re-parenting.
CREATE OR REPLACE FUNCTION public.department_budget_lines_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_dept uuid;
BEGIN
  IF TG_OP = 'UPDATE'
     AND (NEW.budget_id IS DISTINCT FROM OLD.budget_id
          OR NEW.department_id IS DISTINCT FROM OLD.department_id) THEN
    RAISE EXCEPTION 'A budget line cannot be moved to another budget or department'
      USING ERRCODE = '42501';
  END IF;

  SELECT b.department_id INTO v_dept
    FROM public.department_budgets b
   WHERE b.id = NEW.budget_id;

  IF v_dept IS NULL OR v_dept IS DISTINCT FROM NEW.department_id THEN
    RAISE EXCEPTION 'department_id must match the budget''s department'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.department_budget_lines_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS department_budget_lines_guard_trg ON public.department_budget_lines;
CREATE TRIGGER department_budget_lines_guard_trg
  BEFORE INSERT OR UPDATE ON public.department_budget_lines
  FOR EACH ROW EXECUTE FUNCTION public.department_budget_lines_guard();

-- A budget cannot change department (its lines carry department_id).
CREATE OR REPLACE FUNCTION public.department_budgets_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.department_id IS DISTINCT FROM OLD.department_id THEN
    RAISE EXCEPTION 'A budget cannot be moved to another department'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.department_budgets_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS department_budgets_guard_trg ON public.department_budgets;
CREATE TRIGGER department_budgets_guard_trg
  BEFORE UPDATE ON public.department_budgets
  FOR EACH ROW EXECUTE FUNCTION public.department_budgets_guard();

DROP TRIGGER IF EXISTS department_budgets_set_updated_at ON public.department_budgets;
CREATE TRIGGER department_budgets_set_updated_at
  BEFORE UPDATE ON public.department_budgets
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

DROP TRIGGER IF EXISTS department_budget_lines_set_updated_at ON public.department_budget_lines;
CREATE TRIGGER department_budget_lines_set_updated_at
  BEFORE UPDATE ON public.department_budget_lines
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

DROP TRIGGER IF EXISTS department_budgets_pin_created_by ON public.department_budgets;
CREATE TRIGGER department_budgets_pin_created_by
  BEFORE INSERT ON public.department_budgets
  FOR EACH ROW EXECUTE FUNCTION public.dept_pin_created_by();

ALTER TABLE public.department_budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.department_budget_lines ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.department_budgets FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.department_budget_lines FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.department_budgets TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.department_budget_lines TO authenticated, service_role;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.department_budgets FROM authenticated;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.department_budget_lines FROM authenticated;

-- Read: active members/leaders of the department, finance readers, admin.
DROP POLICY IF EXISTS "Department budgets select" ON public.department_budgets;
CREATE POLICY "Department budgets select"
  ON public.department_budgets FOR SELECT TO authenticated
  USING (
    (SELECT public.dept_is_ministry_member(department_id, false))
    OR (SELECT public.dept_can_read_budget(department_id))
  );

DROP POLICY IF EXISTS "Department budgets insert" ON public.department_budgets;
CREATE POLICY "Department budgets insert"
  ON public.department_budgets FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT public.dept_can_write_budget(department_id))
    OR (SELECT public.dept_is_finance_staff())
  );

DROP POLICY IF EXISTS "Department budgets update" ON public.department_budgets;
CREATE POLICY "Department budgets update"
  ON public.department_budgets FOR UPDATE TO authenticated
  USING (
    (SELECT public.dept_can_write_budget(department_id))
    OR (SELECT public.dept_is_finance_staff())
  )
  WITH CHECK (
    (SELECT public.dept_can_write_budget(department_id))
    OR (SELECT public.dept_is_finance_staff())
  );

DROP POLICY IF EXISTS "Department budgets delete" ON public.department_budgets;
CREATE POLICY "Department budgets delete"
  ON public.department_budgets FOR DELETE TO authenticated
  USING (
    (SELECT public.dept_can_write_budget(department_id))
    OR (SELECT public.dept_is_finance_staff())
  );

DROP POLICY IF EXISTS "Department budget lines select" ON public.department_budget_lines;
CREATE POLICY "Department budget lines select"
  ON public.department_budget_lines FOR SELECT TO authenticated
  USING (
    (SELECT public.dept_is_ministry_member(department_id, false))
    OR (SELECT public.dept_can_read_budget(department_id))
  );

DROP POLICY IF EXISTS "Department budget lines insert" ON public.department_budget_lines;
CREATE POLICY "Department budget lines insert"
  ON public.department_budget_lines FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT public.dept_can_write_budget(department_id))
    OR (SELECT public.dept_is_finance_staff())
  );

DROP POLICY IF EXISTS "Department budget lines update" ON public.department_budget_lines;
CREATE POLICY "Department budget lines update"
  ON public.department_budget_lines FOR UPDATE TO authenticated
  USING (
    (SELECT public.dept_can_write_budget(department_id))
    OR (SELECT public.dept_is_finance_staff())
  )
  WITH CHECK (
    (SELECT public.dept_can_write_budget(department_id))
    OR (SELECT public.dept_is_finance_staff())
  );

DROP POLICY IF EXISTS "Department budget lines delete" ON public.department_budget_lines;
CREATE POLICY "Department budget lines delete"
  ON public.department_budget_lines FOR DELETE TO authenticated
  USING (
    (SELECT public.dept_can_write_budget(department_id))
    OR (SELECT public.dept_is_finance_staff())
  );

-- ============================================================================
-- 4. Xero caches and auto-mapping rules
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.xero_account_cache (
  code        text PRIMARY KEY,
  account_id  text,
  name        text NOT NULL,
  type        text,
  status      text,
  tax_type    text,
  description text,
  synced_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.xero_tracking_cache (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tracking_category_id text NOT NULL,
  category_name        text NOT NULL,
  option_id            text NOT NULL,
  option_name          text NOT NULL,
  department_id        uuid REFERENCES public.staff_ministries(id) ON DELETE SET NULL,
  synced_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT xero_tracking_cache_category_option_key UNIQUE (tracking_category_id, option_id)
);

CREATE INDEX IF NOT EXISTS xero_tracking_cache_department_idx
  ON public.xero_tracking_cache (department_id) WHERE department_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.receipt_category_xero_rules (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id        uuid REFERENCES public.staff_ministries(id) ON DELETE CASCADE,
  purchase_kind        text NOT NULL,
  merchant_pattern     text,
  xero_account_code    text NOT NULL,
  xero_tracking_option text,
  confidence           numeric(4,3) NOT NULL DEFAULT 0.800,
  updated_by           uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT receipt_category_xero_rules_purchase_kind_check
    CHECK (char_length(btrim(purchase_kind)) BETWEEN 1 AND 64),
  CONSTRAINT receipt_category_xero_rules_merchant_pattern_check
    CHECK (merchant_pattern IS NULL OR char_length(merchant_pattern) BETWEEN 1 AND 200),
  CONSTRAINT receipt_category_xero_rules_confidence_check
    CHECK (confidence >= 0 AND confidence <= 1)
);

CREATE INDEX IF NOT EXISTS receipt_category_xero_rules_department_idx
  ON public.receipt_category_xero_rules (department_id) WHERE department_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS receipt_category_xero_rules_kind_idx
  ON public.receipt_category_xero_rules (purchase_kind);
CREATE INDEX IF NOT EXISTS receipt_category_xero_rules_updated_by_idx
  ON public.receipt_category_xero_rules (updated_by) WHERE updated_by IS NOT NULL;

DROP TRIGGER IF EXISTS receipt_category_xero_rules_pin_updated_by ON public.receipt_category_xero_rules;
CREATE TRIGGER receipt_category_xero_rules_pin_updated_by
  BEFORE INSERT OR UPDATE ON public.receipt_category_xero_rules
  FOR EACH ROW EXECUTE FUNCTION public.dept_pin_updated_by();

ALTER TABLE public.xero_account_cache ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.xero_tracking_cache ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.receipt_category_xero_rules ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.xero_account_cache FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.xero_tracking_cache FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.receipt_category_xero_rules FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.xero_account_cache TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.xero_tracking_cache TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.receipt_category_xero_rules TO authenticated, service_role;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.xero_account_cache FROM authenticated;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.xero_tracking_cache FROM authenticated;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.receipt_category_xero_rules FROM authenticated;

DROP POLICY IF EXISTS "Xero account cache select" ON public.xero_account_cache;
CREATE POLICY "Xero account cache select"
  ON public.xero_account_cache FOR SELECT TO authenticated
  USING ((SELECT public.dept_caller_is_active()));
DROP POLICY IF EXISTS "Xero account cache insert" ON public.xero_account_cache;
CREATE POLICY "Xero account cache insert"
  ON public.xero_account_cache FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.dept_is_finance_staff()));
DROP POLICY IF EXISTS "Xero account cache update" ON public.xero_account_cache;
CREATE POLICY "Xero account cache update"
  ON public.xero_account_cache FOR UPDATE TO authenticated
  USING ((SELECT public.dept_is_finance_staff()))
  WITH CHECK ((SELECT public.dept_is_finance_staff()));
DROP POLICY IF EXISTS "Xero account cache delete" ON public.xero_account_cache;
CREATE POLICY "Xero account cache delete"
  ON public.xero_account_cache FOR DELETE TO authenticated
  USING ((SELECT public.dept_is_finance_staff()));

DROP POLICY IF EXISTS "Xero tracking cache select" ON public.xero_tracking_cache;
CREATE POLICY "Xero tracking cache select"
  ON public.xero_tracking_cache FOR SELECT TO authenticated
  USING ((SELECT public.dept_caller_is_active()));
DROP POLICY IF EXISTS "Xero tracking cache insert" ON public.xero_tracking_cache;
CREATE POLICY "Xero tracking cache insert"
  ON public.xero_tracking_cache FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.dept_is_finance_staff()));
DROP POLICY IF EXISTS "Xero tracking cache update" ON public.xero_tracking_cache;
CREATE POLICY "Xero tracking cache update"
  ON public.xero_tracking_cache FOR UPDATE TO authenticated
  USING ((SELECT public.dept_is_finance_staff()))
  WITH CHECK ((SELECT public.dept_is_finance_staff()));
DROP POLICY IF EXISTS "Xero tracking cache delete" ON public.xero_tracking_cache;
CREATE POLICY "Xero tracking cache delete"
  ON public.xero_tracking_cache FOR DELETE TO authenticated
  USING ((SELECT public.dept_is_finance_staff()));

DROP POLICY IF EXISTS "Receipt Xero rules select" ON public.receipt_category_xero_rules;
CREATE POLICY "Receipt Xero rules select"
  ON public.receipt_category_xero_rules FOR SELECT TO authenticated
  USING ((SELECT public.dept_caller_is_active()));
DROP POLICY IF EXISTS "Receipt Xero rules insert" ON public.receipt_category_xero_rules;
CREATE POLICY "Receipt Xero rules insert"
  ON public.receipt_category_xero_rules FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.dept_is_finance_staff()));
DROP POLICY IF EXISTS "Receipt Xero rules update" ON public.receipt_category_xero_rules;
CREATE POLICY "Receipt Xero rules update"
  ON public.receipt_category_xero_rules FOR UPDATE TO authenticated
  USING ((SELECT public.dept_is_finance_staff()))
  WITH CHECK ((SELECT public.dept_is_finance_staff()));
DROP POLICY IF EXISTS "Receipt Xero rules delete" ON public.receipt_category_xero_rules;
CREATE POLICY "Receipt Xero rules delete"
  ON public.receipt_category_xero_rules FOR DELETE TO authenticated
  USING ((SELECT public.dept_is_finance_staff()));

RESET lock_timeout;


SET lock_timeout = '5s';

-- ============================================================================
-- 5. Extend public.department_receipts
-- ============================================================================

ALTER TABLE public.department_receipts ADD COLUMN IF NOT EXISTS budget_line_id uuid;
ALTER TABLE public.department_receipts ADD COLUMN IF NOT EXISTS payment_method text NOT NULL DEFAULT 'base_card';
ALTER TABLE public.department_receipts ADD COLUMN IF NOT EXISTS payment_card_id uuid;
ALTER TABLE public.department_receipts ADD COLUMN IF NOT EXISTS reimbursement_owed_to_user_id uuid;
ALTER TABLE public.department_receipts ADD COLUMN IF NOT EXISTS purchase_kind text;
ALTER TABLE public.department_receipts ADD COLUMN IF NOT EXISTS source_channel text NOT NULL DEFAULT 'hub';
ALTER TABLE public.department_receipts ADD COLUMN IF NOT EXISTS slack_channel_id text;
ALTER TABLE public.department_receipts ADD COLUMN IF NOT EXISTS slack_message_ts text;
ALTER TABLE public.department_receipts ADD COLUMN IF NOT EXISTS slack_thread_ts text;
ALTER TABLE public.department_receipts ADD COLUMN IF NOT EXISTS slack_file_id text;
ALTER TABLE public.department_receipts ADD COLUMN IF NOT EXISTS slack_user_id text;
ALTER TABLE public.department_receipts ADD COLUMN IF NOT EXISTS xero_account_code text;
ALTER TABLE public.department_receipts ADD COLUMN IF NOT EXISTS xero_tracking_category text;
ALTER TABLE public.department_receipts ADD COLUMN IF NOT EXISTS xero_tracking_option text;
ALTER TABLE public.department_receipts ADD COLUMN IF NOT EXISTS xero_mapping_source text;
ALTER TABLE public.department_receipts ADD COLUMN IF NOT EXISTS ocr_extracted_json jsonb;
ALTER TABLE public.department_receipts ADD COLUMN IF NOT EXISTS ocr_status text NOT NULL DEFAULT 'pending';
ALTER TABLE public.department_receipts ADD COLUMN IF NOT EXISTS file_sha256 text;
ALTER TABLE public.department_receipts ADD COLUMN IF NOT EXISTS potential_duplicate_of_id uuid;
ALTER TABLE public.department_receipts ADD COLUMN IF NOT EXISTS is_duplicate_dismissed boolean NOT NULL DEFAULT false;
ALTER TABLE public.department_receipts ADD COLUMN IF NOT EXISTS xero_tax_type text;
ALTER TABLE public.department_receipts ADD COLUMN IF NOT EXISTS reimbursement_status text NOT NULL DEFAULT 'not_applicable';
ALTER TABLE public.department_receipts ADD COLUMN IF NOT EXISTS reimbursed_at timestamptz;
ALTER TABLE public.department_receipts ADD COLUMN IF NOT EXISTS reimbursed_by uuid;
ALTER TABLE public.department_receipts ADD COLUMN IF NOT EXISTS reimbursement_reference text;

DO $c$
DECLARE
  c record;
BEGIN
  FOR c IN
    SELECT * FROM (VALUES
      ('department_receipts_budget_line_fkey',
       'FOREIGN KEY (budget_line_id) REFERENCES public.department_budget_lines(id) ON DELETE SET NULL'),
      ('department_receipts_payment_card_fkey',
       'FOREIGN KEY (payment_card_id) REFERENCES public.base_payment_cards(id) ON DELETE SET NULL'),
      ('department_receipts_reimb_owed_to_fkey',
       'FOREIGN KEY (reimbursement_owed_to_user_id) REFERENCES public.users(id) ON DELETE SET NULL'),
      ('department_receipts_potential_duplicate_fkey',
       'FOREIGN KEY (potential_duplicate_of_id) REFERENCES public.department_receipts(id) ON DELETE SET NULL'),
      ('department_receipts_reimbursed_by_fkey',
       'FOREIGN KEY (reimbursed_by) REFERENCES public.users(id) ON DELETE SET NULL'),
      ('department_receipts_payment_method_check',
       'CHECK (payment_method IN (''base_card'', ''cash'', ''personal_reimbursement''))'),
      ('department_receipts_card_requires_base_card_check',
       'CHECK (payment_card_id IS NULL OR payment_method = ''base_card'')'),
      ('department_receipts_owed_requires_personal_check',
       'CHECK (reimbursement_owed_to_user_id IS NULL OR payment_method = ''personal_reimbursement'')'),
      ('department_receipts_source_channel_check',
       'CHECK (source_channel IN (''hub'', ''slack''))'),
      ('department_receipts_slack_source_check',
       'CHECK (source_channel = ''slack'' OR (slack_channel_id IS NULL AND slack_message_ts IS NULL AND slack_thread_ts IS NULL AND slack_file_id IS NULL AND slack_user_id IS NULL))'),
      ('department_receipts_slack_ids_required_check',
       'CHECK (source_channel <> ''slack'' OR (slack_channel_id IS NOT NULL AND slack_message_ts IS NOT NULL))'),
      ('department_receipts_xero_mapping_source_check',
       'CHECK (xero_mapping_source IS NULL OR xero_mapping_source IN (''auto'', ''manual'', ''budget_line''))'),
      ('department_receipts_ocr_status_check',
       'CHECK (ocr_status IN (''pending'', ''done'', ''failed'', ''skipped''))'),
      ('department_receipts_purchase_kind_check',
       'CHECK (purchase_kind IS NULL OR char_length(btrim(purchase_kind)) BETWEEN 1 AND 64)'),
      ('department_receipts_file_sha256_check',
       'CHECK (file_sha256 IS NULL OR file_sha256 ~ ''^[0-9a-f]{64}$'')'),
      ('department_receipts_duplicate_not_self_check',
       'CHECK (potential_duplicate_of_id IS NULL OR potential_duplicate_of_id <> id)'),
      ('department_receipts_reimbursement_status_check',
       'CHECK (reimbursement_status IN (''not_applicable'', ''owed'', ''paid''))'),
      ('department_receipts_reimbursement_method_check',
       'CHECK ((payment_method = ''personal_reimbursement'' AND reimbursement_status IN (''owed'', ''paid'')) OR (payment_method <> ''personal_reimbursement'' AND reimbursement_status = ''not_applicable''))'),
      ('department_receipts_reimbursed_only_when_paid_check',
       'CHECK (reimbursement_status = ''paid'' OR (reimbursed_at IS NULL AND reimbursed_by IS NULL AND reimbursement_reference IS NULL))')
    ) AS t(name, def)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
       WHERE conname = c.name AND conrelid = 'public.department_receipts'::regclass
    ) THEN
      EXECUTE format('ALTER TABLE public.department_receipts ADD CONSTRAINT %I %s', c.name, c.def);
    END IF;
  END LOOP;

  -- Widen the 537 status CHECK with needs_info.
  IF EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'department_receipts_status_check'
       AND conrelid = 'public.department_receipts'::regclass
       AND pg_get_constraintdef(oid) NOT LIKE '%needs_info%'
  ) THEN
    ALTER TABLE public.department_receipts DROP CONSTRAINT department_receipts_status_check;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'department_receipts_status_check'
       AND conrelid = 'public.department_receipts'::regclass
  ) THEN
    ALTER TABLE public.department_receipts
      ADD CONSTRAINT department_receipts_status_check
      CHECK (status IN ('needs_info', 'submitted', 'approved', 'synced_xero', 'rejected'));
  END IF;
END
$c$;

-- Slack retries are idempotent, including messages without a file
-- (slack_file_id NULL collapses to ''). Replaces the v1 definition if present.
DO $idx$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_indexes
     WHERE schemaname = 'public'
       AND indexname = 'department_receipts_slack_dedup_uidx'
       AND indexdef NOT LIKE '%COALESCE(slack_file_id%'
  ) THEN
    DROP INDEX public.department_receipts_slack_dedup_uidx;
  END IF;
END
$idx$;

CREATE UNIQUE INDEX IF NOT EXISTS department_receipts_slack_dedup_uidx
  ON public.department_receipts (slack_channel_id, slack_message_ts, COALESCE(slack_file_id, ''))
  WHERE source_channel = 'slack';

CREATE INDEX IF NOT EXISTS department_receipts_budget_line_idx
  ON public.department_receipts (budget_line_id) WHERE budget_line_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS department_receipts_payment_card_idx
  ON public.department_receipts (payment_card_id) WHERE payment_card_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS department_receipts_reimb_owed_to_idx
  ON public.department_receipts (reimbursement_owed_to_user_id) WHERE reimbursement_owed_to_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS department_receipts_dept_status_idx
  ON public.department_receipts (department_id, status);
CREATE INDEX IF NOT EXISTS department_receipts_file_sha256_idx
  ON public.department_receipts (file_sha256) WHERE file_sha256 IS NOT NULL;
CREATE INDEX IF NOT EXISTS department_receipts_potential_duplicate_idx
  ON public.department_receipts (potential_duplicate_of_id) WHERE potential_duplicate_of_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS department_receipts_reimbursed_by_idx
  ON public.department_receipts (reimbursed_by) WHERE reimbursed_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS department_receipts_reimb_owed_idx
  ON public.department_receipts (reimbursement_status) WHERE reimbursement_status = 'owed';

REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.department_receipts FROM authenticated;

-- ── 5a-0. storage_path helpers (M1, Hub Review #909) ──
CREATE OR REPLACE FUNCTION public.dept_receipt_storage_path_safe(p_name text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT p_name IS NOT NULL
     AND char_length(p_name) BETWEEN 1 AND 500
     AND left(p_name, 1) <> '/'
     AND position('..' IN p_name) = 0
     AND position('//' IN p_name) = 0
     AND position(chr(92) IN p_name) = 0
     AND p_name !~ '[[:cntrl:]]'
     AND right(p_name, 1) <> '/';
$$;

-- True when p_path sits under one of the prefixes allowed for a receipt.
--   hub:   <submitted_by>/...  or  <department_id>/<submitted_by>/...
--   slack: <department_id>/... or  slack/<department_id>/...
--   any source written by the server: slack/<department_id>/...
CREATE OR REPLACE FUNCTION public.dept_receipt_storage_path_owned(
  p_path text, p_department_id uuid, p_submitted_by uuid, p_source text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT public.dept_receipt_storage_path_safe(p_path)
     AND (
       (p_source = 'hub' AND (
            starts_with(lower(p_path), lower(p_submitted_by::text) || '/')
         OR starts_with(lower(p_path), lower(p_department_id::text) || '/' || lower(p_submitted_by::text) || '/')))
       OR (p_source = 'slack' AND (
            starts_with(lower(p_path), lower(p_department_id::text) || '/')
         OR starts_with(lower(p_path), 'slack/' || lower(p_department_id::text) || '/')))
     );
$$;

REVOKE ALL ON FUNCTION public.dept_receipt_storage_path_safe(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.dept_receipt_storage_path_owned(text, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dept_receipt_storage_path_safe(text) TO authenticated, service_role;

-- storage_path guard on INSERT and UPDATE.
--   * Every writer (including service role, finance, admin): no traversal.
--   * Non-finance authenticated writers: hub receipts must point at
--     <department_id>/<submitted_by>/... or <submitted_by>/...; slack receipts
--     are not written by them (intake guard), but if seen must use the slack
--     prefixes.
--   * Finance / admin / service role: any safe path, except slack receipts
--     must use <department_id>/... or slack/<department_id>/... so a reviewer
--     reading through the receipt can never reach another department.
CREATE OR REPLACE FUNCTION public.department_receipts_storage_path_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_trusted boolean;
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.storage_path IS NOT DISTINCT FROM OLD.storage_path
     AND NEW.department_id IS NOT DISTINCT FROM OLD.department_id
     AND NEW.submitted_by IS NOT DISTINCT FROM OLD.submitted_by
     AND NEW.source_channel IS NOT DISTINCT FROM OLD.source_channel THEN
    RETURN NEW;
  END IF;

  IF NOT public.dept_receipt_storage_path_safe(NEW.storage_path) THEN
    RAISE EXCEPTION 'storage_path must be a safe relative object path'
      USING ERRCODE = '23514';
  END IF;

  v_trusted := v_uid IS NULL OR public.is_admin() OR public.dept_is_finance_staff();

  IF NEW.source_channel = 'slack' THEN
    IF NOT (starts_with(lower(NEW.storage_path), lower(NEW.department_id::text) || '/')
            OR starts_with(lower(NEW.storage_path), 'slack/' || lower(NEW.department_id::text) || '/')) THEN
      RAISE EXCEPTION 'Slack receipt storage_path must be under <department_id>/ or slack/<department_id>/'
        USING ERRCODE = '23514';
    END IF;
  ELSIF NOT v_trusted THEN
    IF NOT public.dept_receipt_storage_path_owned(NEW.storage_path, NEW.department_id, NEW.submitted_by, 'hub') THEN
      RAISE EXCEPTION 'storage_path must be under <department_id>/<submitted_by>/ or <submitted_by>/'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.department_receipts_storage_path_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS department_receipts_storage_path_guard_trg ON public.department_receipts;
CREATE TRIGGER department_receipts_storage_path_guard_trg
  BEFORE INSERT OR UPDATE ON public.department_receipts
  FOR EACH ROW EXECUTE FUNCTION public.department_receipts_storage_path_guard();

-- ── 5a. Insert guard: normalise reimbursement, block forged payout/duplicate
--        state by non-finance submitters. Runs on INSERT only.
CREATE OR REPLACE FUNCTION public.department_receipts_intake_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_finance boolean;
BEGIN
  IF NEW.payment_method = 'personal_reimbursement' THEN
    IF NEW.reimbursement_owed_to_user_id IS NULL THEN
      NEW.reimbursement_owed_to_user_id := NEW.submitted_by;
    END IF;
    IF NEW.reimbursement_status = 'not_applicable' THEN
      NEW.reimbursement_status := 'owed';
    END IF;
  ELSE
    NEW.reimbursement_status := 'not_applicable';
  END IF;

  IF v_uid IS NULL OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  v_finance := public.dept_is_finance_staff();

  IF NOT v_finance THEN
    IF NEW.reimbursement_status = 'paid'
       OR NEW.reimbursed_at IS NOT NULL
       OR NEW.reimbursed_by IS NOT NULL
       OR NEW.reimbursement_reference IS NOT NULL THEN
      RAISE EXCEPTION 'Only finance can record a reimbursement payout'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.is_duplicate_dismissed
       OR NEW.potential_duplicate_of_id IS NOT NULL THEN
      RAISE EXCEPTION 'Only finance can flag or dismiss duplicate receipts'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Slack intake is server-side only (service_role).
  IF NEW.source_channel = 'slack' AND NOT v_finance THEN
    RAISE EXCEPTION 'Slack receipts are created by the Slack intake service'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.department_receipts_intake_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS department_receipts_intake_guard_trg ON public.department_receipts;
CREATE TRIGGER department_receipts_intake_guard_trg
  BEFORE INSERT ON public.department_receipts
  FOR EACH ROW EXECUTE FUNCTION public.department_receipts_intake_guard();

-- ── 5b. budget_link_id (537 S4) + budget_line_id must belong to department.
CREATE OR REPLACE FUNCTION public.department_receipts_budget_link_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.budget_link_id IS NOT NULL
     AND NOT EXISTS (
       SELECT 1
         FROM public.department_budget_links bl
        WHERE bl.id = NEW.budget_link_id
          AND bl.staff_ministry_id = NEW.department_id
     ) THEN
    RAISE EXCEPTION 'budget_link_id must belong to the receipt''s department'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.budget_line_id IS NOT NULL
     AND NOT EXISTS (
       SELECT 1
         FROM public.department_budget_lines l
        WHERE l.id = NEW.budget_line_id
          AND l.department_id = NEW.department_id
     ) THEN
    RAISE EXCEPTION 'budget_line_id must belong to the receipt''s department'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.department_receipts_budget_link_guard() FROM PUBLIC, anon, authenticated;

-- ── 5c. Review guard (537 v2 M1 preserved and extended).
-- Exempt: admins and trusted server sessions (auth.uid() IS NULL).
-- Roles for a non-exempt caller:
--   submitter = OLD.submitted_by = caller
--   reviewer  = dept_can_review_receipt(department) (leader, finance, admin)
--   finance   = dept_is_finance_staff()
CREATE OR REPLACE FUNCTION public.department_receipts_review_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_status_changed boolean := NEW.status IS DISTINCT FROM OLD.status;
  v_is_submitter boolean;
  v_is_reviewer boolean;
  v_is_finance boolean;
  v_decision boolean;
  v_content_changed boolean;
  v_mapping_changed boolean;
  v_payout_changed boolean;
BEGIN
  IF v_uid IS NULL OR public.is_admin() THEN
    -- Keep reimbursement state consistent for trusted writers too.
    IF NEW.payment_method = 'personal_reimbursement' THEN
      IF NEW.reimbursement_status = 'not_applicable' THEN
        NEW.reimbursement_status := 'owed';
      END IF;
    ELSE
      NEW.reimbursement_status := 'not_applicable';
      NEW.reimbursed_at := NULL;
      NEW.reimbursed_by := NULL;
      NEW.reimbursement_reference := NULL;
    END IF;
    RETURN NEW;
  END IF;

  v_is_submitter := OLD.submitted_by = v_uid;
  v_is_reviewer := public.dept_can_review_receipt(OLD.department_id);
  v_is_finance := public.dept_is_finance_staff();

  -- Identity and submission provenance never change.
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.department_id IS DISTINCT FROM OLD.department_id
     OR NEW.budget_link_id IS DISTINCT FROM OLD.budget_link_id
     OR NEW.submitted_by IS DISTINCT FROM OLD.submitted_by
     OR NEW.source_channel IS DISTINCT FROM OLD.source_channel
     OR NEW.slack_channel_id IS DISTINCT FROM OLD.slack_channel_id
     OR NEW.slack_message_ts IS DISTINCT FROM OLD.slack_message_ts
     OR NEW.slack_thread_ts IS DISTINCT FROM OLD.slack_thread_ts
     OR NEW.slack_file_id IS DISTINCT FROM OLD.slack_file_id
     OR NEW.slack_user_id IS DISTINCT FROM OLD.slack_user_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Submitted receipt details cannot be changed after submission'
      USING ERRCODE = '42501';
  END IF;

  v_content_changed :=
       NEW.amount_cents IS DISTINCT FROM OLD.amount_cents
    OR NEW.currency IS DISTINCT FROM OLD.currency
    OR NEW.merchant IS DISTINCT FROM OLD.merchant
    OR NEW.receipt_date IS DISTINCT FROM OLD.receipt_date
    OR NEW.storage_path IS DISTINCT FROM OLD.storage_path
    OR NEW.category IS DISTINCT FROM OLD.category
    OR NEW.notes IS DISTINCT FROM OLD.notes
    OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
    OR NEW.payment_card_id IS DISTINCT FROM OLD.payment_card_id
    OR NEW.reimbursement_owed_to_user_id IS DISTINCT FROM OLD.reimbursement_owed_to_user_id
    OR NEW.purchase_kind IS DISTINCT FROM OLD.purchase_kind
    OR NEW.file_sha256 IS DISTINCT FROM OLD.file_sha256
    OR NEW.ocr_extracted_json IS DISTINCT FROM OLD.ocr_extracted_json
    OR NEW.ocr_status IS DISTINCT FROM OLD.ocr_status;

  -- Content may only be corrected by the submitter while finance asked for info.
  IF v_content_changed
     AND NOT (v_is_submitter AND OLD.status = 'needs_info' AND NEW.status IN ('needs_info', 'submitted')) THEN
    RAISE EXCEPTION 'Submitted receipt details cannot be changed after submission'
      USING ERRCODE = '42501';
  END IF;

  -- synced_xero lock (537 M1), extended to mapping, budget line, tax.
  IF OLD.status = 'synced_xero' THEN
    IF v_status_changed THEN
      RAISE EXCEPTION 'A receipt synced to Xero cannot be moved back to another status'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.xero_ref IS DISTINCT FROM OLD.xero_ref
       OR NEW.xero_synced_at IS DISTINCT FROM OLD.xero_synced_at THEN
      RAISE EXCEPTION 'Xero reference of a synced receipt cannot be changed'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF OLD.xero_ref IS NOT NULL AND NEW.xero_ref IS DISTINCT FROM OLD.xero_ref THEN
    RAISE EXCEPTION 'xero_ref cannot be changed or cleared once set'
      USING ERRCODE = '42501';
  END IF;

  -- Status transitions.
  IF v_status_changed THEN
    IF v_is_submitter AND NOT v_is_reviewer THEN
      IF NOT (OLD.status = 'needs_info' AND NEW.status = 'submitted') THEN
        RAISE EXCEPTION 'Submitters can only re-submit a receipt that needs info'
          USING ERRCODE = '42501';
      END IF;
    ELSIF v_is_submitter AND v_is_reviewer
          AND OLD.status = 'needs_info' AND NEW.status = 'submitted' THEN
      NULL; -- a leader/finance re-submitting their own needs_info receipt
    ELSIF NOT (
         (OLD.status = 'submitted'  AND NEW.status IN ('approved', 'rejected', 'needs_info'))
      OR (OLD.status = 'needs_info' AND NEW.status IN ('submitted', 'approved', 'rejected'))
      OR (OLD.status = 'approved'   AND NEW.status IN ('synced_xero', 'rejected'))
      OR (OLD.status = 'rejected'   AND NEW.status = 'approved')
    ) THEN
      RAISE EXCEPTION 'Invalid receipt status transition % -> %', OLD.status, NEW.status
        USING ERRCODE = '42501';
    ELSIF NOT v_is_reviewer THEN
      RAISE EXCEPTION 'Only reviewers can change receipt status'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.status <> 'synced_xero'
     AND (NEW.xero_ref IS DISTINCT FROM OLD.xero_ref
          OR NEW.xero_synced_at IS DISTINCT FROM OLD.xero_synced_at) THEN
    RAISE EXCEPTION 'Xero fields may only be set when marking a receipt synced_xero'
      USING ERRCODE = '42501';
  END IF;

  -- Coding: budget line + Xero mapping. Reviewers only, before synced_xero.
  v_mapping_changed :=
       NEW.budget_line_id IS DISTINCT FROM OLD.budget_line_id
    OR NEW.xero_account_code IS DISTINCT FROM OLD.xero_account_code
    OR NEW.xero_tracking_category IS DISTINCT FROM OLD.xero_tracking_category
    OR NEW.xero_tracking_option IS DISTINCT FROM OLD.xero_tracking_option
    OR NEW.xero_mapping_source IS DISTINCT FROM OLD.xero_mapping_source
    OR NEW.xero_tax_type IS DISTINCT FROM OLD.xero_tax_type;

  IF v_mapping_changed THEN
    IF NOT (v_is_reviewer AND NOT (v_is_submitter AND OLD.status <> 'needs_info'))
       AND NOT (v_is_submitter AND OLD.status = 'needs_info'
                AND NEW.budget_line_id IS DISTINCT FROM OLD.budget_line_id
                AND NEW.xero_account_code IS NOT DISTINCT FROM OLD.xero_account_code
                AND NEW.xero_tracking_category IS NOT DISTINCT FROM OLD.xero_tracking_category
                AND NEW.xero_tracking_option IS NOT DISTINCT FROM OLD.xero_tracking_option
                AND NEW.xero_mapping_source IS NOT DISTINCT FROM OLD.xero_mapping_source
                AND NEW.xero_tax_type IS NOT DISTINCT FROM OLD.xero_tax_type) THEN
      RAISE EXCEPTION 'Only reviewers can change the budget line or Xero mapping'
        USING ERRCODE = '42501';
    END IF;
    IF OLD.status = 'synced_xero' THEN
      RAISE EXCEPTION 'Budget line and Xero mapping cannot change after the receipt is synced to Xero'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Duplicate flags: finance only.
  IF (NEW.potential_duplicate_of_id IS DISTINCT FROM OLD.potential_duplicate_of_id
      OR NEW.is_duplicate_dismissed IS DISTINCT FROM OLD.is_duplicate_dismissed)
     AND NOT v_is_finance THEN
    RAISE EXCEPTION 'Only finance can flag or dismiss duplicate receipts'
      USING ERRCODE = '42501';
  END IF;

  -- Reimbursement state follows payment method.
  IF NEW.payment_method = 'personal_reimbursement' THEN
    IF NEW.reimbursement_status = 'not_applicable' THEN
      NEW.reimbursement_status := 'owed';
    END IF;
  ELSE
    IF NEW.reimbursement_status <> 'not_applicable'
       AND NEW.reimbursement_status IS DISTINCT FROM OLD.reimbursement_status THEN
      RAISE EXCEPTION 'Only personal reimbursement receipts can be owed or paid'
        USING ERRCODE = '23514';
    END IF;
    NEW.reimbursement_status := 'not_applicable';
  END IF;

  v_payout_changed :=
       NEW.reimbursement_status IS DISTINCT FROM OLD.reimbursement_status
    OR NEW.reimbursed_at IS DISTINCT FROM OLD.reimbursed_at
    OR NEW.reimbursed_by IS DISTINCT FROM OLD.reimbursed_by
    OR NEW.reimbursement_reference IS DISTINCT FROM OLD.reimbursement_reference;

  IF v_payout_changed THEN
    IF NEW.reimbursement_status = 'paid' OR OLD.reimbursement_status = 'paid'
       OR NEW.reimbursed_at IS DISTINCT FROM OLD.reimbursed_at
       OR NEW.reimbursed_by IS DISTINCT FROM OLD.reimbursed_by
       OR NEW.reimbursement_reference IS DISTINCT FROM OLD.reimbursement_reference THEN
      IF NOT v_is_finance THEN
        RAISE EXCEPTION 'Only finance can record or change a reimbursement payout'
          USING ERRCODE = '42501';
      END IF;
    END IF;
    IF NEW.reimbursement_status = 'paid' AND OLD.reimbursement_status <> 'paid' THEN
      NEW.reimbursed_by := v_uid;
      NEW.reimbursed_at := now();
    END IF;
    IF NEW.reimbursement_status <> 'paid' THEN
      NEW.reimbursed_at := NULL;
      NEW.reimbursed_by := NULL;
      NEW.reimbursement_reference := NULL;
    END IF;
  END IF;

  -- Review decisions pin reviewed_by to the caller (537 M1).
  v_decision := (v_status_changed AND NEW.status IN ('approved', 'rejected', 'needs_info')
                 AND NOT (v_is_submitter AND NEW.status = 'submitted'))
             OR NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by
             OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at
             OR NEW.decision_note IS DISTINCT FROM OLD.decision_note;

  IF NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by
     OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at
     OR NEW.decision_note IS DISTINCT FROM OLD.decision_note THEN
    IF NOT v_is_reviewer OR (v_is_submitter AND NOT v_status_changed) THEN
      RAISE EXCEPTION 'Only reviewers can change review fields'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF v_status_changed AND NEW.status IN ('approved', 'rejected', 'needs_info') THEN
    IF NEW.reviewed_by IS NULL THEN
      NEW.reviewed_by := v_uid;
    END IF;
    IF NEW.reviewed_by IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'reviewed_by must be the reviewing user'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.reviewed_at IS NULL OR NEW.reviewed_at IS NOT DISTINCT FROM OLD.reviewed_at THEN
      NEW.reviewed_at := now();
    END IF;
  ELSIF NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by THEN
    IF NEW.reviewed_by IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'reviewed_by must be the reviewing user'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF v_is_submitter
     AND (
       (v_status_changed AND NEW.status IN ('approved', 'rejected', 'needs_info', 'synced_xero'))
       OR (NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by AND NEW.status IN ('approved', 'rejected'))
     ) THEN
    RAISE EXCEPTION 'You cannot review or sync a receipt you submitted'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.department_receipts_review_guard() FROM PUBLIC, anon, authenticated;

-- Trigger order matters only for independence; names kept from 537.
DROP TRIGGER IF EXISTS department_receipts_review_guard_trg ON public.department_receipts;
CREATE TRIGGER department_receipts_review_guard_trg
  BEFORE UPDATE ON public.department_receipts
  FOR EACH ROW EXECUTE FUNCTION public.department_receipts_review_guard();

-- ── 5d. RLS: submitter may edit/re-submit while needs_info.
DROP POLICY IF EXISTS "Department receipts submitter needs_info update" ON public.department_receipts;
CREATE POLICY "Department receipts submitter needs_info update"
  ON public.department_receipts FOR UPDATE TO authenticated
  USING (
    (SELECT public.dept_caller_is_active())
    AND submitted_by = (SELECT auth.uid())
    AND status = 'needs_info'
  )
  WITH CHECK (
    (SELECT public.dept_caller_is_active())
    AND submitted_by = (SELECT auth.uid())
    AND status IN ('needs_info', 'submitted')
  );

-- Finance readers (incl. finance.view / Finances & Legal) can read all receipts.
DROP POLICY IF EXISTS "Department receipts select" ON public.department_receipts;
CREATE POLICY "Department receipts select"
  ON public.department_receipts
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.dept_caller_is_active())
    AND (
      submitted_by = (SELECT auth.uid())
      OR (SELECT public.dept_can_read_budget(department_id))
      OR (SELECT public.dept_is_finance_reader())
    )
  );

RESET lock_timeout;


SET lock_timeout = '5s';

-- ============================================================================
-- 6. Receipt access helpers (SECURITY DEFINER, used by splits/audit/storage)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.dept_receipt_submitter(p_receipt_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT r.submitted_by FROM public.department_receipts r WHERE r.id = p_receipt_id;
$$;

CREATE OR REPLACE FUNCTION public.dept_receipt_status(p_receipt_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT r.status FROM public.department_receipts r WHERE r.id = p_receipt_id;
$$;

CREATE OR REPLACE FUNCTION public.dept_receipt_department(p_receipt_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT r.department_id FROM public.department_receipts r WHERE r.id = p_receipt_id;
$$;

-- Read visibility of a receipt: submitter, readers of its department budget
-- (department leader, finance readers, admin). Active caller required.
CREATE OR REPLACE FUNCTION public.dept_can_read_receipt(p_receipt_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.dept_caller_is_active()
     AND EXISTS (
       SELECT 1
         FROM public.department_receipts r
        WHERE r.id = p_receipt_id
          AND (
            r.submitted_by = (SELECT auth.uid())
            OR public.dept_can_read_budget(r.department_id)
            OR public.dept_is_finance_reader()
          )
     );
$$;

-- Reviewer of the receipt's department (leader, finance staff, admin).
CREATE OR REPLACE FUNCTION public.dept_can_review_receipt_id(p_receipt_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.department_receipts r
     WHERE r.id = p_receipt_id
       AND public.dept_can_review_receipt(r.department_id)
  );
$$;

-- True when the active caller submitted the receipt and it is still
-- submitted or needs_info (submitter may manage its splits).
CREATE OR REPLACE FUNCTION public.dept_receipt_submitter_can_split(p_receipt_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.dept_caller_is_active()
     AND EXISTS (
       SELECT 1 FROM public.department_receipts r
        WHERE r.id = p_receipt_id
          AND r.submitted_by = (SELECT auth.uid())
          AND r.status IN ('submitted', 'needs_info')
     );
$$;

REVOKE ALL ON FUNCTION public.dept_receipt_submitter_can_split(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dept_receipt_submitter_can_split(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.dept_receipt_submitter(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.dept_receipt_status(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.dept_receipt_department(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.dept_can_read_receipt(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.dept_can_review_receipt_id(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dept_can_read_receipt(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.dept_can_review_receipt_id(uuid) TO authenticated, service_role;

-- ============================================================================
-- 7. Split receipts
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.department_receipt_splits (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id           uuid NOT NULL REFERENCES public.department_receipts(id) ON DELETE CASCADE,
  department_id        uuid NOT NULL REFERENCES public.staff_ministries(id) ON DELETE CASCADE,
  budget_line_id       uuid REFERENCES public.department_budget_lines(id) ON DELETE SET NULL,
  description          text,
  amount_cents         bigint NOT NULL,
  xero_account_code    text,
  xero_tracking_option text,
  sort_order           integer NOT NULL DEFAULT 0,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT department_receipt_splits_amount_positive_check CHECK (amount_cents > 0),
  CONSTRAINT department_receipt_splits_description_check
    CHECK (description IS NULL OR char_length(description) <= 500)
);

CREATE INDEX IF NOT EXISTS department_receipt_splits_receipt_idx
  ON public.department_receipt_splits (receipt_id, sort_order);
CREATE INDEX IF NOT EXISTS department_receipt_splits_department_idx
  ON public.department_receipt_splits (department_id);
CREATE INDEX IF NOT EXISTS department_receipt_splits_budget_line_idx
  ON public.department_receipt_splits (budget_line_id) WHERE budget_line_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.department_receipt_splits_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_receipt uuid;
  v_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_receipt := OLD.receipt_id;
  ELSE
    v_receipt := NEW.receipt_id;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.receipt_id IS DISTINCT FROM OLD.receipt_id THEN
    RAISE EXCEPTION 'A split cannot be moved to another receipt'
      USING ERRCODE = '42501';
  END IF;

  SELECT r.status INTO v_status FROM public.department_receipts r WHERE r.id = v_receipt;

  -- Parent receipt already deleted (ON DELETE CASCADE) -> allow.
  IF v_status IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF v_status = 'synced_xero' AND v_uid IS NOT NULL AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Splits cannot be changed after the receipt is synced to Xero'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP <> 'DELETE' AND NEW.budget_line_id IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM public.department_budget_lines l
        WHERE l.id = NEW.budget_line_id
          AND l.department_id = NEW.department_id
     ) THEN
    RAISE EXCEPTION 'budget_line_id must belong to the split''s department'
      USING ERRCODE = '23514';
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

REVOKE ALL ON FUNCTION public.department_receipt_splits_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS department_receipt_splits_guard_trg ON public.department_receipt_splits;
CREATE TRIGGER department_receipt_splits_guard_trg
  BEFORE INSERT OR UPDATE OR DELETE ON public.department_receipt_splits
  FOR EACH ROW EXECUTE FUNCTION public.department_receipt_splits_guard();

DROP TRIGGER IF EXISTS department_receipt_splits_set_updated_at ON public.department_receipt_splits;
CREATE TRIGGER department_receipt_splits_set_updated_at
  BEFORE UPDATE ON public.department_receipt_splits
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- A split receipt can be allocated across departments; the sum of its splits
-- must equal the receipt amount once any split exists. Checked at commit so a
-- transaction can replace the whole split set.
CREATE OR REPLACE FUNCTION public.department_receipt_splits_sum_check()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_receipt uuid := COALESCE(NEW.receipt_id, OLD.receipt_id);
  v_amount bigint;
  v_sum bigint;
  v_n integer;
BEGIN
  SELECT r.amount_cents INTO v_amount FROM public.department_receipts r WHERE r.id = v_receipt;
  IF v_amount IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT COALESCE(sum(s.amount_cents), 0), count(*) INTO v_sum, v_n
    FROM public.department_receipt_splits s WHERE s.receipt_id = v_receipt;
  IF v_n > 0 AND v_sum <> v_amount THEN
    RAISE EXCEPTION 'Split amounts (%) must add up to the receipt amount (%)', v_sum, v_amount
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.department_receipt_splits_sum_check() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS department_receipt_splits_sum_check_trg ON public.department_receipt_splits;
CREATE CONSTRAINT TRIGGER department_receipt_splits_sum_check_trg
  AFTER INSERT OR UPDATE OR DELETE ON public.department_receipt_splits
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.department_receipt_splits_sum_check();

-- If a submitter corrects amount_cents while needs_info, existing splits must
-- still add up.
CREATE OR REPLACE FUNCTION public.department_receipts_split_sum_check()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_sum bigint;
  v_n integer;
BEGIN
  IF NEW.amount_cents IS NOT DISTINCT FROM OLD.amount_cents THEN
    RETURN NULL;
  END IF;
  SELECT COALESCE(sum(s.amount_cents), 0), count(*) INTO v_sum, v_n
    FROM public.department_receipt_splits s WHERE s.receipt_id = NEW.id;
  IF v_n > 0 AND v_sum <> NEW.amount_cents THEN
    RAISE EXCEPTION 'Split amounts (%) must add up to the receipt amount (%)', v_sum, NEW.amount_cents
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.department_receipts_split_sum_check() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS department_receipts_split_sum_check_trg ON public.department_receipts;
CREATE CONSTRAINT TRIGGER department_receipts_split_sum_check_trg
  AFTER UPDATE ON public.department_receipts
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.department_receipts_split_sum_check();

ALTER TABLE public.department_receipt_splits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.department_receipt_splits FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.department_receipt_splits TO authenticated, service_role;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.department_receipt_splits FROM authenticated;

DROP POLICY IF EXISTS "Receipt splits select" ON public.department_receipt_splits;
CREATE POLICY "Receipt splits select"
  ON public.department_receipt_splits FOR SELECT TO authenticated
  USING (
    (SELECT public.dept_can_read_receipt(receipt_id))
    OR (SELECT public.dept_is_ministry_leader(department_id))
  );

-- Manage: reviewers of the parent receipt's department (leader / finance /
-- admin) while not synced_xero (guard), or the submitter while the parent is
-- submitted or needs_info.
DROP POLICY IF EXISTS "Receipt splits insert" ON public.department_receipt_splits;
CREATE POLICY "Receipt splits insert"
  ON public.department_receipt_splits FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT public.dept_caller_is_active())
    AND (
      (SELECT public.dept_can_review_receipt_id(receipt_id))
      OR (SELECT public.dept_receipt_submitter_can_split(receipt_id))
    )
  );

DROP POLICY IF EXISTS "Receipt splits update" ON public.department_receipt_splits;
CREATE POLICY "Receipt splits update"
  ON public.department_receipt_splits FOR UPDATE TO authenticated
  USING (
    (SELECT public.dept_caller_is_active())
    AND (
      (SELECT public.dept_can_review_receipt_id(receipt_id))
      OR (SELECT public.dept_receipt_submitter_can_split(receipt_id))
    )
  )
  WITH CHECK (
    (SELECT public.dept_caller_is_active())
    AND (
      (SELECT public.dept_can_review_receipt_id(receipt_id))
      OR (SELECT public.dept_receipt_submitter_can_split(receipt_id))
    )
  );

DROP POLICY IF EXISTS "Receipt splits delete" ON public.department_receipt_splits;
CREATE POLICY "Receipt splits delete"
  ON public.department_receipt_splits FOR DELETE TO authenticated
  USING (
    (SELECT public.dept_caller_is_active())
    AND (
      (SELECT public.dept_can_review_receipt_id(receipt_id))
      OR (SELECT public.dept_receipt_submitter_can_split(receipt_id))
    )
  );

-- ============================================================================
-- 8. Finance receipt settings (singleton)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.finance_receipt_settings (
  id                               text PRIMARY KEY DEFAULT 'default',
  auto_approve_enabled             boolean NOT NULL DEFAULT false,
  auto_approve_limit_cents         integer NOT NULL DEFAULT 50000,
  default_xero_tax_type            text,
  require_receipt_image_above_cents integer NOT NULL DEFAULT 0,
  updated_by                       uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at                       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT finance_receipt_settings_singleton_check CHECK (id = 'default'),
  CONSTRAINT finance_receipt_settings_auto_limit_check CHECK (auto_approve_limit_cents >= 0),
  CONSTRAINT finance_receipt_settings_image_threshold_check CHECK (require_receipt_image_above_cents >= 0)
);

INSERT INTO public.finance_receipt_settings (id) VALUES ('default')
ON CONFLICT (id) DO NOTHING;

DROP TRIGGER IF EXISTS finance_receipt_settings_pin_updated_by ON public.finance_receipt_settings;
CREATE TRIGGER finance_receipt_settings_pin_updated_by
  BEFORE INSERT OR UPDATE ON public.finance_receipt_settings
  FOR EACH ROW EXECUTE FUNCTION public.dept_pin_updated_by();

CREATE OR REPLACE FUNCTION public.finance_receipt_settings_no_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'finance_receipt_settings is a singleton and cannot be deleted'
    USING ERRCODE = '42501';
END;
$$;

REVOKE ALL ON FUNCTION public.finance_receipt_settings_no_delete() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS finance_receipt_settings_no_delete_trg ON public.finance_receipt_settings;
CREATE TRIGGER finance_receipt_settings_no_delete_trg
  BEFORE DELETE ON public.finance_receipt_settings
  FOR EACH ROW EXECUTE FUNCTION public.finance_receipt_settings_no_delete();

ALTER TABLE public.finance_receipt_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.finance_receipt_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON TABLE public.finance_receipt_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.finance_receipt_settings TO service_role;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.finance_receipt_settings FROM authenticated;

DROP POLICY IF EXISTS "Finance receipt settings select" ON public.finance_receipt_settings;
CREATE POLICY "Finance receipt settings select"
  ON public.finance_receipt_settings FOR SELECT TO authenticated
  USING ((SELECT public.dept_caller_is_active()));

DROP POLICY IF EXISTS "Finance receipt settings update" ON public.finance_receipt_settings;
CREATE POLICY "Finance receipt settings update"
  ON public.finance_receipt_settings FOR UPDATE TO authenticated
  USING ((SELECT public.dept_is_finance_staff()))
  WITH CHECK ((SELECT public.dept_is_finance_staff()));

-- ============================================================================
-- 9. Append-only audit log
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.department_receipt_audit_log (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id    uuid NOT NULL REFERENCES public.department_receipts(id) ON DELETE CASCADE,
  actor_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  action        text NOT NULL,
  changes_json  jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT department_receipt_audit_log_action_check
    CHECK (action IN ('uploaded', 'updated', 'recoded', 'split_updated', 'needs_info_requested',
                      'resubmitted', 'approved', 'rejected', 'synced_xero', 'reimbursed',
                      'duplicate_flagged', 'duplicate_dismissed')),
  CONSTRAINT department_receipt_audit_log_changes_object_check
    CHECK (jsonb_typeof(changes_json) = 'object')
);

CREATE INDEX IF NOT EXISTS department_receipt_audit_log_receipt_idx
  ON public.department_receipt_audit_log (receipt_id, created_at);
CREATE INDEX IF NOT EXISTS department_receipt_audit_log_actor_idx
  ON public.department_receipt_audit_log (actor_user_id) WHERE actor_user_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.department_receipt_audit_log_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'The receipt audit log is append-only'
      USING ERRCODE = '42501';
  END IF;
  -- DELETE is only allowed as the cascade from deleting the receipt.
  IF EXISTS (SELECT 1 FROM public.department_receipts r WHERE r.id = OLD.receipt_id) THEN
    RAISE EXCEPTION 'The receipt audit log is append-only'
      USING ERRCODE = '42501';
  END IF;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.department_receipt_audit_log_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS department_receipt_audit_log_guard_trg ON public.department_receipt_audit_log;
CREATE TRIGGER department_receipt_audit_log_guard_trg
  BEFORE UPDATE OR DELETE ON public.department_receipt_audit_log
  FOR EACH ROW EXECUTE FUNCTION public.department_receipt_audit_log_guard();

CREATE OR REPLACE FUNCTION public.department_receipt_audit_log_pin_actor()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF (SELECT auth.uid()) IS NOT NULL THEN
    NEW.actor_user_id := (SELECT auth.uid());
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.department_receipt_audit_log_pin_actor() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS department_receipt_audit_log_pin_actor_trg ON public.department_receipt_audit_log;
CREATE TRIGGER department_receipt_audit_log_pin_actor_trg
  BEFORE INSERT ON public.department_receipt_audit_log
  FOR EACH ROW EXECUTE FUNCTION public.department_receipt_audit_log_pin_actor();

-- Automatic audit entries for receipt and split changes.
CREATE OR REPLACE FUNCTION public.department_receipts_audit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_action text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.department_receipt_audit_log (receipt_id, actor_user_id, action, changes_json)
    VALUES (NEW.id, (SELECT auth.uid()), 'uploaded',
            jsonb_build_object('source_channel', NEW.source_channel, 'amount_cents', NEW.amount_cents,
                               'payment_method', NEW.payment_method));
    RETURN NULL;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    v_action := CASE NEW.status
      WHEN 'needs_info' THEN 'needs_info_requested'
      WHEN 'approved' THEN 'approved'
      WHEN 'rejected' THEN 'rejected'
      WHEN 'synced_xero' THEN 'synced_xero'
      WHEN 'submitted' THEN CASE WHEN OLD.status = 'needs_info' THEN 'resubmitted' ELSE 'updated' END
      ELSE 'updated' END;
    INSERT INTO public.department_receipt_audit_log (receipt_id, actor_user_id, action, changes_json)
    VALUES (NEW.id, (SELECT auth.uid()), v_action,
            jsonb_build_object('status', jsonb_build_object('from', OLD.status, 'to', NEW.status)));
  END IF;

  IF NEW.budget_line_id IS DISTINCT FROM OLD.budget_line_id
     OR NEW.xero_account_code IS DISTINCT FROM OLD.xero_account_code
     OR NEW.xero_tracking_category IS DISTINCT FROM OLD.xero_tracking_category
     OR NEW.xero_tracking_option IS DISTINCT FROM OLD.xero_tracking_option
     OR NEW.xero_mapping_source IS DISTINCT FROM OLD.xero_mapping_source
     OR NEW.xero_tax_type IS DISTINCT FROM OLD.xero_tax_type THEN
    INSERT INTO public.department_receipt_audit_log (receipt_id, actor_user_id, action, changes_json)
    VALUES (NEW.id, (SELECT auth.uid()), 'recoded',
            jsonb_build_object(
              'budget_line_id', jsonb_build_object('from', OLD.budget_line_id, 'to', NEW.budget_line_id),
              'xero_account_code', jsonb_build_object('from', OLD.xero_account_code, 'to', NEW.xero_account_code),
              'xero_tracking_option', jsonb_build_object('from', OLD.xero_tracking_option, 'to', NEW.xero_tracking_option),
              'xero_tax_type', jsonb_build_object('from', OLD.xero_tax_type, 'to', NEW.xero_tax_type)));
  END IF;

  IF NEW.reimbursement_status = 'paid' AND OLD.reimbursement_status IS DISTINCT FROM 'paid' THEN
    INSERT INTO public.department_receipt_audit_log (receipt_id, actor_user_id, action, changes_json)
    VALUES (NEW.id, (SELECT auth.uid()), 'reimbursed',
            jsonb_build_object('reimbursement_reference', NEW.reimbursement_reference));
  END IF;

  IF NEW.potential_duplicate_of_id IS NOT NULL
     AND NEW.potential_duplicate_of_id IS DISTINCT FROM OLD.potential_duplicate_of_id THEN
    INSERT INTO public.department_receipt_audit_log (receipt_id, actor_user_id, action, changes_json)
    VALUES (NEW.id, (SELECT auth.uid()), 'duplicate_flagged',
            jsonb_build_object('potential_duplicate_of_id', NEW.potential_duplicate_of_id));
  END IF;

  IF NEW.is_duplicate_dismissed AND NOT OLD.is_duplicate_dismissed THEN
    INSERT INTO public.department_receipt_audit_log (receipt_id, actor_user_id, action, changes_json)
    VALUES (NEW.id, (SELECT auth.uid()), 'duplicate_dismissed', '{}'::jsonb);
  END IF;

  IF NEW.status IS NOT DISTINCT FROM OLD.status
     AND (NEW.amount_cents IS DISTINCT FROM OLD.amount_cents
          OR NEW.merchant IS DISTINCT FROM OLD.merchant
          OR NEW.receipt_date IS DISTINCT FROM OLD.receipt_date
          OR NEW.storage_path IS DISTINCT FROM OLD.storage_path
          OR NEW.notes IS DISTINCT FROM OLD.notes
          OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
          OR NEW.payment_card_id IS DISTINCT FROM OLD.payment_card_id
          OR NEW.purchase_kind IS DISTINCT FROM OLD.purchase_kind) THEN
    INSERT INTO public.department_receipt_audit_log (receipt_id, actor_user_id, action, changes_json)
    VALUES (NEW.id, (SELECT auth.uid()), 'updated',
            jsonb_build_object('amount_cents', jsonb_build_object('from', OLD.amount_cents, 'to', NEW.amount_cents)));
  END IF;

  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.department_receipts_audit() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS department_receipts_audit_trg ON public.department_receipts;
CREATE TRIGGER department_receipts_audit_trg
  AFTER INSERT OR UPDATE ON public.department_receipts
  FOR EACH ROW EXECUTE FUNCTION public.department_receipts_audit();

CREATE OR REPLACE FUNCTION public.department_receipt_splits_audit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_receipt uuid := COALESCE(NEW.receipt_id, OLD.receipt_id);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.department_receipts r WHERE r.id = v_receipt) THEN
    RETURN NULL; -- cascade from receipt delete
  END IF;
  INSERT INTO public.department_receipt_audit_log (receipt_id, actor_user_id, action, changes_json)
  VALUES (v_receipt, (SELECT auth.uid()), 'split_updated',
          jsonb_build_object('op', TG_OP, 'split_id', COALESCE(NEW.id, OLD.id),
                             'amount_cents', COALESCE(NEW.amount_cents, OLD.amount_cents),
                             'department_id', COALESCE(NEW.department_id, OLD.department_id),
                             'budget_line_id', COALESCE(NEW.budget_line_id, OLD.budget_line_id)));
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.department_receipt_splits_audit() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS department_receipt_splits_audit_trg ON public.department_receipt_splits;
CREATE TRIGGER department_receipt_splits_audit_trg
  AFTER INSERT OR UPDATE OR DELETE ON public.department_receipt_splits
  FOR EACH ROW EXECUTE FUNCTION public.department_receipt_splits_audit();

ALTER TABLE public.department_receipt_audit_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.department_receipt_audit_log FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.department_receipt_audit_log TO authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.department_receipt_audit_log FROM authenticated;
GRANT SELECT, INSERT ON TABLE public.department_receipt_audit_log TO service_role;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE public.department_receipt_audit_log FROM authenticated;

DROP POLICY IF EXISTS "Receipt audit log select" ON public.department_receipt_audit_log;
CREATE POLICY "Receipt audit log select"
  ON public.department_receipt_audit_log FOR SELECT TO authenticated
  USING ((SELECT public.dept_can_read_receipt(receipt_id)));

-- No client INSERT: audit rows are written only by the SECURITY DEFINER
-- audit triggers and by service_role (S1, Hub Review #909).
DROP POLICY IF EXISTS "Receipt audit log insert" ON public.department_receipt_audit_log;

-- ============================================================================
-- 10. Budget actuals rollup views (splits replace the parent amount)
-- ============================================================================

CREATE OR REPLACE VIEW public.v_department_budget_line_actuals
WITH (security_invoker = true) AS
WITH alloc AS (
  SELECT r.id AS receipt_id,
         r.department_id,
         r.budget_line_id,
         r.amount_cents,
         r.status
    FROM public.department_receipts r
   WHERE NOT EXISTS (
     SELECT 1 FROM public.department_receipt_splits s WHERE s.receipt_id = r.id
   )
  UNION ALL
  SELECT s.receipt_id,
         s.department_id,
         s.budget_line_id,
         s.amount_cents,
         r.status
    FROM public.department_receipt_splits s
    JOIN public.department_receipts r ON r.id = s.receipt_id
)
SELECT l.id AS budget_line_id,
       l.budget_id,
       l.department_id,
       b.name AS budget_name,
       b.fiscal_year,
       b.period_type,
       b.status AS budget_status,
       l.name AS line_name,
       l.category,
       l.xero_account_code,
       l.xero_tracking_option,
       l.planned_cents,
       COALESCE(sum(a.amount_cents) FILTER (WHERE a.status IN ('approved', 'synced_xero')), 0)::bigint AS approved_cents,
       COALESCE(sum(a.amount_cents) FILTER (WHERE a.status = 'submitted'), 0)::bigint AS pending_cents,
       (l.planned_cents - COALESCE(sum(a.amount_cents) FILTER (WHERE a.status IN ('approved', 'synced_xero')), 0))::bigint AS remaining_cents,
       (l.planned_cents
          - COALESCE(sum(a.amount_cents) FILTER (WHERE a.status IN ('approved', 'synced_xero')), 0)
          - COALESCE(sum(a.amount_cents) FILTER (WHERE a.status = 'submitted'), 0))::bigint AS remaining_after_pending_cents,
       count(DISTINCT a.receipt_id) FILTER (WHERE a.status IN ('submitted', 'approved', 'synced_xero'))::bigint AS receipt_count
  FROM public.department_budget_lines l
  JOIN public.department_budgets b ON b.id = l.budget_id
  LEFT JOIN alloc a ON a.budget_line_id = l.id
 GROUP BY l.id, b.id;

CREATE OR REPLACE VIEW public.v_department_unbudgeted_receipt_actuals
WITH (security_invoker = true) AS
WITH alloc AS (
  SELECT r.id AS receipt_id,
         r.department_id,
         r.budget_line_id,
         r.amount_cents,
         r.status
    FROM public.department_receipts r
   WHERE NOT EXISTS (
     SELECT 1 FROM public.department_receipt_splits s WHERE s.receipt_id = r.id
   )
  UNION ALL
  SELECT s.receipt_id,
         s.department_id,
         s.budget_line_id,
         s.amount_cents,
         r.status
    FROM public.department_receipt_splits s
    JOIN public.department_receipts r ON r.id = s.receipt_id
)
SELECT a.department_id,
       COALESCE(sum(a.amount_cents) FILTER (WHERE a.status IN ('approved', 'synced_xero')), 0)::bigint AS approved_cents,
       COALESCE(sum(a.amount_cents) FILTER (WHERE a.status = 'submitted'), 0)::bigint AS pending_cents,
       COALESCE(sum(a.amount_cents) FILTER (WHERE a.status IN ('submitted', 'approved', 'synced_xero')), 0)::bigint AS total_active_cents,
       count(DISTINCT a.receipt_id) FILTER (WHERE a.status IN ('submitted', 'approved', 'synced_xero'))::bigint AS receipt_count
  FROM alloc a
 WHERE a.budget_line_id IS NULL
 GROUP BY a.department_id;

REVOKE ALL ON TABLE public.v_department_budget_line_actuals FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.v_department_unbudgeted_receipt_actuals FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.v_department_budget_line_actuals TO authenticated, service_role;
GRANT SELECT ON TABLE public.v_department_unbudgeted_receipt_actuals TO authenticated, service_role;

RESET lock_timeout;


-- ============================================================================
-- 11. Storage bucket department-receipts (only if Supabase storage exists)
-- ============================================================================
-- Object paths:
--   <department_id>/<auth.uid()>/<file>   department upload
--   <auth.uid()>/<file>                  personal upload
-- Slack intake uploads server-side with the service role.

DO $storage$
BEGIN
  IF to_regclass('storage.buckets') IS NULL OR to_regclass('storage.objects') IS NULL THEN
    RAISE NOTICE '545: storage schema not present; skipping department-receipts bucket';
    RETURN;
  END IF;

  EXECUTE $f$
    CREATE OR REPLACE FUNCTION public.dept_receipt_storage_path_safe(p_name text)
    RETURNS boolean
    LANGUAGE sql
    IMMUTABLE
    SET search_path = ''
    AS $b$
      SELECT p_name IS NOT NULL
         AND char_length(p_name) BETWEEN 1 AND 500
         AND left(p_name, 1) <> '/'
         AND position('..' IN p_name) = 0
         AND position('//' IN p_name) = 0
         AND position(chr(92) IN p_name) = 0
         AND p_name !~ '[[:cntrl:]]'
         AND right(p_name, 1) <> '/';
    $b$;
  $f$;

  EXECUTE $f$
    CREATE OR REPLACE FUNCTION public.dept_receipt_storage_can_upload(p_name text)
    RETURNS boolean
    LANGUAGE plpgsql
    STABLE
    SECURITY DEFINER
    SET search_path = ''
    AS $b$
    DECLARE
      v_uid text := (SELECT auth.uid())::text;
      v_parts text[] := string_to_array(p_name, '/');
      v_dept uuid;
    BEGIN
      IF v_uid IS NULL OR NOT public.dept_caller_is_active()
         OR NOT public.dept_receipt_storage_path_safe(p_name) THEN
        RETURN false;
      END IF;
      IF array_length(v_parts, 1) = 2 THEN
        RETURN lower(v_parts[1]) = v_uid;
      END IF;
      IF array_length(v_parts, 1) >= 3
         AND v_parts[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         AND lower(v_parts[2]) = v_uid THEN
        v_dept := v_parts[1]::uuid;
        RETURN public.dept_is_ministry_member(v_dept, false)
            OR public.dept_can_review_receipt(v_dept)
            OR public.dept_is_finance_staff();
      END IF;
      RETURN false;
    END;
    $b$;
  $f$;

  EXECUTE $f$
    CREATE OR REPLACE FUNCTION public.dept_receipt_storage_can_read(p_name text, p_owner uuid, p_owner_id text)
    RETURNS boolean
    LANGUAGE plpgsql
    STABLE
    SECURITY DEFINER
    SET search_path = ''
    AS $b$
    DECLARE
      v_uid text := (SELECT auth.uid())::text;
      v_parts text[] := string_to_array(p_name, '/');
      v_dept uuid;
      v_uploader text;
    BEGIN
      IF v_uid IS NULL OR NOT public.dept_caller_is_active()
         OR NOT public.dept_receipt_storage_path_safe(p_name) THEN
        RETURN false;
      END IF;
      IF p_owner::text = v_uid OR p_owner_id = v_uid THEN
        RETURN true;
      END IF;
      IF lower(v_parts[1]) = v_uid THEN
        RETURN true;
      END IF;
      IF array_length(v_parts, 1) >= 3
         AND v_parts[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        v_dept := v_parts[1]::uuid;
        v_uploader := lower(v_parts[2]);
        IF v_uploader = v_uid THEN
          RETURN true;
        END IF;
        -- Department leaders, and finance, read department uploads. A leader
        -- also reads a personal upload when the receipt row that points at it
        -- is one they can review.
        IF public.dept_can_review_receipt(v_dept) OR public.dept_is_finance_reader() THEN
          RETURN true;
        END IF;
      END IF;
      IF public.dept_is_finance_reader() THEN
        RETURN true;
      END IF;
      -- Reviewers may read a personal upload (<submitted_by>/...) or a Slack
      -- upload through the receipt row, but only when the path is owned by
      -- that receipt (M1, Hub Review #909). A receipt pointing at someone
      -- else's object never grants access.
      RETURN EXISTS (
        SELECT 1 FROM public.department_receipts r
         WHERE r.storage_path = p_name
           AND public.dept_can_review_receipt(r.department_id)
           AND public.dept_receipt_storage_path_owned(p_name, r.department_id, r.submitted_by, r.source_channel)
      );
    END;
    $b$;
  $f$;

  EXECUTE 'REVOKE ALL ON FUNCTION public.dept_receipt_storage_path_safe(text) FROM PUBLIC, anon';
  EXECUTE 'REVOKE ALL ON FUNCTION public.dept_receipt_storage_can_upload(text) FROM PUBLIC, anon';
  EXECUTE 'REVOKE ALL ON FUNCTION public.dept_receipt_storage_can_read(text, uuid, text) FROM PUBLIC, anon';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.dept_receipt_storage_path_safe(text) TO authenticated, service_role';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.dept_receipt_storage_can_upload(text) TO authenticated, service_role';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.dept_receipt_storage_can_read(text, uuid, text) TO authenticated, service_role';

  EXECUTE $f$
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES ('department-receipts', 'department-receipts', false, 20971520,
            ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'])
    ON CONFLICT (id) DO UPDATE
      SET public = false,
          file_size_limit = EXCLUDED.file_size_limit,
          allowed_mime_types = EXCLUDED.allowed_mime_types
  $f$;

  EXECUTE 'DROP POLICY IF EXISTS "Department receipts bucket upload" ON storage.objects';
  EXECUTE $f$
    CREATE POLICY "Department receipts bucket upload"
      ON storage.objects FOR INSERT TO authenticated
      WITH CHECK (
        bucket_id = 'department-receipts'
        AND public.dept_receipt_storage_can_upload(name)
      )
  $f$;

  EXECUTE 'DROP POLICY IF EXISTS "Department receipts bucket read" ON storage.objects';
  EXECUTE $f$
    CREATE POLICY "Department receipts bucket read"
      ON storage.objects FOR SELECT TO authenticated
      USING (
        bucket_id = 'department-receipts'
        AND public.dept_receipt_storage_can_read(name, owner, owner_id)
      )
  $f$;

  EXECUTE 'DROP POLICY IF EXISTS "Department receipts bucket delete" ON storage.objects';
  EXECUTE $f$
    CREATE POLICY "Department receipts bucket delete"
      ON storage.objects FOR DELETE TO authenticated
      USING (
        bucket_id = 'department-receipts'
        AND (SELECT public.dept_is_finance_staff())
      )
  $f$;
END
$storage$;

