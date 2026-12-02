import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { loadMissioSundayRunSheet } from "@/components/missio/sundays-data";
import { RunSheetView } from "@/components/missio/sundays-module/run-sheet-view";
import { runSheetPageDecision } from "@/components/missio/sundays-module/run-sheet-state";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { absolute: "Run sheet · Sundays · Missio" },
};

/** Run sheet tab. #832's loader is the gate (the Sundays roles). Read-only. */
export default async function MissioSundaysRunSheetPage() {
  let decision: ReturnType<typeof runSheetPageDecision> | { state: { kind: "unavailable" } };
  try {
    // redirect() throws: decide first, then redirect outside this catch.
    decision = runSheetPageDecision(await loadMissioSundayRunSheet());
  } catch {
    decision = { state: { kind: "unavailable" } };
  }
  if ("redirectTo" in decision) redirect(decision.redirectTo);
  return <RunSheetView state={decision.state} />;
}
