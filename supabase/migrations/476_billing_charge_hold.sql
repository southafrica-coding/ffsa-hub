-- ============================================================
-- FFSA Hub — Migration 476: per-charge billing hold + approve claim
-- DRAFT — NOT APPLIED. Apply before deploying the code that reads these
-- columns (every invoice path filters on on_hold; without the column those
-- reads fail and the invoice run stops — it fails closed, not open).
-- ============================================================
-- 1. A per-charge HOLD finance can put on any charge that has not gone out
--    (scheduled, needs_decision, or a Xero draft). A held charge is skipped by
--    every billing path: the daily run, the manual run, deposit-on-acceptance,
--    invoice now, the held-charge queue and "Approve and email". It is how
--    finance excludes a special case (a student whose schedule is still being
--    decided) without a code change or a hard-coded list.
--
--    Different from needs_decision (migration 173): needs_decision means "a
--    person must choose how to issue this"; on_hold means "do not touch this
--    at all until a person lifts the hold". A charge can be both.
--
-- 2. approval_claimed_at / _by: the "Approve and email" action claims a
--    charge before it calls Xero, with a single conditional UPDATE. A second
--    click, a second tab or a retry inside 10 minutes finds the claim and
--    stops, so it cannot create a second invoice or send a second email.
-- ============================================================

ALTER TABLE public.student_billing_schedule
  ADD COLUMN IF NOT EXISTS on_hold boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS hold_reason text,
  ADD COLUMN IF NOT EXISTS held_by uuid REFERENCES public.users(id),
  ADD COLUMN IF NOT EXISTS held_at timestamptz,
  ADD COLUMN IF NOT EXISTS approval_claimed_at timestamptz,
  ADD COLUMN IF NOT EXISTS approval_claimed_by uuid REFERENCES public.users(id);

COMMENT ON COLUMN public.student_billing_schedule.on_hold IS
  'Finance hold: no billing path may invoice, approve or email this charge until a person lifts it. Separate from needs_decision.';
COMMENT ON COLUMN public.student_billing_schedule.approval_claimed_at IS
  'Set by Approve and email just before it acts; a fresh claim (under 10 minutes) stops a second attempt.';

CREATE INDEX IF NOT EXISTS idx_sbs_on_hold
  ON public.student_billing_schedule (plan_id)
  WHERE on_hold;

-- ------------------------------------------------------------
-- Belt and braces: a held charge can never become generated or sent, whatever
-- path tries (a stray script, an old deploy, a future caller). Paid and
-- cancelled still go through, so payment sync and corrections keep working.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.block_invoicing_charge_on_hold()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.on_hold
     AND NEW.status IN ('generated', 'sent')
     AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION
      'This charge is on hold. Lift the hold before invoicing or emailing it.';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_block_invoicing_charge_on_hold ON public.student_billing_schedule;
CREATE TRIGGER trg_block_invoicing_charge_on_hold
  BEFORE UPDATE ON public.student_billing_schedule
  FOR EACH ROW EXECUTE FUNCTION public.block_invoicing_charge_on_hold();

-- ============================================================
-- Validation
--   SELECT on_hold, count(*) FROM public.student_billing_schedule GROUP BY 1;  -- all false
--   -- The trigger refuses (expect an exception), inside a transaction you roll back:
--   -- BEGIN; UPDATE public.student_billing_schedule SET on_hold = true, status = 'generated'
--   --   WHERE status = 'scheduled' AND id = '<one id>'; ROLLBACK;
-- ============================================================
-- ROLLBACK:
--   DROP TRIGGER IF EXISTS trg_block_invoicing_charge_on_hold ON public.student_billing_schedule;
--   DROP FUNCTION IF EXISTS public.block_invoicing_charge_on_hold();
--   DROP INDEX IF EXISTS public.idx_sbs_on_hold;
--   ALTER TABLE public.student_billing_schedule
--     DROP COLUMN IF EXISTS approval_claimed_by, DROP COLUMN IF EXISTS approval_claimed_at,
--     DROP COLUMN IF EXISTS held_at, DROP COLUMN IF EXISTS held_by,
--     DROP COLUMN IF EXISTS hold_reason, DROP COLUMN IF EXISTS on_hold;
-- ============================================================
