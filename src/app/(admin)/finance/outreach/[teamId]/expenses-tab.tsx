"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DateInput } from "@/components/ui/date-input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Plus, Trash2, Edit2, Loader2, Upload, X } from "lucide-react";
import { CurrencySelect } from "@/components/ui/currency-select";
import { ReceiptGallery } from "./receipt-gallery";
import { createClient } from "@/lib/supabase/client";
import { ExpenseImport } from "./expense-import";
import { CategoryPicker } from "./category-picker";
import {
  EMPTY_OUTREACH_EXPENSE_FORM,
  applyExpenseFormField,
  buildExpensePayload,
  expenseToFormState,
  formatExchangeRate,
  isCardAbroad,
  isPricedByPulls,
  newestPullForCurrency,
  type OutreachCashBatchSummary,
  type OutreachExpenseFormState,
  type OutreachExpenseRecord,
} from "@/lib/finance/outreach-expense-form";

// ────────────────────────────────────────────────────────────
// TYPES
// ────────────────────────────────────────────────────────────

type Expense = OutreachExpenseRecord & {
  outreach_budget_categories: {
    id: string;
    name: string;
    slug: string;
  } | null;
};

type Category = {
  id: string;
  name: string;
  slug: string;
  sort_order: number;
};

type CashBatch = OutreachCashBatchSummary;

const PAYMENT_METHODS = [
  { value: "cash", label: "Cash" },
  { value: "card", label: "Card" },
  { value: "bank_transfer", label: "Bank Transfer" },
  { value: "reimbursement", label: "Reimbursement" },
  { value: "prepayment", label: "Prepayment" },
];

// ────────────────────────────────────────────────────────────
// COMPONENT
// ────────────────────────────────────────────────────────────

