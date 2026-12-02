import { MISSIO_SUNDAYS_ACCESS_ROLES } from "@/components/missio/access";
import { SundaysTabs } from "@/components/missio/sundays-module/sundays-tabs";
import { sundaysTabsFor } from "@/components/missio/sundays-module/tabs-model";
import { MISSIO_PEOPLE_ROLES, MISSIO_SLUG, requireOrgRole } from "@/lib/missio/access";
import { sundayFeedbackSummaryActive } from "@/lib/missio/sunday-feedback/flags";

/**
 * The Sundays module: This Sunday · Run sheet · Volunteers · Team feedback.
 * Tabs show only for the Sundays gate; Volunteers and Team feedback only for
 * pastors. Each page still runs its own gate.
 */
export default async function MissioSundaysLayout({ children }: { children: React.ReactNode }) {
  const access = await requireOrgRole(MISSIO_SLUG, MISSIO_SUNDAYS_ACCESS_ROLES);
  if ("response" in access) return children;
  const pastor = access.roles.some((role) => (MISSIO_PEOPLE_ROLES as readonly string[]).includes(role));
  const tabs = sundaysTabsFor({ pastor, feedback: sundayFeedbackSummaryActive() }).map((tab) => tab.key);
  return (
    <>
      <SundaysTabs tabs={tabs} />
      {children}
    </>
  );
}
