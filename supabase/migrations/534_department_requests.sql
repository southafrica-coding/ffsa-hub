-- 534: Department Service Desk (department_requests)
-- Unified lightweight request & triage inbox per department (staff_ministries).
-- Supports /api/departments/[slug]/requests and /api/services/my-requests,
-- including structured tech/production needs (tech_needs_json) and source links.

CREATE TABLE IF NOT EXISTS public.department_requests (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id   uuid NOT NULL REFERENCES public.staff_ministries(id) ON DELETE RESTRICT,
  requester_id    uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  kind            text NOT NULL DEFAULT 'general',
  title           text NOT NULL,
  details         text,
  status          text NOT NULL DEFAULT 'triage',
  priority        text NOT NULL DEFAULT 'normal',
  assignee_id     uuid REFERENCES public.users(id) ON DELETE SET NULL,
  source_ref      text,
  tech_needs_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  resolution_note text,
  resolved_at     timestamptz,
  resolved_by     uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT department_requests_kind_check
    CHECK (char_length(trim(kind)) BETWEEN 1 AND 64),
  CONSTRAINT department_requests_title_check
    CHECK (char_length(trim(title)) BETWEEN 1 AND 200),
  CONSTRAINT department_requests_status_check
    CHECK (status IN ('triage', 'in_progress', 'done', 'declined')),
  CONSTRAINT department_requests_priority_check
    CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  CONSTRAINT department_requests_tech_needs_object_check
    CHECK (jsonb_typeof(tech_needs_json) = 'object')
);

COMMENT ON TABLE public.department_requests IS
  'Unified Department Service Desk requests and triage inbox.';
COMMENT ON COLUMN public.department_requests.tech_needs_json IS
  'Structured Tech/Production requirements payload (e.g. sound, slides, lighting, livestream).';
COMMENT ON COLUMN public.department_requests.source_ref IS
  'Optional external/internal reference linking back to a source record (e.g. booking:<uuid>).';

-- Indexes for triage queue, My Requests, assignee queue, source lookup, and FKs
CREATE INDEX IF NOT EXISTS department_requests_dept_status_created_idx
  ON public.department_requests (department_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS department_requests_requester_created_idx
  ON public.department_requests (requester_id, created_at DESC);

CREATE INDEX IF NOT EXISTS department_requests_assignee_status_idx
  ON public.department_requests (assignee_id, status)
  WHERE assignee_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS department_requests_resolved_by_idx
  ON public.department_requests (resolved_by)
  WHERE resolved_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS department_requests_source_ref_idx
  ON public.department_requests (source_ref)
  WHERE source_ref IS NOT NULL;

-- updated_at trigger
DROP TRIGGER IF EXISTS department_requests_set_updated_at ON public.department_requests;
CREATE TRIGGER department_requests_set_updated_at
  BEFORE UPDATE ON public.department_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

-- Update guard (Hub Review #887 S2):
--   * requester_id is immutable for everyone except admins (and trusted
--     server-side sessions with no end-user JWT, auth.uid() IS NULL).
--   * title may only be changed by the requester, a leader of the request's
--     department, or an admin. Regular department members can still triage
--     (status, priority, assignee, resolution fields) but cannot rewrite the
--     requester's title.
-- Trigger names sort after department_requests_set_updated_at, and updated_at
-- is deliberately not compared here.
CREATE OR REPLACE FUNCTION public.department_requests_update_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
BEGIN
  IF v_uid IS NULL OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.requester_id IS DISTINCT FROM OLD.requester_id THEN
    RAISE EXCEPTION 'department_requests.requester_id cannot be changed'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.title IS DISTINCT FROM OLD.title
     AND OLD.requester_id IS DISTINCT FROM v_uid
     AND NOT public.dept_is_ministry_leader(OLD.department_id) THEN
    RAISE EXCEPTION 'Only the requester, a department leader, or an admin may change a request title'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.department_requests_update_guard() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS department_requests_update_guard_trg ON public.department_requests;
CREATE TRIGGER department_requests_update_guard_trg
  BEFORE UPDATE ON public.department_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.department_requests_update_guard();

-- Row Level Security & least-privilege grants
ALTER TABLE public.department_requests ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.department_requests FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.department_requests TO authenticated;

DROP POLICY IF EXISTS "Department requests select" ON public.department_requests;
CREATE POLICY "Department requests select"
  ON public.department_requests
  FOR SELECT
  TO authenticated
  USING (
    (SELECT public.dept_caller_is_active())
    AND (
      requester_id = (SELECT auth.uid())
      OR (SELECT public.dept_is_ministry_member(department_id, false))
      OR (SELECT public.dept_is_leadership_reader())
      OR (SELECT public.is_admin())
    )
  );

DROP POLICY IF EXISTS "Department requests insert" ON public.department_requests;
CREATE POLICY "Department requests insert"
  ON public.department_requests
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT public.dept_caller_is_active())
    AND (
      (
        requester_id = (SELECT auth.uid())
        AND status = 'triage'
        AND assignee_id IS NULL
        AND resolved_at IS NULL
        AND resolved_by IS NULL
      )
      OR (SELECT public.dept_is_ministry_leader(department_id))
      OR (SELECT public.is_admin())
    )
  );

DROP POLICY IF EXISTS "Department requests update" ON public.department_requests;
CREATE POLICY "Department requests update"
  ON public.department_requests
  FOR UPDATE
  TO authenticated
  USING (
    (SELECT public.dept_caller_is_active())
    AND (
      (SELECT public.dept_is_ministry_member(department_id, false))
      OR (SELECT public.is_admin())
    )
  )
  WITH CHECK (
    (SELECT public.dept_caller_is_active())
    AND (
      (SELECT public.dept_is_ministry_member(department_id, false))
      OR (SELECT public.is_admin())
    )
  );

DROP POLICY IF EXISTS "Department requests delete" ON public.department_requests;
CREATE POLICY "Department requests delete"
  ON public.department_requests
  FOR DELETE
  TO authenticated
  USING (
    (SELECT public.dept_caller_is_active())
    AND (
      (
        requester_id = (SELECT auth.uid())
        AND status = 'triage'
        AND assignee_id IS NULL
      )
      OR (SELECT public.dept_is_ministry_leader(department_id))
      OR (SELECT public.is_admin())
    )
  );
