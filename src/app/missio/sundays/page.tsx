import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { MISSIO_SUNDAYS_ACCESS_ROLES } from "@/components/missio/access";
import { MissioSundays, MissioSundaysForbidden } from "@/components/missio/sundays";
import { loadSundaysBoard } from "@/components/missio/sundays-data";
import { canOpenSundayRoster } from "@/components/missio/sundays-types";
import { MISSIO_PEOPLE_ROLES, MISSIO_SLUG, requireOrgRole } from "@/lib/missio/access";
import { formatServiceDate, lastSundayOnOrBefore } from "@/lib/missio/sunday-feedback/dates";
import { missioSundayFeedbackEnabled } from "@/lib/missio/sunday-feedback/flags";
import type { SundayDebriefView } from "@/lib/missio/sunday-feedback/types";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { absolute: "Sundays · Missio" },
};

export default async function MissioSundaysPage() {
  const access = await requireOrgRole(MISSIO_SLUG, MISSIO_SUNDAYS_ACCESS_ROLES);
  if ("response" in access) {
    if (access.response.status === 401) redirect("/login");
    return <MissioSundaysForbidden />;
  }

  const view = await loadSundaysBoard();
  // Team notes moved to Volunteers → Team feedback; Sundays keeps a link card.
  // Shown only to people who can open that tab (the Volunteers pastor gate). No DB read here.
  const canOpenTeamFeedback = access.roles.some((role) => (MISSIO_PEOPLE_ROLES as readonly string[]).includes(role));
  const serviceDate = lastSundayOnOrBefore();
  const debrief: SundayDebriefView | null =
    missioSundayFeedbackEnabled() && canOpenTeamFeedback
      ? { serviceDate, serviceDateLabel: formatServiceDate(serviceDate), teams: [] }
      : null;
  if (!view.enabled) return <MissioSundays enabled={false} debrief={debrief} />;
  return (
    <MissioSundays
      enabled
      result={view.result}
      viewer={{ roles: access.roles }}
      canOpenRoster={canOpenSundayRoster(access.roles)}
      debrief={debrief}
    />
  );
}
