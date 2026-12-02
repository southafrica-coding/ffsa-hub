import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, type FakeQuery, type FakeResult } from "@/lib/testing/fake-supabase";

vi.mock("server-only", () => ({}));
const setup = vi.hoisted(() => ({ sendSetupLink: vi.fn() }));
vi.mock("@/lib/auth/send-setup-link", () => setup);

import { HULC_INVITE_SUBJECT, ensureInvitedUser, hulcInviteHtml } from "./invite";

const NEW_ID = "11111111-1111-4111-8111-111111111111";

function admin(resolve: (q: FakeQuery) => FakeResult | undefined = () => undefined, createUser = vi.fn(async () => ({ data: { user: { id: NEW_ID } }, error: null }))) {
  const fake = createFakeSupabase({ resolve: (q) => resolve(q) ?? { data: null } });
  (fake.client as unknown as { auth: unknown }).auth = { admin: { createUser } };
  return { ...fake, createUser };
}

const args = { email: " Thandi@Example.com ", firstName: "Thandi", lastName: null, invitedBy: "captain-1", roleLabel: "a host" };

beforeEach(() => {
  setup.sendSetupLink.mockResolvedValue({ ok: true });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

describe("ensureInvitedUser (email invite only)", () => {
  it("an existing account is only granted: no auth user, no users row, no email", async () => {
    const fake = admin((q) => (q.table === "users" && q.action === "select" ? { data: { id: "u-1", email: "thandi@example.com", first_name: "T", is_active: true } } : undefined));
    expect(await ensureInvitedUser(fake.client, args)).toEqual({ ok: true, userId: "u-1", created: false, emailSent: false, suppressed: false });
    expect(fake.createUser).not.toHaveBeenCalled();
    expect(setup.sendSetupLink).not.toHaveBeenCalled();
    expect(fake.queries.some((q) => q.action === "insert")).toBe(false);
  });

  it("a deactivated account is refused", async () => {
    const fake = admin((q) => (q.table === "users" && q.action === "select" ? { data: { id: "u-1", email: "x", first_name: null, is_active: false } } : undefined));
    expect(await ensureInvitedUser(fake.client, args)).toEqual({ ok: false, reason: "deactivated" });
  });

  it("a new address: auth user (confirmed, no password), users row, setup-link email with HULC wording", async () => {
    const fake = admin();
    expect(await ensureInvitedUser(fake.client, args)).toEqual({ ok: true, userId: NEW_ID, created: true, emailSent: true, suppressed: false });
    expect(fake.createUser).toHaveBeenCalledWith({ email: "thandi@example.com", email_confirm: true, user_metadata: { first_name: "Thandi", last_name: null } });
    const insert = fake.queries.find((q) => q.table === "users" && q.action === "insert");
    expect(insert?.payload).toMatchObject({ id: NEW_ID, email: "thandi@example.com", first_name: "Thandi", status: "active" });
    const call = setup.sendSetupLink.mock.calls[0]![1];
    expect(call).toMatchObject({ userId: NEW_ID, email: "thandi@example.com", subject: HULC_INVITE_SUBJECT, category: "hulc_invite", createdBy: "captain-1" });
    expect(call.html("https://hub.test/setup?t=abc")).toContain("https://hub.test/setup?t=abc");
  });

  it("a bad email, a failed auth user or users row is a failure; a suppressed email is reported", async () => {
    expect(await ensureInvitedUser(admin().client, { ...args, email: "nope" })).toEqual({ ok: false, reason: "invalid_email" });
    const noAuth = admin(undefined, vi.fn(async () => ({ data: { user: null }, error: { status: 422 } })) as never);
    expect(await ensureInvitedUser(noAuth.client, args)).toEqual({ ok: false, reason: "failed" });
    const noRow = admin((q) => (q.table === "users" && q.action === "insert" ? { error: { code: "23505", message: "dup" } } : undefined));
    expect(await ensureInvitedUser(noRow.client, args)).toEqual({ ok: false, reason: "failed" });
    setup.sendSetupLink.mockResolvedValueOnce({ ok: false, suppressed: true });
    expect(await ensureInvitedUser(admin().client, args)).toMatchObject({ ok: true, emailSent: false, suppressed: true });
  });

  it("the invite HTML escapes names and is marked placeholder", () => {
    const html = hulcInviteHtml({ firstName: "<b>T</b>", roleLabel: "a host", setupUrl: "https://hub.test/s" });
    expect(html).not.toContain("<b>T</b>");
    expect(html).toContain("PLACEHOLDER");
    expect(HULC_INVITE_SUBJECT).toContain("PLACEHOLDER");
  });
});
