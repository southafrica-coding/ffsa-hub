import "server-only";
import { redirect } from "next/navigation";
import { MISSIO_PEOPLE_ROLES, MISSIO_SLUG, requireOrgRole } from "@/lib/missio/access";
import { loginRedirectHref, type LoginSearchParams } from "./login-redirect";

/**
 * Gate for the pastor-only Sundays tabs (Volunteers, Team feedback). Signed
 * out goes to sign-in and back to this page; anyone else is sent back to
 * This Sunday, where their tab set has no such tab.
 */
export async function requireSundaysPastor(path: string, searchParams?: LoginSearchParams): Promise<void> {
  const access = await requireOrgRole(MISSIO_SLUG, MISSIO_PEOPLE_ROLES);
  if ("response" in access) {
    if (access.response.status === 401) redirect(loginRedirectHref(path, searchParams));
    redirect("/missio/sundays");
  }
}
