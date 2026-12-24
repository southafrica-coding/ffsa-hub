import { createClient } from "@/lib/supabase/server";
import { getEnrollmentById } from "@/services/schools";
import { getProgramClassroom } from "@/services/lms-content";
import { listAssignmentsForProgram, listAttemptsForEnrollment } from "@/services/lms-assignments";
import { isClassroomEnrollment, publishedOnly, type LmsCourseTree } from "@/lib/schools/lms-content";
import { buildStudentItems, type StudentAssignmentItem } from "@/lib/schools/lms-assignments";
import { flattenCourseLessons, getLessonNavigation } from "@/lib/schools/lms-wave-a";
import { CanvasLessonReader } from "@/components/schools/lms/canvas-lesson-reader";
import { Masthead } from "@/components/ffsa";

export const dynamic = "force-dynamic";

export default async function StudentLessonPage({
  params,
}: {
  params: Promise<{ enrollmentId: string; lessonId: string }>;
}) {
  const { enrollmentId, lessonId } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return (
      <div className="ffsa-screen">
        <Masthead context="Training" title="Sign in required" />
        <p className="px-5 py-8 text-sm text-[color:var(--text-secondary)] md:px-8">
          Please sign in to view your classroom lessons.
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
          That classroom lesson could not be found.
        </p>
      </div>
    );
  }

  const program = enrollment.programs;
  let courses: LmsCourseTree[] = [];
  let assignmentItems: StudentAssignmentItem[] = [];

  const [classroomRes, assignmentsRes] = await Promise.all([
    getProgramClassroom(supabase, program.id, { includeUnpublished: false }),
    listAssignmentsForProgram(supabase, program.id, { includeUnpublished: false }),
  ]);

  if (!classroomRes.error) {
    courses = publishedOnly(classroomRes.data ?? []);
  }
  if (!assignmentsRes.error) {
    const visible = (assignmentsRes.data ?? []).filter((a) => a.published && a.course_published);
    const attempts = await listAttemptsForEnrollment(
      supabase,
      enrollmentId,
      visible.map((a) => a.id)
    );
    if (!attempts.error) {
      assignmentItems = buildStudentItems(visible, attempts.data ?? []);
    }
  }

  const { lessons } = flattenCourseLessons(courses, assignmentItems);
  const nav = getLessonNavigation(lessons, lessonId);

  return (
    <CanvasLessonReader
      enrollmentId={enrollmentId}
      programName={program.name}
      programCode={program.code}
      nav={nav}
    />
  );
}
