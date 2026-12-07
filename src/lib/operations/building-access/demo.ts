// OPS Building Access: DEMO mode.
//
// Previews share the PRODUCTION database, and 486 is not applied anywhere,
// so a preview could not show this service at all. Demo mode lets Jack
// click through it with made-up people: the state lives in the browser
// tab (sessionStorage) and the server runs the same rules on it, with no
// database read or write.
//
// HARD RULE: never on production. demoModeAllowed() is false whenever
// VERCEL_ENV (or VERCEL_TARGET_ENV) is "production", whatever else is set,
// and every demo entry point checks it (demo.test.ts proves it).

import { ALARM_AREAS } from "./config";
import type { AccessGroup, AccessMember, DemoPersona, Snapshot, Viewer } from "./types";

type Env = NodeJS.ProcessEnv | Record<string, string | undefined>;

/** Production can never run demo mode. */
export function isProductionEnv(env: Env = process.env): boolean {
  return env.VERCEL_ENV === "production" || env.VERCEL_TARGET_ENV === "production";
}

/** Demo is possible at all: anywhere but production. */
export function demoModeAllowed(env: Env = process.env): boolean {
  return !isProductionEnv(env);
}

/**
 * Demo is on: a Vercel preview, or the 486 tables are missing (a local
 * run against a database without them). Never on production, even when
 * the tables are missing there: production shows "not set up yet".
 */
export function demoModeActive(env: Env = process.env, opts: { tablesMissing?: boolean } = {}): boolean {
  if (!demoModeAllowed(env)) return false;
  return env.VERCEL_ENV === "preview" || opts.tablesMissing === true;
}

/** The preview never reads the 486 tables: it goes straight to demo. */
export function demoWithoutDbRead(env: Env = process.env): boolean {
  return demoModeAllowed(env) && env.VERCEL_ENV === "preview";
}

export const DEMO_PERSONAS: readonly { key: DemoPersona; label: string }[] = [
  { key: "admin", label: "Access admin" },
  { key: "sponsor", label: "Ministry leader" },
  { key: "member", label: "List member" },
];

export const isDemoPersona = (v: unknown): v is DemoPersona => v === "admin" || v === "sponsor" || v === "member";

// Fake ids and FAKE names only. None of these are real people.
const G = {
  ops: "demo-g-ops",
  pw: "demo-g-pw",
  lt: "demo-g-lt",
  tosca: "demo-g-tosca",
  men: "demo-g-missio-men",
  women: "demo-g-missio-women",
  schools: "demo-g-schools",
};
const MIN_MEN = "demo-min-missio-men";

const U = {
  admin: "demo-u-admin",
  sponsor: "demo-u-sponsor",
  member: "demo-u-member",
};

export function demoViewer(persona: DemoPersona): Viewer {
  if (persona === "admin")
    return { userId: U.admin, name: "Demo Admin", isAdmin: true, canEnrolFace: true, leadsMinistryIds: [], isMinistryLeader: false };
  if (persona === "sponsor")
    return { userId: U.sponsor, name: "Sam Demo-Leader", isAdmin: false, canEnrolFace: false, leadsMinistryIds: [MIN_MEN], isMinistryLeader: true };
  return { userId: U.member, name: "Lee Demo-Member", isAdmin: false, canEnrolFace: false, leadsMinistryIds: [], isMinistryLeader: false };
}

const GROUPS: AccessGroup[] = [
  { id: G.ops, name: "OPS", kind: "core", cap: null, seasonal: false, ministryId: null },
  { id: G.pw, name: "Prayer & Worship (whole team)", kind: "core", cap: null, seasonal: false, ministryId: null },
  { id: G.lt, name: "LT", kind: "core", cap: null, seasonal: false, ministryId: null },
  { id: G.tosca, name: "Tosca", kind: "core", cap: null, seasonal: false, ministryId: null },
  { id: G.men, name: "Missio Men", kind: "sponsored", cap: 3, seasonal: false, ministryId: MIN_MEN },
  { id: G.women, name: "Missio Women", kind: "sponsored", cap: 3, seasonal: false, ministryId: null },
  { id: G.schools, name: "Schools (seasonal)", kind: "sponsored", cap: 3, seasonal: true, ministryId: null },
];

const base = (over: Partial<AccessMember> & Pick<AccessMember, "id" | "groupId" | "fullName" | "status">): AccessMember => ({
  userId: null,
  email: null,
  phone: null,
  sponsorId: null,
  sponsorName: null,
  reason: null,
  seasonEnd: null,
  requestedAt: "2026-12-01T08:00:00.000Z",
  decidedAt: null,
  decidedByName: null,
  signedAt: null,
  signedName: null,
  conditionsVersion: null,
  walkthroughAt: null,
  walkthroughByName: null,
  faceEnrolledAt: null,
  faceEnrolledByName: null,
  revokedAt: null,
  revokedReason: null,
  ...over,
});

