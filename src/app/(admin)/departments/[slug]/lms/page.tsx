import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireSignedIn } from "@/lib/departments/session";
import { sessionClient } from "@/lib/departments/load";
import { departmentHasTrainingLms } from "./has-training-lms";
import { loadTrainingLmsOverview } from "./_lib/load-training-lms";
import { TrainingLmsHome } from "@/components/schools/lms/training-lms-home";

export const metadata: Metadata = { title: "Classroom & LMS · Training" };
export const dynamic = "force-dynamic";

export default async function TrainingLmsHomePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  if (!departmentHasTrainingLms(slug)) notFound();
  await requireSignedIn(`/departments/${slug}/lms`);
  const supabase = await sessionClient();
  const overview = await loadTrainingLmsOverview(supabase);

  return <TrainingLmsHome slug={slug} overview={overview} />;
}
