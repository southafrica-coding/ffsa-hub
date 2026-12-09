"use client";

// One hook for every Building Access screen. LIVE: post, then refresh the
// server page. DEMO: post the demo state with the action, keep what comes
// back in this tab's sessionStorage. Demo never touches the database.

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { demoSeed, withPersona } from "@/lib/operations/building-access/demo";
import type { DemoPersona, Snapshot } from "@/lib/operations/building-access/types";
import { ACCESS_API_PATH } from "@/lib/operations/building-access/paths";

export const DEMO_STORAGE_KEY = "ffsa.ops-access.demo.v1";
/** The one Building Access endpoint (POST). */
export const ACCESS_API = ACCESS_API_PATH;

export type AccessMode = "demo" | "live";

function readDemo(): Snapshot | null {
  try {
    const raw = window.sessionStorage.getItem(DEMO_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Snapshot) : null;
  } catch {
    return null;
  }
}

function saveDemo(s: Snapshot) {
  try {
    window.sessionStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(s));
  } catch {
    // Storage full or blocked: the demo still works until reload.
  }
}

export function useAccess({ apiPath = ACCESS_API, mode, initial, offline }: { apiPath?: string; mode: AccessMode; initial: Snapshot; offline?: boolean }) {
  const router = useRouter();
  const [snap, setSnap] = useState<Snapshot>(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    if (mode !== "demo") {
      setSnap(initial);
      return;
    }
    const saved = readDemo();
    if (saved) setSnap(saved);
  }, [mode, initial]);

  const update = useCallback(
    (next: Snapshot) => {
      setSnap(next);
      if (mode === "demo") saveDemo(next);
    },
    [mode]
  );

  const act = useCallback(
    async (action: string, fields: Record<string, unknown> = {}, ok?: string): Promise<boolean> => {
      setBusy(action);
      setError(null);
      setDone(null);
      if (offline) {
        setBusy(null);
        setError("Screenshot mode: actions are off.");
        return false;
      }
      try {
        const res = await fetch(apiPath, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(mode === "demo" ? { action, ...fields, demoState: snap } : { action, ...fields }),
        });
        const json = await res.json().catch(() => ({}));
        if (mode === "demo" && json.demoState) update(json.demoState as Snapshot);
        if (!res.ok) {
          setError(json.error ?? "Something went wrong. Nothing changed.");
          // r8: an alarm press can fail after Olarm acted ("sent, but the alarm
          // shows…"): reload so the page shows the state the server read back.
          if (mode === "live" && action === "alarm") router.refresh();
          return false;
        }
        if (ok) setDone(ok);
        if (mode === "live") router.refresh();
        return true;
      } catch {
        setError("Couldn't reach the Hub. Nothing changed.");
        return false;
      } finally {
        setBusy(null);
      }
    },
    [apiPath, mode, snap, update, router, offline]
  );

  const setPersona = useCallback((p: DemoPersona) => update(withPersona(snap, p)), [snap, update]);
  const resetDemo = useCallback(() => update(demoSeed(snap.demo?.persona ?? "admin")), [snap, update]);

  return { snap, mode, act, busy, error, done, setError, setPersona, resetDemo };
}

export type AccessApi = ReturnType<typeof useAccess>;
