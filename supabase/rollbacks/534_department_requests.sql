-- Rollback 534_department_requests.sql
DROP TABLE IF EXISTS public.department_requests;
DROP FUNCTION IF EXISTS public.department_requests_update_guard();
