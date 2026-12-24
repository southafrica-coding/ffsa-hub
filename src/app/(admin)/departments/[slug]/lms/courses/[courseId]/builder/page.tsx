import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireSignedIn } from "@/lib/departments/session";
import { CourseBuilder } from "@/components/schools/lms-wave-b/course-builder";

export const metadata: Metadata = { title: "Course builder · Training LMS" };
export const dynamic = "force-dynamic";

export default async function TrainingLmsCourseBuilderPage({
  params,
}: {
  params: Promise<{ slug: string; courseId: string }>;
}) {
  const { slug, courseId } = await params;
  if (slug !== "training") notFound();
  await requireSignedIn(`/departments/${slug}/lms/courses/${courseId}/builder`);

  return <CourseBuilder slug={slug} courseId={courseId} />;
}
