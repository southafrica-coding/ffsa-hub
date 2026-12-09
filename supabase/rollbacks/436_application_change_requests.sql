-- Rollback for 436_application_change_requests
-- Restore each application's previous_status from its latest change-request
-- row when that value is one of the original eight statuses. If
-- previous_status is missing or is itself a status this migration added
-- (a re-issue after expiry can store changes_requested), fall back to
-- submitted so the 8-value check can be restored. The request table is
-- then dropped.

DROP TRIGGER IF EXISTS close_open_change_requests_on_decision ON public.application_responses;
DROP TRIGGER IF EXISTS set_updated_at ON public.application_change_requests;

DROP FUNCTION IF EXISTS public.close_open_change_requests_on_decision();
DROP FUNCTION IF EXISTS public.resubmit_application_changes(text, jsonb);

UPDATE public.application_responses AS ar
   SET status = COALESCE(
     (
       SELECT acr.previous_status
         FROM public.application_change_requests AS acr
        WHERE acr.application_response_id = ar.id
          AND acr.previous_status IN (
            'submitted',
            'waiting_for_references',
            'references_received',
            'interview_scheduled',
            'accepted',
            'rejected',
            'waitlisted',
            'cancelled'
          )
        ORDER BY acr.created_at DESC
        LIMIT 1
     ),
     'submitted'
   )
 WHERE ar.status IN ('changes_requested', 'resubmitted');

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
