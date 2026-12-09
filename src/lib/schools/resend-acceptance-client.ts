// Browser side of "Resend acceptance email": the one request, with the
// route's `{ error: code }` answer turned into a value the screen can map.
// No server imports.

import { isResendAcceptanceErrorCode, type ResendAcceptanceErrorCode } from "@/lib/schools/resend-acceptance-codes";

export type ResendAcceptanceOutcome =
  | { ok: true; email: string | null }
  | { ok: false; code: ResendAcceptanceErrorCode; retryAfterSeconds: number | null };

export async function requestResendAcceptance(
  responseId: string,
  doFetch: typeof fetch = fetch
): Promise<ResendAcceptanceOutcome> {
  try {
    const res = await doFetch("/api/admin/resend-acceptance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ response_id: responseId }),
    });
    const data = (await res.json().catch(() => null)) as { error?: unknown; email?: unknown; retryAfterSeconds?: unknown } | null;
    if (res.ok) return { ok: true, email: typeof data?.email === "string" ? data.email : null };
    const code: ResendAcceptanceErrorCode = isResendAcceptanceErrorCode(data?.error) ? data.error : "server_error";
    const wait = typeof data?.retryAfterSeconds === "number" ? data.retryAfterSeconds : null;
    return { ok: false, code, retryAfterSeconds: wait };
  } catch {
    return { ok: false, code: "server_error", retryAfterSeconds: null };
  }
}
