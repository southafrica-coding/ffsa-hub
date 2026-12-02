import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, type FakeQuery, type FakeResult } from "@/lib/testing/fake-supabase";

vi.mock("server-only", () => ({}));
const setup = vi.hoisted(() => ({ sendSetupLink: vi.fn() }));
vi.mock("@/lib/auth/send-setup-link", () => setup);

import { HULC_INVITE_SUBJECT, hulcInviteHtml, lookupInvitee, prepareInvitee, rollbackInvitee, sendInviteEmail } from "./invite";

const NEW_ID = "11111111-1111-4111-8111-111111111111";
const ORPHAN_ID = "22222222-2222-4222-8222-222222222222";

type Auth = {
  createUser: ReturnType<typeof vi.fn>;
  generateLink: ReturnType<typeof vi.fn>;
  deleteUser: ReturnType<typeof vi.fn>;
};

function admin(resolve: (q: FakeQuery) => FakeResult | undefined = () => undefined, auth: Partial<Auth> = {}) {
  const fake = createFakeSupabase({ resolve: (q) => resolve(q) ?? { data: null } });
  const full: Auth = {
    createUser: vi.fn(async () => ({ data: { user: { id: NEW_ID } }, error: null })),
    generateLink: vi.fn(async () => ({ data: { user: { id: ORPHAN_ID } }, error: null })),
    deleteUser: vi.fn(async () => ({ error: null })),
    ...auth,
  };
  (fake.client as unknown as { auth: unknown }).auth = { admin: full };
  return { ...fake, ...full };
}

const row = (over: Record<string, unknown> = {}) => ({ id: "u-1", email: "thandi@example.com", first_name: "T", is_active: true, ...over });
const args = { email: "thandi@example.com", firstName: "Thandi", lastName: null, existing: null };

