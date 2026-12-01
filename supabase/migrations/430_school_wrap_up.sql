-- FFSA Hub — Migration 430: school wrap-up
-- Adds the "didn't graduate" enrolment outcome, a wrap-up stamp on the
-- school, and an atomic wrap_up_school RPC used by the Training UI.
--
-- Numbered after 429 (429_missio_serve_whatsapp is planned and not applied).
-- Do not apply to production until Jack gives an explicit go-live.

ALTER TABLE public.enrollments
  DROP CONSTRAINT IF EXISTS enrollments_status_check;

ALTER TABLE public.enrollments
  ADD CONSTRAINT enrollments_status_check
  CHECK (status IN (
    'waiting_for_arrival',
    'arrived',
    'dismissed',
    'decided_to_leave',
    'graduated',
    'did_not_graduate'
  ));

ALTER TABLE public.programs
  ADD COLUMN IF NOT EXISTS wrapped_up_at timestamptz,
  ADD COLUMN IF NOT EXISTS wrapped_up_by uuid REFERENCES public.users(id);

CREATE INDEX IF NOT EXISTS idx_programs_needs_wrap_up
  ON public.programs (id)
  WHERE wrapped_up_at IS NULL AND status = 'active';

COMMENT ON COLUMN public.programs.wrapped_up_at IS
  'When a schools manager or program leader confirmed wrap-up outcomes for this school.';
COMMENT ON COLUMN public.programs.wrapped_up_by IS
  'User who confirmed the wrap-up.';

-- Atomic wrap-up: every arrived (not removed) enrolment is given an outcome
-- and the school is stamped in one transaction. service_role only — the
-- API checks userCanManageEveryProgram before calling.
CREATE OR REPLACE FUNCTION public.wrap_up_school(
  p_program_id uuid,
  p_outcomes jsonb,
  p_completed_at timestamptz,
  p_wrapped_up_by uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  outcome jsonb;
  enrollment_id uuid;
  new_status text;
  allowed constant text[] := ARRAY['graduated', 'decided_to_leave', 'did_not_graduate'];
  end_date date;
  already timestamptz;
  arrived_ids uuid[];
  payload_ids uuid[];
  n int := 0;
  today_za date;
BEGIN
  today_za := (timezone('Africa/Johannesburg', now()))::date;

  SELECT wrapped_up_at INTO already
  FROM public.programs
  WHERE id = p_program_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'program_not_found' USING ERRCODE = 'P0001';
  END IF;
  IF already IS NOT NULL THEN
    RAISE EXCEPTION 'already_wrapped_up' USING ERRCODE = 'P0001';
  END IF;

  SELECT max(bc.end_date) INTO end_date
  FROM public.billing_courses bc
  WHERE bc.program_id = p_program_id
    AND bc.status IS DISTINCT FROM 'archived';

  IF end_date IS NULL OR end_date >= today_za THEN
    RAISE EXCEPTION 'school_has_not_ended' USING ERRCODE = 'P0001';
  END IF;

  IF jsonb_typeof(p_outcomes) IS DISTINCT FROM 'array' OR jsonb_array_length(p_outcomes) = 0 THEN
    RAISE EXCEPTION 'invalid_outcomes' USING ERRCODE = 'P0001';
  END IF;

  SELECT coalesce(array_agg(e.id ORDER BY e.id), ARRAY[]::uuid[])
  INTO arrived_ids
  FROM public.enrollments e
  WHERE e.program_id = p_program_id
    AND e.status = 'arrived'
    AND e.removed_at IS NULL;

  SELECT coalesce(array_agg(x.id ORDER BY x.id), ARRAY[]::uuid[])
  INTO payload_ids
  FROM (
    SELECT DISTINCT (elem->>'id')::uuid AS id
    FROM jsonb_array_elements(p_outcomes) AS elem
  ) x;

  IF arrived_ids IS DISTINCT FROM payload_ids THEN
    RAISE EXCEPTION 'outcomes_must_cover_arrived' USING ERRCODE = 'P0001';
  END IF;

  FOR outcome IN SELECT * FROM jsonb_array_elements(p_outcomes)
  LOOP
    enrollment_id := (outcome->>'id')::uuid;
    new_status := outcome->>'status';
    IF new_status IS NULL OR NOT (new_status = ANY(allowed)) THEN
      RAISE EXCEPTION 'invalid_status' USING ERRCODE = 'P0001';
    END IF;
  END LOOP;

  FOR outcome IN SELECT * FROM jsonb_array_elements(p_outcomes)
  LOOP
    UPDATE public.enrollments
      SET status = outcome->>'status',
          completed_at = p_completed_at
      WHERE id = (outcome->>'id')::uuid;
    n := n + 1;
  END LOOP;

  UPDATE public.programs
    SET wrapped_up_at = now(),
        wrapped_up_by = p_wrapped_up_by
    WHERE id = p_program_id;

  RETURN jsonb_build_object('updated', n, 'completed_at', p_completed_at);
END;
$$;

-- New functions inherit EXECUTE for anon and authenticated from this
-- database's default ACL. REVOKE FROM PUBLIC does not drop those
-- role-specific grants, so revoke them by name and grant only to
-- service_role. Copy this pattern for any later SECURITY DEFINER RPC.
REVOKE ALL ON FUNCTION public.wrap_up_school(uuid, jsonb, timestamptz, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.wrap_up_school(uuid, jsonb, timestamptz, uuid)
  TO service_role;


-- ────────────────────────────────────────────────────────────
-- Idempotent Slack notices to each school's program leaders.
-- One row per (program, recipient, kind). The cron claims a
-- row before it DMs, and deletes the row if Slack fails so
-- the next run can retry. kind = 'due' is the first ping once
-- wrap-up is available; 'follow_up' is one later reminder.
-- ────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.school_wrap_up_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  program_id uuid NOT NULL REFERENCES public.programs(id) ON DELETE CASCADE,
  recipient_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('due', 'follow_up')),
  slack_message_ts text,
  sent_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (program_id, recipient_id, kind)
);

CREATE INDEX IF NOT EXISTS school_wrap_up_notices_program_idx
  ON public.school_wrap_up_notices (program_id);

ALTER TABLE public.school_wrap_up_notices ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.school_wrap_up_notices FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.school_wrap_up_notices TO service_role;

COMMENT ON TABLE public.school_wrap_up_notices IS
  'Claim log for school wrap-up Slack DMs to program leaders. Unique on (program_id, recipient_id, kind) so the cron cannot double-ping. Do not apply to prod until Jack''s go-live.';
