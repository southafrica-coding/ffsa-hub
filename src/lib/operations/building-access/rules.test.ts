import { describe, expect, it } from "vitest";
import { demoSeed, demoViewer } from "./demo";
import { alarmAllowed, canMarkFace, canSponsorInto, canTickWalkthrough, capCheck, onboarding, seasonEnded, settledStatus } from "./rules";
import type { AccessMember } from "./types";

const s = demoSeed();
const byId = (id: string) => s.members.find((m) => m.id === id)!;
const group = (id: string) => s.groups.find((g) => g.id === id)!;

describe("caps", () => {
  it("counts pending, approved and active against the cap; core groups never fill", () => {
    expect(capCheck(group("demo-g-missio-men"), s.members)).toEqual({ ok: false, used: 3, cap: 3 });
    expect(capCheck(group("demo-g-ops"), s.members).ok).toBe(true);
    // A revoked person frees their place.
    expect(capCheck(group("demo-g-missio-women"), s.members)).toEqual({ ok: true, used: 0, cap: 3 });
  });
});

describe("alarm permission", () => {
  it("is on only when active and all three gates are done", () => {
    expect(alarmAllowed(byId("demo-m-2"))).toBe(true);
    expect(alarmAllowed(byId("demo-m-3"))).toBe(false); // signed only
    const all3: AccessMember = { ...byId("demo-m-3"), walkthroughAt: "x", faceEnrolledAt: "x" };
    expect(alarmAllowed(all3)).toBe(false); // still 'approved' until settled
    expect(settledStatus(all3)).toBe("active");
    expect(alarmAllowed({ ...all3, status: settledStatus(all3) })).toBe(true);
    expect(alarmAllowed({ ...byId("demo-m-2"), status: "revoked" })).toBe(false);
    expect(settledStatus({ ...byId("demo-m-2"), faceEnrolledAt: null })).toBe("approved");
    expect(onboarding(byId("demo-m-3")).done).toBe(1);
  });
});

describe("who may do what", () => {
  it("ministry leaders sponsor their own groups (and ungrouped ones); admins any", () => {
    const sponsor = demoViewer("sponsor");
    expect(canSponsorInto(sponsor, group("demo-g-missio-men"))).toBe(true);
    expect(canSponsorInto(sponsor, group("demo-g-schools"))).toBe(true);
    expect(canSponsorInto(demoViewer("member"), group("demo-g-schools"))).toBe(false);
    expect(canSponsorInto({ ...sponsor, leadsMinistryIds: ["other"] }, group("demo-g-missio-men"))).toBe(false);
  });

  it("nobody ticks their own walkthrough; onboarded members can tick others", () => {
    const member = demoViewer("member");
    expect(canTickWalkthrough(member, byId("demo-m-3"), s.members)).toBe(true);
    expect(canTickWalkthrough(member, { ...byId("demo-m-3"), userId: member.userId }, s.members)).toBe(false);
    const stranger = { ...member, userId: "nobody" };
    expect(canTickWalkthrough(stranger, byId("demo-m-3"), s.members)).toBe(false);
  });

  it("only the face enroller marks face, never their own", () => {
    expect(canMarkFace(demoViewer("member"), byId("demo-m-3"))).toBe(false);
    expect(canMarkFace(demoViewer("admin"), byId("demo-m-3"))).toBe(true);
    expect(canMarkFace(demoViewer("admin"), { ...byId("demo-m-3"), userId: demoViewer("admin").userId })).toBe(false);
  });

  it("season end is a flag only", () => {
    expect(seasonEnded(byId("demo-m-7"), "2026-12-07")).toBe(true);
    expect(seasonEnded(byId("demo-m-7"), "2026-12-01")).toBe(false);
  });
});
