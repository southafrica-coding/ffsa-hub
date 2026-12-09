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
--    Field-whitelisting lives here so a caller cannot bypass the TS merge:
--    only the program's non-header question ids are written, locked email /
--    system_key / synthetic rows are left alone, and status only moves from
--    changes_requested to resubmitted.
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
  existing jsonb;
  incoming jsonb;
  merged jsonb := '[]'::jsonb;
  item jsonb;
  qid text;
  incoming_item jsonb;
  incoming_answer text;
  qtype text;
  qkey text;
  qlabel text;
  allowed boolean;
  locked boolean;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_token');
  END IF;
  IF p_answers IS NULL OR jsonb_typeof(p_answers) <> 'array' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_answers');
  END IF;
  IF jsonb_array_length(p_answers) > 200 THEN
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

  IF app.status IS DISTINCT FROM 'changes_requested' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'closed');
  END IF;

  existing := COALESCE(app.answers, '[]'::jsonb);
  IF jsonb_typeof(existing) <> 'array' THEN
    existing := '[]'::jsonb;
  END IF;

  FOR item IN SELECT value FROM jsonb_array_elements(existing)
  LOOP
    qid := item->>'question_id';
    IF qid IS NULL OR qid = '' THEN
      merged := merged || jsonb_build_array(item);
      CONTINUE;
    END IF;

    SELECT q.type, q.system_key, q.label
      INTO qtype, qkey, qlabel
      FROM public.application_questions q
     WHERE q.program_id = app.program_id
       AND q.id::text = qid
     LIMIT 1;
    allowed := FOUND AND (qtype IS DISTINCT FROM 'section_header');

    locked :=
      qid IN (
        'email', 'first_name', 'last_name', 'phone', 'date_of_birth', 'gender',
        'nationality', 'country', 'city', 'home_country', 'program_track'
      )
      OR lower(btrim(COALESCE(item->>'question_label', qlabel, ''))) = 'email'
      OR COALESCE(qkey, '') <> '';

    IF locked OR NOT allowed THEN
      merged := merged || jsonb_build_array(item);
      CONTINUE;
    END IF;

    incoming_item := NULL;
    incoming_answer := NULL;
    SELECT value INTO incoming_item
      FROM jsonb_array_elements(p_answers) AS t(value)
     WHERE t.value->>'question_id' = qid
     LIMIT 1;

    IF incoming_item IS NULL OR jsonb_typeof(incoming_item->'answer') <> 'string' THEN
      merged := merged || jsonb_build_array(item);
      CONTINUE;
    END IF;

    incoming_answer := incoming_item->>'answer';
    IF char_length(incoming_answer) > 8000 THEN
      merged := merged || jsonb_build_array(item);
      CONTINUE;
    END IF;

    IF (
         qtype = 'file'
         OR incoming_answer LIKE 'applications/%'
       )
       AND incoming_answer <> ''
       AND NOT (
         incoming_answer ~ '^[Aa]pplications/[A-Za-z0-9_-]{1,64}/[A-Za-z0-9_-]{1,64}/[0-9a-fA-F-]{36}-[A-Za-z0-9_-]{0,64}\.(jpg|jpeg|png|webp|gif|heic|heif|avif)$'
         AND (
           incoming_answer LIKE 'applications/' || app.id::text || '/%'
           OR incoming_answer LIKE 'applications/' || app.program_id::text || '/%'
         )
       )
    THEN
      merged := merged || jsonb_build_array(item);
      CONTINUE;
    END IF;

    merged := merged || jsonb_build_array(
      jsonb_build_object(
        'question_id', qid,
        'question_label', COALESCE(nullif(qlabel, ''), item->>'question_label', ''),
        'answer', incoming_answer
      )
    );
  END LOOP;

  -- Questions the applicant never answered (hidden at submit, or added later)
  -- can still be written if they are allowed and not locked.
  FOR incoming_item IN SELECT value FROM jsonb_array_elements(p_answers)
  LOOP
    qid := incoming_item->>'question_id';
    IF qid IS NULL OR qid = '' THEN
      CONTINUE;
    END IF;
    IF EXISTS (
      SELECT 1
        FROM jsonb_array_elements(merged) AS t(value)
       WHERE t.value->>'question_id' = qid
    ) THEN
      CONTINUE;
    END IF;

    SELECT q.type, q.system_key, q.label
      INTO qtype, qkey, qlabel
      FROM public.application_questions q
     WHERE q.program_id = app.program_id
       AND q.id::text = qid
     LIMIT 1;
    allowed := FOUND AND (qtype IS DISTINCT FROM 'section_header');

    locked :=
      qid IN (
        'email', 'first_name', 'last_name', 'phone', 'date_of_birth', 'gender',
        'nationality', 'country', 'city', 'home_country', 'program_track'
      )
      OR lower(btrim(COALESCE(qlabel, ''))) = 'email'
      OR COALESCE(qkey, '') <> '';

    IF locked OR NOT allowed THEN
      CONTINUE;
    END IF;
    IF jsonb_typeof(incoming_item->'answer') <> 'string' THEN
      CONTINUE;
    END IF;
    incoming_answer := incoming_item->>'answer';
    IF char_length(incoming_answer) > 8000 THEN
      CONTINUE;
    END IF;
    IF (
         qtype = 'file'
         OR incoming_answer LIKE 'applications/%'
       )
       AND incoming_answer <> ''
       AND NOT (
         incoming_answer ~ '^[Aa]pplications/[A-Za-z0-9_-]{1,64}/[A-Za-z0-9_-]{1,64}/[0-9a-fA-F-]{36}-[A-Za-z0-9_-]{0,64}\.(jpg|jpeg|png|webp|gif|heic|heif|avif)$'
         AND (
           incoming_answer LIKE 'applications/' || app.id::text || '/%'
           OR incoming_answer LIKE 'applications/' || app.program_id::text || '/%'
         )
       )
    THEN
      CONTINUE;
    END IF;

    merged := merged || jsonb_build_array(
      jsonb_build_object(
        'question_id', qid,
        'question_label', COALESCE(qlabel, ''),
        'answer', incoming_answer
      )
    );
  END LOOP;

  UPDATE public.application_responses
     SET answers = merged,
         status = 'resubmitted',
         updated_at = now()
   WHERE id = app.id;
  -- applicant_email and user_id are not written here.

  UPDATE public.application_change_requests
     SET consumed_at = now(),
         draft_answers = merged,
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

