import { describe, expect, it } from "vitest";
import { isHulcFieldOnly } from "@/lib/departments/hulc-access";
import {
  HULC_INBOX_ROLES,
  HULC_ROLES,
  type HulcOwnerOption,
  type HulcRole,
  type HulcRoleGrant,
  type HulcViewer,
} from "@/lib/hulc/contract";
import {
  canAssignOthers,
  canRunNights,
  canSeeInbox,
  eligibleOwners,
  isCaptainOrAbove,
  isOwnerFull,
  liveGrants,
  ownerCapacity,
  tabSet,
  tabsFor,
} from "./roles";

const NOW = "2026-12-04T20:00:00.000Z";

function grant(role: HulcRole, extra: Partial<HulcRoleGrant> = {}): HulcRoleGrant {
  return { role, scopeType: role === "national_admin" ? "national" : "campus", scopeId: "c-1", expiresAt: null, ...extra };
}

function viewer(grants: HulcRoleGrant[], extra: Partial<HulcViewer> = {}): HulcViewer {
  return { canUseHulcFollowUp: true, fieldOnly: false, isFfsaAdmin: false, grants, ...extra };
}

function owner(role: HulcOwnerOption["role"], activeCount: number, atCap: boolean): HulcOwnerOption {
  return { userId: `u-${role}-${activeCount}`, name: "Test Person", role, activeCount, atCap };
}

describe("liveGrants", () => {
  it("drops an expired host row and keeps a live one", () => {
    const v = viewer([grant("host", { expiresAt: "2026-12-04T19:00:00.000Z" }), grant("host", { expiresAt: "2026-12-05T02:00:00.000Z" })]);
    expect(liveGrants(v, NOW)).toHaveLength(1);
  });

  it("treats an expiry exactly at now, or an unreadable one, as expired", () => {
    expect(liveGrants(viewer([grant("host", { expiresAt: NOW })]), NOW)).toEqual([]);
    expect(liveGrants(viewer([grant("host", { expiresAt: "soon" })]), NOW)).toEqual([]);
  });

  it("accepts Date and epoch now", () => {
    const v = viewer([grant("host", { expiresAt: "2026-12-05T00:00:00.000Z" })]);
    expect(liveGrants(v, new Date(NOW))).toHaveLength(1);
    expect(liveGrants(v, Date.parse("2026-12-06T00:00:00.000Z"))).toHaveLength(0);
  });
});

describe("inbox (roles from the contract)", () => {
  it("every HULC_INBOX_ROLES role sees the inbox: captains AND core team AND national admins", () => {
    expect([...HULC_INBOX_ROLES].sort()).toEqual(["captain", "core_team", "national_admin"]);
    for (const role of HULC_INBOX_ROLES) expect(canSeeInbox(viewer([grant(role)]), NOW), role).toBe(true);
  });

  it("no other role does", () => {
    for (const role of HULC_ROLES.filter((r) => !(HULC_INBOX_ROLES as readonly string[]).includes(r))) {
      expect(canSeeInbox(viewer([grant(role)]), NOW), role).toBe(false);
    }
  });

  it("FFSA admins see it with no HULC role", () => {
    expect(canSeeInbox(viewer([], { isFfsaAdmin: true }), NOW)).toBe(true);
  });

  it("an expired captain row does not open it", () => {
    expect(canSeeInbox(viewer([grant("captain", { expiresAt: "2026-12-01T00:00:00.000Z" })]), NOW)).toBe(false);
  });

  it("only captains, national admins and FFSA admins assign others; core team take people themselves", () => {
    expect(canAssignOthers(viewer([grant("captain")]), NOW)).toBe(true);
    expect(canAssignOthers(viewer([grant("national_admin")]), NOW)).toBe(true);
    expect(canAssignOthers(viewer([], { isFfsaAdmin: true }), NOW)).toBe(true);
    expect(canAssignOthers(viewer([grant("core_team")]), NOW)).toBe(false);
  });

  it("captains and above see under-18s; core team don't", () => {
    expect(isCaptainOrAbove(viewer([grant("captain")]), NOW)).toBe(true);
    expect(isCaptainOrAbove(viewer([grant("core_team")]), NOW)).toBe(false);
  });
});