beforeEach(() => {
  setup.sendSetupLink.mockResolvedValue({ ok: true });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

describe("lookupInvitee (read only, case-insensitive)", () => {
  it("normalises the address and creates nothing", async () => {
    const fake = admin();
    expect(await lookupInvitee(fake.client, " Thandi@Example.com ")).toEqual({ ok: true, email: "thandi@example.com", existing: null });
    expect(fake.createUser).not.toHaveBeenCalled();
    expect(fake.queries.every((q) => q.action === "select")).toBe(true);
  });

  it("finds an existing account whatever the case; two case-variant rows don't error and the lower-case one wins", async () => {
    const fake = admin((q) => (q.table === "users" ? { data: [row({ id: "u-upper", email: "Thandi@Example.com" }), row({ id: "u-lower" })] } : undefined));
    expect(await lookupInvitee(fake.client, "THANDI@example.com")).toMatchObject({ ok: true, existing: { id: "u-lower" } });
  });

  it("a deactivated account and a bad address are refused", async () => {
    const off = admin((q) => (q.table === "users" ? { data: [row({ is_active: false })] } : undefined));
    expect(await lookupInvitee(off.client, "thandi@example.com")).toEqual({ ok: false, reason: "deactivated" });
    expect(await lookupInvitee(admin().client, "nope")).toEqual({ ok: false, reason: "invalid_email" });
  });
});

describe("prepareInvitee (create or reuse; never emails)", () => {
  it("an existing account is reused: no auth user, no users row; needsSetup follows onboarding_invites.used_at", async () => {
    const fresh = admin((q) => (q.table === "onboarding_invites" ? { data: [] } : undefined));
    expect(await prepareInvitee(fresh.client, { ...args, existing: row() })).toEqual({ ok: true, invitee: { userId: "u-1", createdAuth: false, createdRow: false, needsSetup: true } });
    const done = admin((q) => (q.table === "onboarding_invites" ? { data: [{ id: "i1" }] } : undefined));
    expect(await prepareInvitee(done.client, { ...args, existing: row() })).toMatchObject({ ok: true, invitee: { needsSetup: false } });
    expect(fresh.createUser).not.toHaveBeenCalled();
    expect(fresh.queries.some((q) => q.action === "insert")).toBe(false);
    expect(setup.sendSetupLink).not.toHaveBeenCalled();
  });

  it("a new address: auth user (confirmed, no password) then users row; NO email is sent here", async () => {
    const fake = admin();
    expect(await prepareInvitee(fake.client, args)).toEqual({ ok: true, invitee: { userId: NEW_ID, createdAuth: true, createdRow: true, needsSetup: true } });
    expect(fake.createUser).toHaveBeenCalledWith({ email: "thandi@example.com", email_confirm: true, user_metadata: { first_name: "Thandi", last_name: null } });
    expect(fake.queries.find((q) => q.table === "users" && q.action === "insert")?.payload).toMatchObject({ id: NEW_ID, email: "thandi@example.com", status: "active" });
    expect(setup.sendSetupLink).not.toHaveBeenCalled();
  });

  it("MF2: a users-row failure deletes the auth user made here, so nothing is left behind", async () => {
    const fake = admin((q) => (q.table === "users" && q.action === "insert" ? { error: { code: "23505", message: "dup" } } : undefined));
    expect(await prepareInvitee(fake.client, args)).toEqual({ ok: false });
    expect(fake.deleteUser).toHaveBeenCalledWith(NEW_ID);
  });

  it("MF2: an orphaned auth user from an earlier failure is REUSED (found by generateLink), and kept if the users row fails again", async () => {
    const exists = vi.fn(async () => ({ data: { user: null }, error: { status: 422, code: "email_exists", message: "A user with this email address has already been registered" } }));
    const ok = admin(undefined, { createUser: exists });
    expect(await prepareInvitee(ok.client, args)).toEqual({ ok: true, invitee: { userId: ORPHAN_ID, createdAuth: false, createdRow: true, needsSetup: true } });
    expect(ok.generateLink).toHaveBeenCalledWith({ type: "magiclink", email: "thandi@example.com" });
    const fails = admin((q) => (q.table === "users" && q.action === "insert" ? { error: { code: "XX000", message: "x" } } : undefined), { createUser: exists });
    expect(await prepareInvitee(fails.client, args)).toEqual({ ok: false });
    expect(fails.deleteUser).not.toHaveBeenCalled();
  });

  it("any other auth failure is a failure with no users row", async () => {
    const fake = admin(undefined, { createUser: vi.fn(async () => ({ data: { user: null }, error: { status: 500, message: "boom" } })) });
    expect(await prepareInvitee(fake.client, args)).toEqual({ ok: false });
    expect(fake.queries.some((q) => q.table === "users" && q.action === "insert")).toBe(false);
  });
});

describe("rollbackInvitee (only what this request created)", () => {
  it("deletes the users row and the auth user made here", async () => {
    const fake = admin();
    await rollbackInvitee(fake.client, { userId: NEW_ID, createdAuth: true, createdRow: true, needsSetup: true });
    expect(fake.queries.find((q) => q.table === "users" && q.action === "delete")).toBeTruthy();
    expect(fake.deleteUser).toHaveBeenCalledWith(NEW_ID);
  });

  it("a reused orphan keeps its auth user; an existing account is never touched", async () => {
    const orphan = admin();
    await rollbackInvitee(orphan.client, { userId: ORPHAN_ID, createdAuth: false, createdRow: true, needsSetup: true });
    expect(orphan.deleteUser).not.toHaveBeenCalled();
    const existing = admin();
    await rollbackInvitee(existing.client, { userId: "u-1", createdAuth: false, createdRow: false, needsSetup: false });
    expect(existing.queries).toHaveLength(0);
    expect(existing.deleteUser).not.toHaveBeenCalled();
  });

  it("if the users row can't be deleted the auth user stays (a re-invite reuses both)", async () => {
    const fake = admin((q) => (q.table === "users" && q.action === "delete" ? { error: { code: "23503", message: "fk" } } : undefined));
    await rollbackInvitee(fake.client, { userId: NEW_ID, createdAuth: true, createdRow: true, needsSetup: true });
    expect(fake.deleteUser).not.toHaveBeenCalled();
  });
});

describe("sendInviteEmail (last step)", () => {
  it("sends the HULC setup link; a failure is logged, never thrown", async () => {
    const call = { userId: NEW_ID, email: "thandi@example.com", firstName: "Thandi", invitedBy: "captain-1", roleLabel: "a host" };
    expect(await sendInviteEmail(admin().client, call)).toBe(true);
    const sent = setup.sendSetupLink.mock.calls[0]![1];
    expect(sent).toMatchObject({ userId: NEW_ID, email: "thandi@example.com", subject: HULC_INVITE_SUBJECT, category: "hulc_invite", createdBy: "captain-1" });
    expect(sent.html("https://hub.test/setup?t=abc")).toContain("https://hub.test/setup?t=abc");
    setup.sendSetupLink.mockResolvedValueOnce({ ok: false, suppressed: true });
    expect(await sendInviteEmail(admin().client, call)).toBe(false);
    setup.sendSetupLink.mockRejectedValueOnce(new Error("smtp"));
    expect(await sendInviteEmail(admin().client, call)).toBe(false);
  });

  it("the invite HTML escapes names and is marked placeholder", () => {
    const html = hulcInviteHtml({ firstName: "<b>T</b>", roleLabel: "a host", setupUrl: "https://hub.test/s" });
    expect(html).not.toContain("<b>T</b>");
    expect(html).toContain("PLACEHOLDER");
    expect(HULC_INVITE_SUBJECT).toContain("PLACEHOLDER");
  });
});
