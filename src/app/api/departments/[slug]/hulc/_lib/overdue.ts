// Wave 4 (HULC): the "48h overdue" follow-up flag and the pre-filled South
// African WhatsApp template payload for the campus inbox and "my people".
// Pure helpers live here (no Data-owned src/lib/hulc file is touched); the
// small reads at the bottom use the caller's own session, so Data's RLS on
// hulc_person_contacts stays the wall for phone numbers.
//
// Overdue rule (deterministic, "now" injected):
//   inbox     : unassigned people. Clock starts at capture (created_at).
//   my-people : assigned to me but not yet contacted (stage new / assigned).
//               Clock starts at owner_assigned_at, else created_at.
//               Once the stage is contacted or later, never overdue.
//   isOverdue48h = waited > 48h (strictly more than 48 hours).
//   hoursWaiting = whole hours waited, rounded down (same as waitingHours).

import { normalizePhoneE164 } from "@/lib/phone";

export const HULC_OVERDUE_HOURS = 48;
const HOUR_MS = 3_600_000;

export const HULC_FOLLOWUP_WHATSAPP_TEMPLATE_VERSION = "sa-warm-draft-2026-12";

export type HulcWhatsAppTemplate = {
  /** Pre-filled message text (plain, not URL-encoded). */
  message: string;
  /** https://wa.me/<digits>?text=<encoded message>. Null when no usable number is visible to the caller. */
  url: string | null;
  /** Normalised +27… (or other E.164) number. Null when not visible / not usable. */
  phoneE164: string | null;
  templateVersion: string;
};

const UNCONTACTED_STAGES = new Set(["new", "assigned"]);

function ms(value: string | null | undefined): number | null {
  if (!value) return null;
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : null;
}

export function waitingFrom(startIso: string | null | undefined, now: number): { hoursWaiting: number; isOverdue48h: boolean } {
  const start = ms(startIso);
  if (start == null) return { hoursWaiting: 0, isOverdue48h: false };
  const waited = Math.max(0, now - start);
  return {
    hoursWaiting: Math.floor(waited / HOUR_MS),
    isOverdue48h: waited > HULC_OVERDUE_HOURS * HOUR_MS,
  };
}

/** Campus inbox: every row is unassigned, so the clock is the capture time. */
export function inboxOverdue(row: { created_at: string }, now: number) {
  return waitingFrom(row.created_at, now);
}

/** My people: only people not yet contacted can be overdue. */
export function myPeopleOverdue(
  row: { stage: string; created_at: string; owner_assigned_at: string | null },
  now: number
): { hoursWaiting: number; isOverdue48h: boolean } {
  const since = row.owner_assigned_at ?? row.created_at;
  const waiting = waitingFrom(since, now);
  if (!UNCONTACTED_STAGES.has(row.stage)) return { hoursWaiting: waiting.hoursWaiting, isOverdue48h: false };
  return waiting;
}

/**
 * Clean South African normalisation to E.164: "082 123 4567", "0821234567",
 * "27821234567", "+27 82 123 4567", "0027821234567" and "27 082 123 4567"
 * all become "+27821234567". Other countries are kept when valid.
 */
export function normalizeSaPhoneE164(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let value = raw.trim();
  if (!value) return null;
  value = value.replace(/[\s().\-]/g, "");
  if (value.startsWith("00")) value = "+" + value.slice(2);
  // "+27 082…" / "27082…": drop the trunk 0 after the country code.
  value = value.replace(/^\+?270(\d{9})$/, "+27$1");
  const e164 = normalizePhoneE164(value, "ZA");
  if (!e164 || !/^\+[1-9][0-9]{6,14}$/.test(e164)) return null;
  return e164;
}

function cleanName(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/\s+/g, " ");
}

/**
 * Warm SA first-message wording. DRAFT copy, not yet signed off by the HULC team.
 * Uses the newcomer's first name, the sender's first name and the campus when known.
 */
