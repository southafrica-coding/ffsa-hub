// Who may open the prayer set scheduling screens (server only).
//
// The database decides with can_manage_prayer_sets() (migration 516):
// prayer_set.schedule, or the existing prayer-room staff rule. Until 516 is
// applied that function doesn't exist, so fall back on isPrayerRoomStaff(),
// which is the staff half of the same rule. The API routes re-check on every
// call, so this only decides what to show.

import { isPrayerRoomStaff } from "@/lib/auth/prayer-room-access";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export async function canManagePrayerSets(supabase: Client, userId: string): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc("can_manage_prayer_sets");
    if (!error && typeof data === "boolean") return data;
  } catch {
    // fall through to the staff rule
  }
  try {
    return await isPrayerRoomStaff(supabase, userId);
  } catch {
    return false;
  }
}
