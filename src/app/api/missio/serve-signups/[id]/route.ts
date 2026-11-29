import { fromResult, readJson, withPastor } from "@/lib/missio/availability/http";
import { pastorServeSignupsLimit } from "@/lib/missio/serve-join/limit";
import { adminClient, updateSignupStatus } from "@/lib/missio/serve-join/service";
import type { SignupStatus } from "@/lib/missio/serve-join/types";

export const dynamic = "force-dynamic";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const parsed = await readJson(request);
  if (!parsed.ok) return parsed.response;
  const status = (parsed.body as { status?: SignupStatus }).status;
  return withPastor(null, async (auth) => {
    const limited = await pastorServeSignupsLimit(auth.user.id);
    if (limited) return limited;
    const result = await updateSignupStatus(adminClient(), auth.orgId, id, status as SignupStatus);
    return fromResult(result);
  });
}
