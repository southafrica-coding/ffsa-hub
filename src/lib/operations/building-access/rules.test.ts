import { describe, expect, it } from "vitest";
import { demoSeed, demoViewer } from "./demo";
import {
  alarmAllowed,
  canDecide,
  canLinkUser,
  canMarkFace,
  canSign,
  canSponsorInto,
  canTickWalkthrough,
  capCheck,
  gatesValid,
  onboarding,
  seasonEnded,
  settledStatus,
} from "./rules";
import type { AccessMember } from "./types";

const s = demoSeed();
const byId = (id: string) => s.members.find((m) => m.id === id)!;
const group = (id: string) => s.groups.find((g) => g.id === id)!;

describe("caps", () => {
  it("counts pending, approved and active against the cap; core groups never fill", () => {
    // The example new group has the default cap of 3 and is full.
    expect(capCheck(group("demo-g-helpers"), s.members)).toEqual({ ok: false, used: 3, cap: 3 });
    // Every predetermined group is exempt, however many people it holds.
    for (const id of ["demo-g-ops", "demo-g-pw", "demo-g-lt", "demo-g-tosca", "demo-g-missio-men", "demo-g-missio-women", "demo-g-schools"]) {
      expect(group(id).cap).toBeNull();
      expect(capCheck(group(id), s.members).ok).toBe(true);
    }
    expect(capCheck(group("demo-g-missio-men"), s.members)).toEqual({ ok: true, used: 3, cap: null });
  });
});

describe("alarm permission", () => {
  const all3: AccessMember = {
    ...byId("demo-m-3"),
    walkthroughAt: "x",
    walkthroughById: "demo-u-admin",
    faceEnrolledAt: "x",
    faceEnrolledById: "demo-u-enroller",
  };

  it("is on only when active and all three gates are done", () => {
    expect(alarmAllowed(byId("demo-m-2"))).toBe(true);
    expect(alarmAllowed(byId("demo-m-3"))).toBe(false); // signed only
    expect(alarmAllowed(all3)).toBe(false); // still 'approved' until settled
    expect(settledStatus(all3)).toBe("active");
    expect(alarmAllowed({ ...all3, status: settledStatus(all3) })).toBe(true);
    expect(alarmAllowed({ ...byId("demo-m-2"), status: "revoked" })).toBe(false);
    expect(settledStatus({ ...byId("demo-m-2"), faceEnrolledAt: null })).toBe("approved");
    expect(onboarding(byId("demo-m-3")).done).toBe(1);
  });

  it("B1: needs a linked user, and the walkthrough and face done by someone else", () => {
    const unlinked = { ...all3, userId: null };
    expect(gatesValid(unlinked)).toBe(false);
    expect(settledStatus(unlinked)).toBe("approved");
    expect(alarmAllowed({ ...unlinked, status: "active" })).toBe(false);
    const ownWalk = { ...all3, walkthroughById: all3.userId };
    expect(settledStatus(ownWalk)).toBe("approved");
    expect(alarmAllowed({ ...ownWalk, status: "active" })).toBe(false);
    const ownFace = { ...all3, faceEnrolledById: all3.userId };
    expect(alarmAllowed({ ...ownFace, status: "active" })).toBe(false);
    expect(alarmAllowed({ ...all3, status: "active", walkthroughById: null })).toBe(false);
    // Review's relink: stamped by the admin, then pointed at the admin.
    const relinked = { ...all3, userId: "demo-u-admin" };
    expect(alarmAllowed({ ...relinked, status: "active" })).toBe(false);
  });
});

