import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { requireSignedIn } from "@/lib/departments/session";
import { sessionClient } from "@/lib/departments/load";
import { departmentHasTrainingLms, trainingLmsPaths } from "../has-training-lms";
import { loadTrainingLmsOverview } from "../_lib/load-training-lms";
import { TrainingLmsHeader } from "@/components/schools/lms/training-lms-nav";

export const metadata: Metadata = { title: "Gradebook · Training LMS" };
export const dynamic = "force-dynamic";

export default async function TrainingLmsGradebookIndexPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  if (!departmentHasTrainingLms(slug)) notFound();
  const paths = trainingLmsPaths(slug);

  await requireSignedIn(paths.gradebookIndex);
  const supabase = await sessionClient();
  const overview = await loadTrainingLmsOverview(supabase);

  if (overview.schools.length > 0) {
    redirect(paths.gradebook(overview.schools[0].programId));
  }

  return (
    <div className="ffsa-screen overflow-x-hidden">
      <TrainingLmsHeader
        slug={slug}
        active="gradebook"
        context="Training · Gradebook"
        title="Gradebook"
        needsGradingCount={0}
      />
      <div className="px-5 py-8 md:px-8">
        <div className="border border-ink bg-white p-6">
          <p className="text-[15px] font-semibold">No school gradebooks yet</p>
          <p className="mt-1 text-sm text-[color:var(--text-secondary)]">
            Once a school has students and published assignments, its gradebook will appear here.
          </p>
          <Link
            href={paths.home}
            className="mt-4 inline-flex min-h-11 items-center border border-ink bg-ink px-4 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white"
          >
            Back to classrooms
          </Link>
        </div>
      </div>
    </div>
  );
}
