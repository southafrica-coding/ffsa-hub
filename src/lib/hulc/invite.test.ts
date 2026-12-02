import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, type FakeQuery, type FakeResult } from "@/lib/testing/fake-supabase";

vi.mock("server-only", () => ({}));
const setup = vi.hoisted(() => ({ sendSetupLink: vi.fn() }));
vi.mock("@/lib/auth/send-setup-link", () => setup);

import { HULC_INVITE_SUBJECT, hulcInviteHtml, inviteLockEmail, lookupInvitee, prepareInvitee, rollbackInvitee, sendInviteEmail, writeInviteGrant } from "./invite";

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
    expect(await prepareInvitee(fresh.client, { ...args, existing: row() })).toEqual({ ok: true, invitee: { userId: "u-1", createdAuth: false, needsSetup: true } });
    const done = admin((q) => (q.table === "onboarding_invites" ? { data: [{ id: "i1" }] } : undefined));
    expect(await prepareInvitee(done.client, { ...args, existing: row() })).toMatchObject({ ok: true, invitee: { needsSetup: false } });
    expect(fresh.createUser).not.toHaveBeenCalled();
    expect(fresh.queries.some((q) => q.action === "insert")).toBe(false);
    expect(setup.sendSetupLink).not.toHaveBeenCalled();
  });

  it("a new address: auth user (confirmed, no password) only; the users row is left to hulc_invite_grant; NO email is sent here", async () => {
    const fake = admin();
    expect(await prepareInvitee(fake.client, args)).toEqual({ ok: true, invitee: { userId: NEW_ID, createdAuth: true, needsSetup: true } });
    expect(fake.createUser).toHaveBeenCalledWith({ email: "thandi@example.com", email_confirm: true, app_metadata: { hulc_invite: true }, user_metadata: { first_name: "Thandi", last_name: null } });
    expect(fake.queries.some((q) => q.table === "users")).toBe(false);
    expect(setup.sendSetupLink).not.toHaveBeenCalled();
  });

  const exists = () => vi.fn(async () => ({ data: { user: null }, error: { status: 422, code: "email_exists", message: "A user with this email address has already been registered" } }));

  // Data's hulc_find_auth_user_by_email (484): service-role RPC, returns (id, hulc_invite). The marker is
  // true only for app_metadata.hulc_invite === true (decided in SQL), user_metadata is never read.
  const RPC = "rpc:hulc_find_auth_user_by_email";
  const lookup = (data: unknown, error?: { code: string; message: string }, also?: (q: FakeQuery) => FakeResult | undefined) => (q: FakeQuery) =>
    q.table === RPC ? (error ? { data: null, error } : { data }) : also?.(q);

  it("an orphan auth user THIS FLOW made (hulc_invite true from the RPC) is reused, found by the RPC (no listUsers), never by generateLink; no users row is written here", async () => {
    const ok = admin(lookup([{ id: ORPHAN_ID, hulc_invite: true }]), { createUser: exists() });
    expect(await prepareInvitee(ok.client, args)).toEqual({ ok: true, invitee: { userId: ORPHAN_ID, createdAuth: false, needsSetup: true } });
    expect(ok.generateLink).not.toHaveBeenCalled();
    const call = ok.queries.find((q) => q.table === RPC)!;
    expect(call.rpc).toEqual({ name: "hulc_find_auth_user_by_email", args: { p_email: "thandi@example.com" } });
    expect(ok.queries.some((q) => q.table === "users")).toBe(false);
  });

  it("an existing login the invite flow did NOT make (a Store buyer) is never converted: needs_admin_link, no users row, no link, no delete", async () => {
    const fake = admin(lookup([{ id: "buyer-1", hulc_invite: false }]), { createUser: exists() });
    expect(await prepareInvitee(fake.client, args)).toEqual({ ok: false, reason: "needs_admin_link" });
    expect(fake.generateLink).not.toHaveBeenCalled();
    expect(fake.deleteUser).not.toHaveBeenCalled();
    expect(fake.queries.some((q) => q.table === "users" && q.action !== "select")).toBe(false);
    // only the literal boolean true counts (a string or a missing field is a buyer)
    for (const mark of ["true", 1, null, undefined]) {
      const odd = admin(lookup([{ id: "b", hulc_invite: mark }]), { createUser: exists() });
      expect(await prepareInvitee(odd.client, args)).toEqual({ ok: false, reason: "needs_admin_link" });
    }
    // MF4: the app never reads user_metadata at all: even if a self-set marker were handed back it is not a marker
    const selfSet = admin(lookup([{ id: "c", hulc_invite: false, user_metadata: { hulc_invite: true } }]), { createUser: exists() });
    expect(await prepareInvitee(selfSet.client, args)).toEqual({ ok: false, reason: "needs_admin_link" });
    expect(selfSet.queries.some((q) => q.table === "users" && q.action !== "select")).toBe(false);
  });

  it("an 'already registered' login that can't be found (nothing, an error, or a thrown call) is a failure, not a conversion; there is no 10,000-user bound any more", async () => {
    const gone = admin(lookup([]), { createUser: exists() });
    expect(await prepareInvitee(gone.client, args)).toEqual({ ok: false, reason: "failed" });
    const broken = admin(lookup(null, { code: "42501", message: "x" }), { createUser: exists() });
    expect(await prepareInvitee(broken.client, args)).toEqual({ ok: false, reason: "failed" });
    expect(broken.queries.some((q) => q.table === "users" && q.action === "insert")).toBe(false);
    const fake = admin(lookup([{ id: ORPHAN_ID, hulc_invite: true }]), { createUser: exists() });
    expect(await prepareInvitee(fake.client, args)).toMatchObject({ ok: true, invitee: { userId: ORPHAN_ID } });
    expect(fake.queries.filter((q) => q.table === RPC)).toHaveLength(1);
  });

  it("any other auth failure is a failure with no users row", async () => {
    const fake = admin(undefined, { createUser: vi.fn(async () => ({ data: { user: null }, error: { status: 500, message: "boom" } })) });
    expect(await prepareInvitee(fake.client, args)).toEqual({ ok: false, reason: "failed" });
    expect(fake.queries.some((q) => q.table === "users" && q.action === "insert")).toBe(false);
  });
});

