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

  it("r6: only walkthrough sign-off holders tick a walkthrough, anyone's, their own included", () => {
    const member = demoViewer("member");
    // A fully onboarded member is not a holder: can't sign off someone else …
    expect(canTickWalkthrough(member, byId("demo-m-3"))).toBe(false);
    // … nor themselves.
    expect(canTickWalkthrough(member, { ...byId("demo-m-3"), userId: member.userId })).toBe(false);
    // An access admin without the key can't either.
    expect(canTickWalkthrough(demoViewer("admin"), byId("demo-m-3"))).toBe(false);
    // Holders (H E, Gideon) can, for anyone, and for themselves (whoever enrolled the face).
    for (const p of ["enroller", "gideon"] as const) {
      const v = demoViewer(p);
      expect(canTickWalkthrough(v, byId("demo-m-3"))).toBe(true);
      expect(canTickWalkthrough(v, { ...byId("demo-m-3"), userId: v.userId, faceEnrolledById: "someone-else", faceEnrolledAt: "x" })).toBe(true);
    }
  });

  it("r6: a self-signed walkthrough counts only while the person holds sign-off", () => {
    const gid = { ...byId("demo-m-10"), walkthroughById: byId("demo-m-10").userId };
    expect(gid.personHoldsWalkthroughSignoff).toBe(true);
    expect(gatesValid(gid)).toBe(true);
    expect(gatesValid({ ...gid, personHoldsWalkthroughSignoff: false })).toBe(false);
    expect(alarmAllowed({ ...gid, personHoldsWalkthroughSignoff: false })).toBe(false);
    // Walkthrough by someone else needs no key from the person.
    expect(gatesValid({ ...byId("demo-m-2") })).toBe(true);
  });

  it("S2: only face enrollers mark face (not every admin); a face enroller may enrol their own", () => {
    expect(canMarkFace(demoViewer("member"), byId("demo-m-3"))).toBe(false);
    expect(canMarkFace(demoViewer("admin"), byId("demo-m-3"))).toBe(false);
    expect(canMarkFace(demoViewer("enroller"), byId("demo-m-3"))).toBe(true);
    expect(canMarkFace(demoViewer("enroller"), { ...byId("demo-m-3"), userId: demoViewer("enroller").userId })).toBe(true);
    expect(canMarkFace(demoViewer("gideon"), byId("demo-m-3"))).toBe(true);
    // Not a face enroller: never your own face.
    expect(canMarkFace(demoViewer("member"), { ...byId("demo-m-3"), userId: demoViewer("member").userId })).toBe(false);
    // r6: the face no longer depends on who did the walkthrough.
    expect(canMarkFace(demoViewer("enroller"), { ...byId("demo-m-3"), walkthroughById: byId("demo-m-3").userId })).toBe(true);
  });

  it("B1: unlinked rows can't be onboarded until an admin links them", () => {
    const unlinked = byId("demo-m-9");
    expect(unlinked.userId).toBeNull();
    expect(canSign(demoViewer("admin"), unlinked)).toBe(false);
    expect(canTickWalkthrough(demoViewer("enroller"), unlinked)).toBe(false);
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
