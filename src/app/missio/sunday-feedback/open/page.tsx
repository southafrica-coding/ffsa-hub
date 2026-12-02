import { notFound } from "next/navigation";
import { OpenLinkForm, OpenLinkState } from "@/components/missio/sunday-feedback/open-form";
import { OPEN_STATE_COPY } from "@/lib/missio/sunday-feedback/open-link/copy";
import { isOpenLinkEnabled } from "@/lib/missio/sunday-feedback/open-link/flags";
import { teamFromParam } from "@/lib/missio/sunday-feedback/open-link/team-param";
import { checkOpenSunday } from "@/lib/missio/sunday-feedback/open-link/window";
import { serviceDateLabel } from "@/lib/missio/sunday-feedback/server/schedule";

export const dynamic = "force-dynamic";

export { generateMetadata } from "./share-metadata";

/** /missio/sunday-feedback/open?sunday=YYYY-MM-DD — 404 while MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED is off. */
export default async function MissioSundayFeedbackOpenPage({
  searchParams,
}: {
  searchParams: Promise<{ sunday?: string | string[]; team?: string | string[] }>;
}) {
  if (!isOpenLinkEnabled()) notFound();
  const { sunday, team } = await searchParams;
  const day = checkOpenSunday(Array.isArray(sunday) ? sunday[0] : sunday);
  if (!day.ok) {
    const copy = OPEN_STATE_COPY[day.reason];
    return <OpenLinkState title={copy.title} body={copy.body} />;
  }
  return <OpenLinkForm sunday={day.sunday} serviceDateLabel={serviceDateLabel(day.sunday)} initialTeam={teamFromParam(team)} />;
}
