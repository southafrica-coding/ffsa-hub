import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { MISSIO_SUNDAYS_ACCESS_ROLES } from "@/components/missio/access";
import { MissioSundays, MissioSundaysForbidden } from "@/components/missio/sundays";
import { loadSundaysBoard } from "@/components/missio/sundays-data";
import { canOpenSundayRoster } from "@/components/missio/sundays-types";
import { MISSIO_SLUG, requireOrgRole } from "@/lib/missio/access";
import { canSeeSundayFeedbackDebrief } from "@/lib/missio/sunday-feedback/roles";
import { missioSundayFeedbackEnabled } from "@/lib/missio/sunday-feedback/flags";
import { loadLastSundayDebrief } from "@/lib/missio/sunday-feedback/load";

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
  // loadLastSundayDebrief labels teams with debriefTeamLabel from invites.team_name.
  // Keep the signed-in user client so 472 RLS stays the gate. Do not pass a service client.
  const debrief =
    missioSundayFeedbackEnabled() && canSeeSundayFeedbackDebrief(access.roles)
      ? await loadLastSundayDebrief(access.orgId, { db: access.supabase })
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
