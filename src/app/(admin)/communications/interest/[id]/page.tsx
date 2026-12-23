import { Masthead } from "@/components/ffsa";
import { InterestPageDetail } from "@/components/communications/interest/interest-page-detail";
import { listSendingIdentities } from "@/services/campaigns";
import { interestAccess } from "../interest-access";

export const dynamic = "force-dynamic";

export default async function InterestPageDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ saved?: string }>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const { supabase, canManage, canMessage } = await interestAccess();
  const identities = canMessage
    ? (((await listSendingIdentities(supabase)).data ?? []) as Array<{ id: string; display_name: string; from_email: string }>).map((i) => ({
        id: i.id,
        display_name: i.display_name,
        from_email: i.from_email,
      }))
    : [];
  return (
    <div className="ffsa-screen">
      <Masthead context="Communications · Interest pages" title="Sign-up page" />
      <div className="mx-auto max-w-3xl px-5 py-6 md:px-8 md:py-7">
        <InterestPageDetail pageId={id} canManage={canManage} canMessage={canMessage} identities={identities} saved={sp.saved === "1"} />
      </div>
    </div>
  );
}
