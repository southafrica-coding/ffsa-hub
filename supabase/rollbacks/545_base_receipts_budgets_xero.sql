-- ============================================================
-- Rollback 545_base_receipts_budgets_xero.sql
-- Restores 537 (department_receipts) intact. LOCAL / approved use only.
-- Deletes data held in the 545 tables and columns.
-- ============================================================

SET lock_timeout = '5s';

-- Views
DROP VIEW IF EXISTS public.v_department_budget_line_actuals;
DROP VIEW IF EXISTS public.v_department_unbudgeted_receipt_actuals;

-- Storage
DO $storage$
BEGIN
  IF to_regclass('storage.objects') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS "Department receipts bucket upload" ON storage.objects';
    EXECUTE 'DROP POLICY IF EXISTS "Department receipts bucket read" ON storage.objects';
    EXECUTE 'DROP POLICY IF EXISTS "Department receipts bucket delete" ON storage.objects';
  END IF;
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    IF to_regclass('storage.objects') IS NULL
       OR NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'department-receipts') THEN
      DELETE FROM storage.buckets WHERE id = 'department-receipts';
    ELSE
      RAISE NOTICE '545 rollback: department-receipts bucket still holds objects; bucket kept';
    END IF;
  END IF;
END
$storage$;
DROP FUNCTION IF EXISTS public.dept_receipt_storage_can_read(text, uuid, text);
DROP FUNCTION IF EXISTS public.dept_receipt_storage_can_upload(text);
DROP FUNCTION IF EXISTS public.dept_receipt_storage_path_safe(text);

-- Audit log, splits, settings
DROP TRIGGER IF EXISTS department_receipts_audit_trg ON public.department_receipts;
DROP TRIGGER IF EXISTS department_receipts_split_sum_check_trg ON public.department_receipts;
DROP TABLE IF EXISTS public.department_receipt_audit_log;
DROP TABLE IF EXISTS public.department_receipt_splits;
DROP TABLE IF EXISTS public.finance_receipt_settings;

-- 545 policies and triggers on department_receipts
DROP POLICY IF EXISTS "Department receipts submitter needs_info update" ON public.department_receipts;
DROP TRIGGER IF EXISTS department_receipts_intake_guard_trg ON public.department_receipts;
DROP TRIGGER IF EXISTS department_receipts_storage_path_guard_trg ON public.department_receipts;

-- Restore the 537 SELECT policy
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

-- Restore the 537 S4 budget-link guard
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

-- Restore the 537 v2 M1 review guard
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

-- Rows parked in needs_info go back to submitted so the 537 CHECK holds.
UPDATE public.department_receipts SET status = 'submitted' WHERE status = 'needs_info';

ALTER TABLE public.department_receipts DROP CONSTRAINT IF EXISTS department_receipts_status_check;
ALTER TABLE public.department_receipts
  ADD CONSTRAINT department_receipts_status_check
  CHECK (status IN ('submitted', 'approved', 'synced_xero', 'rejected'));

-- Drop 545 indexes and columns (constraints on those columns drop with them)
DROP INDEX IF EXISTS public.department_receipts_slack_dedup_uidx;
DROP INDEX IF EXISTS public.department_receipts_budget_line_idx;
DROP INDEX IF EXISTS public.department_receipts_payment_card_idx;
DROP INDEX IF EXISTS public.department_receipts_reimb_owed_to_idx;
DROP INDEX IF EXISTS public.department_receipts_dept_status_idx;
DROP INDEX IF EXISTS public.department_receipts_file_sha256_idx;
DROP INDEX IF EXISTS public.department_receipts_potential_duplicate_idx;
DROP INDEX IF EXISTS public.department_receipts_reimbursed_by_idx;
DROP INDEX IF EXISTS public.department_receipts_reimb_owed_idx;

