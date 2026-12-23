import { redirect } from "next/navigation";
import { Masthead } from "@/components/ffsa";
import { InterestPageEditor } from "@/components/communications/interest/interest-page-editor";
import { interestAccess } from "../../interest-access";

export const dynamic = "force-dynamic";

export default async function EditInterestPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { canManage } = await interestAccess();
  if (!canManage) redirect(`/communications/interest/${id}`);
  return (
    <div className="ffsa-screen">
      <Masthead context="Communications · Interest pages" title="Edit sign-up page" />
      <div className="mx-auto max-w-3xl px-5 py-6 md:px-8 md:py-7">
        <InterestPageEditor pageId={id} />
      </div>
    </div>
  );
}
