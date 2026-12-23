-- ============================================================
-- FFSA Hub — Migration 485: staff SELECT on reference_requests
--
-- application_responses SELECT (223) already lets a caller read a
-- school's applications when they have schools.view_applications or
-- schools.approve_applications for that program (or has_schools_access).
-- reference_requests SELECT still went only through
-- reference_request_access, which calls has_schools_access — admin,
-- schools.manage, or a named program leader. A scoped program staff
-- member who can open the application then loaded
-- GET /api/schools/applications/references on the user client and got
-- zero rows. The review UI treated that 200 as
-- "No references were provided with this application."
--
-- This drops and recreates only the SELECT policy so it uses the same
-- predicate as "Schools managers can read all application responses".
-- schools.manage_enrollments is not added (it is not on that
-- application_responses policy). INSERT, UPDATE and DELETE policies,
-- reference_request_access(), and table/column grants are unchanged.
--
-- Idempotent. Not applied to production by the PR that adds this file.
-- ============================================================

BEGIN;

DROP POLICY IF EXISTS "Schools managers can read all reference requests"
  ON public.reference_requests;

CREATE POLICY "Schools managers can read all reference requests"
  ON public.reference_requests
  FOR SELECT
  USING (
    coalesce((
      SELECT public.application_gate(
        ar.program_id,
        public.has_schools_access(ar.program_id)
        OR public.has_permission_for('schools.view_applications', ar.program_id)
        OR public.has_permission_for('schools.approve_applications', ar.program_id)
      )
      FROM public.application_responses ar
      WHERE ar.id = reference_requests.application_id
    ), false)
  );

COMMIT;
