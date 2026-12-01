-- ============================================================
-- FFSA Hub — Migration 461: Missio WhatsApp scheduling requests
-- ============================================================
-- Data lane for the Planning Center (PCO) → WhatsApp scheduling
-- request with Accept / Decline buttons
-- (/workspace/pco-integration/whatsapp-notify-plan.md §2.1, §2.2,
-- §3 and §5).
--
-- SCOPE (Jack, 30 Nov 2026 22:10 SAST, via Lead): the request
-- message with Accept / Decline only. NO Thursday / Saturday
-- reminders: no reminder tables, columns, kinds, slots, jobs or
-- triggers. Leader WhatsApp alerts (plan §2.5) are also left out.
--
--   missio_pco_assignments       one row per PCO PlanPerson the Hub
--                                tracks (mirror of team_members:
--                                status, Prepared, notification
--                                sent). plan_person_id is UNIQUE.
--   missio_pco_wa_messages       the notify ledger: the outbound
--                                request and its follow-ups
--                                (confirmation, decline-reason
--                                prompt, writeback error, already
--                                recorded), and the
--                                inbound Accept / Decline / reason.
--                                idempotency_key and wamid are
--                                UNIQUE; one request per
--                                (assignment, notification_sent_at).
--   missio_pco_webhook_receipts  PCO webhook deliveries; delivery_id
--                                UNIQUE so a redelivery is ignored.
--                                No payload is stored.
--   missio_pco_writebacks        audit of accept / decline POSTs to
--                                PCO. At most one pending per
--                                assignment, at most one pending or
--                                succeeded per inbound tap (a failed
--                                or unconfirmed one may be retried);
--                                the tap must belong to the
--                                same assignment and org. Never the
--                                PCO secret.
--
-- Audit survives: both child FKs to assignments are ON DELETE
-- RESTRICT, and a reconcile sets assignments.removed_from_pco_at
-- instead of deleting. A cited tap can't be deleted either.
--
-- Personal data kept minimal. No names, no phone numbers: a
-- message points at its missio_whatsapp_threads row (396), which
-- already holds the number and the STOP opt-out. No message body
-- (the 396 messages table keeps bodies when the send goes through
-- the Missio inbox). decline_reason / reason are the volunteer's
-- own words, capped at 1000 characters, shown on the leader view.
-- No tokens: Accept / Decline are WhatsApp quick-reply buttons
-- matched by the inbound context wamid, not by a link token.
--
-- Feature flag: PCO_WA_NOTIFY_ENABLED = false in
-- src/lib/missio/pco-notify/flags.ts (hard-off code flag, as
-- serve-join/flags.ts). Tables are created empty. No seed rows.
--
-- Does NOT depend on 460 (missio_pco_config / missio_pco_team_map):
-- no FK to either. Teams are stored as PCO id + name so unmapped
-- teams such as Host are tracked too (plan §1). The plan's
-- missio_pco_config.wa_notify_enabled org switch is left for a
-- later migration after 460 lands.
--
-- Numbered 461. Latest on origin/main is 459 (141168ac); 460 is
-- on feat/missio-pco-team-map only; no 461 on main or any remote.
--
-- NOT APPLIED. Vercel previews share the production database,
-- so applying this anywhere is Jack's call. Apply after 459 (and
-- after 396, 329 and 458, which are live). Only adds objects.
--
-- ROLLBACK FIRST on any database that has an earlier draft of 461
-- (854bfb52, 22fd6bca, 3ff10ffd or ee9d13b8, e.g. a local or dev
-- DB): CREATE TABLE IF NOT EXISTS does not add later columns, CHECKs,
-- FKs or UNIQUEs. The policy
-- section drops every earlier policy name ("Missio leaders read …",
-- "Missio pastors read …") so a re-apply never leaves a stale one.
-- Prod never had any draft.
--
-- Access model
--   * anon / PUBLIC: no table privileges, no policies. One new
--     trigger function (missio_pco_assignments_status_stamp,
--     SECURITY INVOKER, search_path ''), EXECUTE revoked from
--     PUBLIC, anon and authenticated. 457 (anon reaches only the 8
--     storefront objects) and 459 (anon executes only the 7
--     keep-list functions) still hold.
--   * authenticated: SELECT only, gated by RLS to active Missio
--     pastors and team leaders:
--       (SELECT public.is_active_hub_user())
--       AND public.has_org_role_id(org_id, ARRAY['pastor', 'team_leader'])
--     Jack (30 Nov 2026 23:01 SAST, via Lead): pastors and team
--     leaders see volunteer decline reasons. 'team_leader' is the
--     org_staff_roles.role value (338 CHECK) and Backend's
--     MISSIO_SUNDAY_ROSTER_ROLES / MISSIO_NOTIFY_BOARD_ROLES. Same
--     helper as 396's missio_whatsapp_* policies (pastor only there).
--     No FFSA is_admin() arm and no Missio org 'admin' role.
--     is_active_hub_user() (458) covers has_org_role_id skipping
--     users.is_active. No direct writes
--     from a browser session: the cron, webhook and inbound handler
--     write with the service role (plan §5, same as 396 / 426).
--   * service_role (BYPASSRLS): ALL.
--
-- Rollback: supabase/rollbacks/461_missio_pco_schedule_request.sql
-- Idempotent. Safe to run twice. One transaction.
-- ============================================================

