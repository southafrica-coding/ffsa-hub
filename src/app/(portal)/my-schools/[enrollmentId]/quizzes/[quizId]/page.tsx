import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { getEnrollmentById } from "@/services/schools";
import { isClassroomEnrollment } from "@/lib/schools/lms-content";
import { Masthead } from "@/components/ffsa";
import { StudentQuizRunner } from "@/components/schools/lms-wave-b/student-quiz-runner";

export const metadata: Metadata = { title: "Quiz · My Schools" };
export const dynamic = "force-dynamic";

export default async function StudentQuizPage({
  params,
}: {
  params: Promise<{ enrollmentId: string; quizId: string }>;
}) {
  const { enrollmentId, quizId } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return (
      <div className="ffsa-screen">
        <Masthead context="Training" title="Sign in required" />
        <p className="px-5 py-8 text-sm text-[color:var(--text-secondary)] md:px-8">
          Please sign in to take this quiz.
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
    <StudentQuizRunner
      enrollmentId={enrollmentId}
      quizId={quizId}
      programLabel={`${program.code} · ${program.name}`}
    />
  );
}
