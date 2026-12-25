import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getEnrollmentById } from "@/services/schools";
import { listAssignmentsForProgram, listAttemptsForEnrollment } from "@/services/lms-assignments";
import { isClassroomEnrollment } from "@/lib/schools/lms-content";
import { buildStudentItems, type StudentAssignmentItem } from "@/lib/schools/lms-assignments";
import { Masthead } from "@/components/ffsa";
import { StudentMyGrades } from "@/components/schools/lms/student-my-grades";
import { StudentWaveBNav } from "@/components/schools/lms-wave-b/wave-b-shell";

export const dynamic = "force-dynamic";

export default async function StudentMyGradesPage({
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
          Please sign in to view your grades.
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
  let assignmentItems: StudentAssignmentItem[] = [];
  const { data: assignmentRows, error: assignmentsError } = await listAssignmentsForProgram(
    supabase,
    program.id,
    { includeUnpublished: false }
  );
  if (!assignmentsError) {
    const visible = (assignmentRows ?? []).filter((a) => a.published && a.course_published);
    const attempts = await listAttemptsForEnrollment(
      supabase,
      enrollmentId,
      visible.map((a) => a.id)
    );
    if (!attempts.error) {
      assignmentItems = buildStudentItems(visible, attempts.data ?? []);
    }
  }

  return (
    <div className="ffsa-screen overflow-x-hidden">
      <div className="border-b border-rule bg-bone px-5 py-2 md:px-8">
        <Link
          href={`/my-schools/${encodeURIComponent(enrollmentId)}`}
          className="inline-flex min-h-11 items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)] hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
          {program.code} · {program.name}
        </Link>
      </div>
      <Masthead context={`${program.code} · Classroom`} title="My grades" />
      <StudentWaveBNav enrollmentId={enrollmentId} active="grades" />
      <div className="pt-2">
        <StudentMyGrades enrollmentId={enrollmentId} items={assignmentItems} showSectionBar={false} />
      </div>
    </div>
  );
}