export function hulcFollowUpMessage(input: { firstName: string | null | undefined; senderFirstName?: string | null; campusName?: string | null }): string {
  const first = cleanName(input.firstName) || "there";
  const me = cleanName(input.senderFirstName);
  const campus = cleanName(input.campusName);
  const who = me ? "it's " + me + " from HULC" + (campus ? " " + campus : "") : "it's the HULC" + (campus ? " " + campus : "") + " team";
  return (
    "Hi " + first + "! " + who.charAt(0).toUpperCase() + who.slice(1) +
    ". It was so lovely having you with us. How are you doing? We'd love to stay in touch and help you get connected."
  );
}

export function buildWhatsAppTemplate(input: {
  firstName: string | null | undefined;
  senderFirstName?: string | null;
  campusName?: string | null;
  phone?: string | null;
}): HulcWhatsAppTemplate {
  const message = hulcFollowUpMessage(input);
  const phoneE164 = normalizeSaPhoneE164(input.phone);
  return {
    message,
    url: phoneE164 ? "https://wa.me/" + phoneE164.slice(1) + "?text=" + encodeURIComponent(message) : null,
    phoneE164,
    templateVersion: HULC_FOLLOWUP_WHATSAPP_TEMPLATE_VERSION,
  };
}

/* ------------------------------ reads ---------------------------------- */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export type HulcFollowUpExtras = {
  isOverdue48h: boolean;
  hoursWaiting: number;
  whatsappTemplate: HulcWhatsAppTemplate;
};

/**
 * Phone numbers for exactly these people, read with the caller's session.
 * hulc_person_contacts is readable with 'full' access only (owner, area leads,
 * admins), so the inbox at 'inbox' access gets nothing back and the template
 * carries the message only. Never uses the service role. A read error gives
 * an empty map (the list still loads, without links).
 */
export async function readVisiblePhones(user: Client, personIds: readonly string[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  if (personIds.length === 0) return out;
  try {
    const { data, error } = await user
      .from("hulc_person_contacts")
      .select("person_id, whatsapp_e164")
      .in("person_id", [...personIds]);
    if (error) return out;
    for (const row of (data ?? []) as Array<{ person_id: string; whatsapp_e164: string | null }>) {
      out.set(row.person_id, row.whatsapp_e164);
    }
  } catch {
    // Never fail the list because the optional phone read failed.
  }
  return out;
}

/** Campus names for the greeting, caller's session. A failure just drops the campus from the wording. */
export async function readCampusNames(user: Client, campusIds: readonly string[]): Promise<Map<string, string>> {
  const ids = [...new Set(campusIds.filter(Boolean))];
  const out = new Map<string, string>();
  if (ids.length === 0) return out;
  try {
    const { data, error } = await user.from("hulc_campuses").select("id, name").in("id", ids);
    if (error) return out;
    for (const row of (data ?? []) as Array<{ id: string; name: string }>) out.set(row.id, row.name);
  } catch {
    // Greeting drops the campus.
  }
  return out;
}

/**
 * People flagged no_contact among my people (the list read doesn't return it). Caller's session.
 * Fails CLOSED (S7): if the read errors, every listed person is treated as no_contact, so no
 * WhatsApp link is offered rather than offering one to someone who asked not to be contacted.
 */
export async function readNoContact(user: Client, personIds: readonly string[]): Promise<Set<string>> {
  const out = new Set<string>();
  if (personIds.length === 0) return out;
  const closed = () => new Set(personIds);
  try {
    const { data, error } = await user.from("hulc_people").select("id, no_contact").in("id", [...personIds]).eq("no_contact", true);
    if (error) return closed();
    for (const row of (data ?? []) as Array<{ id: string }>) out.add(row.id);
  } catch {
    return closed();
  }
  return out;
}

export async function readSenderFirstName(user: Client, userId: string): Promise<string | null> {
  try {
    const { data, error } = await user.rpc("hulc_display_names", { p_user_ids: [userId] });
    if (error) return null;
    const name = ((data ?? []) as Array<{ display_name: string | null }>)[0]?.display_name ?? "";
    return name.trim().split(/\s+/)[0] || null;
  } catch {
    return null;
  }
}
