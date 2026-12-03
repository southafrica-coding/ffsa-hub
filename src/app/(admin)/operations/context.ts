import "server-only";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isOpsHospitality, isOpsTeam } from "@/lib/operations/access";
import { listActiveUsers, listOpsTeam } from "@/services/operations";

/** Signed-in user, whether they're on the operations team / an admin, and who tasks can go to.
 *  `hospitality: true` also lets in Hospitality (migration 465) on the base map pages. */
export async function opsContext(options: { teamOnly: boolean; hospitality?: boolean }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const isTeam = await isOpsTeam(supabase, user.id);
  const isHospitality = isTeam || (options.hospitality ? await isOpsHospitality(supabase, user.id) : false);
  if (options.teamOnly && !isTeam && !(options.hospitality && isHospitality)) redirect("/dashboard");

  const { data: roles } = await supabase.from("user_roles").select("roles(name)").eq("user_id", user.id);
  const isAdmin = ((roles ?? []) as { roles: { name: string } | { name: string }[] | null }[]).some((r) =>
    (Array.isArray(r.roles) ? r.roles : [r.roles]).some((x) => x?.name === "admin" || x?.name === "super_admin")
  );

  const people = isTeam ? await opsPeople() : [];
  return { supabase, user, isTeam, isHospitality, isAdmin, people };
}

/** Who tasks and teams can be given to. Call only after an access check
 *  (the team, or a Visiting teams lead): it reads with the service role.
 *  Names and ids only leave the server — never the admin rows themselves. */
export async function opsPeople() {
  return (await listOpsTeam(createAdminClient())).map(({ id, name }) => ({ id, name }));
}

/** Every active Hub account, to say who lives in a room (465). Call only
 *  after the Hospitality check: it reads with the service role. Names and
 *  ids only, and whether Slack is linked (so the page can say who a room
 *  message won't reach) — never the Slack id or any other field. */
export async function hubPeople(): Promise<{ id: string; name: string; slack: boolean }[]> {
  const { data } = await listActiveUsers(createAdminClient());
  return ((data ?? []) as {
    id: string;
    display_name: string | null;
    slack_user_id: string | null;
    person: { first_name?: string; last_name?: string } | { first_name?: string; last_name?: string }[] | null;
  }[])
    .map((u) => {
      const p = Array.isArray(u.person) ? u.person[0] : u.person;
      const full = [p?.first_name, p?.last_name].filter(Boolean).join(" ");
      return { id: u.id, name: full || u.display_name || "Unnamed", slack: !!u.slack_user_id };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}
