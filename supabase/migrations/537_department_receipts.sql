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