REVOKE ALL ON FUNCTION public.resubmit_application_changes(text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resubmit_application_changes(text, jsonb) TO service_role;

COMMENT ON FUNCTION public.resubmit_application_changes(text, jsonb) IS
  'Service-role only. Consumes a valid change-request token and writes the new answers and resubmitted status in one transaction. Only moves status from changes_requested. Does not change applicant_email or locked/system_key answers.';

-- Close any open request when a leader (or any writer) moves the application
-- to a decision status. changes_requested / resubmitted are the send-back loop
-- itself and must not close the row.
CREATE OR REPLACE FUNCTION public.close_open_change_requests_on_decision()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status
     AND NEW.status IS DISTINCT FROM 'changes_requested'
     AND NEW.status IS DISTINCT FROM 'resubmitted' THEN
    UPDATE public.application_change_requests
       SET superseded_at = COALESCE(superseded_at, now()),
           updated_at = now()
     WHERE application_response_id = NEW.id
       AND consumed_at IS NULL
       AND superseded_at IS NULL;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.close_open_change_requests_on_decision() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS close_open_change_requests_on_decision ON public.application_responses;
CREATE TRIGGER close_open_change_requests_on_decision
  AFTER UPDATE OF status ON public.application_responses
  FOR EACH ROW
  EXECUTE FUNCTION public.close_open_change_requests_on_decision();

-- 4. RLS: no authenticated or anon reads/writes, including token_hash.
--    Staff routes use the admin client after the permission helper.
ALTER TABLE public.application_change_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can read change requests they can already read"
  ON public.application_change_requests;

REVOKE ALL ON TABLE public.application_change_requests FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.application_change_requests TO service_role;

DROP TRIGGER IF EXISTS set_updated_at ON public.application_change_requests;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.application_change_requests
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();
