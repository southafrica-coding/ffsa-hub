import { createClient } from "@/lib/supabase/server";
import { getProgramById } from "@/services/schools";
import {
  getFeeStructuresByProgram,
  getStudentFeesByProgram,
  getProgramFeeSummary,
  getPaymentsByProgram,
} from "@/services/school-fees";
import { ProgramFeesDetail } from "./program-fees-detail";
import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { hydrateStudentIdentities, viewerHasFullFinance } from "@/lib/school-billing-hydration";

export default async function ProgramFeesPage({
  params,
}: {
  params: Promise<{ programId: string }>;
}) {
  const { programId } = await params;
  const supabase = await createClient();
  // Only full-finance viewers get student identities read with the service role.
  if (!(await viewerHasFullFinance(supabase))) redirect("/finance");

  const { data: program, error: programError } = await getProgramById(
    supabase,
    programId
  );

  if (programError || !program) {
    return (
      <div className="ffsa-screen">
        <p className="px-5 py-8 text-sm text-destructive md:px-8">Program not found.</p>
      </div>
    );
  }

  const [
    { data: feeStructures },
    { data: studentFees },
    { data: payments },
    summary,
  ] = await Promise.all([
    getFeeStructuresByProgram(supabase, programId),
    getStudentFeesByProgram(supabase, programId),
    getPaymentsByProgram(supabase, programId),
    getProgramFeeSummary(supabase, programId),
  ]);

  // Get enrolled students without fees (for tier assignment)
  const { data: enrollments, error: enrollError } = await supabase
    .from("enrollments")
    .select("id, user_id, status, users!enrollments_user_id_fkey(id, first_name, last_name, preferred_name, nationality)")
    .eq("program_id", programId)
    .in("status", ["active", "on_hold"]);

  if (enrollError) {
    console.error("Failed to fetch enrollments:", enrollError.message);
  }

  // users embeds are null for non-admin finance viewers (users RLS); hydrate them.
  const admin = createAdminClient();
  type WithUser = { user_id?: string | null; users?: unknown };
  const hydratedEnrollments = await hydrateStudentIdentities(admin, (enrollments ?? []) as WithUser[]);
  const hydratedFees = await hydrateStudentIdentities(admin, (studentFees ?? []) as WithUser[]);
  type PaymentRow = { student_fees?: (WithUser & Record<string, unknown>) | null };
  const paymentRows = (payments ?? []) as PaymentRow[];
  const hydratedPaymentFees = await hydrateStudentIdentities(
    admin,
    paymentRows.map((p) => p.student_fees).filter((f): f is WithUser & Record<string, unknown> => !!f)
  );
  const feeList = paymentRows.map((p) => p.student_fees).filter(Boolean);
  const hydratedByFee = new Map(feeList.map((f, i) => [f, hydratedPaymentFees[i]]));
  const hydratedPayments = paymentRows.map((p) =>
    p.student_fees ? { ...p, student_fees: hydratedByFee.get(p.student_fees) ?? p.student_fees } : p
  );

  const feeEnrollmentIds = new Set(
    (studentFees ?? []).map((f: { enrollment_id: string }) => f.enrollment_id)
  );
  const studentsWithoutFees = ((hydratedEnrollments ?? []) as Array<{ id: string }>).filter(
    (e: { id: string }) => !feeEnrollmentIds.has(e.id)
  );

  // No wrapper: ProgramFeesDetail's root is this screen's root, and the
  // "Billing schedules" link lives in that component's masthead.
  return (
    <ProgramFeesDetail
      program={program}
      feeStructures={feeStructures ?? []}
      studentFees={(hydratedFees ?? []) as typeof studentFees}
      countryTiers={[]}
      payments={hydratedPayments as typeof payments}
      studentsWithoutFees={studentsWithoutFees as unknown as Parameters<typeof ProgramFeesDetail>[0]["studentsWithoutFees"]}
      summary={summary}
    />
  );
}
