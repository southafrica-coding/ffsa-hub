-- 537: Base Department Receipts (department_receipts)
-- Mobile & web receipt submission, department leader/finance approval,
-- and optional Xero draft sync reference tracking.

-- ============================================================================
-- 1. Receipt review helper (department leader, finance_admin, finance.edit, or admin)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.dept_can_review_receipt(p_department_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.dept_caller_is_active()
     AND (
       public.dept_can_write_budget(p_department_id)
       OR public.has_role('finance_admin')
       OR public.dept_holds_unscoped_permission('finance.edit')
     );
$$;

REVOKE ALL ON FUNCTION public.dept_can_review_receipt(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dept_can_review_receipt(uuid) TO authenticated;

-- ============================================================================
-- 2. public.department_receipts
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.department_receipts (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id  uuid NOT NULL REFERENCES public.staff_ministries(id) ON DELETE RESTRICT,
  budget_link_id uuid REFERENCES public.department_budget_links(id) ON DELETE SET NULL,
  submitted_by   uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  amount_cents   bigint NOT NULL,
  currency       text NOT NULL DEFAULT 'ZAR',
  merchant       text NOT NULL,
  receipt_date   date NOT NULL,
  storage_path   text NOT NULL,
  category       text NOT NULL DEFAULT 'general',
  notes          text,
  status         text NOT NULL DEFAULT 'submitted',
  reviewed_by    uuid REFERENCES public.users(id) ON DELETE SET NULL,
  reviewed_at    timestamptz,
  decision_note  text,
  xero_ref       text,
  xero_synced_at timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT department_receipts_amount_positive_check
    CHECK (amount_cents > 0),
  CONSTRAINT department_receipts_currency_iso3_check
    CHECK (currency ~ '^[A-Z]{3}$'),
  CONSTRAINT department_receipts_merchant_check
    CHECK (char_length(trim(merchant)) BETWEEN 1 AND 200),
  CONSTRAINT department_receipts_storage_path_check
    CHECK (char_length(trim(storage_path)) BETWEEN 1 AND 500),
  CONSTRAINT department_receipts_category_check
    CHECK (char_length(trim(category)) BETWEEN 1 AND 64),
  CONSTRAINT department_receipts_status_check
    CHECK (status IN ('submitted', 'approved', 'synced_xero', 'rejected')),
  CONSTRAINT department_receipts_xero_ref_required_when_synced_check
    CHECK (
      status <> 'synced_xero'
      OR (xero_ref IS NOT NULL AND char_length(trim(xero_ref)) > 0)
    )
);

COMMENT ON TABLE public.department_receipts IS
  'Base department expense receipts submitted from web or mobile for leader/finance approval and Xero sync.';

CREATE INDEX IF NOT EXISTS department_receipts_dept_status_date_idx
  ON public.department_receipts (department_id, status, receipt_date DESC);

CREATE INDEX IF NOT EXISTS department_receipts_submitted_by_created_idx
  ON public.department_receipts (submitted_by, created_at DESC);

CREATE INDEX IF NOT EXISTS department_receipts_budget_link_idx
  ON public.department_receipts (budget_link_id)
  WHERE budget_link_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS department_receipts_reviewed_by_idx
  ON public.department_receipts (reviewed_by)
  WHERE reviewed_by IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS department_receipts_xero_ref_uidx
  ON public.department_receipts (xero_ref)
  WHERE xero_ref IS NOT NULL;

DROP TRIGGER IF EXISTS department_receipts_set_updated_at ON public.department_receipts;
CREATE TRIGGER department_receipts_set_updated_at
  BEFORE UPDATE ON public.department_receipts
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.department_receipts ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.department_receipts FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.department_receipts TO authenticated;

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
    )
  );

DROP POLICY IF EXISTS "Department receipts insert" ON public.department_receipts;
CREATE POLICY "Department receipts insert"
  ON public.department_receipts
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT public.dept_caller_is_active())
    AND submitted_by = (SELECT auth.uid())
    AND status = 'submitted'
    AND reviewed_by IS NULL
    AND reviewed_at IS NULL
    AND xero_ref IS NULL
    AND xero_synced_at IS NULL
  );

DROP POLICY IF EXISTS "Department receipts update" ON public.department_receipts;
CREATE POLICY "Department receipts update"
  ON public.department_receipts
  FOR UPDATE
  TO authenticated
  USING ((SELECT public.dept_can_review_receipt(department_id)))
  WITH CHECK ((SELECT public.dept_can_review_receipt(department_id)));

