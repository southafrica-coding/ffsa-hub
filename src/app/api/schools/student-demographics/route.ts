import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSchoolsCountScopes } from "@/lib/auth/schools-count-scopes";
import { getCountryTierMap } from "@/services/school-billing";
import { getScopedPrograms, withEnrollmentUserEmails } from "@/services/schools-analytics";
import { resolveStagePeople } from "@/lib/training/stage-counts";
import {
  getEnrollmentPeople,
  getApplicantPeople,
  getUserDemographics,
  type ApplicantPerson,
  type EnrollmentPerson,
} from "@/services/schools-demographics";
import {
  addPerson,
  combineBreakdowns,
  emptyBreakdown,
  normaliseGender,
  rankCountries,
  type Breakdown,
  type Person,
  type Tier,
} from "@/lib/schools/demographics";

// Fee tier / nationality / gender breakdowns for the dashboard.
//
// The population is ONE deduped set: exactly the people the dashboard counts
// as Accepted or Enrolled (lib/training/stage-counts), each once. Applied,
// waitlisted, declined, withdrawn and left (dismissed / decided to leave)
// people are not in it, and an accepted application whose enrolment was
// dismissed does not count. So the three breakdowns total Accepted + Enrolled.
//
// On the service-role client, see the note in services/schools-demographics.ts.
// Scope is enforced here; only aggregate counts leave this handler.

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

  // Programs are resolved as the CALLER, so RLS still decides which programs
  // exist for them. The service-role client is used only for the demographic
  // rows hanging off these already-authorised program ids.
  const { data: programs, error: programsError } = await getScopedPrograms(
    supabase,
    globalLevel !== null ? null : scopedIds
  );
  if (programsError) {
    return NextResponse.json({ error: programsError.message }, { status: 500 });
  }

  const programRows = (programs ?? []) as Array<{
    id: string;
    name: string;
    code: string;
  }>;
  const programIds = programRows.map((p) => p.id);

  if (programIds.length === 0) {
    return NextResponse.json({ programs: [], population: null });
  }

  const admin = createAdminClient();

  const [enrolResult, applicantResult, tierMap] = await Promise.all([
    getEnrollmentPeople(admin, programIds),
    getApplicantPeople(admin, programIds),
    getCountryTierMap(supabase),
  ]);
  if (enrolResult.error) {
    return NextResponse.json({ error: enrolResult.error.message }, { status: 500 });
  }
  if (applicantResult.error) {
    return NextResponse.json(
      { error: applicantResult.error.message },
      { status: 500 }
    );
  }

  // The same people the dashboard counts as Accepted or Enrolled: one stage
  // each, matched across application and enrolment (lib/training/stage-counts),
  // so these widgets always add up to Accepted + Enrolled.
  const enrolWithEmails = await withEnrollmentUserEmails(
    () => admin,
    enrolResult.data as EnrollmentPerson[],
    applicantResult.data as ApplicantPerson[]
  );
  if (enrolWithEmails.error) {
    return NextResponse.json({ error: enrolWithEmails.error.message }, { status: 500 });
  }
  const peopleByProgram = resolveStagePeople(
    applicantResult.data as ApplicantPerson[],
    enrolWithEmails.data,
    programIds
  );
  const population = Array.from(peopleByProgram.values())
    .flat()
    .filter((p) => p.stage === "accepted" || p.stage === "enrolled");

  // One users lookup for everyone in the population.
  const userIds = Array.from(
    new Set(population.map((p) => p.userId).filter((id): id is string => !!id))
  );
  const usersResult = await getUserDemographics(admin, userIds);
  if (usersResult.error) {
    return NextResponse.json({ error: usersResult.error.message }, { status: 500 });
  }
  const userById = new Map(usersResult.data.map((u) => [u.id, u]));

  // Citizenship and gender captured on the application form (applicant_info)
  // are far more complete than the sparse users profile fields, and an
  // enrolment carries neither — so use any of the person's applications (any
  // status: they are the same human), then the users profile as a fallback.
  const byProgram = new Map<string, Breakdown>(
    programIds.map((id) => [id, emptyBreakdown()])
  );
  for (const person of population) {
    const apps = person.applications;
    const profile = person.userId ? userById.get(person.userId) : undefined;
    const nationality =
      apps.map((a) => a.applicant_info?.nationality?.trim()).find((n): n is string => !!n) ??
      profile?.nationality ??
      null;
    const gender =
      apps.map((a) => normaliseGender(a.applicant_info?.gender)).find((g) => !!g) ??
      normaliseGender(profile?.gender) ??
      null;
    const programId = (person.enrollment ?? apps[0])?.program_id;
    const target = programId ? byProgram.get(programId) : undefined;
    if (!target || !programId) continue;
    addPerson(target, { programId, nationality, gender } satisfies Person, tierMap as Record<string, Tier>);
  }

  const shape = (byProgram: Map<string, Breakdown>) => {
    const perProgram = programRows.map((p) => {
      const b = byProgram.get(p.id) ?? emptyBreakdown();
      return {
        id: p.id,
        name: p.name,
        code: p.code,
        total: b.total,
        tiers: b.tiers,
        genders: b.genders,
        // Full ranking per school; the widget decides how many to show.
        nationalities: rankCountries(b.nationalities, b.total),
      };
    });
    const overall = combineBreakdowns(Array.from(byProgram.values()));
    return {
      perProgram,
      overall: {
        total: overall.total,
        tiers: overall.tiers,
        genders: overall.genders,
        nationalities: rankCountries(overall.nationalities, overall.total),
      },
    };
  };

  return NextResponse.json({
    programs: programRows.map((p) => ({ id: p.id, name: p.name, code: p.code })),
    population: shape(byProgram),
  });
}
