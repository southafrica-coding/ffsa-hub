import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireSignedIn } from "@/lib/departments/session";
import { sessionClient } from "@/lib/departments/load";
import { departmentHasTrainingLms, trainingLmsPaths } from "../../has-training-lms";
import { loadProgramGradebook, loadTrainingLmsOverview } from "../../_lib/load-training-lms";
import { GradebookView } from "@/components/schools/lms/gradebook-view";

export const metadata: Metadata = { title: "Gradebook · Training LMS" };
export const dynamic = "force-dynamic";

export default async function TrainingLmsProgramGradebookPage({
  params,
}: {
  params: Promise<{ slug: string; programId: string }>;
}) {
  const { slug, programId } = await params;
  if (!departmentHasTrainingLms(slug)) notFound();
  const paths = trainingLmsPaths(slug);

  await requireSignedIn(paths.gradebook(programId));
  const supabase = await sessionClient();
  const [gradebook, overview] = await Promise.all([
    loadProgramGradebook(supabase, programId),
    loadTrainingLmsOverview(supabase),
  ]);

  if (!gradebook) notFound();

  return (
    <GradebookView
      slug={slug}
      program={gradebook.program}
      schools={overview.schools.map((s) => ({
        programId: s.programId,
        programName: s.programName,
        programCode: s.programCode,
      }))}
      assignments={gradebook.assignments}
      rows={gradebook.rows}
      summary={gradebook.summary}
      loadError={gradebook.loadError}
    />
  );
}
