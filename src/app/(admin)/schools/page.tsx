import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { canCreateProgram } from "@/lib/auth/schools-program-access";
import {
  canOpenSchools,
  programsVisibleOnSchoolsHome,
} from "@/lib/schools/program-staff-access";
import { adminNotesByResponse } from "@/lib/schools/admin-notes";
import { getPrograms } from "@/services/schools";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getApplicationStatusRows,
  getEnrollmentStatusRows,
  withEnrollmentUserEmails,
} from "@/services/schools-analytics";
import {
  APPLIED_APPLICATION_STATUSES,
  countStagesByProgram,
} from "@/lib/training/stage-counts";
import { getVisaAccess } from "@/lib/visas/access";
import {
  needsWrapUp,
  schoolEndDate,
  todayInJohannesburg,
  wrapUpNeedsYouCopy,
} from "@/lib/schools/wrap-up";
import { Masthead, NeedsYou, NeedsYouAction, Chip } from "@/components/ffsa";
import { ProgramsTable, type ProgramStats } from "./programs-table";
import { ApplicantPipeline, type NextIntake, type PipelineRow } from "./applicant-pipeline";
import { CreateProgramForm } from "./create-program-form";

const VIEWS = [
  ["active", "Active"],
  ["archived", "Archived"],
] as const;

// Applications nobody has decided on yet. These drive the page's one yellow
// band and the pipeline column — everything else has already been actioned.
// The same set the "Applied" number uses (lib/training/stage-counts).
const AWAITING_STATUSES: readonly string[] = APPLIED_APPLICATION_STATUSES;

// How many applicants the pipeline column lists before it stops. The band
// above it carries the true total, so the column can stay a readable length.
const PIPELINE_LIMIT = 8;

const DAY_MS = 86_400_000;

type CourseRow = {
  program_id: string;
  name: string;
  start_date: string | null;
  end_date: string | null;
};

type ApplicantInfo = { first_name?: string; last_name?: string } | null;

type UserIdentity = {
  first_name: string | null;
  last_name: string | null;
  preferred_name: string | null;
};

