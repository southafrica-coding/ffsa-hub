"use client";

import { useEffect, useState } from "react";
import { fetchFinanceSettings } from "@/lib/finance/base-receipts-client";
import { DepartmentMoneyNav } from "./receipts-ui-shared";

/** Department money tabs; the Finance link only appears for people who can open the Finance Control Center. */
export default function DepartmentMoneyNavWithFinance({ slug, current }: { slug: string; current: "receipts" | "budgets" }) {
  const [showFinance, setShowFinance] = useState(false);
  useEffect(() => {
    let alive = true;
    void fetchFinanceSettings().then((r) => {
      if (alive && r.ok) setShowFinance(true);
    });
    return () => {
      alive = false;
    };
  }, []);
  return <DepartmentMoneyNav slug={slug} current={current} showFinance={showFinance} />;
}
