export type OutreachExpenseRecord = {
  id: string;
  team_id: string;
  category_id: string;
  expense_date: string;
  receipt_code: string | null;
  vendor: string | null;
  description: string | null;
  purchaser: string | null;
  payment_method: string;
  country: string | null;
  local_currency: string | null;
  local_amount: number | null;
  zar_amount: number;
  exchange_rate: number | null;
  cash_batch_id: string | null;
  receipt_path: string | null;
  notes: string | null;
  source?: "hub" | "import" | "slack" | null;
  zar_confirmed?: boolean;
  zar_confirmed_at?: string | null;
};

export type OutreachCashBatchSummary = {
  id: string;
  batch_date: string;
  zar_withdrawn: number;
  local_currency: string | null;
  exchange_rate: number | null;
};

export type OutreachExpenseFormState = {
  category_id: string;
  expense_date: string;
  receipt_code: string;
  vendor: string;
  description: string;
  purchaser: string;
  payment_method: string;
  country: string;
  local_currency: string;
  local_amount: string;
  zar_amount: string;
  exchange_rate: string;
  cash_batch_id: string;
  notes: string;
  zar_confirmed: boolean;
};

export const EMPTY_OUTREACH_EXPENSE_FORM: OutreachExpenseFormState = {
  category_id: "",
  expense_date: "",
  receipt_code: "",
  vendor: "",
  description: "",
  purchaser: "",
  payment_method: "cash",
  country: "",
  local_currency: "",
  local_amount: "",
  zar_amount: "",
  exchange_rate: "",
  cash_batch_id: "",
  notes: "",
  // Card abroad: the rand is from the bank app (migration 265).
  zar_confirmed: false,
};

export function isCardAbroad(f: Pick<OutreachExpenseFormState, "payment_method" | "local_currency">): boolean {
  return f.payment_method === "card" && Boolean(f.local_currency) && f.local_currency !== "ZAR";
}

export function isPricedByPulls(f: Pick<OutreachExpenseFormState, "payment_method" | "local_currency">): boolean {
  return f.payment_method === "cash" && Boolean(f.local_currency) && f.local_currency !== "ZAR";
}

export function newestPullForCurrency(
  cashBatches: OutreachCashBatchSummary[],
  currency: string
): OutreachCashBatchSummary | undefined {
  return [...cashBatches]
    .filter((b) => b.local_currency === currency && Number(b.exchange_rate) > 0)
    .sort((a, b) => b.batch_date.localeCompare(a.batch_date))[0];
}

/** Match the database numeric(20,10) precision without trailing noise. */
export function formatExchangeRate(rate: number): string {
  return String(Number(rate.toFixed(10)));
}

export function expenseToFormState(expense: OutreachExpenseRecord): OutreachExpenseFormState {
  return {
    category_id: expense.category_id,
    expense_date: expense.expense_date,
    receipt_code: expense.receipt_code ?? "",
    vendor: expense.vendor ?? "",
    description: expense.description ?? "",
    purchaser: expense.purchaser ?? "",
    payment_method: expense.payment_method,
    country: expense.country ?? "",
    local_currency: expense.local_currency ?? "",
    local_amount: expense.local_amount != null ? String(expense.local_amount) : "",
    zar_amount: String(expense.zar_amount),
    exchange_rate: expense.exchange_rate != null ? String(expense.exchange_rate) : "",
    cash_batch_id: expense.cash_batch_id ?? "",
    notes: expense.notes ?? "",
    zar_confirmed: Boolean(expense.zar_confirmed),
  };
}

