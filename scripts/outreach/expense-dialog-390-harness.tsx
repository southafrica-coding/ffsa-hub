/**
 * Renders the real Edit Expense dialog fields (NumberInput, Input, Label,
 * Button, DateInput, Textarea) with dummy figures only, for a 390px shot.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumberInput } from "@/components/ui/number-input";
import { DateInput } from "@/components/ui/date-input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

function SelectLike({ value }: { value: string }) {
  return (
    <button
      type="button"
      className="flex h-10 w-full items-center justify-between border border-input bg-background px-3 py-2 text-sm"
    >
      <span>{value}</span>
    </button>
  );
}

function ExpenseDialog() {
  return (
    <div data-shell-main className="min-h-full bg-white">
      <div className="px-5 py-6">
        <div className="max-w-2xl border border-rule bg-white p-6">
          <div className="mb-4">
            <h2 className="text-lg font-semibold leading-none tracking-tight">Edit Expense</h2>
            <p className="text-sm text-muted-foreground mt-1">
              On <strong className="text-ink">Demo team</strong>
              <span> — dummy figures, not live data.</span>
            </p>
          </div>
          <form className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label>Category *</Label>
                <SelectLike value="Food" />
              </div>
              <div>
                <Label>Expense Date *</Label>
                <DateInput required value="2026-11-17" onChange={() => {}} />
              </div>
              <div>
                <Label>Receipt Code</Label>
                <Input value="3.13" readOnly placeholder="e.g. R001" />
              </div>
              <div>
                <Label>Vendor</Label>
                <Input value="Choppies" readOnly placeholder="e.g. Local Market" />
              </div>
              <div className="col-span-2">
                <Label>Description</Label>
                <Input value="Groceries" readOnly placeholder="What was purchased?" />
              </div>
              <div>
                <Label>Purchaser</Label>
                <Input value="Demo" readOnly placeholder="Who bought it?" />
              </div>
              <div>
                <Label>Payment Method</Label>
                <SelectLike value="Card" />
              </div>
              <div>
                <Label>Country</Label>
                <Input value="Zambia" readOnly placeholder="e.g. Burundi" />
              </div>
              <div>
                <Label>Local Currency</Label>
                <SelectLike value="ZMW" />
              </div>
              <div>
                <Label>Local Amount</Label>
                <NumberInput min="0" step="0.01" value="729.19" readOnly placeholder="0.00" />
              </div>
              <div>
                <Label>ZAR Amount *</Label>
                <NumberInput min="0" step="0.01" required value="1300.50" readOnly placeholder="0.00" />
              </div>
              <div>
                <Label>Exchange Rate</Label>
                <div className="flex gap-2">
                  <NumberInput
                    min="0"
                    step="any"
                    value="0.5608000000"
                    readOnly
                    placeholder="Auto-calculated"
                    className="flex-1"
                  />
                  <Button type="button" variant="outline" size="sm" className="shrink-0">
                    Fetch
                  </Button>
                </div>
              </div>
              <div className="col-span-2">
                <Label>Notes</Label>
                <Textarea value="" readOnly placeholder="Additional notes..." rows={2} />
              </div>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

export function renderMarkup(): string {
  return renderToStaticMarkup(<ExpenseDialog />);
}
