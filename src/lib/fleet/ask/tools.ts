// Fleet Ask: the tools. A port of chatTools in vehicles-module/app/ffsa-fleet.html (14 tools),
// for the Hub:
// - A tool that changes something returns a Proposal (./requests.ts): the question the user
//   confirms and the request to Fleet's own route. Nothing is written here, and the page
//   sends nothing until the user taps the button (vehicles-module/CLAUDE.md, non-negotiable 5).
// - add_trip became check_booking: bookings are made in Rent a Vehicle (drivers, licences,
//   approval), so Ask checks the dates and links to the booking form.
// - mark_fixed is new: Mark as fixed (#717, 23 Nov 2026).
// - log_point is new: Log a result on one point (#776, 30 Nov 2026).
// - start_inspection gives a link to the form instead of opening it.
//
// KEEP ASK UPDATED (CLAUDE.md, Fleet): a new Fleet change the co-ordinator makes gets a tool
// here (or a line in NOT_IN_ASK, ask.test.ts, saying why not), in the same pull request.

import checklistContent from "../content/checklist.json";
import { FIX_LIMITS, isFixable } from "../fixes";
import { LOG_LIMITS, logEntry } from "../point-log";
import {
  B2B_KIND,
  RECORD_KINDS,
  VSTATUS,
  addDays,
  busy,
  checklistIndex,
  fmtDay,
  fmtKm,
  fmtRange,
  guessItems,
  inUse,
  isoWeekday,
  kindShort,
  kmAlerts,
  kmPlan,
  odoPatch,
  seatClass,
  suggestGap,
  tripName,
  tripsOf,
  typeOf,
  visitClashes,
  visitClosedDays,
  type FleetData,
  type FleetVehicle,
  type ISODate,
} from "../rules";
import type { AskLink, AskRequest, Proposal } from "./requests";

/* eslint-disable @typescript-eslint/no-explicit-any */

export class AskError extends Error {}

export interface AskToolDef {
  name: string;
  description: string;
  input_schema: { type: "object"; properties: Record<string, unknown>; required: string[]; additionalProperties: false };
}

/** What a tool may read beyond FleetData, injected so the tools can be tested without a database. */
export interface AskDeps {
  /** A workshop visit's database row (files, work, ref…), to complete it without losing anything. */
  visitRow(id: string): Promise<Record<string, any> | null>;
  /** A vehicle's inspections, km readings and fixes, newest first. */
  history(vehicleId: string): Promise<{ inspections: any[]; odometer: any[]; fixes: any[] }>;
}

export interface AskCtx {
  F: FleetData;
  /** fleet.manage: may change things. Without it Ask only reads. */
  canManage: boolean;
  deps: AskDeps;
  /** For proposal ids. */
  newId?: () => string;
}

export interface AskToolResult {
  /** What Claude is told. */
  output: unknown;
  proposal?: Proposal;
  link?: AskLink;
}

// ── Inputs ─────────────────────────────────────────────────

const VEHICLE = { type: "string", description: 'Vehicle name, registration or make and model, e.g. "Honda CR-V", "KKC 267", "Kombi".' };
const DATE = (d: string) => ({ type: "string", description: `${d}, YYYY-MM-DD.` });
const schema = (properties: Record<string, unknown>, required: string[]): AskToolDef["input_schema"] => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

const isoOk = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s.trim());
function askDate(s: unknown, field: string): ISODate | null {
  if (s === undefined || s === null || s === "") return null;
  if (!isoOk(s)) throw new AskError(`${field} must be YYYY-MM-DD.`);
  return s.trim();
}
function toKm(n: unknown): number | null {
  const k = Math.round(Number(String(n ?? "").replace(/[\s,]/g, "")));
  return k > 0 && k < 5_000_000 ? k : null;
}
const text = (s: unknown, max: number) => (typeof s === "string" ? s.trim().slice(0, max) : "");

