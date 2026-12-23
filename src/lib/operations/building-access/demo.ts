// OPS Building Access: DEMO mode.
//
// Previews share the PRODUCTION database, and 486 is not applied anywhere,
// so a preview could not show this service at all. Demo mode lets Jack
// click through it with made-up people: the state lives in the browser
// tab (sessionStorage) and the server runs the same rules on it, with no
// database read or write.
//
// HARD RULE: never on production. demoModeAllowed() is an ALLOW-list: a
// Vercel preview, or local dev (NODE_ENV=development with no VERCEL_ENV).
// Anything else — production, a Vercel "development" env, a local `next
// start`, an unknown env — is no. Production is checked first, whatever else
// is set, and every demo entry point checks it (demo.test.ts proves it).

import { ALARM_AREAS } from "./config";
import type { AccessGroup, AccessMember, DemoPersona, Snapshot, Viewer } from "./types";

type Env = NodeJS.ProcessEnv | Record<string, string | undefined>;

/** Production can never run demo mode. */
export function isProductionEnv(env: Env = process.env): boolean {
  return env.VERCEL_ENV === "production" || env.VERCEL_TARGET_ENV === "production";
}

/** Demo is possible at all: a Vercel preview, or local dev. Never production. */
export function demoModeAllowed(env: Env = process.env): boolean {
  if (isProductionEnv(env)) return false;
  if (env.VERCEL_ENV === "preview") return true;
  return env.NODE_ENV === "development" && !env.VERCEL_ENV && !env.VERCEL_TARGET_ENV;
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
  { key: "enroller", label: "Face + walkthrough sign-off (H E)" },
  { key: "gideon", label: "Face + walkthrough sign-off (Gideon)" },
  { key: "sponsor", label: "Ministry leader" },
  { key: "school", label: "School leader (not on the list)" },
  { key: "member", label: "List member" },
  { key: "returner", label: "Reinstated person (signs again)" },
];

export const isDemoPersona = (v: unknown): v is DemoPersona => v === "admin" || v === "enroller" || v === "gideon" || v === "sponsor" || v === "school" || v === "member" || v === "returner";

// Fake ids and FAKE names only. None of these are real people.
const G = {
  ops: "demo-g-ops",
  pw: "demo-g-pw",
  lt: "demo-g-lt",
  tosca: "demo-g-tosca",
  men: "demo-g-missio-men",
  women: "demo-g-missio-women",
  schools: "demo-g-schools",
  helpers: "demo-g-helpers",
};
const MIN_MEN = "demo-min-missio-men";

const U = {
  admin: "demo-u-admin",
  enroller: "demo-u-enroller",
  gideon: "demo-u-gideon",
  school: "demo-u-school",
  taylor: "demo-u-taylor",
  sponsor: "demo-u-sponsor",
  member: "demo-u-member",
  chris: "demo-u-chris",
  pat: "demo-u-pat",
  robin: "demo-u-robin",
  alex: "demo-u-alex",
  jamie: "demo-u-jamie",
};

/** The demo's face enrollers (H E and Gideon): the demo's version of holding operations.access.face_enrol. */
export const demoHoldsFaceEnrol = (userId: string | null): boolean => userId === U.enroller || userId === U.gideon;
/** The demo's walkthrough sign-off holders (H E and Gideon; Jack too in real life): the demo's version of operations.access.walkthrough_signoff. */
export const demoHoldsWalkthroughSignoff = (userId: string | null): boolean => userId === U.enroller || userId === U.gideon;

/** A demo "Hub account" for an email: fake, deterministic, never a real id. */
export function demoUserIdForEmail(email: string): string {
  return `demo-u-${email.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40)}`;
}

export function demoViewer(persona: DemoPersona): Viewer {
  if (persona === "admin")
    return { userId: U.admin, name: "Demo Admin", isAdmin: true, canEnrolFace: false, canSignOffWalkthrough: false, alarmBySuperAdmin: false, leadsMinistryIds: [], isMinistryLeader: false };
  if (persona === "enroller")
    // H E is an access admin, a face enroller and a walkthrough sign-off holder.
    return { userId: U.enroller, name: "Demo Enroller", isAdmin: true, canEnrolFace: true, canSignOffWalkthrough: true, alarmBySuperAdmin: false, leadsMinistryIds: [], isMinistryLeader: false };
  if (persona === "gideon")
    // Gideon: face enroller and walkthrough sign-off (not an admin), and on the OPS list.
    return { userId: U.gideon, name: "Gideon Botha", isAdmin: false, canEnrolFace: true, canSignOffWalkthrough: true, alarmBySuperAdmin: false, leadsMinistryIds: [], isMinistryLeader: false };
  if (persona === "school")
    return { userId: U.school, name: "Demo School-Leader", isAdmin: false, canEnrolFace: false, canSignOffWalkthrough: false, alarmBySuperAdmin: false, leadsMinistryIds: [], isMinistryLeader: false };
  if (persona === "sponsor")
    return { userId: U.sponsor, name: "Sam Demo-Leader", isAdmin: false, canEnrolFace: false, canSignOffWalkthrough: false, alarmBySuperAdmin: false, leadsMinistryIds: [MIN_MEN], isMinistryLeader: true };
  if (persona === "returner")
    // r8: removed, then reinstated by an admin: signs the conditions again, then walkthrough and face.
    return { userId: U.jamie, name: "Jamie Returner", isAdmin: false, canEnrolFace: false, canSignOffWalkthrough: false, alarmBySuperAdmin: false, leadsMinistryIds: [], isMinistryLeader: false };
  return { userId: U.member, name: "Lee Demo-Member", isAdmin: false, canEnrolFace: false, canSignOffWalkthrough: false, alarmBySuperAdmin: false, leadsMinistryIds: [], isMinistryLeader: false };
}