BEGIN;

SET LOCAL search_path = '';

-- ────────────────────────────────────────────────────────────
-- 1. Assignments (mirror of PCO team_members)
-- ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.missio_pco_assignments (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                uuid NOT NULL REFERENCES public.organisations (id) ON DELETE RESTRICT,
  service_type_id       text NOT NULL
                        CONSTRAINT missio_pco_assignments_service_type_id_digits
                        CHECK (service_type_id ~ '^[0-9]{1,20}$'),
  plan_id               text NOT NULL
                        CONSTRAINT missio_pco_assignments_plan_id_digits
                        CHECK (plan_id ~ '^[0-9]{1,20}$'),
  -- PCO PlanPerson id. Equals the Schedule id used for accept / decline.
  plan_person_id        text NOT NULL
                        CONSTRAINT missio_pco_assignments_plan_person_id_digits
                        CHECK (plan_person_id ~ '^[0-9]{1,20}$'),
  pco_person_id         text NOT NULL
                        CONSTRAINT missio_pco_assignments_pco_person_id_digits
                        CHECK (pco_person_id ~ '^[0-9]{1,20}$'),
  pco_team_id           text NULL
                        CONSTRAINT missio_pco_assignments_pco_team_id_digits
                        CHECK (pco_team_id IS NULL OR pco_team_id ~ '^[0-9]{1,20}$'),
  pco_team_name         text NULL
                        CONSTRAINT missio_pco_assignments_pco_team_name_len
                        CHECK (pco_team_name IS NULL OR length(pco_team_name) BETWEEN 1 AND 200),
  position_name         text NULL
                        CONSTRAINT missio_pco_assignments_position_name_len
                        CHECK (position_name IS NULL OR length(position_name) BETWEEN 1 AND 200),
  plan_starts_at        timestamptz NULL,
  -- U = unconfirmed, C = confirmed, D = declined (PCO's own codes).
  pco_status            text NOT NULL
                        CONSTRAINT missio_pco_assignments_pco_status_check
                        CHECK (pco_status IN ('U', 'C', 'D')),
  -- PCO "Prepared": true while penciled in and not yet visible.
  prepare_notification  boolean NOT NULL DEFAULT true,
  notification_sent_at  timestamptz NULL,
  decline_reason        text NULL
                        CONSTRAINT missio_pco_assignments_decline_reason_len
                        CHECK (decline_reason IS NULL OR length(decline_reason) <= 1000),
  reschedule_declines   text NULL
                        CONSTRAINT missio_pco_assignments_reschedule_declines_len
                        CHECK (reschedule_declines IS NULL OR length(reschedule_declines) BETWEEN 1 AND 60),
  can_accept_partial    boolean NOT NULL DEFAULT false,
  updated_from_pco_at   timestamptz NOT NULL DEFAULT now(),
  -- Set when the PlanPerson is no longer on the PCO plan. Rows are
  -- never deleted by a reconcile, so the ledger and writeback audit
  -- (both ON DELETE RESTRICT) survive.
  removed_from_pco_at   timestamptz NULL,
  -- When pco_status last changed, and who changed it: 'writeback'
  -- (the app mirroring its own confirmed POST, set explicitly) or
  -- 'sync' (detect / poll saw PCO change; stamped by
  -- missio_pco_assignments_status_stamp, section 5). Both NULL until
  -- the first change: the first mirror on INSERT is not a change.
  pco_status_changed_at    timestamptz NULL,
  pco_status_change_source text NULL
                        CONSTRAINT missio_pco_assignments_pco_status_change_source_check
                        CHECK (pco_status_change_source IN ('writeback', 'sync')),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT missio_pco_assignments_status_change_pair CHECK (
    (pco_status_changed_at IS NULL) = (pco_status_change_source IS NULL)
  ),
  CONSTRAINT missio_pco_assignments_plan_person_id_key UNIQUE (plan_person_id),
  -- Target of the composite FKs below, so a child row can't point
  -- at another org's assignment.
  CONSTRAINT missio_pco_assignments_id_org_key UNIQUE (id, org_id)
);

CREATE INDEX IF NOT EXISTS missio_pco_assignments_org_starts_idx
  ON public.missio_pco_assignments (org_id, plan_starts_at);
CREATE INDEX IF NOT EXISTS missio_pco_assignments_plan_idx
  ON public.missio_pco_assignments (plan_id);
-- The cron's "who is due a request" scan.
CREATE INDEX IF NOT EXISTS missio_pco_assignments_unconfirmed_idx
  ON public.missio_pco_assignments (org_id, plan_starts_at)
  WHERE pco_status = 'U' AND removed_from_pco_at IS NULL;

COMMENT ON TABLE public.missio_pco_assignments IS
  'Missio PCO PlanPerson rows the WhatsApp scheduling request tracks (461). Written by the service role from team_members; active Missio pastors and team leaders read. No names or phone numbers. A reconcile sets removed_from_pco_at instead of deleting.';
COMMENT ON COLUMN public.missio_pco_assignments.plan_person_id IS
  'PCO PlanPerson id, which is also the Schedule id for POST …/schedules/{id}/accept|decline. Unique.';
COMMENT ON COLUMN public.missio_pco_assignments.prepare_notification IS
  'PCO Prepared flag. Do not send a request while true and notification_sent_at is null (penciled in, not visible to the volunteer).';
COMMENT ON COLUMN public.missio_pco_assignments.pco_status_changed_at IS
  'When pco_status last changed (NULL until the first change; INSERT is not a change). On an UPDATE that changes pco_status: kept as given if the caller changed this column (the app mirroring its own confirmed writeback, with source writeback); otherwise the trigger sets now() and source sync. Unchanged status: untouched. Lets a volunteer Accept be refused when a leader''s change is newer than the volunteer''s own confirmed decline.';
COMMENT ON COLUMN public.missio_pco_assignments.pco_status_change_source IS
  'writeback = the Hub mirrored its own confirmed accept/decline POST (set explicitly with pco_status_changed_at); sync = detect/poll saw the status change in PCO (set by the trigger). NULL exactly when pco_status_changed_at is NULL.';
COMMENT ON COLUMN public.missio_pco_assignments.removed_from_pco_at IS
  'When the PlanPerson disappeared from the PCO plan. Soft removal: the row (and its message ledger and writeback audit) is kept.';
COMMENT ON COLUMN public.missio_pco_assignments.decline_reason IS
  'The volunteer''s decline reason as PCO holds it. Max 1000 characters.';

-- ────────────────────────────────────────────────────────────
-- 2. Notify ledger (outbound request + follow-ups, inbound taps)
-- ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.missio_pco_wa_messages (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                uuid NOT NULL,
  assignment_id         uuid NOT NULL,
  -- The Missio WhatsApp thread (holds the phone number and opt-out).
  -- Kept NULL-able so deleting a thread keeps the ledger row.
  thread_id             uuid NULL,
  direction             text NOT NULL
                        CONSTRAINT missio_pco_wa_messages_direction_check
                        CHECK (direction IN ('out', 'in')),
  -- out: request (the template with Accept / Decline), confirmation,
  --      reason_prompt (after Decline), writeback_error,
  --      already_recorded ("you already replied", a tap after PCO
  --      already shows C or D).
  -- in:  accept, decline (button taps), reason (typed decline reason).
  kind                  text NOT NULL
                        CONSTRAINT missio_pco_wa_messages_kind_check
                        CHECK (kind IN ('request', 'confirmation', 'reason_prompt', 'writeback_error',
                                        'already_recorded', 'accept', 'decline', 'reason')),
  template_name         text NULL
                        CONSTRAINT missio_pco_wa_messages_template_name_check
                        CHECK (template_name IS NULL OR (template_name ~ '^[a-z0-9_]+$' AND length(template_name) <= 512)),
  -- For kind = 'request': the assignment's notification_sent_at the
  -- request answers. A new PCO notification allows a new request.
  notification_sent_at  timestamptz NULL,
  -- Caller-built key (e.g. "request:<plan_person_id>:<sent_at>",
  -- "in:<wamid>"). Never a secret.
  idempotency_key       text NOT NULL
                        CONSTRAINT missio_pco_wa_messages_idempotency_key_len
                        CHECK (length(idempotency_key) BETWEEN 1 AND 200),
  -- Meta's message id: outbound once Meta accepts it, inbound always.
  wamid                 text NULL
                        CONSTRAINT missio_pco_wa_messages_wamid_len
                        CHECK (wamid IS NULL OR length(wamid) BETWEEN 1 AND 256),
  -- Inbound: the wamid of the message the tap replied to.
  context_wamid         text NULL
                        CONSTRAINT missio_pco_wa_messages_context_wamid_len
                        CHECK (context_wamid IS NULL OR length(context_wamid) BETWEEN 1 AND 256),
  status                text NOT NULL
                        CONSTRAINT missio_pco_wa_messages_status_check
                        CHECK (status IN ('queued', 'sent', 'delivered', 'read', 'failed',
                                          'received', 'processed', 'ignored')),
  error_code            integer NULL,
  error_title           text NULL
                        CONSTRAINT missio_pco_wa_messages_error_title_len
                        CHECK (error_title IS NULL OR length(error_title) <= 300),
  status_at             timestamptz NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT missio_pco_wa_messages_idempotency_key_key UNIQUE (idempotency_key),
  CONSTRAINT missio_pco_wa_messages_wamid_key UNIQUE (wamid),
  -- Target of writebacks' composite FK, so a writeback can only cite
  -- a tap on its own assignment in its own org.
  CONSTRAINT missio_pco_wa_messages_id_assignment_org_key UNIQUE (id, assignment_id, org_id),
  CONSTRAINT missio_pco_wa_messages_assignment_fkey
    FOREIGN KEY (assignment_id, org_id)
    REFERENCES public.missio_pco_assignments (id, org_id) ON DELETE RESTRICT,
  CONSTRAINT missio_pco_wa_messages_thread_fkey
    FOREIGN KEY (thread_id, org_id)
    REFERENCES public.missio_whatsapp_threads (id, org_id) ON DELETE SET NULL (thread_id),
  CONSTRAINT missio_pco_wa_messages_direction_shape CHECK (
    (direction = 'out'
       AND kind IN ('request', 'confirmation', 'reason_prompt', 'writeback_error', 'already_recorded')
       AND status IN ('queued', 'sent', 'delivered', 'read', 'failed')
       AND (status IN ('queued', 'failed') OR wamid IS NOT NULL)
       AND context_wamid IS NULL)
    OR
    (direction = 'in'
       AND kind IN ('accept', 'decline', 'reason')
       AND status IN ('received', 'processed', 'ignored')
       AND wamid IS NOT NULL
       AND template_name IS NULL
       AND notification_sent_at IS NULL)
  ),
  -- The request is always an approved template.
  CONSTRAINT missio_pco_wa_messages_request_template CHECK (
    kind <> 'request' OR template_name IS NOT NULL
  ),
  CONSTRAINT missio_pco_wa_messages_sent_at_only_request CHECK (
    kind = 'request' OR notification_sent_at IS NULL
  )
);

-- Plan §3: one request per (plan_person_id, notification_sent_at).
-- NULLS NOT DISTINCT: Prepared-off rows with no notification_sent_at
-- still get only one request.
CREATE UNIQUE INDEX IF NOT EXISTS missio_pco_wa_messages_one_request_key
  ON public.missio_pco_wa_messages (assignment_id, notification_sent_at) NULLS NOT DISTINCT
  WHERE kind = 'request';
CREATE INDEX IF NOT EXISTS missio_pco_wa_messages_assignment_idx
  ON public.missio_pco_wa_messages (assignment_id, created_at DESC);
CREATE INDEX IF NOT EXISTS missio_pco_wa_messages_thread_idx
  ON public.missio_pco_wa_messages (thread_id) WHERE thread_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS missio_pco_wa_messages_context_idx
  ON public.missio_pco_wa_messages (context_wamid) WHERE context_wamid IS NOT NULL;
CREATE INDEX IF NOT EXISTS missio_pco_wa_messages_org_idx
  ON public.missio_pco_wa_messages (org_id);

COMMENT ON TABLE public.missio_pco_wa_messages IS
  'Missio WhatsApp scheduling-request ledger (461): the outbound request and follow-ups, and inbound Accept/Decline/reason. No phone numbers or bodies; thread_id points at missio_whatsapp_threads. idempotency_key and wamid are unique.';
COMMENT ON COLUMN public.missio_pco_wa_messages.idempotency_key IS
  'Caller-built idempotency key. Unique. Never contains a secret or a phone number.';

-- ────────────────────────────────────────────────────────────
-- 3. PCO webhook receipts
-- ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.missio_pco_webhook_receipts (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id        uuid NOT NULL REFERENCES public.organisations (id) ON DELETE RESTRICT,
  -- The webhook delivery id from PCO.
  delivery_id   text NOT NULL
                CONSTRAINT missio_pco_webhook_receipts_delivery_id_len
                CHECK (length(delivery_id) BETWEEN 1 AND 200),
  event_name    text NOT NULL
                CONSTRAINT missio_pco_webhook_receipts_event_name_check
                CHECK (event_name ~ '^[a-z0-9_.]{1,200}$'),
  plan_id       text NULL
                CONSTRAINT missio_pco_webhook_receipts_plan_id_digits
                CHECK (plan_id IS NULL OR plan_id ~ '^[0-9]{1,20}$'),
  received_at   timestamptz NOT NULL DEFAULT now(),
  processed_at  timestamptz NULL,
  outcome       text NULL
                CONSTRAINT missio_pco_webhook_receipts_outcome_check
                CHECK (outcome IS NULL OR outcome IN ('reconciled', 'ignored', 'failed')),
  CONSTRAINT missio_pco_webhook_receipts_delivery_id_key UNIQUE (delivery_id),
  CONSTRAINT missio_pco_webhook_receipts_processed_shape CHECK (
    (processed_at IS NULL) = (outcome IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS missio_pco_webhook_receipts_unprocessed_idx
  ON public.missio_pco_webhook_receipts (received_at)
  WHERE processed_at IS NULL;
CREATE INDEX IF NOT EXISTS missio_pco_webhook_receipts_org_idx
  ON public.missio_pco_webhook_receipts (org_id, received_at DESC);

COMMENT ON TABLE public.missio_pco_webhook_receipts IS
  'PCO webhook deliveries for the Missio scheduling request (461). delivery_id is unique so a redelivery is a no-op. No payload is stored.';

-- ────────────────────────────────────────────────────────────
-- 4. Writeback audit (accept / decline POSTs to PCO)
-- ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.missio_pco_writebacks (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id              uuid NOT NULL,
  assignment_id       uuid NOT NULL,
  -- The inbound tap that caused it (NULL for a leader-initiated one).
  -- Composite FK below: same assignment and org as the writeback.
  inbound_message_id  uuid NULL,
  -- The Hub user who asked for it, when not a WhatsApp tap.
  requested_by        uuid NULL REFERENCES public.users (id) ON DELETE SET NULL,
  action              text NOT NULL
                      CONSTRAINT missio_pco_writebacks_action_check
                      CHECK (action IN ('accept', 'decline')),
  reason              text NULL
                      CONSTRAINT missio_pco_writebacks_reason_len
                      CHECK (reason IS NULL OR length(reason) <= 1000),
  status              text NOT NULL DEFAULT 'pending'
                      CONSTRAINT missio_pco_writebacks_status_check
                      CHECK (status IN ('pending', 'succeeded', 'failed', 'unconfirmed')),
  http_status         integer NULL
                      CONSTRAINT missio_pco_writebacks_http_status_check
                      CHECK (http_status IS NULL OR http_status BETWEEN 100 AND 599),
  error_title         text NULL
                      CONSTRAINT missio_pco_writebacks_error_title_len
                      CHECK (error_title IS NULL OR length(error_title) <= 300),
  requested_at        timestamptz NOT NULL DEFAULT now(),
  confirmed_at        timestamptz NULL,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT missio_pco_writebacks_assignment_fkey
    FOREIGN KEY (assignment_id, org_id)
    REFERENCES public.missio_pco_assignments (id, org_id) ON DELETE RESTRICT,
  -- RESTRICT, not SET NULL (inbound_message_id): the tap is the
  -- evidence for the POST. Nulling it would make a WhatsApp writeback
  -- look leader/system-initiated and drop its provenance. MATCH
  -- SIMPLE: a NULL inbound_message_id (leader-initiated) skips it.
  CONSTRAINT missio_pco_writebacks_inbound_message_fkey
    FOREIGN KEY (inbound_message_id, assignment_id, org_id)
    REFERENCES public.missio_pco_wa_messages (id, assignment_id, org_id) ON DELETE RESTRICT,
  CONSTRAINT missio_pco_writebacks_reason_only_decline CHECK (
    action = 'decline' OR reason IS NULL
  ),
  -- confirmed_at is set exactly when PCO's row shows the new status.
  CONSTRAINT missio_pco_writebacks_confirmed_shape CHECK (
    (status = 'succeeded') = (confirmed_at IS NOT NULL)
  )
);

-- Never two POSTs in flight for one assignment.
CREATE UNIQUE INDEX IF NOT EXISTS missio_pco_writebacks_one_pending_key
  ON public.missio_pco_writebacks (assignment_id)
  WHERE status = 'pending';
-- Plan §3: a tap is acted on once (a redelivered wamid re-sends
-- the confirmation, it does not POST again): at most one pending
-- or succeeded writeback per inbound tap. failed / unconfirmed rows
-- don't count, so an unconfirmed accept can be retried from the
-- same tap; the earlier attempts stay as audit. Drop first: earlier
-- drafts (854bfb52, 22fd6bca, 3ff10ffd) used the same name for a
-- full (WHERE inbound_message_id IS NOT NULL) unique index, and
-- CREATE ... IF NOT EXISTS would keep that one.
DROP INDEX IF EXISTS public.missio_pco_writebacks_inbound_message_key;
CREATE UNIQUE INDEX missio_pco_writebacks_inbound_message_key
  ON public.missio_pco_writebacks (inbound_message_id)
  WHERE inbound_message_id IS NOT NULL AND status IN ('pending', 'succeeded');
CREATE INDEX IF NOT EXISTS missio_pco_writebacks_assignment_idx
  ON public.missio_pco_writebacks (assignment_id, requested_at DESC);
CREATE INDEX IF NOT EXISTS missio_pco_writebacks_org_idx
  ON public.missio_pco_writebacks (org_id);
CREATE INDEX IF NOT EXISTS missio_pco_writebacks_requested_by_idx
  ON public.missio_pco_writebacks (requested_by) WHERE requested_by IS NOT NULL;

COMMENT ON TABLE public.missio_pco_writebacks IS
  'Audit of accept/decline POSTs to PCO for the Missio scheduling request (461). Never stores the PCO secret. At most one pending per assignment, and at most one pending or succeeded per inbound tap (failed/unconfirmed may be retried).';

-- ────────────────────────────────────────────────────────────
-- 5. updated_at + pco_status_changed_at
-- ────────────────────────────────────────────────────────────
-- pco_status_changed_at / pco_status_change_source (agreed with Hub
-- Backend; review-a7dfac46.md: openForAccept refuses an Accept when
-- PCO's status changed after the volunteer's own confirmed decline):
--   INSERT: no trigger, no default: both stay NULL unless a caller
--     supplies them (the app doesn't). Not forced NULL on purpose: a
--     BEFORE INSERT change also rewrites EXCLUDED, so an upsert that
--     sends both on its DO UPDATE path would be blanked.
--   UPDATE, pco_status IS DISTINCT FROM OLD.pco_status:
--     * caller changed pco_status_changed_at (IS DISTINCT FROM OLD):
--       keep changed_at and source as given (the writeback mirror
--       sends source 'writeback'). Explicitness is keyed off
--       changed_at only: a source "change" can't be detected when the
--       old source was already 'writeback'. The pairing CHECK refuses
--       changed_at without a source.
--     * otherwise: changed_at = now(), source = 'sync'.
--   UPDATE, status unchanged: both untouched by the trigger.
-- Not SECURITY DEFINER (only touches NEW). No future-skew CHECK, no
-- index.
CREATE OR REPLACE FUNCTION public.missio_pco_assignments_status_stamp()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF NEW.pco_status IS DISTINCT FROM OLD.pco_status
     AND NEW.pco_status_changed_at IS NOT DISTINCT FROM OLD.pco_status_changed_at THEN
    NEW.pco_status_changed_at := now();
    NEW.pco_status_change_source := 'sync';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.missio_pco_assignments_status_stamp() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.missio_pco_assignments_status_stamp() TO service_role;

COMMENT ON FUNCTION public.missio_pco_assignments_status_stamp() IS
  'BEFORE UPDATE on missio_pco_assignments (461): when pco_status changes and the caller did not change pco_status_changed_at, sets it to now() and pco_status_change_source to sync. See the column comments.';

DROP TRIGGER IF EXISTS missio_pco_assignments_status_stamp ON public.missio_pco_assignments;
CREATE TRIGGER missio_pco_assignments_status_stamp
  BEFORE UPDATE ON public.missio_pco_assignments
  FOR EACH ROW EXECUTE FUNCTION public.missio_pco_assignments_status_stamp();

DROP TRIGGER IF EXISTS set_updated_at ON public.missio_pco_assignments;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.missio_pco_assignments
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

DROP TRIGGER IF EXISTS set_updated_at ON public.missio_pco_wa_messages;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.missio_pco_wa_messages
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

DROP TRIGGER IF EXISTS set_updated_at ON public.missio_pco_writebacks;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.missio_pco_writebacks
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ────────────────────────────────────────────────────────────
-- 6. RLS + grants: Missio pastors + team leaders read; service role writes
-- ────────────────────────────────────────────────────────────
ALTER TABLE public.missio_pco_assignments      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.missio_pco_wa_messages      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.missio_pco_webhook_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.missio_pco_writebacks       ENABLE ROW LEVEL SECURITY;

-- Earlier draft names (854bfb52, 22fd6bca).
DROP POLICY IF EXISTS "Missio leaders read PCO assignments" ON public.missio_pco_assignments;
DROP POLICY IF EXISTS "Missio pastors read PCO assignments" ON public.missio_pco_assignments;
DROP POLICY IF EXISTS "Missio pastors and team leaders read PCO assignments" ON public.missio_pco_assignments;
CREATE POLICY "Missio pastors and team leaders read PCO assignments"
  ON public.missio_pco_assignments FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_active_hub_user())
    AND public.has_org_role_id(org_id, ARRAY['pastor', 'team_leader'])
  );

-- Earlier draft names (854bfb52, 22fd6bca).
DROP POLICY IF EXISTS "Missio leaders read PCO WhatsApp messages" ON public.missio_pco_wa_messages;
DROP POLICY IF EXISTS "Missio pastors read PCO WhatsApp messages" ON public.missio_pco_wa_messages;
DROP POLICY IF EXISTS "Missio pastors and team leaders read PCO WhatsApp messages" ON public.missio_pco_wa_messages;
CREATE POLICY "Missio pastors and team leaders read PCO WhatsApp messages"
  ON public.missio_pco_wa_messages FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_active_hub_user())
    AND public.has_org_role_id(org_id, ARRAY['pastor', 'team_leader'])
  );

-- Earlier draft names (854bfb52, 22fd6bca).
DROP POLICY IF EXISTS "Missio leaders read PCO webhook receipts" ON public.missio_pco_webhook_receipts;
DROP POLICY IF EXISTS "Missio pastors read PCO webhook receipts" ON public.missio_pco_webhook_receipts;
DROP POLICY IF EXISTS "Missio pastors and team leaders read PCO webhook receipts" ON public.missio_pco_webhook_receipts;
CREATE POLICY "Missio pastors and team leaders read PCO webhook receipts"
  ON public.missio_pco_webhook_receipts FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_active_hub_user())
    AND public.has_org_role_id(org_id, ARRAY['pastor', 'team_leader'])
  );

