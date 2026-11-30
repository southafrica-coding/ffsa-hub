-- Rollback for 436_application_change_requests
-- Remap the new statuses to a stored 8-value status before restoring the
-- check constraint. Open or consumed request rows are dropped with the table.

DROP TRIGGER IF EXISTS close_open_change_requests_on_decision ON public.application_responses;
DROP TRIGGER IF EXISTS set_updated_at ON public.application_change_requests;

DROP FUNCTION IF EXISTS public.close_open_change_requests_on_decision();
DROP FUNCTION IF EXISTS public.resubmit_application_changes(text, jsonb);

UPDATE public.application_responses
   SET status = 'submitted'
 WHERE status IN ('changes_requested', 'resubmitted');

DROP TABLE IF EXISTS public.application_change_requests;

ALTER TABLE public.application_responses
  DROP CONSTRAINT IF EXISTS application_responses_status_check;

ALTER TABLE public.application_responses
  ADD CONSTRAINT application_responses_status_check
  CHECK (status IN (
    'submitted',
    'waiting_for_references',
    'references_received',
    'interview_scheduled',
    'accepted',
    'rejected',
    'waitlisted',
    'cancelled'
  ));
