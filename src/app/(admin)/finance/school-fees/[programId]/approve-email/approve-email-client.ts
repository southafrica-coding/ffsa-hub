// The screen's calls, in one place so the screen can be rendered against a
// stand-in (tests, screenshots) with no network.
import type { CandidateRow, SendResult, UnitPreview } from "@/services/approve-and-email";
import type { Rejected } from "@/lib/finance/approve-email";

export type { CandidateRow, SendResult, UnitPreview, Rejected };

export interface ApproveEmailClient {
  list(includeScheduled: boolean): Promise<CandidateRow[]>;
  preview(chargeIds: string[]): Promise<{ units: UnitPreview[]; rejected: Rejected[] }>;
  send(chargeIds: string[]): Promise<SendResult>;
  hold(chargeIds: string[], hold: boolean, reason?: string): Promise<{ changed: string[]; skipped: string[] }>;
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const json = await res.json().catch(() => ({ error: "The server sent a response the screen couldn't read." }));
  if (!res.ok) throw new Error(json.error || "That didn't work. Try again.");
  return json as T;
}

const postJson = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export function httpApproveEmailClient(programId: string): ApproveEmailClient {
  const base = "/api/finance/school-fees/approve-email";
  return {
    list: async (includeScheduled) =>
      (await call<{ rows: CandidateRow[] }>(`${base}?programId=${encodeURIComponent(programId)}${includeScheduled ? "&includeScheduled=1" : ""}`)).rows,
    preview: (chargeIds) => call(base, postJson({ programId, chargeIds, mode: "preview" })),
    send: (chargeIds) => call(base, postJson({ programId, chargeIds, mode: "send" })),
    hold: (chargeIds, hold, reason) =>
      call("/api/finance/school-fees/charge-hold", postJson({ programId, chargeIds, hold, ...(reason ? { reason } : {}) })),
  };
}
