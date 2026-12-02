import type { Metadata } from "next";
import { loadMissioSundayRunSheet } from "@/components/missio/sundays-data";
import { RunSheetView } from "@/components/missio/sundays-module/run-sheet-view";
import {
  runSheetStateFromResult,
  runSheetStateFromStatus,
  type RunSheetState,
} from "@/components/missio/sundays-module/run-sheet-state";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { absolute: "Run sheet · Sundays · Missio" },
};

/** Run sheet tab. #832's loader is the gate (the Sundays roles). Read-only. */
export default async function MissioSundaysRunSheetPage() {
  let state: RunSheetState;
  try {
    const out = await loadMissioSundayRunSheet();
    state = "response" in out ? runSheetStateFromStatus(out.response.status) : runSheetStateFromResult(out.result);
  } catch {
    state = { kind: "unavailable" };
  }
  return <RunSheetView state={state} />;
}
