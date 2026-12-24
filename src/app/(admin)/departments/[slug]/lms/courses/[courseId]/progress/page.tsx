import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireSignedIn } from "@/lib/departments/session";
import { StaffCourseProgress } from "@/components/schools/lms-wave-b/staff-course-progress";

export const metadata: Metadata = { title: "Student progress · Training LMS" };
export const dynamic = "force-dynamic";

export default async function TrainingLmsCourseProgressPage({
  params,
}: {
  params: Promise<{ slug: string; courseId: string }>;
}) {
  const { slug, courseId } = await params;
  if (slug !== "training") notFound();
  await requireSignedIn(`/departments/${slug}/lms/courses/${courseId}/progress`);

  return <StaffCourseProgress slug={slug} courseId={courseId} />;
}
