import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { volunteersFeedbackRedirect } from "@/components/missio/sundays-module/tabs-model";
import { requireSundaysPastor } from "@/components/missio/sundays-module/pastor-gate";
import { VolunteersPage } from "@/components/missio/volunteers/volunteers-page";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { absolute: "Volunteers · Sundays · Missio" },
};

export default async function MissioSundaysVolunteersPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  await requireSundaysPastor();
  // Old /missio/volunteers?tab=feedback links land here after the 308; Team feedback is its own tab now.
  const { tab } = await searchParams;
  const bounce = volunteersFeedbackRedirect(tab);
  if (bounce) redirect(bounce);
  return <VolunteersPage />;
}