-- Earlier draft names (854bfb52, 22fd6bca).
DROP POLICY IF EXISTS "Missio leaders read PCO writebacks" ON public.missio_pco_writebacks;
DROP POLICY IF EXISTS "Missio pastors read PCO writebacks" ON public.missio_pco_writebacks;
DROP POLICY IF EXISTS "Missio pastors and team leaders read PCO writebacks" ON public.missio_pco_writebacks;
CREATE POLICY "Missio pastors and team leaders read PCO writebacks"
  ON public.missio_pco_writebacks FOR SELECT
  TO authenticated
  USING (
    (SELECT public.is_active_hub_user())
    AND public.has_org_role_id(org_id, ARRAY['pastor', 'team_leader'])
  );

REVOKE ALL ON TABLE public.missio_pco_assignments      FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.missio_pco_wa_messages      FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.missio_pco_webhook_receipts FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.missio_pco_writebacks       FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.missio_pco_webhook_receipts_id_seq FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE public.missio_pco_assignments      TO authenticated;
GRANT SELECT ON TABLE public.missio_pco_wa_messages      TO authenticated;
GRANT SELECT ON TABLE public.missio_pco_webhook_receipts TO authenticated;
GRANT SELECT ON TABLE public.missio_pco_writebacks       TO authenticated;

