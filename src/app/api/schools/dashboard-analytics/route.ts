import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSchoolsCountScopes } from "@/lib/auth/schools-count-scopes";
import {
  getApplicationStatusRows,
  getEnrollmentStatusRows,
  getScopedPrograms,
  withEnrollmentUserEmails,
  type ApplicationRow,
  type EnrollmentRow,
} from "@/services/schools-analytics";
import {
  acceptanceRate,
  addStageCounts,
  countStagesByProgram,
  enrollmentRate,
} from "@/lib/training/stage-counts";

// Serves BOTH dashboard schools widgets (counts + pipeline) from one
// aggregation pass, so the two never double-query the same tables.
//
// Every number here comes from lib/training/stage-counts: each person is in
// exactly one stage (applied, accepted, enrolled, ...), so the stages add up to
// the total and "enrolled" can never be bigger than the people who got in.
//
// This is the server-side half of the two-layer permission model: whatever a
// user's saved layout claims, they get data for exactly the programs
// `getSchoolsCountScopes` grants them, at the detail level it grants.

type ProgramRow = { id: string; name: string; code: string };

export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const { globalLevel, programLevels } = await getSchoolsCountScopes(
    supabase,
    user.id
  );

  const scopedIds = Object.keys(programLevels);
  if (globalLevel === null && scopedIds.length === 0) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { data: programs, error: programsError } = await getScopedPrograms(
    supabase,
    globalLevel !== null ? null : scopedIds
  );
  if (programsError) {
    return NextResponse.json({ error: programsError.message }, { status: 500 });
  }

  const programRows = (programs ?? []) as ProgramRow[];
  const programIds = programRows.map((p) => p.id);

  if (programIds.length === 0) {
    return NextResponse.json({
      programs: [],
      totals: null,
      canSeeAll: globalLevel !== null,
    });
  }

  const [appsResult, enrolResult] = await Promise.all([
    getApplicationStatusRows(supabase, programIds),
    getEnrollmentStatusRows(supabase, programIds),
  ]);
  if (appsResult.error) {
    return NextResponse.json({ error: appsResult.error.message }, { status: 500 });
  }
  if (enrolResult.error) {
    return NextResponse.json({ error: enrolResult.error.message }, { status: 500 });
  }

  // Tie a public application (email, no user id) to the enrolled person's
  // account, so one person is never counted as both accepted and enrolled.
  const enrolments = await withEnrollmentUserEmails(
    createAdminClient(),
    enrolResult.data as EnrollmentRow[],
    appsResult.data as ApplicationRow[]
  );
  if (enrolments.error) {
    return NextResponse.json({ error: enrolments.error.message }, { status: 500 });
  }

  const stagesByProgram = countStagesByProgram(
    appsResult.data as ApplicationRow[],
    enrolments.data,
    programIds
  );

  // The raw application status breakdown (management view only).
  const byStatus = new Map<string, Record<string, number>>(
    programIds.map((id) => [id, {}])
  );
  for (const row of appsResult.data as ApplicationRow[]) {
    const counts = byStatus.get(row.program_id);
    if (counts) counts[row.status] = (counts[row.status] ?? 0) + 1;
  }

  const payload = programRows.map((program) => {
    const stages = stagesByProgram.get(program.id)!;
    // "view"-level grants see headcounts only; the per-status breakdown is a
    // management view, so it is omitted from the payload entirely rather than
    // hidden in the UI.
    const level = globalLevel ?? programLevels[program.id] ?? "view";
    return {
      id: program.id,
      name: program.name,
      code: program.code,
      stages,
      acceptanceRate: acceptanceRate(stages),
      enrollmentRate: enrollmentRate(stages),
      byStatus: level === "manage" ? (byStatus.get(program.id) ?? {}) : null,
    };
  });

  // Aggregate strip, for viewers who can see every program. Rates are
  // recomputed from summed counts — averaging per-program percentages would
  // weight a 3-applicant school the same as a 300-applicant one.
  const combined = addStageCounts(stagesByProgram.values());

  return NextResponse.json({
    programs: payload,
    totals:
      globalLevel !== null
        ? {
            stages: combined,
            acceptanceRate: acceptanceRate(combined),
            enrollmentRate: enrollmentRate(combined),
          }
        : null,
    canSeeAll: globalLevel !== null,
  });
}
