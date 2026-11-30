-- ============================================================
-- 436 — Send an application back for changes
-- ============================================================
-- Staff who can read an application may email the applicant a
-- time-limited, single-application link to update answers and
-- resubmit. Accept / reject stay with school leaders.
--
-- The raw token is never stored. token_hash is SHA-256 hex of
-- the raw URL token. Routes look the row up with the admin
-- client after hashing. This file is created only; do not apply
-- it to production until Jack says so.
-- ============================================================

-- 1. Stored statuses
ALTER TABLE public.application_responses
  DROP CONSTRAINT IF EXISTS application_responses_status_check;

ALTER TABLE public.application_responses
  ADD CONSTRAINT application_responses_status_check
  CHECK (status IN (
    'submitted',
    'waiting_for_references',
    'references_received',
    'interview_scheduled',
    'changes_requested',
    'resubmitted',
    'accepted',
    'rejected',
    'waitlisted',
    'cancelled'
  ));

COMMENT ON CONSTRAINT application_responses_status_check ON public.application_responses IS
  'Pipeline statuses, plus changes_requested and resubmitted for the send-back loop.';

-- 2. Change requests
CREATE TABLE IF NOT EXISTS public.application_change_requests (
  id                        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_response_id   uuid NOT NULL REFERENCES public.application_responses(id) ON DELETE CASCADE,
  program_id                uuid NOT NULL REFERENCES public.programs(id) ON DELETE CASCADE,
  requested_by              uuid NOT NULL REFERENCES public.users(id),
  note                      text NOT NULL CHECK (length(btrim(note)) BETWEEN 1 AND 4000),
  section_ids               uuid[] NOT NULL DEFAULT '{}',
  token_hash                text NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at                timestamptz NOT NULL,
  consumed_at               timestamptz,
  superseded_at             timestamptz,
  previous_status           text,
  draft_answers             jsonb,
  email_message_id          text,
  created_at                timestamptz NOT NULL DEFAULT now(),
  updated_at                timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT application_change_requests_token_hash_key UNIQUE (token_hash)
);

CREATE INDEX IF NOT EXISTS application_change_requests_application_idx
  ON public.application_change_requests (application_response_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS application_change_requests_one_open
  ON public.application_change_requests (application_response_id)
  WHERE consumed_at IS NULL AND superseded_at IS NULL;

COMMENT ON TABLE public.application_change_requests IS
  'Staff requests that an applicant update their application. Stores the SHA-256 hash of the edit token, never the raw token.';

COMMENT ON COLUMN public.application_change_requests.token_hash IS
  'SHA-256 hex of the raw /apply/update/:token value. The raw token is emailed once and is not stored.';

COMMENT ON COLUMN public.application_change_requests.draft_answers IS
  'In-progress answers saved against an open request so a dropped session is not lost. Applied only on resubmit.';

-- 3. Atomic resubmit: consume the token and write answers + status together.
CREATE OR REPLACE FUNCTION public.resubmit_application_changes(
  p_token_hash text,
  p_answers jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  req public.application_change_requests%ROWTYPE;
  app public.application_responses%ROWTYPE;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_token');
  END IF;
  IF p_answers IS NULL OR jsonb_typeof(p_answers) <> 'array' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_answers');
  END IF;

  SELECT * INTO req
    FROM public.application_change_requests
   WHERE token_hash = p_token_hash
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'unknown_token');
  END IF;
  IF req.consumed_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'consumed');
  END IF;
  IF req.superseded_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'superseded');
  END IF;
  IF req.expires_at <= now() THEN
    RETURN jsonb_build_object('ok', false, 'error', 'expired');
  END IF;

  SELECT * INTO app
    FROM public.application_responses
   WHERE id = req.application_response_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'missing_application');
  END IF;

  UPDATE public.application_responses
     SET answers = p_answers,
         status = 'resubmitted',
         updated_at = now()
   WHERE id = app.id;
  -- applicant_email and user_id are not written here.

  UPDATE public.application_change_requests
     SET consumed_at = now(),
         draft_answers = p_answers,
         updated_at = now()
   WHERE id = req.id;

  RETURN jsonb_build_object(
    'ok', true,
    'application_id', app.id,
    'program_id', req.program_id,
    'requested_by', req.requested_by,
    'previous_status', req.previous_status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.resubmit_application_changes(text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resubmit_application_changes(text, jsonb) TO service_role;

COMMENT ON FUNCTION public.resubmit_application_changes(text, jsonb) IS
  'Service-role only. Consumes a valid change-request token and writes the new answers and resubmitted status in one transaction. Does not change applicant_email.';

-- 4. RLS: no public reads or writes. Staff may SELECT rows whose
--    parent application they can already SELECT. Mutations go through
--    the admin client after the token is hashed.
ALTER TABLE public.application_change_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can read change requests they can already read"
  ON public.application_change_requests;
CREATE POLICY "Staff can read change requests they can already read"
  ON public.application_change_requests
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
        FROM public.application_responses ar
       WHERE ar.id = application_response_id
    )
  );

GRANT SELECT ON public.application_change_requests TO authenticated;
GRANT ALL ON public.application_change_requests TO service_role;

CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.application_change_requests
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();
