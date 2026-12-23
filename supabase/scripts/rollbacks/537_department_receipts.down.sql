-- Rollback 537_department_receipts.sql
DROP TABLE IF EXISTS public.department_receipts;
DROP FUNCTION IF EXISTS public.dept_can_review_receipt(uuid);
