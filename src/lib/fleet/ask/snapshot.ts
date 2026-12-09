// Fleet Ask: what Claude is told. A port of chatSnapshot, vehicleBrief and chatInstructions
// in vehicles-module/app/ffsa-fleet.html, reading the Hub's rules instead of the app's
// globals. Pure: a function of FleetData, so it can be tested without a database.
//
// KEEP ASK UPDATED (CLAUDE.md, Fleet): when Fleet gains a screen, a rule or a field the
// co-ordinator would ask about, add it here and, if it's a change, a tool in tools.ts.

import {
  B2B_KIND,
  KM_RULES,
  STATUS,
  checklistIndex,
  clashList,
  dayName,
  effStatus,
  fmtKm,
  fmtMins,
  kindShort,
  kmPlan,
  kmRate,
  nextService,
  schedule,
  seatClass,
  timeWeek,
  todayTasks,
  tripName,
  typeOf,
  vehicleAlerts,
  vmapOf,
  weekStartOf,
  weekly,
  weeklyOnly,
  wsEvents,
  addDays,
  type FleetData,
  type FleetVehicle,
} from "../rules";

const DAYS_LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const WATCH_KIND: Record<string, string> = { damage: "Damage", repair: "Recent repair", issue: "Known problem" };
const has = (v: unknown) => v !== null && v !== undefined && v !== "";

/** One vehicle as Claude sees it. */
export function vehicleBrief(F: FleetData, v: FleetVehicle) {
  const w = weekly(F, v);
  const p = kmPlan(v);
  const r = kmRate(v);
  const ns = nextService(v, F.today);
  const ix = checklistIndex(F.checklist);
  const cond = v.condition || {};
  const issues = Object.entries(cond)
    .filter(([id, c]) => c && (c.s === "fix" || c.s === "mon") && ix[id])
    .map(([id, c]) => `${STATUS[c.s as string]}: ${ix[id].t}${c.n ? " (" + c.n + ")" : ""} [${c.d}]`)
    .slice(0, 12);
  return {
    id: v.id,
    name: v.name,
    reg: v.reg || "",
    vehicle: [v.year, v.make, v.model].filter(has).join(" "),
    seats: v.seats ?? null,
    type: seatClass(v),
    fuel: v.fuel || "",
    status: effStatus(F, v),
    statusSince: v.statusSince || "",
    odometer: has(v.odometer) ? Number(v.odometer) : null,
    odometerDate: v.odometerDate || "",
    kmPerDay: r ? Math.round(r) : null,
    inspectionDay: w.wd ? DAYS_LONG[w.wd - 1] : null,
    thisWeeksCheck: w.wd ? `${w.name}: ${w.label}` : "No inspection day set",
    lastInspection: v.lastInspection ? `${typeOf(v.lastInspection.type).label}, ${v.lastInspection.date}` : "none yet",
    lastPostRental: v.lastPost?.date || "",
    licenceDiscExpires: v.licenceExpiry || "",
    lastService: v.lastService && (v.lastService.date || has(v.lastService.km)) ? v.lastService : null,
    lastBumperToBumper: v.lastB2B && (v.lastB2B.date || has(v.lastB2B.km)) ? v.lastB2B : null,
    nextService: p.service
      ? { atKm: p.service.km, kmLeft: p.service.left, ...(ns?.date ? { byDate: ns.date } : {}) }
      : "unknown (no service km on record)",
    nextBumperToBumper: p.inspect ? { atKm: p.inspect.km, kmLeft: p.inspect.left } : "unknown",
    serviceAndInspectionAsOneVisit: p.combined,
    pointsToFixOrWatch: issues,
    keepAnEyeOn: (v.watch || []).map((x) => `${WATCH_KIND[x.k || ""] || "Note"}: ${x.t}`).slice(0, 8),
    needsAttention: vehicleAlerts(F, v)
      .filter((a) => a.sev !== "info")
      .map((a) => a.text),
  };
}