GRANT ALL ON TABLE public.missio_pco_assignments      TO service_role;
GRANT ALL ON TABLE public.missio_pco_wa_messages      TO service_role;
GRANT ALL ON TABLE public.missio_pco_webhook_receipts TO service_role;
GRANT ALL ON TABLE public.missio_pco_writebacks       TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.missio_pco_webhook_receipts_id_seq TO service_role;

COMMIT;

-- ============================================================
-- Validation (run after applying; read-only)
-- ------------------------------------------------------------
--   SELECT relname, relrowsecurity FROM pg_class
--    WHERE relname IN ('missio_pco_assignments','missio_pco_wa_messages',
--                      'missio_pco_webhook_receipts','missio_pco_writebacks');
--                                                      -- 4 rows, all t
--   SELECT count(*) FROM public.missio_pco_assignments;  -- 0 (empty)
--   SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
--    WHERE n.nspname = 'public' AND has_function_privilege('anon', p.oid, 'EXECUTE')
--      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass
--                        AND d.objid = p.oid AND d.deptype = 'e');  -- still 7
--   -- anon has no privilege on the four tables; anyone but an
--   -- active Missio pastor or team_leader (incl. an FFSA admin
--   -- with no Missio org role) sees 0 rows; nobody but
--   -- service_role can write.
-- ============================================================
