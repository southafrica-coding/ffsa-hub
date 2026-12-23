import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { AvailabilityForm } from "@/components/prayer-sets/availability-form";

export const dynamic = "force-dynamic";

// Any signed-in person: the API decides whether they're on the list for this
// rotation and whether the form is open. The availability gate exempts this path.
export default async function PrayerSetAvailabilityPage({ params }: { params: Promise<{ rotationId: string }> }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { rotationId } = await params;
  return <AvailabilityForm rotationId={rotationId} />;
}
