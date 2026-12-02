"use client";

import { useEffect, useState } from "react";
import type { Outbox } from "./outbox";

function browserOnline(): boolean {
  return typeof navigator === "undefined" ? true : navigator.onLine !== false;
}

/**
 * The outbox's "N waiting to send" count, plus whether the browser thinks it's online.
 * Flushes on mount (when online), whenever the browser comes back online, and every
 * `retryEveryMs` while something is waiting (a 5xx or a flaky network doesn't fire "online").
 */
export function useOutboxCount(
  outbox: Outbox | null,
  { retryEveryMs = 30_000 }: { retryEveryMs?: number | null } = {}
): { pending: number; online: boolean } {
  const [pending, setPending] = useState(0);
  const [online, setOnline] = useState(true);

  useEffect(() => {
    if (!outbox) return;
    let active = true;
    const unsubscribe = outbox.subscribe((count) => {
      if (active) setPending(count);
    });
    void outbox.pendingCount().then((count) => {
      if (active) setPending(count);
    });

    const flush = () => {
      void outbox.flush().catch(() => undefined);
    };
    const goOnline = () => {
      setOnline(true);
      flush();
    };
    const goOffline = () => setOnline(false);

    setOnline(browserOnline());
    if (browserOnline()) flush();
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      active = false;
      unsubscribe();
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, [outbox]);

  useEffect(() => {
    if (!outbox || pending === 0 || !retryEveryMs) return;
    const timer = window.setInterval(() => {
      if (browserOnline()) void outbox.flush().catch(() => undefined);
    }, retryEveryMs);
    return () => window.clearInterval(timer);
  }, [outbox, pending, retryEveryMs]);

  return { pending, online };
}