// Every predetermined group is cap-exempt (cap null). The last group stands in
// for a NEW group an admin adds later: it defaults to a cap of 3, and is full here.
const GROUPS: AccessGroup[] = [
  { id: G.ops, name: "OPS", kind: "core", cap: null, seasonal: false, selfRequestAllowed: false, ministryId: null },
  { id: G.pw, name: "Prayer & Worship (whole team)", kind: "core", cap: null, seasonal: false, selfRequestAllowed: false, ministryId: null },
  { id: G.lt, name: "LT", kind: "core", cap: null, seasonal: false, selfRequestAllowed: false, ministryId: null },
  { id: G.tosca, name: "Tosca", kind: "core", cap: null, seasonal: false, selfRequestAllowed: false, ministryId: null },
  { id: G.men, name: "Missio Men", kind: "sponsored", cap: null, seasonal: false, selfRequestAllowed: false, ministryId: MIN_MEN },
  { id: G.women, name: "Missio Women", kind: "sponsored", cap: null, seasonal: false, selfRequestAllowed: false, ministryId: null },
  { id: G.schools, name: "Schools (seasonal)", kind: "sponsored", cap: null, seasonal: true, selfRequestAllowed: true, ministryId: null },
  { id: G.helpers, name: "Open day helpers (example new group)", kind: "sponsored", cap: 3, seasonal: false, selfRequestAllowed: false, ministryId: null },
];

const base = (over: Partial<AccessMember> & Pick<AccessMember, "id" | "groupId" | "fullName" | "status">): AccessMember => ({
  userId: null,
  requestType: "sponsored",
  personHoldsFaceEnrol: false,
  personHoldsWalkthroughSignoff: false,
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
  walkthroughById: null,
  faceEnrolledAt: null,
  faceEnrolledByName: null,
  faceEnrolledById: null,
  revokedAt: null,
  revokedReason: null,
  reinstatedAt: null,
  ...over,
});

// Walkthrough signed off by the demo enroller (H E, a sign-off holder) and the
// face by the demo enroller too. (r6: only sign-off holders tick walkthroughs.)
const done = (by: string) => {
  const walker = { id: U.enroller, name: "Demo Enroller" };
  return {
    decidedAt: "2026-12-01T09:00:00.000Z",
    decidedByName: "Demo Admin",
    signedAt: "2026-12-01T10:00:00.000Z",
    signedName: by,
    conditionsVersion: "draft-2026-12-07",
    walkthroughAt: "2026-12-02T17:30:00.000Z",
    walkthroughByName: walker.name,
    walkthroughById: walker.id,
    faceEnrolledAt: "2026-12-03T08:15:00.000Z",
    faceEnrolledByName: "Demo Enroller",
    faceEnrolledById: U.enroller,
  };
};