ALTER TABLE public.department_receipts
  DROP COLUMN IF EXISTS budget_line_id,
  DROP COLUMN IF EXISTS payment_method,
  DROP COLUMN IF EXISTS payment_card_id,
  DROP COLUMN IF EXISTS reimbursement_owed_to_user_id,
  DROP COLUMN IF EXISTS purchase_kind,
  DROP COLUMN IF EXISTS source_channel,
  DROP COLUMN IF EXISTS slack_channel_id,
  DROP COLUMN IF EXISTS slack_message_ts,
  DROP COLUMN IF EXISTS slack_thread_ts,
  DROP COLUMN IF EXISTS slack_file_id,
  DROP COLUMN IF EXISTS slack_user_id,
  DROP COLUMN IF EXISTS xero_account_code,
  DROP COLUMN IF EXISTS xero_tracking_category,
  DROP COLUMN IF EXISTS xero_tracking_option,
  DROP COLUMN IF EXISTS xero_mapping_source,
  DROP COLUMN IF EXISTS ocr_extracted_json,
  DROP COLUMN IF EXISTS ocr_status,
  DROP COLUMN IF EXISTS file_sha256,
  DROP COLUMN IF EXISTS potential_duplicate_of_id,
  DROP COLUMN IF EXISTS is_duplicate_dismissed,
  DROP COLUMN IF EXISTS xero_tax_type,
  DROP COLUMN IF EXISTS reimbursement_status,
  DROP COLUMN IF EXISTS reimbursed_at,
  DROP COLUMN IF EXISTS reimbursed_by,
  DROP COLUMN IF EXISTS reimbursement_reference;

-- New tables
DROP TABLE IF EXISTS public.receipt_category_xero_rules;
DROP TABLE IF EXISTS public.xero_tracking_cache;
DROP TABLE IF EXISTS public.xero_account_cache;
DROP TABLE IF EXISTS public.department_budget_lines;
DROP TABLE IF EXISTS public.department_budgets;
DROP TABLE IF EXISTS public.base_payment_cards;

-- 545 functions
DROP FUNCTION IF EXISTS public.department_receipts_audit();
DROP FUNCTION IF EXISTS public.department_receipt_splits_audit();
DROP FUNCTION IF EXISTS public.department_receipt_audit_log_guard();
DROP FUNCTION IF EXISTS public.department_receipt_audit_log_pin_actor();
DROP FUNCTION IF EXISTS public.department_receipts_split_sum_check();
DROP FUNCTION IF EXISTS public.department_receipt_splits_sum_check();
DROP FUNCTION IF EXISTS public.department_receipt_splits_guard();
DROP FUNCTION IF EXISTS public.finance_receipt_settings_no_delete();
DROP FUNCTION IF EXISTS public.department_receipts_intake_guard();
DROP FUNCTION IF EXISTS public.department_receipts_storage_path_guard();
DROP FUNCTION IF EXISTS public.dept_receipt_storage_path_owned(text, uuid, uuid, text);
DROP FUNCTION IF EXISTS public.dept_can_read_receipt(uuid);
DROP FUNCTION IF EXISTS public.dept_can_review_receipt_id(uuid);
DROP FUNCTION IF EXISTS public.dept_receipt_submitter_can_split(uuid);
DROP FUNCTION IF EXISTS public.dept_receipt_submitter(uuid);
DROP FUNCTION IF EXISTS public.dept_receipt_status(uuid);
DROP FUNCTION IF EXISTS public.dept_receipt_department(uuid);
DROP FUNCTION IF EXISTS public.department_budget_lines_guard();
DROP FUNCTION IF EXISTS public.department_budgets_guard();
DROP FUNCTION IF EXISTS public.dept_pin_created_by();
DROP FUNCTION IF EXISTS public.dept_pin_updated_by();
DROP FUNCTION IF EXISTS public.dept_is_finance_staff();
DROP FUNCTION IF EXISTS public.dept_is_finance_reader();

RESET lock_timeout;