DROP POLICY IF EXISTS "Department receipts delete" ON public.department_receipts;
CREATE POLICY "Department receipts delete"
  ON public.department_receipts
  FOR DELETE
  TO authenticated
  USING (
    (SELECT public.dept_caller_is_active())
    AND (
      (
        submitted_by = (SELECT auth.uid())
        AND status = 'submitted'
      )
      OR (
        status <> 'synced_xero'
        AND (SELECT public.dept_can_review_receipt(department_id))
      )
      OR (SELECT public.is_admin())
    )
  );

-- ============================================================================
-- 3. Integrity guards (Hub Review #887 S4 and M1)
-- ============================================================================

-- S4: a receipt's budget link must belong to the receipt's department.
-- SECURITY DEFINER so the check sees the link regardless of the caller's RLS
-- visibility on department_budget_links.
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
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.department_receipts_budget_link_guard() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS department_receipts_budget_link_guard_trg ON public.department_receipts;
CREATE TRIGGER department_receipts_budget_link_guard_trg
  BEFORE INSERT OR UPDATE ON public.department_receipts
  FOR EACH ROW
  EXECUTE FUNCTION public.department_receipts_budget_link_guard();

-- M1: reviewer UPDATE guard. The UPDATE policy only checks
-- dept_can_review_receipt(department_id); this trigger limits WHAT a non-admin
-- reviewer may change. Admins and trusted server-side sessions (auth.uid() IS
-- NULL, e.g. service_role jobs) are exempt.
--   * Submitted content is immutable after submit: department_id,
--     budget_link_id, submitted_by, amount_cents, currency, merchant,
--     receipt_date, storage_path, category, notes, created_at.
--   * A synced_xero receipt cannot be moved to another status, and xero_ref /
--     xero_synced_at cannot be changed or cleared once set. This keeps the
--     "reviewer may delete only while status <> 'synced_xero'" rule intact.
--   * Allowed non-admin transitions: submitted -> approved | rejected,
--     approved -> synced_xero | rejected, rejected -> approved.
--   * On a review decision (status -> approved/rejected, or reviewed_by
--     changed) reviewed_by must be the caller; NULL is filled with auth.uid().
--   * The submitter cannot approve, reject, or sync their own receipt.
CREATE OR REPLACE FUNCTION public.department_receipts_review_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_status_changed boolean := NEW.status IS DISTINCT FROM OLD.status;
  v_decision boolean;
BEGIN
  IF v_uid IS NULL OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.department_id IS DISTINCT FROM OLD.department_id
     OR NEW.budget_link_id IS DISTINCT FROM OLD.budget_link_id
     OR NEW.submitted_by IS DISTINCT FROM OLD.submitted_by
     OR NEW.amount_cents IS DISTINCT FROM OLD.amount_cents
     OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.merchant IS DISTINCT FROM OLD.merchant
     OR NEW.receipt_date IS DISTINCT FROM OLD.receipt_date
     OR NEW.storage_path IS DISTINCT FROM OLD.storage_path
     OR NEW.category IS DISTINCT FROM OLD.category
     OR NEW.notes IS DISTINCT FROM OLD.notes
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Submitted receipt details cannot be changed after submission'
      USING ERRCODE = '42501';
  END IF;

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

  IF v_status_changed AND NOT (
       (OLD.status = 'submitted' AND NEW.status IN ('approved', 'rejected'))
    OR (OLD.status = 'approved'  AND NEW.status IN ('synced_xero', 'rejected'))
    OR (OLD.status = 'rejected'  AND NEW.status = 'approved')
  ) THEN
    RAISE EXCEPTION 'Invalid receipt status transition % -> %', OLD.status, NEW.status
      USING ERRCODE = '42501';
  END IF;

  IF NEW.status <> 'synced_xero'
     AND (NEW.xero_ref IS DISTINCT FROM OLD.xero_ref
          OR NEW.xero_synced_at IS DISTINCT FROM OLD.xero_synced_at) THEN
    RAISE EXCEPTION 'Xero fields may only be set when marking a receipt synced_xero'
      USING ERRCODE = '42501';
  END IF;

  v_decision := (v_status_changed AND NEW.status IN ('approved', 'rejected'))
             OR NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by;

  IF v_decision THEN
    IF NEW.reviewed_by IS NULL THEN
      NEW.reviewed_by := v_uid;
    ELSIF NEW.reviewed_by IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'reviewed_by must be the reviewing user'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF (v_decision OR (v_status_changed AND NEW.status = 'synced_xero'))
     AND OLD.submitted_by = v_uid THEN
    RAISE EXCEPTION 'You cannot review or sync a receipt you submitted'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.department_receipts_review_guard() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS department_receipts_review_guard_trg ON public.department_receipts;
CREATE TRIGGER department_receipts_review_guard_trg
  BEFORE UPDATE ON public.department_receipts
  FOR EACH ROW
  EXECUTE FUNCTION public.department_receipts_review_guard();
