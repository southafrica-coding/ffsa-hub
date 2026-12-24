import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireSignedIn } from "@/lib/departments/session";
import { sessionClient } from "@/lib/departments/load";
import { departmentHasTrainingLms } from "../has-training-lms";
import { loadTrainingLmsOverview } from "../_lib/load-training-lms";
import { NeedsGradingInbox } from "@/components/schools/lms/needs-grading-inbox";

export const metadata: Metadata = { title: "Needs grading · Training LMS" };
export const dynamic = "force-dynamic";

export default async function TrainingLmsGradingPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  if (!departmentHasTrainingLms(slug)) notFound();
  const search = await searchParams;
  const programParam = typeof search.program === "string" ? search.program : "all";
  const submissionParam = typeof search.submission === "string" ? search.submission : null;

  await requireSignedIn(`/departments/${slug}/lms/grading`);
  const supabase = await sessionClient();
  const overview = await loadTrainingLmsOverview(supabase);

  return (
    <NeedsGradingInbox
      slug={slug}
      initialQueue={overview.queue}
      schools={overview.schools.map((s) => ({
        programId: s.programId,
        programName: s.programName,
        programCode: s.programCode,
      }))}
      initialProgramId={programParam}
      initialSubmissionId={submissionParam}
    />
  );
}
