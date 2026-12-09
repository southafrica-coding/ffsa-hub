-- DO NOT APPLY until Jack says so. Needs 445–449 first.
-- ============================================================
-- FFSA Hub — Migration 450: Legal → Documents (helper background tasks)
-- ============================================================
-- The legal helper can hand a bigger job ("prepare everything for the PBO
-- renewal") to the background, so the legal officer can carry on while it
-- works. A task row records the request, its progress and the result; the
-- work itself only ever produces DRAFTS (449), which still need the
-- owner's approval.
--
-- Unlike the chat, a task IS stored — it has to be, to run unattended and
-- report back. It sits behind the same wall: only whole-module members
-- (legal_has_access, 446) read it; no role reaches it.
--
-- The runner works AS THE PERSON WHO ASKED (their session, in the same
-- request, via next/server after()), so RLS applies to every step.
-- heartbeat_at shows it is alive; a running task whose heartbeat is older
-- than six minutes has stopped and can be run again.
--
-- THE RULES LIVE HERE, not in the app (Jack's review, 30 Nov 2026):
--   * A task belongs to the person who started it. Only they can change,
--     stop, run again or remove it; created_by is set from auth.uid() and
--     can never change.
--   * Spending guard, per person: at most 2 tasks working at once and 15
--     starts a day. Every start (a new task or a run-again) is written to
--     legal_helper_task_starts, which nobody can edit or delete, so
--     removing old tasks or re-running them doesn't reset the count. The
--     check and the write happen under a per-person advisory lock, so two
--     requests at once can't both squeeze in.
--   * Signed-in users may UPDATE only the runner's columns (status,
--     progress, result, draft_ids, error, heartbeat_at). The trigger sets
--     the clock columns and attempts itself, stamps heartbeats with now(),
--     and allows only these moves:
--       queued    → running (claim), cancelled
--       running   → running (progress), done, failed, cancelled,
--                   queued (run again, only once it has stopped)
--       failed    → queued (run again)
--       cancelled → queued (run again)
--     A done task is final. A late write to a finished task (a runner
--     that hasn't noticed it was stopped) changes nothing, and the
--     returned row says how it ended, so the runner stops.
--
-- The chat itself is capped too: 60 questions a day per person, counted
-- in legal_helper_usage (a number per day, never the conversation).
--
-- No event-log trigger on tasks: heartbeats would flood legal_events. The
-- drafts a task saves are logged as usual.
-- Additive only. Idempotent.
-- ============================================================

-- ────────────────────────────────────────────────────────────
-- 1. TASKS
-- ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.legal_helper_tasks (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title         text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  request       text NOT NULL CHECK (length(request) BETWEEN 1 AND 20000),
  status        text NOT NULL DEFAULT 'queued'
                CHECK (status IN ('queued', 'running', 'done', 'failed', 'cancelled')),
  progress      text CHECK (progress IS NULL OR length(progress) <= 300),
  result        text CHECK (result IS NULL OR length(result) <= 20000),
  draft_ids     uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(draft_ids) <= 50),
  error         text CHECK (error IS NULL OR length(error) <= 1000),
  attempts      integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  created_by    uuid NOT NULL DEFAULT auth.uid() REFERENCES public.users(id) ON DELETE CASCADE,
  queued_at     timestamptz NOT NULL DEFAULT now(),  -- last time it was (re)queued
  started_at    timestamptz,
  heartbeat_at  timestamptz,
  finished_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS legal_helper_tasks_recent_idx ON public.legal_helper_tasks (created_at DESC);
CREATE INDEX IF NOT EXISTS legal_helper_tasks_mine_idx
  ON public.legal_helper_tasks (created_by, status);

-- Every start, for the daily count. Written only by the trigger below.
-- task_id has no FK on purpose: removing a task keeps its starts.
CREATE TABLE IF NOT EXISTS public.legal_helper_task_starts (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  task_id     uuid NOT NULL,
  started_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS legal_helper_task_starts_user_idx
  ON public.legal_helper_task_starts (user_id, started_at DESC);

-- ────────────────────────────────────────────────────────────
-- 2. WHAT "WORKING" MEANS — the same clock as task-state.ts
--    (STALE_MS 6 min, QUEUE_WAIT_MS 1 min)
-- ────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.legal_task_active(p_status text, p_heartbeat_at timestamptz, p_queued_at timestamptz)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT (p_status = 'running' AND coalesce(p_heartbeat_at, p_queued_at) > now() - interval '6 minutes')
      OR (p_status = 'queued'  AND p_queued_at > now() - interval '1 minute');
$$;

REVOKE ALL ON FUNCTION public.legal_task_active(text, timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.legal_task_active(text, timestamptz, timestamptz) TO authenticated, service_role;

-- ────────────────────────────────────────────────────────────
-- 3. THE GUARD — ownership columns, moves, clock and limits
-- ────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.legal_helper_tasks_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_working integer;
  v_starts  integer;
  v_start   boolean := false;  -- this write is a start (new task or run again)
  v_claim   boolean := false;  -- this write takes a working slot
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF auth.uid() IS NOT NULL THEN
      NEW.created_by := auth.uid();
    ELSIF NEW.created_by IS NULL THEN
      RAISE EXCEPTION 'A task needs the person who asked for it' USING ERRCODE = '23502';
    END IF;
    NEW.status       := 'queued';
    NEW.progress     := NULL;
    NEW.result       := NULL;
    NEW.error        := NULL;
    NEW.draft_ids    := '{}';
    NEW.attempts     := 0;
    NEW.queued_at    := now();
    NEW.started_at   := NULL;
    NEW.heartbeat_at := NULL;
    NEW.finished_at  := NULL;
    NEW.created_at   := now();
    v_start := true;
    v_claim := true;
  ELSE
    -- Never changes: who asked, what they asked, when.
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.created_by IS DISTINCT FROM OLD.created_by
       OR NEW.title IS DISTINCT FROM OLD.title
       OR NEW.request IS DISTINCT FROM OLD.request
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'A task''s owner, title and request can''t change' USING ERRCODE = '42501';
    END IF;

    -- Set here only.
    NEW.attempts    := OLD.attempts;
    NEW.queued_at   := OLD.queued_at;
    NEW.started_at  := OLD.started_at;
    NEW.finished_at := OLD.finished_at;
    IF NEW.heartbeat_at IS DISTINCT FROM OLD.heartbeat_at THEN
      NEW.heartbeat_at := now();
    END IF;

    -- A finished task stays as it ended. A late write from a runner that
    -- missed the stop is ignored; the row it gets back says why.
    IF OLD.status IN ('done', 'failed', 'cancelled') AND NEW.status = OLD.status THEN
      RETURN OLD;
    END IF;

    IF NEW.status IS DISTINCT FROM OLD.status THEN
      CASE
        WHEN OLD.status = 'queued' AND NEW.status = 'running' THEN
          NEW.started_at   := now();
          NEW.heartbeat_at := now();
          NEW.finished_at  := NULL;
          NEW.attempts     := OLD.attempts + 1;
          v_claim := true;
        WHEN OLD.status IN ('queued', 'running') AND NEW.status IN ('done', 'failed', 'cancelled')
             AND NOT (OLD.status = 'queued' AND NEW.status <> 'cancelled') THEN
          NEW.finished_at := now();
        WHEN NEW.status = 'queued'
             AND (OLD.status IN ('failed', 'cancelled')
                  OR (OLD.status = 'running'
                      AND NOT public.legal_task_active(OLD.status, OLD.heartbeat_at, OLD.queued_at))) THEN
          NEW.queued_at    := now();
          NEW.started_at   := NULL;
          NEW.heartbeat_at := NULL;
          NEW.finished_at  := NULL;
          NEW.progress     := NULL;
          NEW.error        := NULL;
          v_start := true;
          v_claim := true;
        ELSE
          RAISE EXCEPTION 'A task can''t go from % to %', OLD.status, NEW.status USING ERRCODE = '22023';
      END CASE;
    END IF;
  END IF;

  IF v_claim THEN
    -- One person's starts and claims queue up behind each other.
    PERFORM pg_advisory_xact_lock(hashtext('legal_helper_tasks'), hashtext(NEW.created_by::text));

    SELECT count(*) INTO v_working
      FROM public.legal_helper_tasks t
     WHERE t.created_by = NEW.created_by
       AND t.id <> NEW.id
       AND public.legal_task_active(t.status, t.heartbeat_at, t.queued_at);
    IF v_working >= 2 THEN
      RAISE EXCEPTION '% background tasks are already working. Wait for one to finish, or stop one.', v_working
        USING ERRCODE = '53400';
    END IF;

    IF v_start THEN
      SELECT count(*) INTO v_starts
        FROM public.legal_helper_task_starts s
       WHERE s.user_id = NEW.created_by
         AND s.started_at > now() - interval '24 hours';
      IF v_starts >= 15 THEN
        RAISE EXCEPTION 'That''s 15 background tasks in a day, the limit for now. Ask the helper directly instead, or try again tomorrow.'
          USING ERRCODE = '53400';
      END IF;
      INSERT INTO public.legal_helper_task_starts (user_id, task_id) VALUES (NEW.created_by, NEW.id);
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.legal_helper_tasks_guard() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS legal_helper_tasks_guard ON public.legal_helper_tasks;
CREATE TRIGGER legal_helper_tasks_guard BEFORE INSERT OR UPDATE ON public.legal_helper_tasks
  FOR EACH ROW EXECUTE FUNCTION public.legal_helper_tasks_guard();

DROP TRIGGER IF EXISTS legal_helper_tasks_updated_at ON public.legal_helper_tasks;
CREATE TRIGGER legal_helper_tasks_updated_at BEFORE UPDATE ON public.legal_helper_tasks
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ────────────────────────────────────────────────────────────
-- 4. CHAT CAP — one number per person per day, never the words
-- ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.legal_helper_usage (
  user_id  uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  day      date NOT NULL,                       -- Johannesburg date
  chats    integer NOT NULL DEFAULT 0 CHECK (chats >= 0),
  PRIMARY KEY (user_id, day)
);

-- Counts one question for the signed-in person, or refuses once they
-- have asked 60 today. Called by POST /api/legal/helper before it runs.
CREATE OR REPLACE FUNCTION public.legal_helper_count_chat()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_day   date := (now() AT TIME ZONE 'Africa/Johannesburg')::date;
  v_chats integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.legal_has_access() THEN
    RAISE EXCEPTION 'Not on the legal access list' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.legal_helper_usage AS u (user_id, day, chats)
  VALUES (auth.uid(), v_day, 1)
  ON CONFLICT (user_id, day) DO UPDATE SET chats = u.chats + 1
  RETURNING u.chats INTO v_chats;
  IF v_chats > 60 THEN
    RAISE EXCEPTION 'That''s 60 questions to the helper today, the limit for now. Try again tomorrow.'
      USING ERRCODE = '53400';
  END IF;
  RETURN v_chats;
END;
$$;

REVOKE ALL ON FUNCTION public.legal_helper_count_chat() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.legal_helper_count_chat() TO authenticated;

-- ────────────────────────────────────────────────────────────
-- 5. RLS AND GRANTS
-- ────────────────────────────────────────────────────────────
ALTER TABLE public.legal_helper_tasks       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.legal_helper_tasks       FORCE ROW LEVEL SECURITY;
ALTER TABLE public.legal_helper_task_starts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.legal_helper_task_starts FORCE ROW LEVEL SECURITY;
ALTER TABLE public.legal_helper_usage       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.legal_helper_usage       FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.legal_helper_tasks, public.legal_helper_task_starts, public.legal_helper_usage
  FROM PUBLIC, anon, authenticated, service_role;

-- Tasks: insert and read whole rows; UPDATE only the runner's columns.
GRANT SELECT, INSERT, DELETE ON TABLE public.legal_helper_tasks TO authenticated;
GRANT UPDATE (status, progress, result, draft_ids, error, heartbeat_at)
  ON TABLE public.legal_helper_tasks TO authenticated;
GRANT ALL ON TABLE public.legal_helper_tasks TO service_role;

-- The start log and the chat count: written only by the definer functions
-- above; the service role may read them. No policies for anyone else.
GRANT SELECT ON TABLE public.legal_helper_task_starts, public.legal_helper_usage TO service_role;

-- Whole-module members read every task (the owner sees what was asked of
-- the helper); only the person who started a task changes it.
DROP POLICY IF EXISTS "Legal helper tasks: read" ON public.legal_helper_tasks;
CREATE POLICY "Legal helper tasks: read"
  ON public.legal_helper_tasks FOR SELECT TO authenticated
  USING (public.legal_has_access());
DROP POLICY IF EXISTS "Legal helper tasks: insert" ON public.legal_helper_tasks;
CREATE POLICY "Legal helper tasks: insert"
  ON public.legal_helper_tasks FOR INSERT TO authenticated
  WITH CHECK (public.legal_has_access(true) AND created_by = auth.uid());
DROP POLICY IF EXISTS "Legal helper tasks: update" ON public.legal_helper_tasks;
CREATE POLICY "Legal helper tasks: update"
  ON public.legal_helper_tasks FOR UPDATE TO authenticated
  USING (created_by = auth.uid() AND public.legal_has_access(true))
  WITH CHECK (created_by = auth.uid() AND public.legal_has_access(true));
-- Removing a task that is still working would free its slot while it runs.
DROP POLICY IF EXISTS "Legal helper tasks: delete" ON public.legal_helper_tasks;
CREATE POLICY "Legal helper tasks: delete"
  ON public.legal_helper_tasks FOR DELETE TO authenticated
  USING (created_by = auth.uid()
         AND public.legal_has_access(true)
         AND NOT public.legal_task_active(status, heartbeat_at, queued_at));

-- ============================================================
-- Validation (run after applying)
-- ------------------------------------------------------------
--   SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
--    WHERE relname IN ('legal_helper_tasks', 'legal_helper_task_starts', 'legal_helper_usage');
--                                                    -- all true, true
--   SELECT count(*) FROM pg_policies WHERE tablename = 'legal_helper_tasks'; -- 4
--   Full checks: supabase/tests/legal_documents.sql
-- ============================================================
