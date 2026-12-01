// The two network calls the department page makes, wrapped so the components
// only ever see an outcome kind. The server's error text never reaches the
// screen: failures are mapped by HTTP status in dept-model.failureFromStatus.

import type { OkrHistoryEntry, OkrStatus } from "@/types/okrs";
import { failureFromStatus, type SaveFailure } from "./dept-model";

export type PostResult = { ok: true; at: string } | { ok: false; kind: SaveFailure };

/**
 * Post one department update. The existing check-in endpoint is the only
 * writer: status, an optional figure and an optional comment. The server
 * stamps the author for the audit line; nothing here names a person.
 */
export async function postDepartmentUpdate(
  krId: string,
  body: { status: OkrStatus; value: number | null; comment: string | null }
): Promise<PostResult> {
  let res: Response;
  try {
    res = await fetch(`/api/okrs/key-results/${encodeURIComponent(krId)}/checkins`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, kind: "network" };
  }
  if (!res.ok) return { ok: false, kind: failureFromStatus(res.status) };
  const data = (await res.json().catch(() => null)) as { checkin?: { created_at?: string } } | null;
  return { ok: true, at: data?.checkin?.created_at ?? new Date().toISOString() };
}

export type HistoryResult =
  | { ok: true; entries: OkrHistoryEntry[]; truncated: boolean }
  | { ok: false; kind: SaveFailure };

export async function loadHistory(krId: string, signal?: AbortSignal): Promise<HistoryResult> {
  let res: Response;
  try {
    res = await fetch(`/api/okrs/key-results/${encodeURIComponent(krId)}/history`, { signal });
  } catch {
    return { ok: false, kind: "network" };
  }
  if (!res.ok) return { ok: false, kind: failureFromStatus(res.status) };
  const data = (await res.json().catch(() => null)) as { entries?: OkrHistoryEntry[]; truncated?: boolean } | null;
  if (!data || !Array.isArray(data.entries)) return { ok: false, kind: "server" };
  return { ok: true, entries: data.entries, truncated: Boolean(data.truncated) };
}
