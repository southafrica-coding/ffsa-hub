import { redirect } from "next/navigation";
import { Masthead } from "@/components/ffsa";
import { InterestPageWizard } from "@/components/communications/interest/interest-page-wizard";
import { getCachedActiveLabels } from "@/lib/cached-reads";
import { interestAccess } from "../interest-access";

export const dynamic = "force-dynamic";

export default async function NewInterestPage() {
  const { canManage } = await interestAccess();
  if (!canManage) redirect("/communications/interest");
  const { data } = await getCachedActiveLabels();
  const labels = ((data ?? []) as Array<{ id: string; name: string; color: string | null }>).map((l) => ({ id: l.id, name: l.name, color: l.color }));
  return (
    <div className="ffsa-screen">
      <Masthead context="Communications · Interest pages" title="New sign-up page" />
      <div className="mx-auto max-w-3xl px-5 py-6 md:px-8 md:py-7">
        {/* A new label is created by the server with the page (contract labelName). */}
        <InterestPageWizard labels={labels} canCreateLabel={canManage} />
      </div>
    </div>
  );
}