export function ExpensesTab({
  teamId,
  teamName,
  expenses,
  categories: initialCategories,
  cashBatches,
  receiptCounts = {},
  readOnly = false,
}: {
  teamId: string;
  /** Shown on the form, so someone on several teams knows which budget it goes to. */
  teamName: string;
  expenses: Expense[];
  categories: Category[];
  cashBatches: CashBatch[];
  receiptCounts?: Record<string, number>;
  readOnly?: boolean;
}) {
  const router = useRouter();
  // Local copy so a category added from the form is selectable at once.
  const [categories, setCategories] = useState(initialCategories);
  const [addOpen, setAddOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [loading, setLoading] = useState(false);
  const [fetchingRate, setFetchingRate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receiptFiles, setReceiptFiles] = useState<File[]>([]);

  // Form state
  const emptyForm = EMPTY_OUTREACH_EXPENSE_FORM;
  const [form, setForm] = useState<OutreachExpenseFormState>(emptyForm);
  const cardAbroad = isCardAbroad;
  const unconfirmedCards = expenses.filter(
    (e) => e.payment_method === "card" && e.local_currency && e.local_currency !== "ZAR" && !e.zar_confirmed
  ).length;

  // Cash in a foreign currency is charged to the team's cash pulls, oldest
  // first (migration 263) — nobody picks a batch or types a rate for it.
  const fromPulls = isPricedByPulls(form);
  const pullForCurrency = fromPulls ? newestPullForCurrency(cashBatches, form.local_currency) : undefined;

  function updateField<K extends keyof OutreachExpenseFormState>(
    field: K,
    value: OutreachExpenseFormState[K]
  ) {
    setForm((prev) => applyExpenseFormField(prev, field, value, cashBatches));
  }

  async function fetchExchangeRate() {
    const currency = form.local_currency;
    if (!currency || currency === "ZAR") return;
    setFetchingRate(true);
    try {
      const res = await fetch(
        `/api/finance/outreach/exchange-rate?from=${currency}&to=ZAR`
      );
      if (!res.ok) {
        toast.error("Failed to fetch exchange rate");
        return;
      }
      const { rate } = await res.json();
      // rate = 1 unit of LOCAL = X ZAR
      // But our exchange_rate field = local_amount / zar_amount
      // So exchange_rate = 1 / rate
      const exchangeRate = 1 / rate;
      setForm((prev) => {
        const next = { ...prev, exchange_rate: formatExchangeRate(exchangeRate) };
        // Auto-calculate ZAR if local amount is filled
        if (next.local_amount && Number(next.local_amount) > 0) {
          next.zar_amount = (
            Number(next.local_amount) / exchangeRate
          ).toFixed(2);
        }
        return next;
      });
      toast.success(`Rate fetched: 1 ${currency} = ${rate.toFixed(6)} ZAR`);
    } catch {
      toast.error("Exchange rate service unavailable");
    } finally {
      setFetchingRate(false);
    }
  }

  const formatCurrency = (amount: number) =>
    new Intl.NumberFormat("en-ZA", {
      style: "currency",
      currency: "ZAR",
    }).format(amount);

  const totalSpent = expenses.reduce(
    (sum, e) => sum + Number(e.zar_amount),
    0
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const payload = buildExpensePayload({
        teamId,
        form,
        initialExpense: editingId ? editingExpense : null,
      });

      const url = "/api/finance/outreach/expenses";
      const method = editingId ? "PUT" : "POST";
      const body = editingId ? { id: editingId, ...payload } : payload;

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const data = await res.json();
        setError(data.error || "Failed to save expense");
        return;
      }

      // Upload receipt files if any are attached
      const result = await res.json();
      const expenseId = editingId || result.data?.id;

      if (receiptFiles.length > 0 && expenseId) {
        const supabase = createClient();
        for (const file of receiptFiles) {
          const filePath = `${teamId}/${expenseId}/${Date.now()}_${file.name}`;
          const { error: uploadError } = await supabase.storage
            .from("outreach-receipts")
            .upload(filePath, file, { upsert: true });

          if (uploadError) {
            toast.error(`Receipt upload failed: ${file.name}`);
            continue;
          }

          await fetch("/api/finance/outreach/receipts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              expense_id: expenseId,
              file_path: filePath,
              file_name: file.name,
              file_size: file.size,
              mime_type: file.type,
            }),
          });
        }
      }

      setAddOpen(false);
      setEditingId(null);
      setEditingExpense(null);
      setForm(emptyForm);
      setReceiptFiles([]);
      router.refresh();
    } catch {
      setError("Network error");
    } finally {
      setLoading(false);
    }
  }

  async function handleDelete(id: string) {
    if (!confirm("Delete this expense?")) return;
    try {
      const res = await fetch(`/api/finance/outreach/expenses?id=${id}`, {
        method: "DELETE",
      });
      if (res.ok) router.refresh();
    } catch {
      toast.error("Failed to delete expense");
    }
  }

  function openEdit(expense: Expense) {
    setEditingId(expense.id);
    setEditingExpense(expense);
    setForm(expenseToFormState(expense));
    setAddOpen(true);
  }

  // Bookkeeping needs a receipt behind every expense.
  const missingReceipts = expenses.filter(
    (e) => !(receiptCounts[e.id] || e.receipt_path)
  ).length;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="font-medium">
          Expenses{" "}
          <span className="text-muted-foreground font-normal">
            ({expenses.length})
          </span>
          {unconfirmedCards > 0 && (
            <span
              className="ml-2 font-mono text-[11px] font-normal text-amber"
              title="Send each bank notification to the Outreach Finance bot, or enter the rand from the bank app"
            >
              {unconfirmedCards} card {unconfirmedCards === 1 ? "payment" : "payments"} still an estimate
            </span>
          )}
          {missingReceipts > 0 && (
            <span className="ml-2 font-mono text-[11px] font-normal text-amber">
              {missingReceipts} without a receipt
            </span>
          )}
        </h3>
        <Dialog
          open={addOpen}
          onOpenChange={(v) => {
            setAddOpen(v);
            if (!v) {
              setEditingId(null);
              setEditingExpense(null);
              setForm(emptyForm);
              setReceiptFiles([]);
              setError(null);
            }
          }}
        >
          {!readOnly && (
            <div className="flex gap-2">
              <ExpenseImport teamId={teamId} categories={categories} />
              <DialogTrigger asChild>
                <Button size="sm">
                  <Plus className="mr-2 h-4 w-4" />
                  Add Expense
                </Button>
              </DialogTrigger>
            </div>
          )}
          <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>
                {editingId ? "Edit Expense" : "Add Expense"}
              </DialogTitle>
              <p className="text-sm text-muted-foreground">
                {editingId ? "On" : "Logging to"} <strong className="text-ink">{teamName}</strong>
              </p>
            </DialogHeader>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label>Category *</Label>
                  <CategoryPicker
                    categories={categories}
                    value={form.category_id}
                    onChange={(v) => updateField("category_id", v)}
                    onCreated={(c) =>
                      setCategories((prev) => (prev.some((p) => p.id === c.id) ? prev : [...prev, c]))
                    }
                    placeholder="Select category..."
                  />
                </div>
                <div>
                  <Label>Expense Date *</Label>
                  <DateInput
                    required
                    value={form.expense_date}
                    onChange={(v) => updateField("expense_date", v)}
                  />
                </div>
                <div>
                  <Label>Receipt Code</Label>
                  <Input
                    value={form.receipt_code}
                    onChange={(e) => updateField("receipt_code", e.target.value)}
                    placeholder="e.g. R001"
                  />
                </div>
                <div>
                  <Label>Vendor</Label>
                  <Input
                    value={form.vendor}
                    onChange={(e) => updateField("vendor", e.target.value)}
                    placeholder="e.g. Local Market"
                  />
                </div>
                <div className="col-span-2">
                  <Label>Description</Label>
                  <Input
                    value={form.description}
                    onChange={(e) =>
                      updateField("description", e.target.value)
                    }
                    placeholder="What was purchased?"
                  />
                </div>
                <div>
                  <Label>Purchaser</Label>
                  <Input
                    value={form.purchaser}
                    onChange={(e) => updateField("purchaser", e.target.value)}
                    placeholder="Who bought it?"
                  />
                </div>
                <div>
                  <Label>Payment Method</Label>
                  <Select
                    value={form.payment_method}
                    onValueChange={(v) => updateField("payment_method", v)}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PAYMENT_METHODS.map((m) => (
                        <SelectItem key={m.value} value={m.value}>
                          {m.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Country</Label>
                  <Input
                    value={form.country}
                    onChange={(e) => updateField("country", e.target.value)}
                    placeholder="e.g. Burundi"
                  />
                </div>
                <div>
                  <Label>Local Currency</Label>
                  <CurrencySelect
                    allowNone
                    value={form.local_currency}
                    onChange={(v) => updateField("local_currency", v)}
                  />
                </div>
                <div>
                  <Label>Local Amount</Label>
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.local_amount}
                    onChange={(e) =>
                      updateField("local_amount", e.target.value)
                    }
                    placeholder="0.00"
                  />
                </div>
                <div>
                  <Label>
                    {fromPulls && pullForCurrency
                      ? "ZAR Amount (estimate)"
                      : cardAbroad(form)
                        ? "Rand charged (from your bank app) *"
                        : "ZAR Amount *"}
                  </Label>
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    disabled={fromPulls && Boolean(pullForCurrency)}
                    value={form.zar_amount}
                    onChange={(e) => updateField("zar_amount", e.target.value)}
                    placeholder="0.00"
                  />
                  {cardAbroad(form) && (
                    <label className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                      <input
                        type="checkbox"
                        checked={form.zar_confirmed}
                        onChange={(e) => updateField("zar_confirmed", e.target.checked)}
                      />
                      This is the rand from my bank app
                      {!form.zar_confirmed && " — otherwise it's an estimate until confirmed"}
                    </label>
                  )}
                </div>
                <div>
                  <Label>Exchange Rate</Label>
                  <div className="flex gap-2">
                    <Input
                      type="number"
                      min="0"
                      step="any"
                      value={form.exchange_rate}
                      onChange={(e) =>
                        updateField("exchange_rate", e.target.value)
                      }
                      placeholder="Auto-calculated"
                      className="flex-1"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="shrink-0"
                      disabled={
                        !form.local_currency ||
                        form.local_currency === "ZAR" ||
                        fetchingRate
                      }
                      onClick={fetchExchangeRate}
                    >
                      {fetchingRate ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        "Fetch"
                      )}
                    </Button>
                  </div>
                </div>
                {fromPulls && (
                  <p className="col-span-2 border border-rule px-3 py-2 text-xs text-muted-foreground">
                    {pullForCurrency
                      ? `Cash in ${form.local_currency} is charged to your cash pulls, oldest first. The exact rand amount is worked out when you save.`
                      : `No cash pull in ${form.local_currency} yet — add one in Payouts so this can be priced exactly. Until then, fetch a rate as an estimate.`}
                  </p>
                )}
                <div className="col-span-2">
                  <Label>Notes</Label>
                  <Textarea
                    value={form.notes}
                    onChange={(e) => updateField("notes", e.target.value)}
                    placeholder="Additional notes..."
                    rows={2}
                  />
                </div>
              </div>

              {/* Receipt Upload */}
              <div className="space-y-2">
                <Label>Receipt Image(s) *</Label>
                <div className="border-2 border-dashed border-rule-strong p-4 text-center">
                  {receiptFiles.length > 0 ? (
                    <div className="space-y-2">
                      {receiptFiles.map((file, idx) => (
                        <div
                          key={idx}
                          className="flex items-center justify-between text-sm bg-bone px-3 py-1.5"
                        >
                          <span className="truncate mr-2">{file.name}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setReceiptFiles((prev) =>
                                prev.filter((_, i) => i !== idx)
                              )
                            }
                            className="shrink-0 text-muted-foreground hover:text-destructive"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                      <label className="cursor-pointer">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          asChild
                        >
                          <span>
                            <Plus className="mr-1 h-3 w-3" />
                            Add more
                          </span>
                        </Button>
                        <input
                          type="file"
                          className="hidden"
                          multiple
                          accept="image/*,.pdf"
                          onChange={(e) => {
                            if (e.target.files?.length) {
                              setReceiptFiles((prev) => [
                                ...prev,
                                ...Array.from(e.target.files!),
                              ]);
                            }
                            e.target.value = "";
                          }}
                        />
                      </label>
                    </div>
                  ) : (
                    <label className="cursor-pointer block py-2">
                      <Upload className="h-6 w-6 mx-auto mb-1 text-muted-foreground" />
                      <p className="text-sm text-muted-foreground">
                        Click to attach receipt photo(s)
                      </p>
                      <p className="text-xs text-muted-foreground mt-1">
                        Images or PDF
                      </p>
                      <input
                        type="file"
                        className="hidden"
                        multiple
                        accept="image/*,.pdf"
                        onChange={(e) => {
                          if (e.target.files?.length) {
                            setReceiptFiles(Array.from(e.target.files));
                          }
                          e.target.value = "";
                        }}
                      />
                    </label>
                  )}
                </div>
                {!editingId && receiptFiles.length === 0 && (
                  <p className="text-xs text-amber-600">
                    Please attach a receipt image for this expense
                  </p>
                )}
              </div>

              {error && <p className="text-sm text-destructive">{error}</p>}

              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setAddOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={
                    loading ||
                    !form.category_id ||
                    !form.expense_date ||
                    !form.zar_amount ||
                    (!editingId && receiptFiles.length === 0)
                  }
                >
                  {loading
                    ? "Saving..."
                    : editingId
                    ? "Update Expense"
                    : "Add Expense"}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      {expenses.length === 0 ? (
        <p className="text-sm text-muted-foreground text-center py-6">
          No expenses recorded yet. Click &quot;Add Expense&quot; to start
          tracking.
        </p>
      ) : (
        <div className="overflow-x-auto border border-ink">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Code</TableHead>
                <TableHead>Category</TableHead>
                <TableHead>Vendor</TableHead>
                <TableHead>Description</TableHead>
                <TableHead>Method</TableHead>
                <TableHead className="text-right">Local</TableHead>
                <TableHead className="text-right">ZAR</TableHead>
                <TableHead className="w-[40px]" />
                {!readOnly && <TableHead className="w-[100px]" />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {expenses.map((exp) => (
                <TableRow key={exp.id}>
                  <TableCell className="whitespace-nowrap">
                    {new Date(exp.expense_date).toLocaleDateString()}
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    {exp.receipt_code ?? "—"}
                  </TableCell>
                  <TableCell>
                    {exp.outreach_budget_categories?.name ?? "—"}
                  </TableCell>
                  <TableCell>
                    {exp.vendor ?? "—"}
                    {exp.source === "slack" && (
                      <Badge variant="outline" className="ml-1.5 text-[10px]" title="Logged from Slack">
                        Slack
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="max-w-[200px] truncate">
                    {exp.description ?? "—"}
                  </TableCell>
                  <TableCell>
                    <Badge variant="secondary" className="text-xs">
                      {exp.payment_method.replace(/_/g, " ")}
                    </Badge>
                    {exp.payment_method === "card" && exp.local_currency && exp.local_currency !== "ZAR" && !exp.zar_confirmed && (
                      <Badge
                        variant="outline"
                        className="ml-1 border-amber-border text-[10px] text-amber"
                        title="The rand is an estimate until the bank notification confirms it"
                      >
                        Estimate
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-right font-mono text-sm">
                    {exp.local_amount != null
                      ? `${Number(exp.local_amount).toLocaleString()} ${exp.local_currency ?? ""}`
                      : "—"}
                  </TableCell>
                  <TableCell className="text-right font-mono font-medium">
                    {formatCurrency(Number(exp.zar_amount))}
                  </TableCell>
                  <TableCell>
                    <ReceiptGallery
                      expenseId={exp.id}
                      teamId={teamId}
                      receiptCount={receiptCounts[exp.id] || (exp.receipt_path ? 1 : 0)}
                      readOnly={readOnly}
                    />
                  </TableCell>
                  {!readOnly && (
                    <TableCell>
                      <div className="flex gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          onClick={() => openEdit(exp)}
                        >
                          <Edit2 className="h-3 w-3" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-muted-foreground hover:text-destructive"
                          onClick={() => handleDelete(exp.id)}
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    </TableCell>
                  )}
                </TableRow>
              ))}
              {/* Total row */}
              <TableRow className="font-bold border-t-2">
                <TableCell colSpan={7}>Total</TableCell>
                <TableCell className="text-right font-mono">
                  {formatCurrency(totalSpent)}
                </TableCell>
                <TableCell colSpan={2} />
              </TableRow>
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
