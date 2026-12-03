// Person screen routes (HULC phase 1, B4), on Data's 482 RPCs with the
// caller's session. Data decides who may do what (hulc_person_access);
// these routes shape the answer, write the access log, and never show
// contact details or prayer needs unless the matching log write succeeded.

import "server-only";

import { z } from "zod";
import {
  HULC_SIDE_STATES,
  HULC_STAGES,
  type HulcAccessLevel,
  type HulcPersonDetail,
  type HulcPersonState,
  type HulcTimelineEntry,
} from "@/lib/hulc/contract";
import { hulcError, hulcJson, mapHulcDbError } from "@/lib/hulc/http";
import {
  getCampus,
  logAccess,
  logContact,
  displayNames,
  personAccess,
  readPerson,
  readPersonContact,
  readPrayerNeeds,
  readTimeline,
  reverseOptOut,
  setNextStep,
  setStage,
  type PersonDetailRow,
} from "@/lib/hulc/store";
import { hulcWhatsAppLink } from "@/lib/hulc/whatsapp";
import { bad, body, isUuid, openHulc, optionalText, type Ctx } from "./handlers";

/** Inbox and host access see a last-name initial only ("M."). */
function initialOnly(last: string | null): string | null {
  const initial = (last ?? "").trim().charAt(0).toUpperCase();
  return initial ? `${initial}.` : null;
}

function state(row: {
  id: string;
  stage: HulcPersonState["stage"];
  side_state?: HulcPersonState["sideState"];
  owner_user_id?: string | null;
  next_step?: string | null;
  next_step_at?: string | null;
}): HulcPersonState {
  return {
    id: row.id,
    stage: row.stage,
    sideState: row.side_state ?? null,
    ownerUserId: row.owner_user_id ?? null,
    nextStep: row.next_step ?? null,
    nextStepAt: row.next_step_at ?? null,
  };
}

async function openPerson(slug: string, personId: string): Promise<{ response: Response } | { ctx: Ctx; level: HulcAccessLevel; row: PersonDetailRow }> {
  const opened = await openHulc(slug);
  if ("response" in opened) return opened;
  if (!isUuid(personId)) return { response: hulcError("not_found") };
  const [level, person] = await Promise.all([personAccess(opened.ctx.supabase, personId), readPerson(opened.ctx.supabase, personId)]);
  if (level.error) return { response: hulcError(mapHulcDbError(level.error, "person access")) };
  if (person.error) return { response: hulcError(mapHulcDbError(person.error, "person read")) };
  // P0002 semantics: not visible looks the same as not there.
  if (!level.data || !person.data) return { response: hulcError("not_found") };
  return { ctx: opened.ctx, level: level.data, row: person.data };
}

export async function personRoute(_request: Request, slug: string, personId: string) {
  const opened = await openPerson(slug, personId);
  if ("response" in opened) return opened.response;
  const { ctx, level, row } = opened;

  const viewed = await logAccess(ctx.supabase, personId, "view_person");
  if (viewed.error) return hulcError(mapHulcDbError(viewed.error, "access log"));

  const full = level === "full";
  const detail: HulcPersonDetail = {
    ...state(row),
    access: level,
    campusId: row.campus_id,
    firstName: row.first_name,
    lastName: full ? row.last_name : initialOnly(row.last_name),
    isMinor: row.is_minor,
    schoolName: row.school_name,
    residence: row.residence,
    yearOfStudy: row.year_of_study,
    source: row.first_source,
    createdAt: row.created_at,
    responses: row.is_minor ? [] : [...new Set((row.responses ?? []).map((r) => r.response))],
    optedOut: row.opted_out_at != null,
    contact: null,
    whatsappLink: null,
    prayerNeeds: null,
    timeline: null,
    campusName: null,
    ownerName: null,
  };

  // Campus name: the caller's own session read (RLS), so no more than the campus id already shows.
  if (row.campus_id) {
    const campus = await getCampus(ctx.supabase, row.campus_id);
    if (!campus.error) detail.campusName = campus.data?.name ?? null;
  }

  if (full) {
    const [contact, prayer, timeline] = await Promise.all([
      readPersonContact(ctx.supabase, personId),
      readPrayerNeeds(ctx.supabase, personId),
      readTimeline(ctx.supabase, personId),
    ]);
    if (timeline.error) return hulcError(mapHulcDbError(timeline.error, "timeline read"));
    // Names (hulc_display_names, the caller's session) for exactly the actors and (owner_changed) users on this timeline, and the owner. Full access only.
    const ownerChanges = timeline.data.filter((t) => t.kind === "owner_changed");
    const nameIds = [
      ...timeline.data.map((t) => t.actor_user_id),
      ...ownerChanges.flatMap((t) => [t.from_value, t.to_value]),
      row.owner_user_id,
    ].filter((id): id is string => typeof id === "string" && isUuid(id));
    const names = await displayNames(ctx.supabase, nameIds);
    // A names failure is not fatal: the screen falls back to "someone".
    const nameOf = (id: string | null | undefined) => (id && !names.error ? (names.data.get(id) ?? null) : null);
    detail.ownerName = nameOf(row.owner_user_id);
    detail.timeline = timeline.data.map(
      (t): HulcTimelineEntry => ({
        kind: t.kind,
        from: t.from_value,
        to: t.to_value,
        at: t.created_at,
        actorName: nameOf(t.actor_user_id),
        fromName: t.kind === "owner_changed" ? nameOf(t.from_value) : null,
        toName: t.kind === "owner_changed" ? nameOf(t.to_value) : null,
      })
    );

    if (contact.error) return hulcError(mapHulcDbError(contact.error, "contact read"));
    if (contact.data) {
      const logged = await logAccess(ctx.supabase, personId, "view_contact");
      if (!logged.error) {
        detail.contact = {
          whatsapp: contact.data.whatsapp_e164,
          email: contact.data.email,
          guardianName: contact.data.guardian_name,
          guardianWhatsapp: contact.data.guardian_whatsapp_e164,
          guardianRelationship: contact.data.guardian_relationship,
        };
        if (!row.is_minor && !detail.optedOut && !row.merged_into && !row.no_contact) {
          const me = await displayNames(ctx.supabase, [ctx.userId]);
          detail.whatsappLink = hulcWhatsAppLink(contact.data.whatsapp_e164, row.first_name, (me.error ? null : me.data.get(ctx.userId))?.split(" ")[0] ?? null);
        }
      } else {
        mapHulcDbError(logged.error, "access log view_contact");
      }
    }

    if (prayer.error) return hulcError(mapHulcDbError(prayer.error, "prayer read"));
    if (prayer.data.length > 0 && !row.is_minor) {
      const logged = await logAccess(ctx.supabase, personId, "view_private");
      if (!logged.error) detail.prayerNeeds = prayer.data.map((p) => ({ body: p.body, createdAt: p.created_at }));
      else mapHulcDbError(logged.error, "access log view_private");
    } else {
      detail.prayerNeeds = [];
    }
  }
  return hulcJson({ person: detail });
}