describe("rollbackInvitee (users row rolled back; auth kept as a marked orphan)", () => {
  const argsRb = { userId: NEW_ID, email: "thandi@example.com" };

  it("users_row_deleted and no roles: the auth user is kept (no deleteUser)", async () => {
    const fake = admin((q) => (q.table === "rpc:hulc_invite_rollback" ? { data: [{ users_row_deleted: true, has_roles: false, status: "deleted" }] } : undefined));
    await rollbackInvitee(fake.client, argsRb);
    expect(fake.queries[0]).toMatchObject({ rpc: { name: "hulc_invite_rollback", args: { p_user_id: NEW_ID, p_email: "thandi@example.com" } } });
    expect(fake.deleteUser).not.toHaveBeenCalled();
  });

  it("has_roles true: the auth user stays, even if the users row was removed", async () => {
    const fake = admin((q) => (q.table === "rpc:hulc_invite_rollback" ? { data: [{ users_row_deleted: true, has_roles: true, status: "has_roles" }] } : undefined));
    await rollbackInvitee(fake.client, argsRb);
    expect(fake.deleteUser).not.toHaveBeenCalled();
  });

  it("users row still exists (not deleted): the auth user stays; no users re-read for a delete decision", async () => {
    const fake = admin((q) => {
      if (q.table === "rpc:hulc_invite_rollback") return { data: [{ users_row_deleted: false, has_roles: false, status: "kept_not_invite" }] };
      if (q.table === "users") return { data: [{ id: NEW_ID }] };
      return undefined;
    });
    await rollbackInvitee(fake.client, argsRb);
    expect(fake.deleteUser).not.toHaveBeenCalled();
    expect(fake.queries.some((q) => q.table === "users")).toBe(false);
  });

  it("no users row existed: the auth user is still kept", async () => {
    const fake = admin((q) => {
      if (q.table === "rpc:hulc_invite_rollback") return { data: [{ users_row_deleted: false, has_roles: false, status: "none" }] };
      if (q.table === "users") return { data: [] };
      return undefined;
    });
    await rollbackInvitee(fake.client, argsRb);
    expect(fake.deleteUser).not.toHaveBeenCalled();
  });

  it("logs every rollback status (no PII) and never deletes the auth user", async () => {
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    const statuses = ["deleted", "none", "kept_not_invite", "kept_referenced", "has_roles"] as const;
    for (const status of statuses) {
      const fake = admin((q) => (q.table === "rpc:hulc_invite_rollback" ? { data: [{ users_row_deleted: status === "deleted", has_roles: status === "has_roles", status }] } : undefined));
      await rollbackInvitee(fake.client, argsRb);
      expect(fake.deleteUser).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledWith("[hulc] invite rollback", status);
      log.mockClear();
    }
  });

  it("an RPC error is unsure: nothing is deleted", async () => {
    const fake = admin((q) => (q.table === "rpc:hulc_invite_rollback" ? { error: { code: "XX000", message: "x" } } : undefined));
    await rollbackInvitee(fake.client, argsRb);
    expect(fake.deleteUser).not.toHaveBeenCalled();
    expect(fake.queries.some((q) => q.action === "delete")).toBe(false);
  });

  it("after a failed grant the marked auth user is kept, and a retry reuses that orphan", async () => {
    const created = admin();
    expect(await prepareInvitee(created.client, args)).toEqual({ ok: true, invitee: { userId: NEW_ID, createdAuth: true, needsSetup: true } });
    expect(created.createUser).toHaveBeenCalledWith(expect.objectContaining({ app_metadata: { hulc_invite: true } }));

    const rb = admin((q) => (q.table === "rpc:hulc_invite_rollback" ? { data: [{ users_row_deleted: true, has_roles: false, status: "deleted" }] } : undefined));
    await rollbackInvitee(rb.client, { userId: NEW_ID, email: "thandi@example.com" });
    expect(rb.deleteUser).not.toHaveBeenCalled();

    const exists = vi.fn(async () => ({ data: { user: null }, error: { status: 422, code: "email_exists", message: "A user with this email address has already been registered" } }));
    const retry = admin((q) => (q.table === "rpc:hulc_find_auth_user_by_email" ? { data: [{ id: NEW_ID, hulc_invite: true }] } : undefined), { createUser: exists });
    expect(await prepareInvitee(retry.client, args)).toEqual({ ok: true, invitee: { userId: NEW_ID, createdAuth: false, needsSetup: true } });
    expect(retry.deleteUser).not.toHaveBeenCalled();
  });
});