/** A fresh demo world: a few people at each stage, one group at its cap. */
export function demoSeed(persona: DemoPersona = "admin"): Snapshot {
  const members: AccessMember[] = [
    base({ id: "demo-m-1", groupId: G.ops, userId: U.admin, fullName: "Demo Admin", status: "active", ...done("Demo Admin") }),
    base({ id: "demo-m-2", groupId: G.pw, userId: U.member, fullName: "Lee Demo-Member", status: "active", ...done("Lee Demo-Member") }),
    base({ id: "demo-m-3", groupId: G.lt, userId: U.pat, fullName: "Pat Example", status: "approved", decidedAt: "2026-12-04T09:00:00.000Z", decidedByName: "Auto-approved (core group)", signedAt: "2026-12-04T10:00:00.000Z", signedName: "Pat Example", conditionsVersion: "draft-2026-12-07" }),
    base({ id: "demo-m-4", groupId: G.men, userId: U.sponsor, fullName: "Sam Demo-Leader", status: "active", sponsorId: U.admin, sponsorName: "Demo Admin", ...done("Sam Demo-Leader") }),
    base({ id: "demo-m-5", groupId: G.men, userId: U.chris, fullName: "Chris Sample", status: "active", sponsorId: U.sponsor, sponsorName: "Sam Demo-Leader", reason: "Sets up chairs for the Tuesday night meeting", ...done("Chris Sample") }),
    base({ id: "demo-m-6", groupId: G.men, userId: "demo-u-jordan", fullName: "Jordan Placeholder", status: "pending", sponsorId: U.sponsor, sponsorName: "Sam Demo-Leader", email: "jordan@example.test", phone: "000 000 0000", reason: "Locks up after the Thursday prayer meeting", requestedAt: "2026-12-07T07:45:00.000Z" }),
    base({ id: "demo-m-7", groupId: G.schools, userId: U.robin, fullName: "Robin Testcase", status: "approved", sponsorName: "Demo Admin", reason: "School leader, early prayer", seasonEnd: "2026-12-05", decidedAt: "2026-11-20T09:00:00.000Z", decidedByName: "Demo Admin" }),
    base({ id: "demo-m-8", groupId: G.women, userId: U.alex, fullName: "Alex Mockperson", status: "revoked", sponsorId: U.admin, sponsorName: "Demo Admin", revokedAt: "2026-11-28T09:00:00.000Z", revokedReason: "failed_lockup", ...done("Alex Mockperson") }),
    // Gideon: a face enroller on the OPS list who enrolled his own face and ticked his own walkthrough.
    base({
      id: "demo-m-10", groupId: G.ops, userId: U.gideon, fullName: "Gideon Botha", status: "active", sponsorId: U.admin, sponsorName: "Demo Admin",
      ...done("Gideon Botha"),
      walkthroughByName: "Gideon Botha", walkthroughById: U.gideon, faceEnrolledByName: "Gideon Botha", faceEnrolledById: U.gideon,
    }),
    // The school-leader funnel: asked for themselves, no sponsor, waiting for an admin.
    base({
      id: "demo-m-11", groupId: G.schools, userId: U.taylor, requestType: "school_leader_self", fullName: "Taylor Schoolleader", status: "pending",
      email: "taylor@example.test", phone: "000 000 0001", reason: "Head of a school group, early morning prayer", seasonEnd: "2027-03-31",
      requestedAt: "2026-12-07T06:20:00.000Z",
    }),
    // A capped example group, at its cap.
    base({ id: "demo-m-12", groupId: G.helpers, userId: "demo-u-quinn", fullName: "Quinn Filler", status: "active", sponsorId: U.sponsor, sponsorName: "Sam Demo-Leader", reason: "Open day parking", ...done("Quinn Filler") }),
    base({ id: "demo-m-13", groupId: G.helpers, fullName: "Reese Filler", status: "approved", sponsorId: U.sponsor, sponsorName: "Sam Demo-Leader", reason: "Open day tea", decidedAt: "2026-12-05T09:00:00.000Z", decidedByName: "Demo Admin" }),
    base({ id: "demo-m-14", groupId: G.helpers, fullName: "Sky Filler", status: "pending", sponsorId: U.sponsor, sponsorName: "Sam Demo-Leader", reason: "Open day signs", requestedAt: "2026-12-06T10:00:00.000Z" }),
    // Unlinked: no Hub account yet, so onboarding waits for an admin to link one.
    // r8: removed after a failed lockup, then reinstated by an admin. Signature,
    // walkthrough and face were all cleared: Jamie signs again first.
    base({
      id: "demo-m-15", groupId: G.women, userId: U.jamie, fullName: "Jamie Returner", status: "approved", sponsorId: U.admin, sponsorName: "Demo Admin",
      reason: "Missio Women setup", decidedAt: "2026-12-08T09:00:00.000Z", decidedByName: "Demo Admin", reinstatedAt: "2026-12-08T09:00:00.000Z",
    }),
    base({ id: "demo-m-9", groupId: G.tosca, fullName: "Morgan Nolink", status: "approved", sponsorId: U.admin, sponsorName: "Demo Admin", decidedAt: "2026-12-06T09:00:00.000Z", decidedByName: "Auto-approved (core group)", reason: "Tosca tech, Friday nights" }),
  ];
  return {
    viewer: demoViewer(persona),
    groups: GROUPS.map((g) => ({ ...g })),
    members: members.map((m) => ({ ...m, personHoldsFaceEnrol: demoHoldsFaceEnrol(m.userId), personHoldsWalkthroughSignoff: demoHoldsWalkthroughSignoff(m.userId) })),
    alarmLog: [
      { id: "demo-l-1", at: "2026-12-06T21:40:00.000Z", actorName: "Lee Demo-Member", command: "arm", area: 1, result: "ok", detail: null, olarmStatus: 200, stateAfter: "armed", mock: true },
      { id: "demo-l-2", at: "2026-12-07T05:55:00.000Z", actorName: "Demo Admin", command: "disarm", area: 1, result: "ok", detail: null, olarmStatus: 200, stateAfter: "disarmed", mock: true },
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
    alarmControl: "mock",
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
  // Who holds face_enrol is the demo's own list, never the payload's.
  const members = s.members.map((m) => ({ ...m, requestType: m.requestType ?? "sponsored", personHoldsFaceEnrol: demoHoldsFaceEnrol(m.userId ?? null), personHoldsWalkthroughSignoff: demoHoldsWalkthroughSignoff(m.userId ?? null) }));
  return { ...(s as Snapshot), members, viewer: demoViewer(persona), alarmControl: "mock", demo: { persona } };
}