describe("nights", () => {
  it("hosts, captains, national admins and FFSA admins run nights; core team and helpers don't", () => {
    expect(canRunNights(viewer([grant("host", { expiresAt: "2026-12-05T00:00:00.000Z" })]), NOW)).toBe(true);
    expect(canRunNights(viewer([grant("captain")]), NOW)).toBe(true);
    expect(canRunNights(viewer([grant("national_admin")]), NOW)).toBe(true);
    expect(canRunNights(viewer([], { isFfsaAdmin: true }), NOW)).toBe(true);
    expect(canRunNights(viewer([grant("core_team")]), NOW)).toBe(false);
    expect(canRunNights(viewer([grant("follow_up_helper")]), NOW)).toBe(false);
  });

  it("an expired host no longer runs nights", () => {
    expect(canRunNights(viewer([grant("host", { expiresAt: "2026-12-04T00:00:00.000Z" })]), NOW)).toBe(false);
  });
});

describe("field-only (Backend's isHulcFieldOnly) and tabs", () => {
  it("field-only = can use Follow-up, no department detail, no budget", () => {
    expect(isHulcFieldOnly({ canUseHulcFollowUp: true, canSeeDepartmentDetail: false, canSeeBudget: false })).toBe(true);
    expect(isHulcFieldOnly({ canUseHulcFollowUp: true, canSeeDepartmentDetail: true, canSeeBudget: false })).toBe(false);
    expect(isHulcFieldOnly({ canUseHulcFollowUp: true, canSeeDepartmentDetail: false, canSeeBudget: true })).toBe(false);
    expect(isHulcFieldOnly({ canUseHulcFollowUp: false, canSeeDepartmentDetail: false, canSeeBudget: false })).toBe(false);
    expect(isHulcFieldOnly({ canSeeDepartmentDetail: false, canSeeBudget: false })).toBe(false);
  });

  it("field-only viewers get HULC + Me; students the student set; staff keep the Hub shell", () => {
    expect(tabsFor(tabSet(viewer([grant("core_team")], { fieldOnly: true })))).toEqual(["hulc", "me"]);
    expect(tabsFor(tabSet(viewer([grant("core_team")], { fieldOnly: true }), true))).toEqual([
      "school",
      "finance",
      "prayer",
      "hulc",
      "me",
    ]);
    expect(tabsFor(tabSet(viewer([grant("captain")], { fieldOnly: false })))).toEqual([]);
  });
});

describe("owners", () => {
  it("caps core team at 5 and nobody else", () => {
    expect(ownerCapacity("core_team")).toBe(5);
    expect(ownerCapacity("captain")).toBeNull();
    expect(ownerCapacity("follow_up_helper")).toBeNull();
    expect(ownerCapacity("national_admin")).toBeNull();
  });

  it("Full comes from the server's atCap, for core team only", () => {
    expect(isOwnerFull(owner("core_team", 5, true))).toBe(true);
    expect(isOwnerFull(owner("core_team", 4, false))).toBe(false);
  });

  it("captains are never Full, even if a row says atCap", () => {
    expect(isOwnerFull(owner("captain", 40, true))).toBe(false);
    expect(isOwnerFull(owner("captain", 5, false))).toBe(false);
  });

  it("an under-18 can only go to a captain", () => {
    const options = [owner("core_team", 1, false), owner("captain", 9, false), owner("follow_up_helper", 0, false)];
    expect(eligibleOwners(options, true).map((o) => o.role)).toEqual(["captain"]);
    expect(eligibleOwners(options, false)).toHaveLength(3);
  });
});
