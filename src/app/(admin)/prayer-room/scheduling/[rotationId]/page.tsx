import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { canManagePrayerSets } from "@/components/prayer-sets/access";
import { RotationWorkspace, type WorkspaceTab } from "@/components/prayer-sets/workspace";
import { NotAllowed } from "../not-allowed";

export const dynamic = "force-dynamic";

const TABS: WorkspaceTab[] = ["answers", "builder", "subs", "final"];

export default async function PrayerSetRotationPage({
  params,
  searchParams,
}: {
  params: Promise<{ rotationId: string }>;
  searchParams?: Promise<{ tab?: string }>;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (!(await canManagePrayerSets(supabase, user.id))) return <NotAllowed />;
  const { rotationId } = await params;
  const t = (await searchParams)?.tab as WorkspaceTab | undefined;
  return <RotationWorkspace rotationId={rotationId} initialTab={t && TABS.includes(t) ? t : "answers"} />;
}
