import { loadServeFormConfig, saveServeFormConfig } from "@/lib/missio/serve-form-config-server";
import { fromResult, readJson, withPastor } from "@/lib/missio/availability/http";
import { pastorServeSignupsLimit } from "@/lib/missio/serve-join/limit";
import { adminClient } from "@/lib/missio/serve-join/service";

export const dynamic = "force-dynamic";

export async function GET() {
  return withPastor(null, async (auth) => {
    const result = await loadServeFormConfig(adminClient(), auth.orgId);
    return fromResult(result);
  });
}

export async function PUT(request: Request) {
  const parsed = await readJson(request);
  if (!parsed.ok) return parsed.response;
  return withPastor(null, async (auth) => {
    const limited = await pastorServeSignupsLimit(auth.user.id);
    if (limited) return limited;
    const result = await saveServeFormConfig(adminClient(), {
      orgId: auth.orgId,
      userId: auth.user.id,
      input: parsed.body,
    });
    return fromResult(result);
  });
}
