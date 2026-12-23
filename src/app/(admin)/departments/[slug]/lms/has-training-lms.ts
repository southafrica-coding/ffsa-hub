/**
 * Training owns the Classroom / LMS service.
 * Keeps the department home link scoped strictly to Training without
 * touching other departments or failing if LMS tables are unavailable.
 */
export const TRAINING_DEPARTMENT_SLUG = "training";

export function departmentHasTrainingLms(slug: string): boolean {
  return slug === TRAINING_DEPARTMENT_SLUG;
}

export function trainingLmsPaths(slug: string = TRAINING_DEPARTMENT_SLUG) {
  const base = `/departments/${encodeURIComponent(slug)}/lms`;
  return {
    home: base,
    grading: `${base}/grading`,
    gradebookIndex: `${base}/gradebook`,
    gradebook: (programId: string) => `${base}/gradebook/${encodeURIComponent(programId)}`,
  };
}
