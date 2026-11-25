-- ────────────────────────────────────────────────────────────
-- 404 — Keep exchange_rate untouched on non-money expense edits
--
-- Migration 263's trigger `outreach_expense_cash_changed()` had an
-- unconditional `IF TG_OP IN ('UPDATE', 'DELETE') AND OLD.payment_method = 'cash'`
-- branch that bypassed the "only rebuild if something the engine reads moved"
-- guard below it. As a result, editing only `receipt_code` (or any non-money
-- field) on a cash expense ran `reallocate_outreach_cash()` and, when the
-- client cleared `cash_batch_id` or a pull differed, overwrote `exchange_rate`
-- and `zar_amount`.
--
-- Fix:
--   1. Only rebuild the old bucket on DELETE, or on UPDATE when the row moved
--      out of that (team_id, local_currency, 'cash') bucket.
--   2. Inside `reallocate_outreach_cash()`, only recalculate `exchange_rate`
--      when `zar_amount` actually changed (or `exchange_rate` was NULL).
-- ────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.reallocate_outreach_cash(p_team uuid, p_currency text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  b_ids    uuid[];
  b_local  numeric[];  -- cash left in each pull
  b_zar    numeric[];  -- rand left in each pull
  n        integer;
  i        integer := 1;
  last_rate numeric;   -- rand per unit of the newest pull, for spending no pull covers
  e        record;
  need     numeric;
  take     numeric;
  z        numeric;
  e_zar    numeric;
  first_b  uuid;
  s        integer := 0;
BEGIN
  IF p_team IS NULL OR p_currency IS NULL OR p_currency = 'ZAR' THEN
    RETURN;
  END IF;
  -- One rebuild at a time per team + currency.
  PERFORM pg_advisory_xact_lock(hashtext('outreach_cash:' || p_team::text || ':' || p_currency));
  -- The updates below fire the expense trigger; this tells it not to
  -- start a second rebuild in the middle of this one.
  PERFORM set_config('outreach.reallocating', 'on', true);

  DELETE FROM outreach_cash_allocations WHERE team_id = p_team AND local_currency = p_currency;

  SELECT array_agg(id ORDER BY batch_date, created_at, id),
         array_agg(local_currency_received ORDER BY batch_date, created_at, id),
         array_agg(zar_withdrawn - bank_fee ORDER BY batch_date, created_at, id)
    INTO b_ids, b_local, b_zar
  FROM outreach_cash_batches
  WHERE team_id = p_team AND local_currency = p_currency
    AND local_currency_received > 0 AND zar_withdrawn - bank_fee > 0;
  n := coalesce(array_length(b_ids, 1), 0);
  IF n > 0 THEN
    last_rate := b_zar[n] / b_local[n];
  END IF;

  FOR e IN
    SELECT id, local_amount, zar_amount
    FROM outreach_expenses
    WHERE team_id = p_team AND local_currency = p_currency AND payment_method = 'cash'
      AND local_amount > 0
    ORDER BY expense_date, created_at, id
  LOOP
    need := e.local_amount;
    e_zar := 0;
    first_b := NULL;

    WHILE need > 0 AND i <= n LOOP
      take := least(need, b_local[i]);
      IF take = b_local[i] THEN
        z := b_zar[i];                                -- empties the pull: all its rand
      ELSE
        z := round(take * b_zar[i] / b_local[i], 2);  -- share of what's left
      END IF;
      s := s + 1;
      INSERT INTO outreach_cash_allocations (team_id, expense_id, batch_id, local_currency, local_amount, zar_amount, seq)
      VALUES (p_team, e.id, b_ids[i], p_currency, take, z, s);
      first_b := coalesce(first_b, b_ids[i]);
      b_local[i] := b_local[i] - take;
      b_zar[i]   := b_zar[i] - z;
      need  := need - take;
      e_zar := e_zar + z;
      IF b_local[i] <= 0 THEN
        i := i + 1;
      END IF;
    END LOOP;

    IF need > 0 THEN
      -- More cash spent than was pulled: priced at the newest pull's rate
      -- (or as entered when there's no pull at all) and flagged.
      z := CASE
             WHEN last_rate IS NOT NULL THEN round(need * last_rate, 2)
             WHEN need = e.local_amount THEN e.zar_amount
             ELSE round(e.zar_amount * need / e.local_amount, 2)
           END;
      s := s + 1;
      INSERT INTO outreach_cash_allocations (team_id, expense_id, batch_id, local_currency, local_amount, zar_amount, seq)
      VALUES (p_team, e.id, NULL, p_currency, need, z, s);
      e_zar := e_zar + z;
    END IF;

    UPDATE outreach_expenses
    SET zar_amount    = e_zar,
        exchange_rate = CASE
                          WHEN e_zar > 0 AND (zar_amount IS DISTINCT FROM e_zar OR exchange_rate IS NULL)
                            THEN round(local_amount / e_zar, 10)
                          ELSE exchange_rate
                        END,
        cash_batch_id = first_b,
        updated_at    = now()
    WHERE id = e.id
      AND (zar_amount IS DISTINCT FROM e_zar OR cash_batch_id IS DISTINCT FROM first_b);
  END LOOP;

  PERFORM set_config('outreach.reallocating', 'off', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.outreach_expense_cash_changed()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- The engine's own updates land here; they must not start another rebuild.
  IF current_setting('outreach.reallocating', true) = 'on' THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'DELETE' AND OLD.payment_method = 'cash' THEN
    PERFORM public.reallocate_outreach_cash(OLD.team_id, OLD.local_currency);
  ELSIF TG_OP = 'UPDATE' AND OLD.payment_method = 'cash'
     AND (NEW.team_id IS DISTINCT FROM OLD.team_id
          OR NEW.local_currency IS DISTINCT FROM OLD.local_currency
          OR NEW.payment_method IS DISTINCT FROM 'cash') THEN
    PERFORM public.reallocate_outreach_cash(OLD.team_id, OLD.local_currency);
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.payment_method = 'cash'
     AND (TG_OP = 'INSERT' OR NEW.team_id IS DISTINCT FROM OLD.team_id
          OR NEW.local_currency IS DISTINCT FROM OLD.local_currency
          OR OLD.payment_method IS DISTINCT FROM 'cash') THEN
    PERFORM public.reallocate_outreach_cash(NEW.team_id, NEW.local_currency);
  ELSIF TG_OP = 'UPDATE' AND NEW.payment_method = 'cash' THEN
    -- Same team + currency: only rebuild if something the engine reads moved.
    IF NEW.local_amount IS DISTINCT FROM OLD.local_amount
       OR NEW.expense_date IS DISTINCT FROM OLD.expense_date
       OR NEW.zar_amount IS DISTINCT FROM OLD.zar_amount THEN
      PERFORM public.reallocate_outreach_cash(NEW.team_id, NEW.local_currency);
    END IF;
  END IF;
  RETURN NULL;
END;
$$;