describe("who may do what", () => {
  it("ministry leaders sponsor capped groups only (their own, or ungrouped); admins any", () => {
    const sponsor = demoViewer("sponsor");
    expect(canSponsorInto(sponsor, group("demo-g-missio-men"))).toBe(true);
    expect(canSponsorInto(sponsor, group("demo-g-schools"))).toBe(true);
    expect(canSponsorInto(demoViewer("member"), group("demo-g-schools"))).toBe(false);
    expect(canSponsorInto({ ...sponsor, leadsMinistryIds: ["other"] }, group("demo-g-missio-men"))).toBe(false);
  });

  it("S1: only access admins add to core groups", () => {
    for (const g of ["demo-g-ops", "demo-g-pw", "demo-g-lt", "demo-g-tosca"]) {
      expect(canSponsorInto(demoViewer("sponsor"), group(g))).toBe(false);
      expect(canSponsorInto(demoViewer("admin"), group(g))).toBe(true);
    }
  });

  it("nobody decides a request they are the person or sponsor of", () => {
    const pending = byId("demo-m-6"); // sponsored by the demo leader
    expect(canDecide(demoViewer("admin"), pending)).toBe(true);
    expect(canDecide(demoViewer("sponsor"), pending)).toBe(false);
    expect(canDecide(demoViewer("admin"), { ...pending, sponsorId: "demo-u-admin" })).toBe(false);
    expect(canDecide(demoViewer("admin"), { ...pending, userId: "demo-u-admin" })).toBe(false);
  });

  it("nobody ticks their own walkthrough; onboarded members can tick others", () => {
    const member = demoViewer("member");
    expect(canTickWalkthrough(member, byId("demo-m-3"), s.members)).toBe(true);
    expect(canTickWalkthrough(member, { ...byId("demo-m-3"), userId: member.userId }, s.members)).toBe(false);
    // A face enroller may tick their own walkthrough, but not after someone else enrolled their face.
    const e = demoViewer("enroller");
    const own = { ...byId("demo-m-3"), userId: e.userId, faceEnrolledAt: null, faceEnrolledById: null };
    expect(canTickWalkthrough(e, own, s.members)).toBe(true);
    expect(canTickWalkthrough(e, { ...own, faceEnrolledAt: "2026-12-01T00:00:00Z", faceEnrolledById: "someone-else" }, s.members)).toBe(false);
    const stranger = { ...member, userId: "nobody" };
    expect(canTickWalkthrough(stranger, byId("demo-m-3"), s.members)).toBe(false);
  });

  it("S2: only face enrollers mark face (not every admin); a face enroller may enrol their own", () => {
    expect(canMarkFace(demoViewer("member"), byId("demo-m-3"))).toBe(false);
    expect(canMarkFace(demoViewer("admin"), byId("demo-m-3"))).toBe(false);
    expect(canMarkFace(demoViewer("enroller"), byId("demo-m-3"))).toBe(true);
    expect(canMarkFace(demoViewer("enroller"), { ...byId("demo-m-3"), userId: demoViewer("enroller").userId })).toBe(true);
    expect(canMarkFace(demoViewer("gideon"), byId("demo-m-3"))).toBe(true);
    // Not a face enroller: never your own face.
    expect(canMarkFace(demoViewer("member"), { ...byId("demo-m-3"), userId: demoViewer("member").userId })).toBe(false);
    // After a self walkthrough, only that person enrols the face.
    expect(canMarkFace(demoViewer("enroller"), { ...byId("demo-m-3"), walkthroughById: byId("demo-m-3").userId })).toBe(false);
  });

  it("B1: unlinked rows can't be onboarded until an admin links them", () => {
    const unlinked = byId("demo-m-9");
    expect(unlinked.userId).toBeNull();
    expect(canSign(demoViewer("admin"), unlinked)).toBe(false);
    expect(canTickWalkthrough(demoViewer("admin"), unlinked, s.members)).toBe(false);
    expect(canMarkFace(demoViewer("enroller"), unlinked)).toBe(false);
    expect(canLinkUser(demoViewer("admin"), unlinked)).toBe(true);
    expect(canLinkUser(demoViewer("sponsor"), unlinked)).toBe(false);
    expect(canLinkUser(demoViewer("admin"), { ...unlinked, signedAt: "x" })).toBe(false);
    expect(canLinkUser(demoViewer("admin"), byId("demo-m-3"))).toBe(false); // already linked
  });

  it("season end is a flag only", () => {
    expect(seasonEnded(byId("demo-m-7"), "2026-12-07")).toBe(true);
    expect(seasonEnded(byId("demo-m-7"), "2026-12-01")).toBe(false);
  });
});
