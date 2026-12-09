-- ============================================================
-- FFSA Hub — Rollback 485: staff SELECT on reference_requests
--
-- Restores the 223 SELECT policy, which gates staff reads on
-- reference_request_access / has_schools_access only. INSERT, UPDATE,
-- DELETE, the helper, and grants are not touched (485 did not change
-- them). Idempotent.
-- ============================================================

BEGIN;

DROP POLICY IF EXISTS "Schools managers can read all reference requests"
  ON public.reference_requests;

CREATE POLICY "Schools managers can read all reference requests"
  ON public.reference_requests
  FOR SELECT
  USING (public.reference_request_access(application_id));

COMMIT;
