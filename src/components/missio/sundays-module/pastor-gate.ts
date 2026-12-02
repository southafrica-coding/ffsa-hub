import "server-only";
import { redirect } from "next/navigation";
import { MISSIO_PEOPLE_ROLES, MISSIO_SLUG, requireOrgRole } from "@/lib/missio/access";

/**
 * Gate for the pastor-only Sundays tabs (Volunteers, Team feedback). Signed
 * out goes to sign-in; anyone else is sent back to This Sunday, where their
 * tab set has no such tab.
 */
export async function requireSundaysPastor(): Promise<void> {
  const access = await requireOrgRole(MISSIO_SLUG, MISSIO_PEOPLE_ROLES);
  if ("response" in access) {
    if (access.response.status === 401) redirect("/login");
    redirect("/missio/sundays");
  }
}