/** The live data Claude answers from. */
export function askSnapshot(F: FleetData, extra: { coordinator?: string | null } = {}) {
  const today = F.today;
  const ws = weekStartOf(today);
  const sc = schedule(F);
  const { tasks, later } = todayTasks(F);
  const tw = timeWeek(F);
  const vmap = vmapOf(F);
  const name = (id: string) => vmap[id]?.name || "";
  return {
    today,
    weekday: dayName(today),
    weekStarts: ws,
    weeklyChecksOnlyThisWeek: weeklyOnly(F, ws),
    weeklyOnlyWeeks: F.schedule?.weeklyOnly || [],
    inspectionDays: sc.days.map((d) => DAYS_LONG[d - 1]),
    maxVehiclesPerDay: sc.max,
    timeThisWeek: `${fmtMins(tw.total)} of ${fmtMins(tw.budget)}`,
    vehicleCoordinator: extra.coordinator || F.notify?.coordName || "",
    toDoToday: tasks.map((t) => `${t.v.name}: ${t.title}. ${t.sub}`),
    comingUp: later.map((x) => `${x.v.name}: ${x.text}`),
    vehicles: F.vehicles.map((v) => vehicleBrief(F, v)),
    bookings: F.trips
      .filter((t) => (t.to || "") >= addDays(today, -14))
      .sort((a, b) => (a.from || "").localeCompare(b.from || ""))
      .map((t) => ({
        vehicle: name(t.vehicleId) || t.vehicleId,
        from: t.from,
        dueBack: t.to,
        label: tripName(t),
        bookedBy: t.who || "",
        ...(t.onHold ? { onHoldSince: t.onHold } : {}),
      })),
    workshopVisitsBooked: wsEvents(F)
      .filter((w) => w.to >= addDays(today, -14))
      .map((w) => ({
        vehicle: name(w.vehicleId) || w.vehicleId,
        kind: kindShort(w.kind),
        from: w.from,
        backOn: w.to,
        workshop: w.provider || "",
        description: (w.rec?.description || "").slice(0, 200),
      })),
    clashes: clashList(F).map((c) => `${name(c.vehicleId)}: ${c.text}`),
    workshops: (F.providers || []).map((p) => p.name),
  };
}

/** The rules part of the prompt: the same for every question, so it's cached. */
export function askRules(F: FleetData, canChange: boolean): string {
  const sc = schedule(F);
  const budget = Number(F.schedule?.budgetHours || 5) * 60;
  return `You are Ask, the assistant inside Fleet in the FFSA Hub. You help FFSA's Vehicle Coordinator look after FFSA's vehicles: inspections, km readings, bookings, workshop visits and services.

How to answer:
- Use only the FLEET DATA below and what your tools return. If something isn't there, say so. Never guess km, dates or bookings.
- Be brief and plain, like a helpful colleague: one to four short lines. Use vehicle names (add the registration when it helps). Write dates like "Wed 18 Nov" and km like "312 700 km". Plain text; a list with "- " lines is fine; no headings or tables.
${
  canChange
    ? `- To change anything, call a tool. A tool doesn't save anything: it puts a button under your answer, and nothing changes until the user taps it. So never say something was done; say what will happen when they tap the button (for example "Tap Log it to save."). Messages starting "[Saved]" or "[Not saved]" tell you what the user did with earlier buttons.
- Don't propose the same change twice. Propose at most three changes per answer.`
    : `- This person can look things up but can't change anything in Fleet. If they ask for a change, say the Vehicle Coordinator can make it.`
}
- If it's unclear which vehicle, date or km they mean, ask one short question instead of guessing.
- You can't do an inspection, take photos or attach files here. For an inspection, call start_inspection, which gives a link to the form. For invoices and photos, point them to the vehicle's page.
- Bookings are made in Rent a Vehicle, not here: call check_booking to see what's free and get a link to the booking form.
- You can't delete anything.
- For how-to questions about a check, call checklist_help.

FFSA rules Fleet follows:
- Each vehicle has a weekly inspection on its own day (${sc.days.map((d) => DAYS_LONG[d - 1]).join(", ")}). The first check of the month is the longer monthly check, unless that week is set to weekly checks only. A check is postponed while the vehicle is on a booking or at the workshop. Pre-rental inspection before a vehicle leaves, post-rental inspection when it's back.
- Bumper-to-bumper inspection at the workshop every ${fmtKm(KM_RULES.inspect)}, service every ${fmtKm(KM_RULES.service)} unless the vehicle has its own interval (a service covers the inspection, so they're one visit). Warn ${fmtKm(KM_RULES.warn)} before.
- A workshop visit on the same day as a booking is a clash. A similar vehicle is the same type (van: 7 or more seats; otherwise car). The first free 48 hours is the first two weekdays in a row with no booking or workshop visit.
- A booking's due-back day is the day after the last day it's needed. After an international team's booking the vehicles are held for 3 working days (no weekends, South African public holidays or the holiday break) for the post-rental inspection and a full valet; during the break the hold doesn't stop another team booking them.
- FFSA is closed on public holidays and in the holiday break (set in Schedule; this year Fri 11 Dec – Sun 10 Jan). On closed days: no routine checks (a check on a public holiday moves to the next working day that week), no 07:00 reminder, and workshops are closed, so don't suggest workshop visits then. Bookings go ahead as normal. In the break, whoever hosts the team or the Vehicle Coordinator does the pre- and post-rental inspections.
- A vehicle "For sale" can still be booked, but only for days within the next 10 days.
- The coordinator's budget is ${fmtMins(budget)} a week for inspections and bookings. Workshop visits themselves aren't the coordinator's job.
- Workshop visit kinds: ${B2B_KIND} (bumper-to-bumper), Service, and the others the tools list.`;
}