export function applyExpenseFormField<K extends keyof OutreachExpenseFormState>(
  prev: OutreachExpenseFormState,
  field: K,
  value: OutreachExpenseFormState[K],
  cashBatches: OutreachCashBatchSummary[]
): OutreachExpenseFormState {
  const next = { ...prev, [field]: value };
  // Typing the rand for a card payment abroad means it came from the bank app.
  if (field === "zar_amount" && isCardAbroad(next)) next.zar_confirmed = true;
  // Auto-calculate exchange rate when either amount changes.
  if (
    (field === "local_amount" || field === "zar_amount") &&
    next.local_amount &&
    next.zar_amount &&
    Number(next.zar_amount) > 0
  ) {
    next.exchange_rate = formatExchangeRate(
      Number(next.local_amount) / Number(next.zar_amount)
    );
  }
  // Foreign cash: estimate from the newest pull in that currency. The
  // database replaces it with the exact oldest-first figure on save.
  if (
    (field === "local_amount" || field === "local_currency" || field === "payment_method") &&
    isPricedByPulls(next)
  ) {
    const pull = newestPullForCurrency(cashBatches, next.local_currency);
    if (pull && Number(next.local_amount) > 0) {
      next.exchange_rate = String(pull.exchange_rate);
      next.zar_amount = (Number(next.local_amount) / Number(pull.exchange_rate)).toFixed(2);
    }
  }
  return next;
}

function numOrNull(v: string): number | null {
  return v ? Number(v) : null;
}

function moneyFieldsChanged(
  form: OutreachExpenseFormState,
  initial: OutreachExpenseRecord
): boolean {
  if (form.payment_method !== initial.payment_method) return true;
  if ((form.local_currency || null) !== (initial.local_currency || null)) return true;
  if (numOrNull(form.local_amount) !== (initial.local_amount != null ? Number(initial.local_amount) : null)) {
    return true;
  }
  if (Number(form.zar_amount) !== Number(initial.zar_amount)) return true;
  if (numOrNull(form.exchange_rate) !== (initial.exchange_rate != null ? Number(initial.exchange_rate) : null)) {
    return true;
  }
  if (Boolean(form.zar_confirmed) !== Boolean(initial.zar_confirmed)) return true;
  return false;
}

export function buildExpensePayload({
  teamId,
  form,
  initialExpense,
  now = new Date(),
}: {
  teamId: string;
  form: OutreachExpenseFormState;
  initialExpense?: OutreachExpenseRecord | null;
  now?: Date;
}): Record<string, unknown> {
  const base: Record<string, unknown> = {
    team_id: teamId,
    category_id: form.category_id,
    expense_date: form.expense_date,
    receipt_code: form.receipt_code || null,
    vendor: form.vendor || null,
    description: form.description || null,
    purchaser: form.purchaser || null,
    country: form.country || null,
    notes: form.notes || null,
  };

  // Non-money edits (such as receipt_code) must never resend FX, ZAR confirmation,
  // or cash_batch_id: null — doing so either truncates precision or forces the DB
  // cash allocator to re-price the row.
  if (initialExpense && !moneyFieldsChanged(form, initialExpense)) {
    return base;
  }

  const abroadCard = isCardAbroad(form);
  const confirmed = !abroadCard || form.zar_confirmed;
  const keepConfirmedAt =
    abroadCard &&
    form.zar_confirmed &&
    initialExpense?.zar_confirmed &&
    initialExpense.zar_confirmed_at &&
    Number(form.zar_amount) === Number(initialExpense.zar_amount);

  const money: Record<string, unknown> = {
    payment_method: form.payment_method,
    local_currency: form.local_currency || null,
    local_amount: numOrNull(form.local_amount),
    zar_amount: Number(form.zar_amount),
    exchange_rate: numOrNull(form.exchange_rate),
    zar_confirmed: confirmed,
    zar_estimate: abroadCard && !form.zar_confirmed ? Number(form.zar_amount) : null,
    zar_confirmed_at:
      abroadCard && form.zar_confirmed
        ? keepConfirmedAt
          ? initialExpense.zar_confirmed_at
          : now.toISOString()
        : null,
  };

  // Only clear cash_batch_id on insert or when moving away from foreign cash;
  // for existing foreign cash edits, let the DB trigger manage cash_batch_id.
  const staysForeignCash =
    Boolean(initialExpense) &&
    isPricedByPulls(form) &&
    initialExpense?.payment_method === "cash" &&
    (initialExpense.local_currency || "") === (form.local_currency || "");
  if (!staysForeignCash) {
    money.cash_batch_id = null;
  }

  return { ...base, ...money };
}
