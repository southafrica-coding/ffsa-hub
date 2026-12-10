import "server-only";

import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

// Carve-out of #852: the standalone pages' sign-in check, on main's own
// session client (no Departments viewer cache). Same rule as the
// Departments requireSignedIn: no session → /login (back here after), an
// inactive or missing account → 404. The middleware already does both;
// this is the page's own belt and braces.

export async function sessionClient() {
  return createClient();
}

export async function requireSignedIn(currentPath = "") {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(currentPath ? `/login?redirect=${encodeURIComponent(currentPath)}` : "/login");
  const { data } = await supabase.from("users").select("is_active").eq("id", user.id).maybeSingle();
  if (!data || data.is_active === false) notFound();
  return user;
}
