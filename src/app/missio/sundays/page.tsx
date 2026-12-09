import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { MISSIO_SUNDAYS_ACCESS_ROLES } from "@/components/missio/access";
import { MissioSundays, MissioSundaysForbidden } from "@/components/missio/sundays";
import { loadSundaysBoard } from "@/components/missio/sundays-data";
import { canOpenSundayRoster } from "@/components/missio/sundays-types";
import { loginRedirectHref } from "@/components/missio/sundays-module/login-redirect";
import { SUNDAYS_BASE } from "@/components/missio/sundays-module/tabs-model";
import { MISSIO_SLUG, requireOrgRole } from "@/lib/missio/access";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { absolute: "Sundays · Missio" },
};

/**
 * This Sunday tab. Team notes are their own tab now (/missio/sundays/feedback),
 * so this page no longer carries the debrief link card.
 */
export default async function MissioSundaysPage() {
  const access = await requireOrgRole(MISSIO_SLUG, MISSIO_SUNDAYS_ACCESS_ROLES);
  if ("response" in access) {
    if (access.response.status === 401) redirect(loginRedirectHref(SUNDAYS_BASE));
    return <MissioSundaysForbidden />;
  }

  const view = await loadSundaysBoard();
  if (!view.enabled) return <MissioSundays enabled={false} />;
  return (
    <MissioSundays
      enabled
      result={view.result}
      viewer={{ roles: access.roles }}
      canOpenRoster={canOpenSundayRoster(access.roles)}
    />
  );
}
