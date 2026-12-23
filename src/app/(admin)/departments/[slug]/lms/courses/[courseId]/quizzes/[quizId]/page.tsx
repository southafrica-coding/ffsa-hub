import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireSignedIn } from "@/lib/departments/session";
import { StaffQuizDetail } from "@/components/schools/lms-wave-b/staff-quiz-detail";

export const metadata: Metadata = { title: "Quiz builder & grader · Training LMS" };
export const dynamic = "force-dynamic";

export default async function TrainingLmsQuizDetailPage({
  params,
}: {
  params: Promise<{ slug: string; courseId: string; quizId: string }>;
}) {
  const { slug, courseId, quizId } = await params;
  if (slug !== "training") notFound();
  await requireSignedIn(`/departments/${slug}/lms/courses/${courseId}/quizzes/${quizId}`);

  return <StaffQuizDetail slug={slug} courseId={courseId} quizId={quizId} />;
}
