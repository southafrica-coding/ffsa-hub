// Token lookup for RFC 8058 one-click unsubscribe POSTs.
//
// The List-Unsubscribe URL carries the signed token in the query string
// (/api/email/unsubscribe?t=… or /api/unsubscribe/one-click?token=…).
// Some clients and link rewriters move or copy query parameters, so a POST
// may also carry the token in the urlencoded body. Accept either, preferring
// the query string, and accept both parameter names. The signature is still
// verified by verifyPrefsToken afterwards.

const NAMES = ["t", "token"] as const;

export async function oneClickTokenFrom(request: Request): Promise<string> {
  const params = new URL(request.url).searchParams;
  for (const name of NAMES) {
    const v = params.get(name)?.trim();
    if (v) return v;
  }
  if (request.method !== "POST") return "";
  const type = (request.headers.get("content-type") ?? "").toLowerCase();
  try {
    if (type.includes("application/x-www-form-urlencoded")) {
      const form = new URLSearchParams(await request.clone().text());
      for (const name of NAMES) {
        const v = form.get(name)?.trim();
        if (v) return v;
      }
    } else if (type.includes("application/json")) {
      const body = (await request.clone().json()) as Record<string, unknown> | null;
      for (const name of NAMES) {
        const v = body && typeof body[name] === "string" ? (body[name] as string).trim() : "";
        if (v) return v;
      }
    }
  } catch {
    // Unreadable body: treat as no token.
  }
  return "";
}
