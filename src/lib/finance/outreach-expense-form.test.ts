import { describe, expect, it } from "vitest";
import {
  applyExpenseFormField,
  buildExpensePayload,
  expenseToFormState,
  type OutreachCashBatchSummary,
  type OutreachExpenseRecord,
} from "./outreach-expense-form";

const TEAM = "520ef52b-761b-4034-b35b-4b5c10380f48";

const BWP_CARD_10DEC: OutreachExpenseRecord = {
  id: "864a73a8-51df-47c9-82c2-14c4b9252d47",
  team_id: TEAM,
  category_id: "cat-fuel",
  expense_date: "2026-10-27",
  receipt_code: "003HXK275049",
  vendor: "ENGEN LOBATSE",
  description: "Engen fuel station purchase",
  purchaser: null,
  payment_method: "card",
  country: "Botswana",
  local_currency: "BWP",
  local_amount: 570,
  zar_amount: 729.19,
  exchange_rate: 0.7816892717,
  cash_batch_id: null,
  receipt_path: null,
  notes: null,
  source: "slack",
  zar_confirmed: true,
  zar_confirmed_at: "2026-11-05T19:12:27.000Z",
};

const SZL_CASH_WITH_PULL: OutreachExpenseRecord = {
  id: "1d8cd2ca-bae7-4bdf-94cb-6672f3ade31f",
  team_id: "3af30d05-3679-413e-9c24-dd94ed81cd56",
  category_id: "cat-food",
  expense_date: "2026-11-10",
  receipt_code: "2.11",
  vendor: "Spar",
  description: "Groceries",
  purchaser: null,
  payment_method: "cash",
  country: "Eswatini",
  local_currency: "SZL",
  local_amount: 1300,
  zar_amount: 1300,
  exchange_rate: 1,
  cash_batch_id: "80e10017-4631-41a4-bc09-7b37de65e817",
  receipt_path: null,
  notes: null,
  source: "hub",
  zar_confirmed: true,
  zar_confirmed_at: null,
};

const PULLS: OutreachCashBatchSummary[] = [
  {
    id: "80e10017-4631-41a4-bc09-7b37de65e817",
    batch_date: "2026-11-04",
    zar_withdrawn: 1542,
    local_currency: "SZL",
    exchange_rate: 1.005,
  },
];

describe("outreach-expense-form: editing receipt_code never touches FX", () => {
  it("preserves a 10-decimal card exchange_rate and omits all FX/money fields when only receipt_code changes", () => {
    const loaded = expenseToFormState(BWP_CARD_10DEC);
    expect(loaded.exchange_rate).toBe("0.7816892717");

    const edited = applyExpenseFormField(loaded, "receipt_code", "1.3", PULLS);
    expect(edited.exchange_rate).toBe("0.7816892717");
    expect(edited.zar_amount).toBe("729.19");
    expect(edited.local_amount).toBe("570");
    expect(edited.zar_confirmed).toBe(true);

    const payload = buildExpensePayload({
      teamId: TEAM,
      form: edited,
      initialExpense: BWP_CARD_10DEC,
      now: new Date("2026-11-25T15:00:00.000Z"),
    });

    expect(payload).toEqual({
      team_id: TEAM,
      category_id: "cat-fuel",
      expense_date: "2026-10-27",
      receipt_code: "1.3",
      vendor: "ENGEN LOBATSE",
      description: "Engen fuel station purchase",
      purchaser: null,
      country: "Botswana",
      notes: null,
    });
    expect(payload).not.toHaveProperty("exchange_rate");
    expect(payload).not.toHaveProperty("zar_amount");
    expect(payload).not.toHaveProperty("local_amount");
    expect(payload).not.toHaveProperty("local_currency");
    expect(payload).not.toHaveProperty("payment_method");
    expect(payload).not.toHaveProperty("zar_confirmed");
    expect(payload).not.toHaveProperty("zar_estimate");
    expect(payload).not.toHaveProperty("zar_confirmed_at");
    expect(payload).not.toHaveProperty("cash_batch_id");
  });

  it("omits cash_batch_id and FX fields when editing receipt_code on a foreign-cash expense backed by pulls", () => {
    const loaded = expenseToFormState(SZL_CASH_WITH_PULL);
    const edited = applyExpenseFormField(loaded, "receipt_code", "2.11-fixed", PULLS);

    expect(edited.exchange_rate).toBe("1");
    expect(edited.zar_amount).toBe("1300");

    const payload = buildExpensePayload({
      teamId: SZL_CASH_WITH_PULL.team_id,
      form: edited,
      initialExpense: SZL_CASH_WITH_PULL,
    });

    expect(payload.receipt_code).toBe("2.11-fixed");
    expect(payload).not.toHaveProperty("cash_batch_id");
    expect(payload).not.toHaveProperty("exchange_rate");
    expect(payload).not.toHaveProperty("zar_amount");
  });

  it("recalculates exchange_rate up to 10 decimals when local_amount or zar_amount changes", () => {
    const loaded = expenseToFormState(BWP_CARD_10DEC);
    const edited = applyExpenseFormField(loaded, "zar_amount", "750", PULLS);
    expect(edited.exchange_rate).toBe(String(Number((570 / 750).toFixed(10))));

    const now = new Date("2026-11-25T15:00:00.000Z");
    const payload = buildExpensePayload({
      teamId: TEAM,
      form: edited,
      initialExpense: BWP_CARD_10DEC,
      now,
    });
    expect(payload).toMatchObject({
      zar_amount: 750,
      exchange_rate: Number((570 / 750).toFixed(10)),
      zar_confirmed: true,
      zar_confirmed_at: now.toISOString(),
    });
  });

  it("keeps existing zar_confirmed_at when confirming checkbox stays true and zar_amount is unchanged", () => {
    const loaded = expenseToFormState(BWP_CARD_10DEC);
    const edited = applyExpenseFormField(loaded, "exchange_rate", "0.7817", PULLS);
    const payload = buildExpensePayload({
      teamId: TEAM,
      form: edited,
      initialExpense: BWP_CARD_10DEC,
      now: new Date("2026-11-25T15:00:00.000Z"),
    });
    expect(payload.zar_confirmed_at).toBe(BWP_CARD_10DEC.zar_confirmed_at);
  });

  it("clears cash_batch_id only when moving an expense away from foreign cash", () => {
    const loaded = expenseToFormState(SZL_CASH_WITH_PULL);
    const switched = applyExpenseFormField(loaded, "payment_method", "card", PULLS);
    const payload = buildExpensePayload({
      teamId: SZL_CASH_WITH_PULL.team_id,
      form: switched,
      initialExpense: SZL_CASH_WITH_PULL,
    });
    expect(payload.payment_method).toBe("card");
    expect(payload.cash_batch_id).toBeNull();
  });

  it("does not clear cash_batch_id on payload when editing local_amount on an existing foreign-cash expense", () => {
    const loaded = expenseToFormState(SZL_CASH_WITH_PULL);
    const edited = applyExpenseFormField(loaded, "local_amount", "1400", PULLS);
    const payload = buildExpensePayload({
      teamId: SZL_CASH_WITH_PULL.team_id,
      form: edited,
      initialExpense: SZL_CASH_WITH_PULL,
    });
    expect(payload.local_amount).toBe(1400);
    expect(payload).not.toHaveProperty("cash_batch_id");
  });
});