describe("inviteLockEmail", () => {
  it("uses the stored users-row email, normalised, so the lock key matches the account", () => {
    expect(inviteLockEmail("alias@example.com", { email: " Thandi@Example.COM " })).toBe("thandi@example.com");
    expect(inviteLockEmail("thandi@example.com", null)).toBe("thandi@example.com");
    expect(inviteLockEmail("thandi@example.com", { email: null })).toBe("thandi@example.com");
  });
});

describe("writeInviteGrant (hulc_invite_grant)", () => {
  const input = { email: "thandi@example.com", userId: NEW_ID, role: "core_team" as const, campusId: "c1", regionId: null, nightId: null, expiresAt: null, grantedBy: "me", note: null };
  it("returns the grant and created flag; 22023 is surfaced", async () => {
    const row = { id: "g1", user_id: NEW_ID, role: "core_team", scope_type: "campus", region_id: null, campus_id: "c1", granted_by: "me", granted_at: "t", expires_at: null, revoked_at: null, revoked_by: null, note: null, created_at: "t", updated_at: "t", created: true };
    const fake = admin((q) => (q.table === "rpc:hulc_invite_grant" ? { data: [row] } : undefined));
    const res = await writeInviteGrant(fake.client, input);
    expect(res.error).toBeNull();
    expect(res.data?.created).toBe(true);
    expect(res.data?.grant.id).toBe("g1");
    expect(res.data?.grant).not.toHaveProperty("created");
    expect(fake.queries[0]).toMatchObject({ rpc: { name: "hulc_invite_grant", args: { p_email: "thandi@example.com", p_user_id: NEW_ID, p_role: "core_team", p_campus_id: "c1", p_night_id: null } } });
    const bad = admin((q) => (q.table === "rpc:hulc_invite_grant" ? { error: { code: "22023", message: "x" } } : undefined));
    expect((await writeInviteGrant(bad.client, input)).error?.code).toBe("22023");
    // Rev 9: existing users row with a different non-NULL email is also 22023
    const mismatch = admin((q) => (q.table === "rpc:hulc_invite_grant" ? { error: { code: "22023", message: "invalid_input: email does not match the existing users row" } } : undefined));
    expect((await writeInviteGrant(mismatch.client, input)).error?.code).toBe("22023");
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
