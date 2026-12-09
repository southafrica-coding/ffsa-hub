// The holiday break dates from Fleet settings (server only). See closures.ts.

import { createAdminClient } from "@/lib/supabase/admin";
import { parseClosures, type Closure } from "./closures";

type Client = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- the Supabase generic is heavy, and fleet_settings isn't in the generated types

/** The closures in settings (read with the service role: they aren't private, and booking
 *  code runs for people without Fleet access). An error, or migration 470 not applied yet,
 *  reads as none, which behaves exactly as before the break existed. */
export async function loadClosures(admin: Client = createAdminClient()): Promise<Closure[]> {
  try {
    const { data, error } = await admin.from("fleet_settings").select("closures").eq("id", "global").maybeSingle();
    if (error) return [];
    return parseClosures(data?.closures);
  } catch {
    return [];
  }
}
