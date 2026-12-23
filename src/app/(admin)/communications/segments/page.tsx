import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { hasModuleAccess } from "@/lib/require-permission";
import { getCachedActiveLabels } from "@/lib/cached-reads";
import { getContactLists } from "@/services/contact-lists";
import { Masthead } from "@/components/ffsa";
import { SegmentBuilder } from "@/components/communications/segment-builder";

export default async function CommunicationsSegmentsPage({
  searchParams,
}: {
  searchParams: Promise<{ label?: string }>;
}) {
  const params = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const [canComms, canContacts] = await Promise.all([
    hasModuleAccess(supabase, user.id, "communications"),
    hasModuleAccess(supabase, user.id, "contacts"),
  ]);

  if (!canComms && !canContacts) {
    return (
      <div className="ffsa-screen">
        <Masthead
          context="Communications · Audience"
          title="Audience segments"
          actions={
            <Link href="/communications" className="chip hover:border-ink hover:text-ink">
              Back to Communications
            </Link>
          }
        />
        <div className="px-5 py-8 md:px-8">
          <div className="max-w-xl border border-ink bg-white p-6">
            <h2 className="text-base font-semibold text-ink">Restricted to Point leaders &amp; Comms / CRM admins</h2>
            <p className="mt-2 text-sm text-[color:var(--text-secondary)]">
              Audience segments read contact consent and label membership, so access is limited to Point leaders and Communications or CRM administrators.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const [{ data: rawLabels }, { data: rawLists }] = await Promise.all([
    getCachedActiveLabels(),
    getContactLists(supabase),
  ]);

  const labels = ((rawLabels ?? []) as Array<{ id: string; name: string }>).map((l) => ({
    id: l.id,
    name: l.name,
  }));
  const lists = ((rawLists ?? []) as Array<{ id: string; name: string }>).map((l) => ({
    id: l.id,
    name: l.name,
  }));

  return (
    <div className="ffsa-screen">
      <Masthead
        context="Communications · Audience"
        title="Audience segments"
        actions={
          <>
            <Link href="/communications" className="chip hover:border-ink hover:text-ink">
              Campaigns
            </Link>
            <Link href="/contacts" className="chip hover:border-ink hover:text-ink">
              Contacts
            </Link>
          </>
        }
      />

      <div className="px-5 py-6 md:px-8 md:py-7">
        <SegmentBuilder
          labels={labels}
          lists={lists}
          initialLabelId={params.label}
        />
      </div>
    </div>
  );
}
