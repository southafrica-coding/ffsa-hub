import { CanvasCourseModules } from "@/components/schools/lms/canvas-course-modules";
import type { LmsCourseTree } from "@/lib/schools/lms-content";
import type { StudentAssignmentItem } from "@/lib/schools/lms-assignments";

// Canvas-style Classroom module list for an enrolled student.
// Replaces nested <details> accordions with clean module sections and
// focused lesson pages with Previous/Next navigation and inline assignments.
export function ClassroomSection({
  enrollmentId,
  courses,
  assignments = [],
}: {
  enrollmentId: string;
  courses: LmsCourseTree[];
  assignments?: StudentAssignmentItem[];
}) {
  return (
    <CanvasCourseModules
      enrollmentId={enrollmentId}
      courses={courses}
      assignments={assignments}
    />
  );
}