export default async function SchoolsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const supabase = await createClient();
  // Middleware already validated; read session from cookie.
  const { data: { session } } = await supabase.auth.getSession();
  const user = session?.user;
  if (!user) redirect("/login");

  const params = await searchParams;
  const statusFilter = params.status || "active";

  // Module access, or a program_staff seat (migration 304). Staff with no
  // other schools grant only see the schools they staff.
  const [access, programsResult, visaAccess] = await Promise.all([
    canOpenSchools(supabase, user.id),
    getPrograms(supabase, { status: statusFilter }),
    getVisaAccess(supabase, user.id),
  ]);
  // Visa-only staff (legal, say) reach Training through their visas.* grant.
  if (!access.open) redirect(visaAccess.open ? "/schools/visas" : "/dashboard");
  const { data: programs, error, count } = programsResult;

  if (error) {
    console.error("getPrograms error:", JSON.stringify(error, null, 2));
  }

  // getPrograms is untyped (`Client = any`). Passing that array straight into
  // a `{ id: string }` generic collapses the row and the table stops compiling.
  const allPrograms = (programs ?? []) as Array<{ id: string }>;
  const rows = programsVisibleOnSchoolsHome(allPrograms, access) as typeof programs;
  const shownCount = access.hasModuleAccess ? (count ?? rows.length) : rows.length;
  const ids: string[] = rows.map((p: { id: string }) => p.id);
  const has = ids.length > 0;

  // billing_courses and program_leaders are absent from the generated Database
  // types (the program page casts for the same reason), and the embedded
  // identity join widens the application row past what the typed client infers.
  // Same loose-client convention as src/services/schools.ts.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;

  // Everything below is scoped to the programs already on screen, so no panel
  // can contradict the chosen filter — and all four reads go through the
  // RLS-scoped client, so a viewer only ever tallies schools they can see.
  const [coursesResult, enrolResult, leadersResult, applicationsResult, stageApplications] =
    await Promise.all([
      has
        ? db
            .from("billing_courses")
            .select("program_id, name, start_date, end_date")
            .in("program_id", ids)
            .neq("status", "archived")
            .order("sequence", { ascending: true })
        : null,
      // Every live enrolment, paged to the end (a silent 1000-row cap would
      // read as a real number, and the counts need complete rows).
      has ? getEnrollmentStatusRows(db, ids) : null,
      has
        ? db.from("program_leaders").select("program_id").in("program_id", ids)
        : null,
      has
        ? db
            .from("application_responses")
            .select(
              "id, program_id, status, submitted_at, applicant_email, applicant_info, " +
                "users!application_responses_user_id_fkey(first_name, last_name, preferred_name)",
              { count: "exact" }
            )
            .in("program_id", ids)
            .in("status", AWAITING_STATUSES)
            .is("removed_at", null)
            // Oldest first: the applications that have waited longest are the
            // ones actually needing a decision.
            .order("submitted_at", { ascending: true })
            .limit(PIPELINE_LIMIT)
        : null,
      // Every live application (not just the awaiting ones), so each school's
      // applied / accepted / enrolled numbers can count each person once.
      has ? getApplicationStatusRows(db, ids) : null,
    ]);

  const courses = (coursesResult?.data ?? []) as CourseRow[];
  const programNames = new Map<string, string>(
    rows.map((p: { id: string; name: string }) => [p.id, p.name])
  );

  // Applied, accepted and enrolled per school: one shared definition, each
  // person counted once (lib/training/stage-counts). That needs the enrolled
  // users' emails, read with the service-role client, which is only built when
  // an application needs matching. If it cannot be built or the lookup fails the
  // counts are unavailable ("—"), never counted anyway: without the emails an
  // application and its enrolment read as two people. Same fail-closed rule as
  // the dashboard counts (api/schools/dashboard-analytics).
  const enrolWithEmails = await withEnrollmentUserEmails(
    createAdminClient,
    enrolResult?.data ?? [],
    stageApplications?.data ?? []
  );
  if (enrolWithEmails.error) {
    console.error("schools enrolment email lookup error:", enrolWithEmails.error.message);
  }
  const countsUnavailable = enrolWithEmails.error !== null;
  const enrolRows = enrolWithEmails.data;
  const stageCounts = countsUnavailable
    ? null
    : countStagesByProgram(stageApplications?.data ?? [], enrolRows, ids);
  // Wrap-up only concerns students marked enrolled (arrived) right now.
  const arrived = new Map<string, number>();
  for (const row of enrolRows) {
    if (row.status === "arrived") {
      arrived.set(row.program_id, (arrived.get(row.program_id) ?? 0) + 1);
    }
  }

  const staff = new Map<string, number>();
  for (const row of (leadersResult?.data ?? []) as { program_id: string }[]) {
    staff.set(row.program_id, (staff.get(row.program_id) ?? 0) + 1);
  }

  const today = todayInJohannesburg();
  const wrapUps: Array<{ id: string; name: string; text: string; href: string }> = [];
  const stats: Record<string, ProgramStats> = {};
  for (const program of rows as Array<{ id: string; name: string; wrapped_up_at?: string | null }>) {
    const endDate = schoolEndDate(courses.filter((c) => c.program_id === program.id));
    const arrivedCount = arrived.get(program.id) ?? 0;
    const due = needsWrapUp({
      endDate,
      wrappedUpAt: program.wrapped_up_at ?? null,
      arrivedCount,
      today,
    });
    if (due && endDate) {
      wrapUps.push({
        id: program.id,
        name: program.name,
        text: wrapUpNeedsYouCopy({ endDate, arrivedCount }),
        href: `/schools/${program.id}?wrapup=1`,
      });
    }
    const stages = stageCounts?.get(program.id);
    stats[program.id] = {
      applied: stageCounts ? (stages?.applied ?? 0) : null,
      accepted: stageCounts ? (stages?.accepted ?? 0) : null,
      enrolled: stageCounts ? (stages?.enrolled ?? 0) : null,
      staff: staff.get(program.id) ?? 0,
      term: termProgress(courses.filter((c) => c.program_id === program.id)),
      wrapUpHref: due ? `/schools/${program.id}?wrapup=1` : null,
    };
  }

  const awaiting = applicationsResult?.count ?? 0;
  const applicationRows = (applicationsResult?.data ?? []) as Array<{
    id: string;
    program_id: string;
    status: string;
    submitted_at: string | null;
    applicant_email: string | null;
    applicant_info: ApplicantInfo;
    users: UserIdentity | UserIdentity[] | null;
  }>;
  const leaderNotes = await adminNotesByResponse(
    db,
    applicationRows.map((row) => row.id)
  );
  const pipeline: PipelineRow[] = applicationRows.map((r) => ({
    id: r.id,
    programId: r.program_id,
    programName: programNames.get(r.program_id) ?? "—",
    name: applicantName(r),
    status: r.status,
    note: leaderNotes.get(r.id) ?? null,
    submittedAt: r.submitted_at,
  }));

  // Only offer a "review" destination when the band and the column are looking
  // at exactly the same, single school — with more schools in play (or more
  // applications than the column lists) there is no one right place to send you.
  const awaitingProgramIds = new Set(pipeline.map((r) => r.programId));
  const reviewHref =
    awaitingProgramIds.size === 1 && awaiting === pipeline.length
      ? `/schools/${[...awaitingProgramIds][0]}?tab=applicants`
      : null;

  return (
    <div className="ffsa-screen">
      <Masthead
        context={`Operations · ${shownCount} ${
          statusFilter === "archived" ? "archived " : ""
        }${shownCount === 1 ? "school" : "schools"}`}
        title="Training"
        actions={canCreateProgram(access.schools) ? <CreateProgramForm /> : undefined}
      />

      {/* The page's ONE yellow band. Never add a second. Wrap-up and
          waiting applications share it when both are due. */}
      {(wrapUps.length > 0 || awaiting > 0) && (
        <NeedsYou
          action={
            wrapUps.length === 1 ? (
              <NeedsYouAction href={wrapUps[0].href}>Wrap up this school</NeedsYouAction>
            ) : reviewHref ? (
              <NeedsYouAction href={reviewHref}>Review</NeedsYouAction>
            ) : undefined
          }
        >
          {[
            wrapUps.length === 1
              ? wrapUps[0].text
              : wrapUps.length > 1
                ? `${wrapUps.length} schools ended and still need outcomes recorded.`
                : null,
            awaiting > 0
              ? awaiting === 1
                ? "1 application is waiting on a decision"
                : `${awaiting} applications are waiting on a decision`
              : null,
          ]
            .filter(Boolean)
            .join(" ")}
        </NeedsYou>
      )}

      <div className="flex flex-wrap items-center gap-1.5 border-b border-rule bg-bone px-5 py-3 md:px-8">
        {VIEWS.map(([key, label]) => (
          <Link key={key} href={`/schools${key === "active" ? "" : `?status=${key}`}`}>
            <Chip active={statusFilter === key}>{label}</Chip>
          </Link>
        ))}
        {visaAccess.open && (
          <Link href="/schools/visas" className="ml-auto">
            <Chip>Visas</Chip>
          </Link>
        )}
      </div>

      <div className="px-5 py-6 md:px-8 md:py-7">
        <div className="grid gap-7 lg:grid-cols-[minmax(0,1fr)_380px]">
          <ProgramsTable
            programs={rows}
            statusFilter={statusFilter}
            stats={stats}
          />
          <ApplicantPipeline
            rows={pipeline}
            total={awaiting}
            nextIntake={nextIntake(courses, programNames)}
          />
        </div>
      </div>
    </div>
  );
}

