import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { canManagePrayerSets } from "@/components/prayer-sets/access";
import { ManagerHome } from "@/components/prayer-sets/manager-home";
import { NotAllowed } from "./not-allowed";

export const dynamic = "force-dynamic";

export default async function PrayerSetSchedulingPage({
  searchParams,
}: {
  searchParams?: Promise<{ tab?: string }>;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (!(await canManagePrayerSets(supabase, user.id))) return <NotAllowed />;
  const tab = (await searchParams)?.tab === "rotations" ? "rotations" : "eligible";
  return <ManagerHome initialTab={tab} />;
}
