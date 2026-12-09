// The contact email in every booking message (Gideon, 1 Dec 2026): "they can respond to
// gideon@ffsouthafrica.com for now but that will change soon". Kept in Fleet settings
// (fleet_settings.notify.contactEmail) so it can be changed in Fleet → Settings without a
// deploy. Server only.

import { createAdminClient } from "@/lib/supabase/admin";

type Client = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- fleet_settings isn't in the generated types

import { DEFAULT_CONTACT_EMAIL } from "./contact-default";
export { DEFAULT_CONTACT_EMAIL };
export const isEmail = (s: unknown): s is string => typeof s === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim()) && s.trim().length <= 200;

export async function loadContactEmail(admin: Client = createAdminClient()): Promise<string> {
  try {
    const { data } = await admin.from("fleet_settings").select("notify").eq("id", "global").maybeSingle();
    const e = data?.notify?.contactEmail;
    return isEmail(e) ? e.trim() : DEFAULT_CONTACT_EMAIL;
  } catch {
    return DEFAULT_CONTACT_EMAIL;
  }
}
