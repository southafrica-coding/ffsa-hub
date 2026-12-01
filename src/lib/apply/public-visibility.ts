/**
 * The public apply form's visibility rule, used by the page,
 * generateMetadata, and /apply/[programId]/opengraph-image so they
 * cannot drift.
 *
 * The form itself is only offered when the programme is active, applications
 * are open, and the deadline (if any) has not passed. Missing, inactive,
 * closed, or past-deadline programmes are hidden from the share card.
 */
export type PublicApplyProgram = {
  name?: string | null;
  code?: string | null;
  status?: string | null;
  application_open?: boolean | null;
  application_deadline?: string | null;
};

export type PublicApplyListing<T extends PublicApplyProgram> =
  | { kind: "open"; program: T }
  | { kind: "hidden" };

export function publicApplyListing<T extends PublicApplyProgram>(
  program: T | null | undefined,
  now: Date = new Date()
): PublicApplyListing<T> {
  if (!program) return { kind: "hidden" };
  const deadlinePassed = program.application_deadline
    ? new Date(program.application_deadline) < now
    : false;
  if (program.status !== "active" || !program.application_open || deadlinePassed) {
    return { kind: "hidden" };
  }
  return { kind: "open", program };
}
