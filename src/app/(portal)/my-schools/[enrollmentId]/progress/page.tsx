import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { getEnrollmentById } from "@/services/schools";
import { isClassroomEnrollment } from "@/lib/schools/lms-content";
import { Masthead } from "@/components/ffsa";
import { StudentMyProgress } from "@/components/schools/lms-wave-b/student-my-progress";

export const metadata: Metadata = { title: "My progress · My Schools" };
export const dynamic = "force-dynamic";

export default async function StudentMyProgressPage({
  params,
}: {
  params: Promise<{ enrollmentId: string }>;
}) {
  const { enrollmentId } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return (
      <div className="ffsa-screen">
        <Masthead context="Training" title="Sign in required" />
        <p className="px-5 py-8 text-sm text-[color:var(--text-secondary)] md:px-8">
          Please sign in to view your classroom progress.
        </p>
      </div>
    );
  }

  const { data: enrollment, error } = await getEnrollmentById(supabase, enrollmentId);
  if (error || !enrollment || enrollment.user_id !== user.id || !isClassroomEnrollment(enrollment)) {
    return (
      <div className="ffsa-screen">
        <Masthead context="Training" title="Not found" />
        <p className="px-5 py-8 text-sm text-[color:var(--text-secondary)] md:px-8">
          That enrolment could not be found.
        </p>
      </div>
    );
  }

  const program = enrollment.programs;
  return (
    <StudentMyProgress
      enrollmentId={enrollmentId}
      programLabel={`${program.code} · ${program.name}`}
    />
  );
}
