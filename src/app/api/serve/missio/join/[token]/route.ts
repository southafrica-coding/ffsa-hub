import { readJson, fromResult } from "@/lib/missio/availability/http";
import { serveJoinLimit } from "@/lib/missio/serve-join/limit";
import { adminClient, submitJoin } from "@/lib/missio/serve-join/service";
import { JOIN_TOKEN_PATTERN, hashJoinToken } from "@/lib/missio/serve-join/token";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const tokenHash = JOIN_TOKEN_PATTERN.test(token) ? hashJoinToken(token) : undefined;
  const limited = await serveJoinLimit(request, "write", tokenHash);
  if (limited) return limited;
  if (!tokenHash) {
    return fromResult({ ok: false, status: 404, code: "invalid_token", error: "This link doesn't work." });
  }
  const parsed = await readJson(request);
  if (!parsed.ok) return parsed.response;
  const result = await submitJoin(adminClient(), { raw: token, body: parsed.body });
  return fromResult(result);
}