/** Display name, in the order the applicants tab resolves it. */
function applicantName(r: {
  applicant_info: ApplicantInfo;
  applicant_email: string | null;
  users: UserIdentity | UserIdentity[] | null;
}) {
  // supabase-js infers this embed as object-or-array inconsistently; the
  // dashboard's registrations card normalises the same way.
  const u = Array.isArray(r.users) ? r.users[0] : r.users;
  if (u) {
    const name = `${u.first_name ?? ""} ${u.last_name ?? ""}`.trim();
    if (name) return name;
  }
  if (r.applicant_info) {
    const name = `${r.applicant_info.first_name ?? ""} ${r.applicant_info.last_name ?? ""}`.trim();
    if (name) return name;
  }
  return r.applicant_email ?? "—";
}

/**
 * Term progress for a school, derived from its dated courses: the term runs
 * from the earliest course start to the latest course end, and the phase is
 * whichever course contains today. A school with no dated courses gets nulls
 * and its row simply shows nothing — an undated term is not a term at 0%.
 */
function termProgress(courses: CourseRow[]): ProgramStats["term"] {
  const dated = courses.filter((c) => c.start_date && c.end_date);
  if (dated.length === 0) return null;

  const starts = dated.map((c) => Date.parse(`${c.start_date}T00:00:00`));
  const ends = dated.map((c) => Date.parse(`${c.end_date}T00:00:00`));
  const start = Math.min(...starts);
  const end = Math.max(...ends);
  if (!(end > start)) return null;

  const now = Date.now();
  const pct = Math.round(((now - start) / (end - start)) * 100);
  const current = dated.find(
    (c) =>
      Date.parse(`${c.start_date}T00:00:00`) <= now &&
      Date.parse(`${c.end_date}T00:00:00`) >= now
  );

  return {
    pct: Math.min(100, Math.max(0, pct)),
    phase: current?.name ?? null,
    // Only meaningful once the term has started; before that there is no week.
    week: now >= start && now <= end ? Math.floor((now - start) / DAY_MS / 7) + 1 : null,
  };
}

/** The next course that has not started yet, across the schools on screen. */
function nextIntake(
  courses: CourseRow[],
  programNames: Map<string, string>
): NextIntake {
  const today = new Date().toISOString().split("T")[0];
  const upcoming = courses
    .filter((c) => c.start_date && c.start_date > today)
    .sort((a, b) => (a.start_date! < b.start_date! ? -1 : 1));
  const next = upcoming[0];
  if (!next) return null;

  return {
    courseName: next.name,
    programName: programNames.get(next.program_id) ?? "—",
    startDate: next.start_date!,
    daysAway: Math.max(
      0,
      Math.round((Date.parse(`${next.start_date}T00:00:00`) - Date.now()) / DAY_MS)
    ),
  };
}
