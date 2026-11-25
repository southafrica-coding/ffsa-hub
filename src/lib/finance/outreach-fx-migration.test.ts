import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../../..");

describe("migration 404 — preserve FX on non-money expense edits", () => {
  const sql = readFileSync(
    path.join(ROOT, "supabase/migrations/404_outreach_expense_preserve_fx_on_non_money_edit.sql"),
    "utf8"
  );

  it("no longer fires reallocate_outreach_cash unconditionally on every cash UPDATE", () => {
    const fnMatch = sql.match(
      /FUNCTION public\.outreach_expense_cash_changed\(\)[\s\S]*?AS \$\$([\s\S]*?)\$\$/
    );
    expect(fnMatch).not.toBeNull();
    const body = fnMatch![1];

    // Previously migration 263 had `IF TG_OP IN ('UPDATE', 'DELETE') AND OLD.payment_method = 'cash' THEN`
    // which ran on every receipt_code edit and bypassed the money-field guard.
    expect(body).not.toMatch(/TG_OP IN \('UPDATE',\s*'DELETE'\)\s+AND\s+OLD\.payment_method\s*=\s*'cash'/);
    expect(body).toContain("IF TG_OP = 'DELETE' AND OLD.payment_method = 'cash'");
    expect(body).toContain("NEW.local_amount IS DISTINCT FROM OLD.local_amount");
    expect(body).toContain("NEW.expense_date IS DISTINCT FROM OLD.expense_date");
    expect(body).toContain("NEW.zar_amount IS DISTINCT FROM OLD.zar_amount");
  });

  it("only recalculates exchange_rate inside reallocate_outreach_cash when zar_amount changed or rate is null", () => {
    const fnMatch = sql.match(
      /FUNCTION public\.reallocate_outreach_cash\([\s\S]*?AS \$\$([\s\S]*?)\$\$/
    );
    expect(fnMatch).not.toBeNull();
    const body = fnMatch![1];
    expect(body).toContain("zar_amount IS DISTINCT FROM e_zar OR exchange_rate IS NULL");
  });

  it("hub expenses form uses step='any' on Exchange Rate so 10-decimal DB rates never fail browser validation", () => {
    const tsx = readFileSync(
      path.join(ROOT, "src/app/(admin)/finance/outreach/[teamId]/expenses-tab.tsx"),
      "utf8"
    );
    expect(tsx).not.toContain('step="0.000001"');
    expect(tsx).toContain('step="any"');
  });
});

describe("outreach money fields hide spinner arrows (Carienke VN3)", () => {
  const files = [
    "src/app/(admin)/finance/outreach/[teamId]/expenses-tab.tsx",
    "src/app/(admin)/finance/outreach/[teamId]/payouts-tab.tsx",
    "src/app/(admin)/finance/outreach/[teamId]/budget-lines.tsx",
    "src/app/(admin)/finance/outreach/[teamId]/planner.tsx",
    "src/app/(admin)/finance/outreach/[teamId]/closeout-tab.tsx",
    "src/app/(admin)/finance/outreach/create-team-form.tsx",
  ];

  it("amount and rate fields on the Hub expense form (and other outreach money forms) use NumberInput", () => {
    const expenses = readFileSync(path.join(ROOT, files[0]), "utf8");
    expect(expenses).toContain("<NumberInput");
    expect(expenses).toContain("value={form.local_amount}");
    expect(expenses).toContain("value={form.zar_amount}");
    expect(expenses).toContain("value={form.exchange_rate}");
    // Those three money fields must not still be a raw type=number Input.
    expect(expenses).not.toMatch(/<Input[\s\S]*type="number"[\s\S]*value=\{form\.(local_amount|zar_amount|exchange_rate)\}/);
    for (const rel of files) {
      const src = readFileSync(path.join(ROOT, rel), "utf8");
      expect(src, rel).toContain('from "@/components/ui/number-input"');
    }
  });
});