// sideState: omitted / null keeps the current one, "clear" clears it (Data 483).
// An opted-out person is locked (409 opt_out_locked): use reverse-opt-out.
const stageSchema = z.object({
  stage: z.enum(HULC_STAGES),
  sideState: z.preprocess((v) => (v === "" ? null : v), z.union([z.enum(HULC_SIDE_STATES), z.literal("clear")]).nullable().optional()),
});

export async function stageRoute(request: Request, slug: string, personId: string) {
  const opened = await openHulc(slug);
  if ("response" in opened) return opened.response;
  if (!isUuid(personId)) return hulcError("not_found");
  const parsed = await body(request, stageSchema);
  if ("response" in parsed) return parsed.response;
  const saved = await setStage(opened.ctx.supabase, personId, parsed.value.stage, parsed.value.sideState ?? null);
  if (saved.error) return hulcError(mapHulcDbError(saved.error, "set stage"));
  return hulcJson({ person: state(saved.data as Parameters<typeof state>[0]) });
}

const nextStepSchema = z.object({
  nextStep: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), z.string().trim().min(1).max(200).nullable()),
  nextStepAt: z.preprocess((v) => (v === "" ? null : v), z.string().datetime({ offset: true }).nullable().optional()),
});

export async function nextStepRoute(request: Request, slug: string, personId: string) {
  const opened = await openHulc(slug);
  if ("response" in opened) return opened.response;
  if (!isUuid(personId)) return hulcError("not_found");
  const parsed = await body(request, nextStepSchema);
  if ("response" in parsed) return parsed.response;
  if (!parsed.value.nextStep && parsed.value.nextStepAt) return bad({ nextStepAt: "Add the next step first." });
  const saved = await setNextStep(opened.ctx.supabase, personId, parsed.value.nextStep, parsed.value.nextStepAt ?? null);
  if (saved.error) return hulcError(mapHulcDbError(saved.error, "set next step"));
  return hulcJson({ person: state({ ...(saved.data as Parameters<typeof state>[0]) }) });
}

const contactLogSchema = z.object({
  channel: z.enum(["whatsapp", "call", "sms", "in_person", "other"]),
  note: optionalText(500),
  markContacted: z.boolean().optional(),
});

export async function contactLogRoute(request: Request, slug: string, personId: string) {
  const opened = await openHulc(slug);
  if ("response" in opened) return opened.response;
  if (!isUuid(personId)) return hulcError("not_found");
  const parsed = await body(request, contactLogSchema);
  if ("response" in parsed) return parsed.response;
  const saved = await logContact(opened.ctx.supabase, {
    personId,
    channel: parsed.value.channel,
    note: parsed.value.note ?? null,
    markContacted: parsed.value.markContacted ?? true,
  });
  if (saved.error) return hulcError(mapHulcDbError(saved.error, "log contact"));
  const after = await readPerson(opened.ctx.supabase, personId);
  const person = !after.error && after.data ? state(after.data) : null;
  return hulcJson({ contactLogId: saved.data, person }, 201);
}

const reverseSchema = z.object({ reason: z.string().trim().min(1).max(500) });

/**
 * Captain / national admin: reverse an opt-out with a reason (Data's
 * hulc_reverse_opt_out, PROVISIONAL pending Jack D1). Writes an
 * opt_out_reversed timeline row. To act on a specific reconnect request use
 * POST /reconnect-requests/:requestId/confirm (hulc_confirm_reconnect, which also
 * attaches that request's held answers). Nothing reopens anyone from the public card.
 */
export async function reverseOptOutRoute(request: Request, slug: string, personId: string) {
  const opened = await openHulc(slug);
  if ("response" in opened) return opened.response;
  if (!isUuid(personId)) return hulcError("not_found");
  const parsed = await body(request, reverseSchema);
  if ("response" in parsed) return parsed.response;
  // A person the caller can't see is 404, not 403, so the answer never says
  // whether the person exists (#845 review nit 10).
  const access = await personAccess(opened.ctx.supabase, personId);
  if (access.error) return hulcError(mapHulcDbError(access.error, "reverse opt out access"));
  if (!access.data) return hulcError("not_found");
  const saved = await reverseOptOut(opened.ctx.supabase, personId, parsed.value.reason);
  // Someone who can see the person but isn't a captain / national admin keeps Data's 403.
  if (saved.error) return hulcError(mapHulcDbError(saved.error, "reverse opt out"));
  return hulcJson({ person: state(saved.data as Parameters<typeof state>[0]) });
}
