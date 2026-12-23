import { createClient } from "@/lib/supabase/server";
import { isPrayerRoomStaff, isPrayerRoomEvaluator, canViewDirectory } from "@/lib/auth/prayer-room-access";
import { getPendingApplicationCount } from "@/services/prayer-room";
import { countBookingSuggestions } from "@/services/prayer-room-booking-suggestions";
import { createAdminClient } from "@/lib/supabase/admin";
import { getMemberFlags, listEvaluators } from "@/services/prayer-room-members";
import type { FunnelEvaluatorOption } from "@/lib/prayer-worship/wave4-types";
import { canManagePrayerSets } from "@/components/prayer-sets/access";
import PrayerRoomClient from "../prayer-room-client";
import type { TabKey } from "../components/chrome";

const LINKABLE_TABS: TabKey[] = ["week", "day", "burns", "pco", "practice", "funnel", "manage"];

export default async function PrayerRoomPage({
  searchParams,
}: {
  searchParams?: Promise<{ tab?: string }>;
}) {
  const tabParam = (await searchParams)?.tab as TabKey | undefined;
  const initialTab = tabParam && LINKABLE_TABS.includes(tabParam) ? tabParam : undefined;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const [isStaff, isEvaluator, canSeeDirectory, memberRes, meRes, qualRes, canSchedule] = await Promise.all([
    isPrayerRoomStaff(supabase, user.id),
    isPrayerRoomEvaluator(supabase, user.id),
    canViewDirectory(supabase, user.id),
    getMemberFlags(supabase, user.id),
    // Frame 11a prints "Recorded as <name>" under the sign-off button, so the
    // evaluator's own name has to reach the client.
    supabase.from("users").select("first_name, last_name, preferred_name").eq("id", user.id).maybeSingle(),
    // "In the catalogue" = signed off for at least one seat (migration 181).
    // It is what lets someone put a set on the wall unasked.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any)
      .from("prayer_room_qualifications")
      .select("seat_type_id")
      .eq("user_id", user.id)
      .eq("state", "signed_off")
      .limit(1),
    // Prayer set scheduling managers (516): Jaden, Lizaan, prayer room staff.
    canManagePrayerSets(supabase, user.id),
  ]);

  const me = meRes.data as { first_name: string | null; last_name: string | null; preferred_name: string | null } | null;
  const userName =
    [me?.first_name, me?.last_name].filter(Boolean).join(" ") || "You";

  const member = memberRes.data as { status: string } | null;
  const isMember = member?.status === "active";

  const inCatalogue = ((qualRes.data as unknown[] | null) ?? []).length > 0;

  const [pendingCount, bookingActions] = isStaff
    ? await Promise.all([
        getPendingApplicationCount(supabase),
        countBookingSuggestions(createAdminClient()).catch(() => 0),
      ])
    : [0, 0];

  // Coordinators schedule evaluations, which requires an evaluatorId (#903).
  // Load the active Prayer Room evaluators for the "Schedule evaluation" picker.
  let funnelEvaluators: FunnelEvaluatorOption[] = [];
  if (isStaff) {
    const evaluatorsRes = await listEvaluators(createAdminClient()).catch(() => ({ data: null }));
    type NameRow = { id: string; first_name?: string | null; last_name?: string | null; preferred_name?: string | null; is_active?: boolean | null };
    funnelEvaluators = ((evaluatorsRes.data ?? []) as Array<{ user_id: string; user: NameRow | null }>)
      .filter((row) => row.user && row.user.is_active !== false)
      .map((row) => {
        const u = row.user as NameRow;
        const name = [u.preferred_name?.trim() || u.first_name?.trim(), u.last_name?.trim()].filter(Boolean).join(" ");
        return { id: row.user_id, name: name || "Evaluator" };
      });
  }

  const resolvedInitialTab =
    initialTab === "manage" && !isStaff
      ? undefined
      : (initialTab === "burns" || initialTab === "pco") && !isMember && !isStaff
        ? undefined
        : initialTab;

  return (
    <PrayerRoomClient
      userId={user.id}
      userName={userName}
      isStaff={isStaff}
      bookingActions={bookingActions}
      isMember={isMember}
      inCatalogue={inCatalogue}
      isEvaluator={isEvaluator}
      canViewDirectory={canSeeDirectory}
      pendingCount={pendingCount}
      canSchedulePrayerSets={canSchedule}
      initialTab={resolvedInitialTab}
      funnelEvaluators={funnelEvaluators}
    />
  );
}
