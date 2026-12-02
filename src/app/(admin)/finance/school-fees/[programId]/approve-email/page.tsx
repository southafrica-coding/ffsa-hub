import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { canManageFinance } from "@/lib/api-auth";
import { Masthead } from "@/components/ffsa";
import { ApproveEmailScreen } from "./approve-email-screen";

// Approve and email: held and draft charges for a school whose billing emails
// are off (src/services/approve-and-email.ts). Finance only.
export default async function ApproveEmailPage({ params }: { params: Promise<{ programId: string }> }) {
  const { programId } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const canEdit = user ? await canManageFinance(supabase, user.id) : false;
  if (!canEdit) {
    return (
      <div className="ffsa-screen">
        <p className="px-5 py-8 text-sm text-destructive md:px-8">Finance access required.</p>
      </div>
    );
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const admin = createAdminClient() as any;
  const { data: program } = await admin
    .from("programs")
    .select("id, name, billing_emails_enabled, email_template_za_id")
    .eq("id", programId)
    .single();
  if (!program) {
    return (
      <div className="ffsa-screen">
        <p className="px-5 py-8 text-sm text-destructive md:px-8">School not found.</p>
      </div>
    );
  }
  const { data: tpl } = program.email_template_za_id
    ? await admin.from("invoice_email_templates").select("name").eq("id", program.email_template_za_id).maybeSingle()
    : { data: null };

  return (
    <div className="ffsa-screen">
      <Masthead
        context={`School fees · ${program.name}`}
        title="Approve and email"
        actions={
          <Link
            href={`/finance/school-fees/${programId}/students`}
            className="inline-flex min-h-11 items-center border border-ink px-3 py-2 font-mono text-[9px] font-bold uppercase tracking-[0.14em]"
          >
            &larr; Student billing
          </Link>
        }
      />
      <div className="px-3 py-5 sm:px-5 md:px-8 md:py-7">
        <ApproveEmailScreen programId={programId} emailsOn={program.billing_emails_enabled === true} templateHint={tpl?.name ?? null} />
      </div>
    </div>
  );
}
