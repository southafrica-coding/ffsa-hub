import { Masthead } from "@/components/ffsa";
import { InterestPagesList } from "@/components/communications/interest/interest-pages-list";
import { interestAccess } from "./interest-access";

export const dynamic = "force-dynamic";

export default async function InterestPagesPage() {
  const { canManage } = await interestAccess();
  return (
    <div className="ffsa-screen">
      <Masthead context="Communications" title="Interest pages" />
      <div className="px-5 py-6 md:px-8 md:py-7">
        <InterestPagesList canManage={canManage} />
      </div>
    </div>
  );
}
