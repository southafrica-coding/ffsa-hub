import { createAdminClient } from "@/lib/supabase/admin";
import { getProgramPublicInfo } from "@/services/schools";
import { applyShareCard } from "@/lib/apply/apply-share";
import { OG_SIZE } from "@/lib/og/defaults";

export const runtime = "nodejs";
export const revalidate = 3600;
export const alt = "Apply · Fire & Fragrance South Africa";
export const size = OG_SIZE;

export default async function Image({
  params,
}: {
  params: Promise<{ programId: string }>;
}) {
  const { programId } = await params;
  const supabase = createAdminClient();
  const { data: program } = await getProgramPublicInfo(supabase, programId);
  return applyShareCard(program);
}
