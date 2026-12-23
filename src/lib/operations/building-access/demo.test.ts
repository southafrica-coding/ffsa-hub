import { vi, describe, expect, it } from "vitest";
// main has no vitest alias for server-only (the Departments stack adds one); mock it like the rest of main.
vi.mock("server-only", () => ({}));
import { gatesValid } from "./rules";
import { demoHoldsWalkthroughSignoff, demoModeActive, demoModeAllowed, demoSeed, demoViewer, demoWithoutDbRead, isProductionEnv, parseDemoState } from "./demo";
import { DemoStore } from "./demo-store";
import { ACCESS_ADMIN_NAMES } from "./config";

const PROD = { VERCEL_ENV: "production" };
const PREVIEW = { VERCEL_ENV: "preview" };
const LOCAL = { NODE_ENV: "development" };

describe("demo mode can never run on production", () => {
  it("is not allowed when VERCEL_ENV is production, whatever else is set", () => {
    for (const env of [
      PROD,
      { VERCEL_ENV: "production", PREVIEW_WRITES_DISABLED: "1" },
      { VERCEL_ENV: "production", NODE_ENV: "development" },
      { VERCEL_TARGET_ENV: "production" },
      { VERCEL_ENV: "preview", VERCEL_TARGET_ENV: "production" },
    ]) {
      expect(isProductionEnv(env)).toBe(true);
      expect(demoModeAllowed(env)).toBe(false);
      expect(demoModeActive(env, { tablesMissing: true })).toBe(false);
      expect(demoModeActive(env, { tablesMissing: false })).toBe(false);
      expect(demoWithoutDbRead(env)).toBe(false);
    }
  });

  it("the demo store refuses to exist on production", () => {
    expect(() => new DemoStore(demoSeed(), () => new Date(), PROD)).toThrow(/never available on production/);
    expect(() => new DemoStore(demoSeed(), () => new Date(), { VERCEL_TARGET_ENV: "production" })).toThrow();
  });

  it("is on for every preview, without reading the database", () => {
    expect(demoModeActive(PREVIEW)).toBe(true);
    expect(demoModeActive(PREVIEW, { tablesMissing: false })).toBe(true);
    expect(demoWithoutDbRead(PREVIEW)).toBe(true);
  });

  it("local dev: on only when the tables are missing", () => {
    expect(demoModeActive(LOCAL, { tablesMissing: true })).toBe(true);
    expect(demoModeActive(LOCAL, { tablesMissing: false })).toBe(false);
    expect(demoWithoutDbRead(LOCAL)).toBe(false);
  });

  it("is an ALLOW-list: only a preview or local dev (NODE_ENV=development, no VERCEL_ENV)", () => {
    expect(demoModeAllowed(PREVIEW)).toBe(true);
    expect(demoModeAllowed(LOCAL)).toBe(true);
    for (const env of [
      {},
      { NODE_ENV: "production" },
      { NODE_ENV: "test" },
      { VERCEL_ENV: "development" },
      { VERCEL_ENV: "development", NODE_ENV: "development" },
      { VERCEL_ENV: "staging" },
      { NODE_ENV: "development", VERCEL_TARGET_ENV: "staging" },
    ]) {
      expect(demoModeAllowed(env)).toBe(false);
      expect(demoModeActive(env, { tablesMissing: true })).toBe(false);
      expect(() => new DemoStore(demoSeed(), () => new Date(), env)).toThrow();
    }
  });
});

describe("demo seed", () => {
  it("uses made-up people only: no admin name appears as a list member", () => {
    const s = demoSeed();
    const names = s.members.map((m) => m.fullName);
    for (const admin of ACCESS_ADMIN_NAMES) expect(names).not.toContain(admin);
    for (const m of s.members) expect(m.id.startsWith("demo-")).toBe(true);
    for (const m of s.members) if (m.email) expect(m.email.endsWith(".test")).toBe(true);
  });

  it("every active seed row is linked and passes the gates (B1 rule): self steps only for face enrollers", () => {
    for (const m of demoSeed().members.filter((x) => x.status === "active")) {
      expect(m.userId).toBeTruthy();
      expect(gatesValid(m)).toBe(true);
      if (m.faceEnrolledById === m.userId) expect(m.personHoldsFaceEnrol).toBe(true);
      // r6: a self-signed walkthrough only by a sign-off holder; every walkthrough is by a holder.
      if (m.walkthroughById === m.userId) expect(m.personHoldsWalkthroughSignoff).toBe(true);
      if (m.walkthroughById) expect(demoHoldsWalkthroughSignoff(m.walkthroughById)).toBe(true);
    }
  });

  it("Gideon is a face enroller on the OPS list; the school-leader request is pending with no sponsor", () => {
    const s = demoSeed();
    expect(demoViewer("gideon")).toMatchObject({ canEnrolFace: true, isAdmin: false });
    expect(s.members.find((m) => m.fullName === "Gideon Botha")).toMatchObject({ groupId: "demo-g-ops", status: "active", personHoldsFaceEnrol: true });
    expect(s.members.find((m) => m.requestType === "school_leader_self")).toMatchObject({ status: "pending", sponsorId: null, groupId: "demo-g-schools" });
    expect(s.groups.find((g) => g.selfRequestAllowed)?.name).toBe("Schools (seasonal)");
  });

  it("parseDemoState takes the viewer from the persona, never the payload", () => {
    const s = demoSeed("member");
    const forged = { ...s, viewer: { ...s.viewer, isAdmin: true, canEnrolFace: true } };
    const parsed = parseDemoState(forged)!;
    expect(parsed.viewer.isAdmin).toBe(false);
    expect(parseDemoState({ nope: 1 })).toBeNull();
    expect(parseDemoState({ ...s, members: Array.from({ length: 201 }, () => s.members[0]) })).toBeNull();
  });
});

describe("r8: the reinstated person signs again", () => {
  it("the returner persona sees their own approved row with no signature, and can sign it", async () => {
    const seed = demoSeed("returner");
    const v = demoViewer("returner");
    const row = seed.members.find((m) => m.userId === v.userId)!;
    expect(row).toMatchObject({ status: "approved", signedAt: null, walkthroughAt: null, faceEnrolledAt: null });
    expect(row.reinstatedAt).toBeTruthy();
    expect(parseDemoState(seed)?.viewer.userId).toBe(v.userId);
    const store = new DemoStore(seed, () => new Date("2026-12-09T08:00:00Z"), LOCAL);
    const svc = await import("./service");
    expect((await svc.sign(store, v, row.id, { signer_name: v.name, typed_signature: v.name, agreed: true }, null)).ok).toBe(true);
    expect(store.state.members.find((m) => m.id === row.id)?.signedAt).toBeTruthy();
    // Everyone else's rows carry no reinstate stamp.
    expect(seed.members.filter((m) => m.reinstatedAt).map((m) => m.id)).toEqual([row.id]);
  });
});
