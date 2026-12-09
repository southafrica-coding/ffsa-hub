import { readJson, fromResult } from "@/lib/missio/availability/http";
import { serveJoinLimit } from "@/lib/missio/serve-join/limit";
import { adminClient, submitJoin } from "@/lib/missio/serve-join/service";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const limited = await serveJoinLimit(request, "write");
  if (limited) return limited;
  const parsed = await readJson(request);
  if (!parsed.ok) return parsed.response;
  const result = await submitJoin(adminClient(), { raw: null, body: parsed.body });
  return fromResult(result);
}
