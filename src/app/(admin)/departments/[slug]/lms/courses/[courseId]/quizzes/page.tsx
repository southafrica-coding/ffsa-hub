import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireSignedIn } from "@/lib/departments/session";
import { StaffQuizzesIndex } from "@/components/schools/lms-wave-b/staff-quizzes-index";

export const metadata: Metadata = { title: "Course quizzes · Training LMS" };
export const dynamic = "force-dynamic";

export default async function TrainingLmsCourseQuizzesPage({
  params,
}: {
  params: Promise<{ slug: string; courseId: string }>;
}) {
  const { slug, courseId } = await params;
  if (slug !== "training") notFound();
  await requireSignedIn(`/departments/${slug}/lms/courses/${courseId}/quizzes`);

  return <StaffQuizzesIndex slug={slug} courseId={courseId} />;
}
