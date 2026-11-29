import { fromResult, withPastor } from "@/lib/missio/availability/http";
import { pcoInviteSettings } from "@/lib/missio/serve-join/pco-invite";
import { adminClient, listSignups } from "@/lib/missio/serve-join/service";

export const dynamic = "force-dynamic";

export async function GET() {
  return withPastor(null, async (auth) => {
    const result = await listSignups(adminClient(), auth.orgId);
    if (!result.ok) return fromResult(result);
    return fromResult({ ok: true, body: { signups: result.body, pcoInvite: pcoInviteSettings() } });
  });
}