const normQ = (s: unknown) => String(s ?? "").toLowerCase().replace(/[\s#\-_.]/g, "");
const vLabel = (v: FleetVehicle) => v.name + (v.reg ? ` (${v.reg})` : "");

/** The vehicle someone means, as the Fleet app's findVehicle: exact name/reg first, then a unique partial match. */
export function findVehicle(F: FleetData, q: unknown): FleetVehicle {
  const n = normQ(q);
  if (!n) throw new AskError("Say which vehicle.");
  const vs = F.vehicles;
  const exact = vs.filter((v) => normQ(v.id) === n || normQ(v.reg) === n || normQ(v.name) === n);
  if (exact.length === 1) return exact[0];
  const hits = vs.filter((v) =>
    [v.name, v.reg, v.make, v.model, [v.make, v.model].filter(Boolean).join(" ")].some((x) => {
      const m = normQ(x);
      return m && (m.includes(n) || (n.length >= 3 && m.length >= 3 && n.includes(m)));
    })
  );
  if (hits.length === 1) return hits[0];
  if (!hits.length) throw new AskError(`No vehicle matches “${q}”. The vehicles are: ${vs.map(vLabel).join(", ")}.`);
  throw new AskError(`“${q}” could be ${hits.map(vLabel).join(" or ")}. Ask which one.`);
}

/** The workshop this vehicle last went to, as the Fleet app's lastProvider. */
function lastProvider(F: FleetData, v: FleetVehicle): string {
  const done = F.visits
    .filter((r) => r.vehicleId === v.id && r.provider)
    .sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  return done[0]?.provider || "";
}

function visitKind(k0: unknown): string {
  const k = String(k0 ?? "").trim();
  return (
    RECORD_KINDS.find((x) => x.toLowerCase() === k.toLowerCase()) ||
    (/bumper|b2b|inspection/i.test(k) ? B2B_KIND : /service/i.test(k) ? "Service" : k ? "Other" : B2B_KIND)
  );
}

// ── The tools ──────────────────────────────────────────────

type Run = (i: Record<string, any>, ctx: AskCtx) => AskToolResult | Promise<AskToolResult>;
interface AskTool extends AskToolDef {
  /** Changes something: offered only with fleet.manage, and returns a Proposal. */
  writes: boolean;
  run: Run;
}

let seq = 0;
const pid = (ctx: AskCtx) => (ctx.newId ? ctx.newId() : `p${Date.now().toString(36)}${(seq++).toString(36)}`);

function propose(
  ctx: AskCtx,
  tool: string,
  confirm: string,
  ok: string,
  done: string,
  request: AskRequest,
  output: Record<string, unknown> = {}
): AskToolResult {
  return {
    proposal: { id: pid(ctx), tool, confirm, ok, done, request },
    output: { proposed: true, notSavedUntil: `the user taps “${ok}”`, question: confirm, ...output },
  };
}

const vehiclePath = (v: FleetVehicle) => `/api/vehicles/fleet/vehicles/${v.id}`;

export const ASK_TOOLS: AskTool[] = [
  {
    name: "log_km",
    writes: true,
    description:
      "Propose recording an odometer reading for a vehicle. Returns the service or inspection warning it would trigger. The user confirms before it's saved.",
    input_schema: schema(
      { vehicle: VEHICLE, km: { type: "number", description: "Odometer reading in km." }, date: DATE("Date of the reading, default today"), note: { type: "string" } },
      ["vehicle", "km"]
    ),
    run(i, ctx) {
      const { F } = ctx;
      const v = findVehicle(F, i.vehicle);
      const km = toKm(i.km);
      if (!km) throw new AskError("Give the odometer reading in km.");
      const date = askDate(i.date, "date") || F.today;
      if (date > F.today) throw new AskError("The date can’t be in the future.");
      const lower = v.odometer != null && km < Number(v.odometer);
      const after = { ...v, ...odoPatch(v, km, date) };
      return propose(
        ctx,
        "log_km",
        `Log ${fmtKm(km)} for ${vLabel(v)} on ${fmtDay(date)}?${lower ? ` That’s lower than the last reading (${fmtKm(v.odometer)}), so it’s kept in the history only.` : ""}`,
        "Log it",
        `Logged ${fmtKm(km)} for ${v.name}.`,
        { method: "POST", path: `${vehiclePath(v)}/km`, body: { km, date, note: text(i.note, 200) || "Logged in Ask" } },
        { warningsIfSaved: kmAlerts(F, after).filter((a) => a.sev !== "info").map((a) => a.text) }
      );
    },
  },
  {
    name: "book_workshop",
    writes: true,
    description:
      "Propose booking a workshop visit (service, bumper-to-bumper inspection, repair…). It blocks the vehicle from date to until. Use find_free_48_hours first if no date was given. The user confirms before it's saved.",
    input_schema: schema(
      {
        vehicle: VEHICLE,
        kind: { type: "string", description: "One of: " + RECORD_KINDS.join("; ") + "." },
        date: DATE("Going in on"),
        until: DATE("Back on (the same day if empty)"),
        workshop: { type: "string", description: "Workshop name, e.g. Motech. Default: the one it last went to." },
        description: { type: "string", description: "What they should do." },
      },
      ["vehicle", "kind", "date"]
    ),
    run(i, ctx) {
      const { F } = ctx;
      const v = findVehicle(F, i.vehicle);
      const date = askDate(i.date, "date");
      if (!date) throw new AskError("Give the date it goes in.");
      let until = askDate(i.until, "until") || date;
      if (until < date) until = date;
      const kind = visitKind(i.kind);
      const provider = text(i.workshop, 80) || lastProvider(F, v);
      const input = { id: "new", status: "booked" as const, kind, date, until };
      const hits = visitClashes(F, v.id, input);
      const clash = hits.map((t) => `${tripName(t)} (${fmtRange(t.from, t.to)})`);
      // Public holidays and the holiday break (#795): workshops are closed. The card says so,
      // so the user's tap covers it as well as any clash (Jack's review of #793).
      const closed = visitClosedDays(F, input);
      const warn = clash.length || closed.length;
      return propose(
        ctx,
        "book_workshop",
        `Book ${vLabel(v)} in for ${kindShort(kind).toLowerCase()}${provider ? " at " + provider : ""}, ${fmtRange(date, until)}?${clash.length ? ` It clashes with ${clash.join(", ")}.` : ""}${closed.length ? ` Workshops are closed on ${closed.join(", ")}.` : ""}`,
        warn ? "Book it anyway" : "Book it",
        `Booked ${v.name} in for ${fmtRange(date, until)}.`,
        {
          method: "POST",
          path: "/api/vehicles/fleet/visits",
          body: { vehicleId: v.id, status: "booked", kind, date, until, provider, description: text(i.description, 500), ...(warn ? { force: true } : {}) },
        },
        { clashesWith: clash, workshopsClosed: closed }
      );
    },
  },
  {
    name: "workshop_dropped_off",
    writes: true,
    description: "Propose marking a vehicle as dropped off at the workshop (status In workshop). The user confirms first.",
    input_schema: schema({ vehicle: VEHICLE }, ["vehicle"]),
    run(i, ctx) {
      const v = findVehicle(ctx.F, i.vehicle);
      return propose(ctx, "workshop_dropped_off", `Mark ${vLabel(v)} as at the workshop?`, "Yes", `${v.name} is at the workshop.`, {
        method: "PATCH",
        path: vehiclePath(v),
        body: { patch: { status: "In workshop", statusSince: ctx.F.today } },
      });
    },
  },
  {
    name: "record_workshop_outcome",
    writes: true,
    description:
      "Propose recording a workshop visit as done when the vehicle is collected: completes its booked visit with the odometer reading, cost and what was done, sets the last service or bumper-to-bumper km, and puts it back In service. The user confirms first.",
    input_schema: schema(
      {
        vehicle: VEHICLE,
        km: { type: "number", description: "Odometer reading at collection." },
        cost: { type: "number", description: "Total cost in rand, incl. VAT." },
        invoice: { type: "string", description: "Invoice or job card number." },
        found: { type: "string", description: "What was done or found." },
        date: DATE("Date of the visit, default the booked day or today"),
        kind: { type: "string", description: "Only if nothing was booked: the kind of visit." },
      },
      ["vehicle", "km"]
    ),
    async run(i, ctx) {
      const { F } = ctx;
      const v = findVehicle(F, i.vehicle);
      const odo = toKm(i.km);
      if (!odo) throw new AskError("The odometer reading is needed.");
      const rec = F.visits.filter((r) => r.vehicleId === v.id && r.status === "booked").sort((a, b) => (a.date || "").localeCompare(b.date || ""))[0] || null;
      const row = rec ? await ctx.deps.visitRow(rec.id) : null;
      if (rec && !row) throw new AskError("That booked visit couldn’t be read. Record it on the vehicle’s page.");
      const kind = rec?.kind || visitKind(i.kind);
      let date = askDate(i.date, "date") || (rec?.date && rec.date <= F.today ? rec.date : F.today);
      if (date > F.today) date = F.today;
      const cost = i.cost !== undefined && i.cost !== null && !isNaN(Number(i.cost)) ? Number(i.cost) : null;
      const provider = (rec?.provider || lastProvider(F, v) || "").slice(0, 80);
      const description = [row?.description, text(i.found, 1000)].filter(Boolean).join("\n").slice(0, 1500);
      const body = {
        vehicleId: v.id,
        status: "done",
        kind,
        date,
        provider,
        odometer: odo,
        cost,
        ref: text(i.invoice, 60) || row?.ref || "",
        description,
        work: Array.isArray(row?.work) ? row!.work : [],
        files: Array.isArray(row?.files) ? row!.files : [],
        warrantyUntil: row?.warranty_until || "",
        checkedBy: row?.checked_by || "",
        updateLastService: kind === "Service",
      };
      const back = rec && ["Booked for workshop", "In workshop"].includes(v.status || "");
      const stays = !rec && ["Booked for workshop", "In workshop"].includes(v.status || "");
      const after: FleetVehicle = { ...v, ...odoPatch(v, odo, date) };
      if (kind === "Service") after.lastService = { date, km: odo, provider };
      if (kind === B2B_KIND) after.lastB2B = { date, km: odo, provider };
      const p = kmPlan(after);
      return propose(
        ctx,
        "record_workshop_outcome",
        `Record ${vLabel(v)}’s ${kindShort(kind).toLowerCase()}${provider ? " at " + provider : ""} as done on ${fmtDay(date)}, at ${fmtKm(odo)}${cost !== null ? `, R${cost.toFixed(2)}` : ""}?${back ? " It goes back to In service." : ""}`,
        "Record it",
        `Recorded for ${v.name}. Attach the invoice and check each job on the vehicle’s page.`,
        rec ? { method: "PUT", path: `/api/vehicles/fleet/visits/${rec.id}`, body } : { method: "POST", path: "/api/vehicles/fleet/visits", body },
        {
          kind: kindShort(kind),
          nextBumperToBumperAtKm: p.inspect?.km ?? null,
          nextServiceAtKm: p.service?.km ?? null,
          reminder: "Attach the invoice or report and check each job on the vehicle’s page (History).",
          ...(stays ? { note: `Nothing was booked, so its status stays ${v.status}. Offer set_status In service if it's back.` } : {}),
        }
      );
    },
  },
  {
    name: "set_service_history",
    writes: true,
    description:
      "Propose filling in the last service and/or last bumper-to-bumper inspection (date and odometer km) from the service book, so the next ones can be worked out. The user confirms first.",
    input_schema: schema(
      {
        vehicle: VEHICLE,
        last_service_date: DATE("Last service"),
        last_service_km: { type: "number" },
        last_b2b_date: DATE("Last bumper-to-bumper inspection"),
        last_b2b_km: { type: "number" },
      },
      ["vehicle"]
    ),
    run(i, ctx) {
      const v = findVehicle(ctx.F, i.vehicle);
      const patch: Record<string, unknown> = {};
      const parts: string[] = [];
      const part = (label: string, prev: any, d: unknown, k: unknown, dField: string) => {
        const km = k === undefined || k === null ? null : toKm(k);
        const date = askDate(d, dField);
        if (km === null && !date) return null;
        const x = { ...(prev || {}), ...(km !== null ? { km } : {}), ...(date ? { date } : {}) };
        parts.push(`${label} ${[x.date ? fmtDay(x.date) : "", x.km != null ? fmtKm(x.km) : ""].filter(Boolean).join(" at ")}`);
        return x;
      };
      const ls = part("last service", v.lastService, i.last_service_date, i.last_service_km, "last_service_date");
      if (ls) patch.lastService = ls;
      const lb = part("last bumper-to-bumper", v.lastB2B, i.last_b2b_date, i.last_b2b_km, "last_b2b_date");
      if (lb) patch.lastB2B = lb;
      if (!parts.length) throw new AskError("Give a date or km for the last service or bumper-to-bumper inspection.");
      const p = kmPlan({ ...v, ...(patch as Partial<FleetVehicle>) });
      return propose(ctx, "set_service_history", `Save ${parts.join(" and ")} for ${vLabel(v)}?`, "Save", `Saved for ${v.name}.`, {
        method: "PATCH",
        path: vehiclePath(v),
        body: { patch },
      }, { nextService: p.service || null, nextBumperToBumper: p.inspect || null, oneVisit: p.combined });
    },
  },
  {
    name: "set_status",
    writes: true,
    description: "Propose changing a vehicle's status. The user confirms first.",
    input_schema: schema({ vehicle: VEHICLE, status: { type: "string", description: "One of: " + VSTATUS.join(", ") + "." } }, ["vehicle", "status"]),
    run(i, ctx) {
      const v = findVehicle(ctx.F, i.vehicle);
      const st = VSTATUS.find((s) => s.toLowerCase() === String(i.status ?? "").trim().toLowerCase());
      if (!st) throw new AskError("Status must be one of: " + VSTATUS.join(", ") + ".");
      return propose(ctx, "set_status", `Change ${vLabel(v)}’s status from ${v.status || "In service"} to ${st}?`, "Change it", `${v.name} is now ${st}.`, {
        method: "PATCH",
        path: vehiclePath(v),
        body: { patch: { status: st, statusSince: ctx.F.today } },
      });
    },
  },
  {
    name: "add_note",
    writes: true,
    description:
      "Propose adding a “Keep an eye on” note to a vehicle (damage, a recent repair or a known problem) so it gets extra attention at every check. The user confirms first.",
    input_schema: schema(
      { vehicle: VEHICLE, note: { type: "string" }, kind: { type: "string", enum: ["damage", "repair", "issue"] } },
      ["vehicle", "note"]
    ),
    run(i, ctx) {
      const v = findVehicle(ctx.F, i.vehicle);
      const t = text(i.note, 400);
      if (!t) throw new AskError("Say what to look out for.");
      const k = ["damage", "repair", "issue"].includes(String(i.kind)) ? String(i.kind) : "issue";
      const watch = [{ t, k, i: guessItems(t)[0] || "", d: ctx.F.today }, ...(v.watch || [])];
      return propose(ctx, "add_note", `Add to ${vLabel(v)}’s “Keep an eye on” list: “${t}”?`, "Add it", `Note added for ${v.name}.`, {
        method: "PATCH",
        path: vehiclePath(v),
        body: { patch: { watch } },
      });
    },
  },
  {
    name: "set_weekly_only",
    writes: true,
    description:
      "Propose making a week “weekly checks only” (the monthly check moves to the next week), or turning that off. week = the Monday of that week. The user confirms first.",
    input_schema: schema({ week: DATE("Monday of the week"), on: { type: "boolean" } }, ["week", "on"]),
    run(i, ctx) {
      const ws = askDate(i.week, "week");
      if (!ws || isoWeekday(ws) !== 1) throw new AskError("week must be a Monday (YYYY-MM-DD).");
      const on = i.on !== false && i.on !== "false";
      const now = ctx.F.schedule?.weeklyOnly || [];
      const list = on ? Array.from(new Set([...now, ws])).sort() : now.filter((w) => w !== ws);
      return propose(
        ctx,
        "set_weekly_only",
        `${on ? "Make" : "Stop making"} the week of ${fmtDay(ws)} weekly checks only?`,
        "Yes",
        `Week of ${fmtDay(ws)}: ${on ? "weekly checks only" : "monthly checks back on"}.`,
        { method: "PATCH", path: "/api/vehicles/fleet/settings", body: { weeklyOnly: list } }
      );
    },
  },
  {
    name: "mark_fixed",
    writes: true,
    description:
      "Propose marking a point that's Fix now or Monitor on a vehicle as fixed, with who fixed it and what was done. The point goes back to OK; the next inspection that checks it overrides it. The user confirms first.",
    input_schema: schema(
      {
        vehicle: VEHICLE,
        point: { type: "string", description: 'A few words from the point, e.g. "wiper blades", "control arm".' },
        by: { type: "string", description: "Who fixed it: a person or a workshop." },
        work: { type: "string", description: "What was done." },
        date: DATE("Date it was fixed, default today"),
      },
      ["vehicle", "point", "by", "work"]
    ),
    run(i, ctx) {
      const { F } = ctx;
      const v = findVehicle(F, i.vehicle);
      const ix = checklistIndex(F.checklist);
      const open = Object.entries(v.condition || {}).filter(([, c]) => c && isFixable(c.s));
      if (!open.length) throw new AskError(`${v.name} has nothing marked Fix now or Monitor.`);
      const words = String(i.point ?? "").toLowerCase().split(/\W+/).filter((w) => w.length > 2);
      const scored = open
        .map(([id, c]) => ({ id, c, s: words.filter((w) => `${c.t || ix[id]?.t || ""} ${c.n || ""} ${id}`.toLowerCase().includes(w)).length }))
        .filter((x) => x.s)
        .sort((a, b) => b.s - a.s);
      const label = (x: { id: string; c: any }) => x.c.t || ix[x.id]?.t || x.id;
      if (!scored.length || (scored.length > 1 && scored[1].s === scored[0].s))
        throw new AskError(`Which point? ${v.name}’s open points are: ${open.map(([id, c]) => label({ id, c })).join("; ")}.`);
      const hit = scored[0];
      const by = text(i.by, FIX_LIMITS.by), work = text(i.work, FIX_LIMITS.work);
      if (!by) throw new AskError("Say who fixed it.");
      if (!work) throw new AskError("Say what was done.");
      const date = askDate(i.date, "date") || F.today;
      if (date > F.today) throw new AskError("The date it was fixed can’t be in the future.");
      return propose(
        ctx,
        "mark_fixed",
        `Mark “${label(hit)}” on ${vLabel(v)} as fixed on ${fmtDay(date)}, by ${by}: ${work}?`,
        "Mark as fixed",
        `Marked fixed on ${v.name}.`,
        { method: "POST", path: `${vehiclePath(v)}/fixed`, body: { itemId: hit.id, date, by, work } }
      );
    },
  },
  {
    name: "log_point",
    writes: true,
    description:
      "Propose logging a result for one checklist point on a vehicle without a whole inspection: OK, Monitor, Fix now or N/A, with who checked it, a note and the date. The point keeps it until the next inspection that checks it; it isn't the weekly or monthly check. A measured point (e.g. tread depth) is graded from its value. Use mark_fixed instead when a Fix now or Monitor point was repaired and they say who fixed it and what was done. The user confirms first.",
    input_schema: schema(
      {
        vehicle: VEHICLE,
        point: { type: "string", description: 'A few words from the point, e.g. "tread depth", "wiper blades".' },
        result: { type: "string", enum: ["ok", "mon", "fix", "na"], description: "ok, mon (Monitor), fix (Fix now) or na." },
        value: { type: "number", description: "Only for a measured point, e.g. tread depth in mm." },
        note: { type: "string", description: "What they found. Needed for Monitor and Fix now." },
        by: { type: "string", description: "Who checked it." },
        date: DATE("Date it was checked, default today"),
      },
      ["vehicle", "point", "by"]
    ),
    run(i, ctx) {
      const { F } = ctx;
      const v = findVehicle(F, i.vehicle);
      const items = F.checklist.sections.flatMap((sec) => sec.items.map((it) => ({ it, sec: sec.name })));
      const words = String(i.point ?? "").toLowerCase().split(/\W+/).filter((w) => w.length > 2);
      const scored = items
        .map((x) => ({ ...x, s: words.filter((w) => `${x.it.t} ${x.it.h || ""} ${x.sec}`.toLowerCase().includes(w)).length }))
        .filter((x) => x.s)
        .sort((a, b) => b.s - a.s);
      if (!scored.length) throw new AskError("No checklist point matches that. Say a few words from the point, e.g. “tread depth”.");
      const top = scored.filter((x) => x.s === scored[0].s);
      if (top.length > 1) throw new AskError(`Which point? It could be: ${top.slice(0, 6).map((x) => x.it.t).join("; ")}.`);
      const it = top[0].it;
      const date = askDate(i.date, "date") || F.today;
      const prev = (v.condition || {})[it.id];
      const r = logEntry(prev, it, { itemId: it.id, result: i.result, value: i.value, note: text(i.note, LOG_LIMITS.note), date, by: text(i.by, LOG_LIMITS.by) }, F.today, null);
      if ("error" in r) throw new AskError(r.error);
      const e = r.entry;
      const label = { ok: "OK", mon: "Monitor", fix: "Fix now", na: "N/A" }[e.s as string];
      return propose(
        ctx,
        "log_point",
        `Log “${it.t}” on ${vLabel(v)} as ${label}${r.value !== null ? ` (${r.value}${(it.m as { u?: string } | undefined)?.u ? " " + (it.m as { u: string }).u : ""})` : ""} on ${fmtDay(date)}, checked by ${e.l!.by}${e.n ? `: ${e.n}` : ""}?`,
        "Log it",
        `Logged on ${v.name}.`,
        {
          method: "POST",
          path: `${vehiclePath(v)}/points`,
          body: { itemId: it.id, result: e.s, ...(r.value !== null ? { value: r.value } : {}), note: e.n || "", date, by: e.l!.by },
        }
      );
    },
  },
  {
    name: "find_free_48_hours",
    writes: false,
    description: "Find the first two weekdays in a row when a vehicle has no booking or workshop visit (for booking a workshop visit). Returns {from, to} or null.",
    input_schema: schema({ vehicle: VEHICLE, after: DATE("Start looking after this date") }, ["vehicle"]),
    run(i, ctx) {
      const v = findVehicle(ctx.F, i.vehicle);
      const g = suggestGap(ctx.F, v.id, { from: askDate(i.after, "after") || undefined });
      return { output: g ? { from: g.from, to: g.to, label: fmtRange(g.from, g.to) } : null };
    },
  },
  {
    name: "free_vehicles",
    writes: false,
    description: "List vehicles with no booking or workshop visit between two dates (inclusive). type: car, van or any.",
    input_schema: schema({ from: DATE("From"), to: DATE("To"), type: { type: "string", enum: ["car", "van", "any"] } }, ["from", "to"]),
    run(i, ctx) {
      const { F } = ctx;
      const from = askDate(i.from, "from");
      if (!from) throw new AskError("Give the first day.");
      const to = askDate(i.to, "to") || from;
      const ty = String(i.type || "any");
      return {
        output: F.vehicles
          .filter((v) => inUse(v) && (ty === "any" || seatClass(v) === ty) && !busy(F, v.id, from, to))
          .map((v) => ({ name: v.name, reg: v.reg, seats: v.seats, type: seatClass(v), status: v.status })),
      };
    },
  },
  {
    name: "check_booking",
    writes: false,
    description:
      "Before someone books a vehicle: which vehicles are free for the days it's needed (the due-back day, the day after the last day, is blocked too), whether a named vehicle is free, and a link to the booking form in Rent a Vehicle. Bookings are made there, not in Ask.",
    input_schema: schema(
      {
        first_day: DATE("First day the vehicle is needed"),
        last_day: DATE("Last day it's needed"),
        type: { type: "string", enum: ["car", "van", "any"] },
        vehicle: { type: "string", description: "Optional: a vehicle they'd like." },
      },
      ["first_day", "last_day"]
    ),
    run(i, ctx) {
      const { F } = ctx;
      const from = askDate(i.first_day, "first_day");
      const last = askDate(i.last_day, "last_day");
      if (!from || !last) throw new AskError("Give the first and last day it's needed.");
      if (last < from) throw new AskError("The last day is before the first.");
      if (from < F.today) throw new AskError("That's in the past.");
      const due = addDays(last, 1);
      const ty = String(i.type || "any");
      // For sale: bookable, but only for days within the next 10 days (#795).
      const saleLimit = addDays(F.today, 10);
      const saleOk = (v: FleetVehicle) => v.status !== "For sale" || last <= saleLimit;
      const free = F.vehicles.filter((v) => (inUse(v) || v.status === "For sale") && saleOk(v) && (ty === "any" || seatClass(v) === ty) && !busy(F, v.id, from, due));
      let wanted: Record<string, unknown> | null = null;
      if (i.vehicle) {
        const v = findVehicle(F, i.vehicle);
        const hits = tripsOf(F, v.id).filter((t) => t.from <= due && t.to >= from).map((t) => `${tripName(t)} (${fmtRange(t.from, t.to)})`);
        wanted = {
          vehicle: v.name,
          free: free.some((x) => x.id === v.id),
          bookedFor: hits,
          ...(v.status === "For sale" ? { forSale: `For sale: it can only be booked up to ${fmtDay(saleLimit)}.` } : inUse(v) ? {} : { notInUse: v.status }),
        };
      }
      return {
        output: {
          dueBack: due,
          free: free.map((v) => ({ name: v.name, reg: v.reg, seats: v.seats, type: seatClass(v) })),
          ...(wanted ? { wanted } : {}),
          note: "Fleet's view. The booking form checks again, including pending requests and the hold after an international team.",
        },
        link: { href: `/bookings/vehicles/new?date=${from}`, label: "Open the booking form" },
      };
    },
  },
  {
    name: "vehicle_history",
    writes: false,
    description: "A vehicle's recent inspections, workshop visits, km readings and fixes (newest first, up to 15).",
    input_schema: schema({ vehicle: VEHICLE }, ["vehicle"]),
    async run(i, ctx) {
      const v = findVehicle(ctx.F, i.vehicle);
      const h = await ctx.deps.history(v.id);
      const rows = [
        ...h.inspections.map((x) => ({
          date: x.date,
          what: typeOf(x.type).label,
          km: x.odometer_km ?? x.odometer ?? null,
          result: x.counts ? `${x.counts.fix || 0} fix now, ${x.counts.mon || 0} monitor` : "",
          summary: String(x.summary || "").slice(0, 200),
        })),
        ...ctx.F.visits
          .filter((x) => x.vehicleId === v.id)
          .map((x) => ({ date: x.date, what: (x.status === "booked" ? "Booked: " : "") + (x.kind || "Workshop visit"), workshop: x.provider || "", details: String(x.description || "").slice(0, 200) })),
        ...h.odometer.map((x) => ({ date: x.date, what: "Km reading", km: x.km, note: x.note || "" })),
        ...h.fixes.map((x) => ({ date: x.fixed_on, what: `Fixed: ${x.point}`, by: x.fixed_by, work: x.work })),
      ];
      return { output: rows.sort((a, b) => String(b.date || "").localeCompare(String(a.date || ""))).slice(0, 15) };
    },
  },
  {
    name: "checklist_help",
    writes: false,
    description: 'How to do a checklist point: why it matters, how to check it, what OK / Monitor / Fix now look like. Search with a few words, e.g. "tread depth", "brake fluid".',
    input_schema: schema({ search: { type: "string" } }, ["search"]),
    run(i) {
      const words = String(i.search ?? "").toLowerCase().split(/\W+/).filter((w) => w.length > 2);
      const items = (checklistContent.items as any[]).map((it) => ({ it, s: words.filter((w) => `${it.text} ${it.hint || ""} ${it.sectionName}`.toLowerCase().includes(w)).length }));
      return {
        output: items
          .filter((x) => x.s)
          .sort((a, b) => b.s - a.s)
          .slice(0, 2)
          .map(({ it }) => {
            const h = it.help || {};
            return {
              point: it.text,
              checks: (it.checks || []).map((x: string) => typeOf(x).label),
              why: h.why || "",
              safety: h.safetyFirst || "",
              how: h.howToCheck || [],
              ok: h.markOk || "",
              monitor: h.markMonitor || "",
              fixNow: h.markFixNow || "",
            };
          }),
      };
    },
  },
  {
    name: "start_inspection",
    writes: false,
    description: "A link to the inspection form for a vehicle (the user does the inspection there). type: pre, post, weekly, monthly or workshop.",
    input_schema: schema({ vehicle: VEHICLE, type: { type: "string", enum: ["pre", "post", "weekly", "monthly", "workshop"] } }, ["vehicle", "type"]),
    run(i, ctx) {
      const v = findVehicle(ctx.F, i.vehicle);
      const type = ["pre", "post", "weekly", "monthly", "workshop"].includes(String(i.type)) ? String(i.type) : "weekly";
      return {
        output: { link: true, note: "A button to open the form is shown under your answer." },
        link: { href: `/bookings/vehicles/fleet/${v.id}/inspect?type=${type}`, label: `Start the ${typeOf(type).label.toLowerCase()}: ${v.name}` },
      };
    },
  },
];

/** The tools offered to this person: viewers only get the ones that read. */
export function askToolsFor(canManage: boolean): AskToolDef[] {
  return ASK_TOOLS.filter((t) => canManage || !t.writes).map(({ name, description, input_schema }) => ({ name, description, input_schema }));
}

/** Run a tool. Errors the user can fix come back as {error} for Claude to pass on. */
export async function runAskTool(name: string, input: unknown, ctx: AskCtx): Promise<AskToolResult> {
  const tool = ASK_TOOLS.find((t) => t.name === name);
  if (!tool || (tool.writes && !ctx.canManage)) return { output: { error: `There's no tool called ${name}.` } };
  if (!input || typeof input !== "object" || Array.isArray(input)) return { output: { error: "The tool input must be an object." } };
  try {
    return await tool.run(input as Record<string, any>, ctx);
  } catch (e) {
    if (e instanceof AskError) return { output: { error: e.message } };
    throw e;
  }
}
