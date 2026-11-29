import { fromResult, withPastor } from "@/lib/missio/availability/http";
import { adminClient, listSignups } from "@/lib/missio/serve-join/service";

export const dynamic = "force-dynamic";

export async function GET() {
  return withPastor(null, async (auth) => {
    const result = await listSignups(adminClient(), auth.orgId);
    return fromResult(result);
  });
}
