// Approve / deny / complete / reopen a vehicle booking — one implementation
// shared by the Hub route and the Slack DM buttons, so both enforce the same
// licence re-check and tell the requester the same way (Slack DM + email).

import { blockEnd } from "@/lib/vehicles/hold";
import { loadClosures } from "@/lib/vehicles/closures-load";
import { forSaleBlocked, forSaleError, todaySA } from "@/lib/vehicles/for-sale";
import { createAdminClient } from "@/lib/supabase/admin";
import { dateRangeLabel } from "@/lib/bookings/dates";
import {
  updateVehicleBooking,
  getBookingDrivers,
  getLicenceFactsFor,
  eligibilityInput,
  getVehicleBookingById,
  getWorkshopBlocks,
  getOverlappingAssignments,
  setBookingVehicles,
} from "@/services/vehicles";
import { checkDriverEligibility } from "@/lib/vehicles/licence";
import { notifyVehicleRequester } from "@/lib/vehicles/requester-notify";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

// "pending" moves an approved booking back into review so its details can be
// changed; it has to be approved again (with the licence re-check) after.
export type VehicleDecision = "approved" | "denied" | "completed" | "pending";
export const VEHICLE_DECISIONS: VehicleDecision[] = ["approved", "denied", "completed", "pending"];

export type DecisionResult =
  | { ok: true }
  | { ok: false; error: string; status: number; blockedDriver?: string; reason?: string };

/**
 * `supabase` does the write (the session client in the Hub so RLS applies;
 * the admin client from Slack, where the caller was checked up front).
 */
export async function decideVehicleBooking(
  supabase: Client,
  userId: string,
  id: string,
  decision: VehicleDecision,
  rawNote: string | null | undefined
): Promise<DecisionResult> {
  const note = (rawNote ?? "").trim();

  if (decision === "pending") {
    const { data: current } = await getVehicleBookingById(supabase, id);
    if (!current) return { ok: false, error: "Not found", status: 404 };
    if (current.status !== "approved") {
      return { ok: false, error: `Only an approved booking can go back to pending (this one is ${current.status}).`, status: 409 };
    }
  }

  // Approval re-checks every driver's licence against the database.
  //
  // Requests sit in the queue for days: a licence that was valid when the
  // request went in can have expired by the time someone approves it, and a
  // driver can be added to a booking after it was first submitted. Checking
  // only at request time would let both through.
  if (decision === "approved") {
    const { data: booking } = await getVehicleBookingById(supabase, id);
    // Nobody approves their own booking, not even a coordinator (Jack's review of #712).
    if (booking && booking.requested_by && booking.requested_by === userId) {
      return { ok: false, error: "You booked this, so another Vehicle Coordinator or an admin has to approve it.", status: 403 };
    }
    const { data: drivers } = await getBookingDrivers(supabase, id);
    // Every booking goes out with at least one driver, and every outsider
    // driver's licence + passport photo must actually be on the booking (a
    // Hub user's come from their profile — checked below).
    if (drivers.length === 0) {
      return { ok: false, error: "Can't approve — add at least one driver first.", status: 409 };
    }
    for (const d of drivers.filter((x) => !x.user_id)) {
      if (!d.license_file_url || !d.passport_file_url) {
        const missing = [!d.license_file_url && "licence photo", !d.passport_file_url && "passport photo"]
          .filter(Boolean)
          .join(" and ");
        return {
          ok: false,
          error: `Can't approve — ${d.name} has no ${missing} on this booking.`,
          status: 409,
          blockedDriver: d.id,
          reason: !d.license_file_url ? "no_licence" : "no_passport",
        };
      }
    }
    // A workshop visit booked after the request went in blocks its vehicle too
    // (SPEC 7.3): approving over it would promise a vehicle that's at the workshop.
    if (booking) {
      const assigned = ((booking.assignments ?? []) as { vehicle: { id: string; name: string } | null }[])
        .map((a) => a.vehicle)
        .filter((v): v is { id: string; name: string } => !!v);
      const blocks = await getWorkshopBlocks(createAdminClient(), booking.checkout_date, booking.return_date);
      const hit = assigned.map((v) => ({ v, b: blocks.find((x) => x.vehicle_id === v.id) })).find((x) => x.b);
      if (hit && hit.b) {
        const when = dateRangeLabel(hit.b.date, hit.b.until && hit.b.until > hit.b.date ? hit.b.until : null);
        return {
          ok: false,
          error: `Can't approve — ${hit.v.name} is booked in at ${hit.b.provider || "the workshop"} ${when}. Assign a different vehicle, or move the workshop visit in Fleet.`,
          status: 409,
        };
      }
    }
    const linked = drivers.filter((d) => d.user_id);
    if (linked.length > 0) {
      const facts = await getLicenceFactsFor(
        createAdminClient(),
        linked.map((d) => d.user_id as string)
      );
      for (const d of linked) {
        const f = facts.get(d.user_id as string);
        const check = f
          ? checkDriverEligibility(
              eligibilityInput(f),
              booking?.return_date ?? null,
              "approval"
            )
          : ({ ok: false, reason: "no_licence", message: "No licence on file." } as const);
        if (!check.ok) {
          return {
            ok: false,
            error: `Can't approve — ${d.name}: ${check.message}`,
            status: 409,
            blockedDriver: d.id,
            reason: check.reason,
          };
        }
      }
    }
  }

  const { error } = await updateVehicleBooking(
    supabase,
    id,
    decision === "pending"
      ? // Back in review: the old approval no longer stands.
        { status: "pending", decision_note: note.length ? note : null, decided_by: null, decided_at: null }
      : {
          status: decision,
          decision_note: note.length ? note : null,
          decided_by: userId,
          decided_at: new Date().toISOString(),
        }
  );
  if (error) return { ok: false, error: error.message, status: 500 };

  // Tell the requester straight away — Slack DM + email. Best-effort: a
  // delivery failure never fails the decision.
  await notifyVehicleRequester({
    bookingId: id,
    kind: decision === "pending" ? "reopened" : decision,
    note: note.length ? note : null,
    sentBy: userId,
  });

  return { ok: true };
}

/**
 * Replace a booking's vehicles, refusing any vehicle already held by another
 * pending / approved booking over the same dates (same rule as the Hub).
 */
export async function assignVehiclesChecked(
  admin: Client,
  booking: { id: string; checkout_date: string; return_date: string; purpose?: string | null; hold_released_at?: string | null },
  vehicleIds: string[]
): Promise<{ ok: true } | { ok: false; error: string }> {
  const closures = await loadClosures(admin);
  const overlapping = await getOverlappingAssignments(admin, booking.checkout_date, blockEnd(booking, closures), booking.id, closures);
  const unavailable = new Set(overlapping.map((a) => a.vehicle_id));
  if (vehicleIds.some((v) => unavailable.has(v))) {
    return { ok: false, error: "One or more of those vehicles is already booked, in the workshop, or held after an international team for those dates." };
  }
  // A vehicle for sale can't be booked past the next 10 days (Gideon, 1 Dec 2026).
  const forSale = (await forSaleBlocked(admin, booking.return_date)).filter((v) => vehicleIds.includes(v.id));
  if (forSale.length) return { ok: false, error: forSaleError(forSale.map((v) => v.name), todaySA()) };
  const { error } = await setBookingVehicles(admin, booking.id, vehicleIds);
  return error ? { ok: false, error: error.message } : { ok: true };
}