const done = (by: string) => ({
  decidedAt: "2026-12-01T09:00:00.000Z",
  decidedByName: "Demo Admin",
  signedAt: "2026-12-01T10:00:00.000Z",
  signedName: by,
  conditionsVersion: "draft-2026-12-07",
  walkthroughAt: "2026-12-02T17:30:00.000Z",
  walkthroughByName: "Demo Admin",
  faceEnrolledAt: "2026-12-03T08:15:00.000Z",
  faceEnrolledByName: "Demo Admin",
});

/** A fresh demo world: a few people at each stage, one group at its cap. */
export function demoSeed(persona: DemoPersona = "admin"): Snapshot {
  const members: AccessMember[] = [
    base({ id: "demo-m-1", groupId: G.ops, userId: U.admin, fullName: "Demo Admin", status: "active", ...done("Demo Admin") }),
    base({ id: "demo-m-2", groupId: G.pw, userId: U.member, fullName: "Lee Demo-Member", status: "active", ...done("Lee Demo-Member") }),
    base({ id: "demo-m-3", groupId: G.lt, fullName: "Pat Example", status: "approved", decidedAt: "2026-12-04T09:00:00.000Z", decidedByName: "Auto-approved (core group)", signedAt: "2026-12-04T10:00:00.000Z", signedName: "Pat Example", conditionsVersion: "draft-2026-12-07" }),
    base({ id: "demo-m-4", groupId: G.men, userId: U.sponsor, fullName: "Sam Demo-Leader", status: "active", sponsorName: "Demo Admin", ...done("Sam Demo-Leader") }),
    base({ id: "demo-m-5", groupId: G.men, fullName: "Chris Sample", status: "active", sponsorId: U.sponsor, sponsorName: "Sam Demo-Leader", reason: "Sets up chairs for the Tuesday night meeting", ...done("Chris Sample") }),
    base({ id: "demo-m-6", groupId: G.men, fullName: "Jordan Placeholder", status: "pending", sponsorId: U.sponsor, sponsorName: "Sam Demo-Leader", email: "jordan@example.test", phone: "000 000 0000", reason: "Locks up after the Thursday prayer meeting", requestedAt: "2026-12-07T07:45:00.000Z" }),
    base({ id: "demo-m-7", groupId: G.schools, fullName: "Robin Testcase", status: "approved", sponsorName: "Demo Admin", reason: "School leader, early prayer", seasonEnd: "2026-12-05", decidedAt: "2026-11-20T09:00:00.000Z", decidedByName: "Demo Admin" }),
    base({ id: "demo-m-8", groupId: G.women, fullName: "Alex Mockperson", status: "revoked", sponsorName: "Demo Admin", revokedAt: "2026-11-28T09:00:00.000Z", revokedReason: "failed_lockup", ...done("Alex Mockperson") }),
  ];
  return {
    viewer: demoViewer(persona),
    groups: GROUPS.map((g) => ({ ...g })),
    members,
    alarmLog: [
      { id: "demo-l-1", at: "2026-12-06T21:40:00.000Z", actorName: "Lee Demo-Member", command: "arm", area: 1, result: "ok", detail: null, mock: true },
      { id: "demo-l-2", at: "2026-12-07T05:55:00.000Z", actorName: "Demo Admin", command: "disarm", area: 1, result: "ok", detail: null, mock: true },
    ],
    lockups: [
      {
        id: "demo-f-1",
        // Ten days ago, so it stays on the 30-day dashboard card.
        occurredOn: new Date(Date.now() - 10 * 86400_000).toISOString().slice(0, 10),
        memberId: "demo-m-8",
        personName: "Alex Mockperson",
        note: "Side door found open at 22:10, alarm not armed.",
        missed: ["[Placeholder] Side door pulled shut", "[Placeholder] Alarm armed and showing armed"],
        checklistVersion: "placeholder-v0",
        recordedByName: "Demo Admin",
        recordedAt: "2026-11-28T07:30:00.000Z",
      },
    ],
    areas: ALARM_AREAS.map((a) => ({ area: a.num, label: a.label, state: "disarmed" as const })),
    demo: { persona },
  };
}

/** Swap who you are in the demo. Keeps the world, changes the viewer. */
export function withPersona(s: Snapshot, persona: DemoPersona): Snapshot {
  return { ...s, viewer: demoViewer(persona), demo: { persona } };
}

/**
 * Accept a demo state from the browser. It is fake data by definition, so
 * the only job here is shape and size: never trust it for anything real.
 */
export function parseDemoState(raw: unknown): Snapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const s = raw as Partial<Snapshot>;
  if (!Array.isArray(s.groups) || !Array.isArray(s.members) || !Array.isArray(s.alarmLog) || !Array.isArray(s.lockups) || !Array.isArray(s.areas)) return null;
  if (s.members.length > 200 || s.alarmLog.length > 500 || s.lockups.length > 200 || s.groups.length > 50) return null;
  const persona = isDemoPersona(s.demo?.persona) ? s.demo!.persona : "admin";
  // The viewer always comes from the persona, never from the payload.
  return { ...(s as Snapshot), viewer: demoViewer(persona), demo: { persona } };
}
