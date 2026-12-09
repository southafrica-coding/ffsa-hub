"use client";

import { useCallback, useEffect, useState } from "react";

import type { OkrHistoryEntry } from "@/types/okrs";
import { loadHistory } from "./dept-api";
import type { SaveFailure } from "./dept-model";

export type HistoryState =
  | { status: "loading" }
  | { status: "error"; kind: SaveFailure }
  | { status: "ready"; entries: OkrHistoryEntry[]; truncated: boolean };

/** One key result's department updates and edits, with a reload for after a post. */
export function useKrHistory(krId: string | null) {
  const [state, setState] = useState<HistoryState>({ status: "loading" });
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!krId) return;
    const ctrl = new AbortController();
    setState({ status: "loading" });
    loadHistory(krId, ctrl.signal).then((r) => {
      if (ctrl.signal.aborted) return;
      setState(r.ok ? { status: "ready", entries: r.entries, truncated: r.truncated } : { status: "error", kind: r.kind });
    });
    return () => ctrl.abort();
  }, [krId, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return { state, reload };
}
