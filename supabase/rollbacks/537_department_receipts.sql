-- Rollback 537_department_receipts.sql
DROP TABLE IF EXISTS public.department_receipts;
DROP FUNCTION IF EXISTS public.department_receipts_review_guard();
DROP FUNCTION IF EXISTS public.department_receipts_budget_link_guard();
DROP FUNCTION IF EXISTS public.dept_can_review_receipt(uuid);
