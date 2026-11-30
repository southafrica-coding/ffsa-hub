import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyConfirmedEmailChange,
  emailTakenByAnother,
  findAuthUserIdByEmail,
  getPendingEmailChange,
  isValidLoginEmail,
  latestEmailChangeEvent,
  normalizeLoginEmail,
  type EmailChangeAdmin,
} from "./apply-email-change";

type UserRow = { id: string; email: string | null; contact_id: string | null };
type EmailRow = {
  id: string;
  contact_id: string;
  email: string;
  email_normalized: string;
  is_primary: boolean;
};
type AuditRow = {
  action: string;
  changes: { to?: string; from?: string; contact_sync?: string } | null;
  created_at: string;
  resource_type: string;
  resource_id: string;
  user_id?: string;
};

const state = {
  users: [] as UserRow[],
  emails: [] as EmailRow[],
  audits: [] as AuditRow[],
  authUpdate: null as { id: string; email: string; email_confirm: boolean } | null,
  authError: null as { message: string } | null,
  userUpdateError: null as { message: string } | null,
};

function builder(table: string) {
  const filters: Array<[string, string, unknown]> = [];
  let payload: unknown = null;
  let kind: "select" | "update" | "insert" = "select";
  let single = false;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const b: any = {
    select() {
      return b;
    },
    insert(row: unknown) {
      kind = "insert";
      payload = row;
      return b;
    },
    update(row: unknown) {
      kind = "update";
      payload = row;
      return b;
    },
    eq(col: string, v: unknown) {
      filters.push(["eq", col, v]);
      return b;
    },
    neq(col: string, v: unknown) {
      filters.push(["neq", col, v]);
      return b;
    },
    ilike(col: string, v: unknown) {
      filters.push(["ilike", col, v]);
      return b;
    },
    in(col: string, v: unknown) {
      filters.push(["in", col, v]);
      return b;
    },
    order() {
      return b;
    },
    limit() {
      return b;
    },
    maybeSingle() {
      single = true;
      return Promise.resolve(finish());
    },
    single() {
      single = true;
      return Promise.resolve(finish());
    },
    then(resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) {
      return Promise.resolve(finish()).then(resolve, reject);
    },
  };

  function matchesUser(row: UserRow) {
    for (const [op, col, v] of filters) {
      const raw = (row as Record<string, unknown>)[col];
      if (op === "eq" && raw !== v) return false;
      if (op === "neq" && raw === v) return false;
      if (op === "ilike" && String(raw ?? "").toLowerCase() !== String(v).toLowerCase()) return false;
    }
    return true;
  }
  function matchesEmail(row: EmailRow) {
    for (const [op, col, v] of filters) {
      const raw = (row as Record<string, unknown>)[col];
      if (op === "eq" && raw !== v) return false;
      if (op === "neq" && raw === v) return false;
    }
    return true;
  }
  function matchesAudit(row: AuditRow) {
    for (const [op, col, v] of filters) {
      const raw = (row as Record<string, unknown>)[col];
      if (op === "eq" && raw !== v) return false;
      if (op === "in" && !(v as unknown[]).includes(raw)) return false;
    }
    return true;
  }

  function finish() {
    if (table === "users") {
      if (kind === "update") {
        if (state.userUpdateError) return { data: null, error: state.userUpdateError };
        const id = filters.find((f) => f[0] === "eq" && f[1] === "id")?.[2];
        const row = state.users.find((u) => u.id === id);
        if (row && payload && typeof payload === "object") Object.assign(row, payload);
        return { data: row ?? null, error: null };
      }
      const rows = state.users.filter(matchesUser);
      return { data: single ? rows[0] ?? null : rows, error: null };
    }
    if (table === "contact_emails") {
      if (kind === "insert") {
        const row = payload as EmailRow;
        const saved: EmailRow = {
          id: row.id ?? `ce-${state.emails.length + 1}`,
          contact_id: row.contact_id,
          email: row.email,
          email_normalized: (row.email ?? "").toLowerCase(),
          is_primary: !!row.is_primary,
        };
        state.emails.push(saved);
        return { data: saved, error: null };
      }
      if (kind === "update") {
        const patch = (payload ?? {}) as Partial<EmailRow> & { email?: string };
        for (const row of state.emails.filter(matchesEmail)) {
          if (patch.email !== undefined) {
            row.email = patch.email;
            row.email_normalized = patch.email.toLowerCase();
          }
          if (patch.is_primary !== undefined) row.is_primary = patch.is_primary;
        }
        return { data: null, error: null };
      }
      const rows = state.emails.filter(matchesEmail);
      return { data: single ? rows[0] ?? null : rows, error: null };
    }
    if (table === "audit_logs") {
      if (kind === "insert") {
        const row = payload as AuditRow;
        state.audits.unshift({
          ...row,
          created_at: row.created_at ?? new Date().toISOString(),
        });
        return { data: row, error: null };
      }
      const rows = state.audits
        .filter(matchesAudit)
        .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
      return { data: single ? rows[0] ?? null : rows, error: null };
    }
    return { data: single ? null : [], error: null };
  }

  return b;
}

function admin(): EmailChangeAdmin {
  return {
    from: builder,
    auth: {
      admin: {
        updateUserById: async (id, attrs) => {
          if (state.authError) return { error: state.authError };
          state.authUpdate = { id, email: attrs.email, email_confirm: attrs.email_confirm };
          return { error: null };
        },
      },
    },
  };
}

beforeEach(() => {
  state.users = [
    { id: "u1", email: "old@example.com", contact_id: "c1" },
    { id: "u2", email: "taken@example.com", contact_id: "c2" },
  ];
  state.emails = [
    {
      id: "e1",
      contact_id: "c1",
      email: "old@example.com",
      email_normalized: "old@example.com",
      is_primary: true,
    },
  ];
  state.audits = [];
  state.authUpdate = null;
  state.authError = null;
  state.userUpdateError = null;
});

describe("normalize / validate", () => {
  it("lowercases and trims", () => {
    expect(normalizeLoginEmail("  A@B.Com ")).toBe("a@b.com");
  });
  it("rejects blank or malformed addresses", () => {
    expect(isValidLoginEmail("")).toBe(false);
    expect(isValidLoginEmail("nope")).toBe(false);
    expect(isValidLoginEmail("@x.com")).toBe(false);
    expect(isValidLoginEmail("a@")).toBe(false);
    expect(isValidLoginEmail("a b@x.com")).toBe(false);
    expect(isValidLoginEmail("a@x.com")).toBe(true);
  });
});

describe("findAuthUserIdByEmail", () => {
  it("returns the matching auth user and only an exact email match", async () => {
    const fetchFn = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        users: [
          { id: "other", email: "someone@example.com" },
          { id: "hit", email: "New@Example.com" },
        ],
      }),
    }));
    const id = await findAuthUserIdByEmail("new@example.com", {
      fetch: fetchFn as unknown as typeof fetch,
      url: "https://example.supabase.co",
      key: "service-role",
    });
    expect(id).toBe("hit");
    const calledUrl = String((fetchFn.mock.calls[0] as unknown[] | undefined)?.[0] ?? "");
    expect(calledUrl).toContain("/auth/v1/admin/users?filter=new%40example.com&per_page=1000");
  });

  it("returns null when the address is not in the response", async () => {
    const id = await findAuthUserIdByEmail("new@example.com", {
      fetch: async () =>
        ({
          ok: true,
          json: async () => ({ users: [{ id: "x", email: "else@example.com" }] }),
        }) as Response,
      url: "https://example.supabase.co",
      key: "service-role",
    });
    expect(id).toBeNull();
  });
});

describe("emailTakenByAnother", () => {
  it("detects a public.users collision", async () => {
    expect(await emailTakenByAnother(admin(), "taken@example.com", "u1", { findAuthId: async () => null })).toBe(
      true
    );
  });
  it("detects an auth.users-only collision (e.g. a store buyer)", async () => {
    expect(
      await emailTakenByAnother(admin(), "buyer@example.com", "u1", { findAuthId: async () => "auth-buyer" })
    ).toBe(true);
  });
  it("allows the caller's own auth or public email", async () => {
    expect(await emailTakenByAnother(admin(), "old@example.com", "u1", { findAuthId: async () => "u1" })).toBe(
      false
    );
  });
});

describe("pending events", () => {
  it("returns the latest requested address, and nothing after cancel or confirm", async () => {
    const now = Date.parse("2026-11-30T09:00:00Z");
    state.audits = [
      {
        action: "email_change_requested",
        changes: { to: "new@example.com" },
        created_at: new Date(now).toISOString(),
        resource_type: "users",
        resource_id: "u1",
      },
    ];
    expect(await getPendingEmailChange(admin(), "u1")).toBe("new@example.com");
    state.audits.unshift({
      action: "email_change_cancelled",
      changes: { to: "new@example.com" },
      created_at: new Date(now + 1000).toISOString(),
      resource_type: "users",
      resource_id: "u1",
    });
    expect(await getPendingEmailChange(admin(), "u1")).toBeNull();
    expect((await latestEmailChangeEvent(admin(), "u1"))?.action).toBe("email_change_cancelled");
  });
});


const REQUESTED_AT = "2026-11-30T10:00:00.000Z";
const REQUEST_IAT = Date.parse(REQUESTED_AT) / 1000;

function requested(to: string, at = REQUESTED_AT): AuditRow {
  return {
    action: "email_change_requested",
    changes: { to },
    created_at: at,
    resource_type: "users",
    resource_id: "u1",
  };
}

describe("applyConfirmedEmailChange", () => {
  it("updates auth and public.users, and the primary contact email when it matches the old login", async () => {
    state.audits = [requested("new@example.com")];
    const result = await applyConfirmedEmailChange(admin(), {
      userId: "u1",
      newEmail: "New@Example.com",
      issuedAt: REQUEST_IAT,
      findAuthId: async () => null,
    });
    expect(result).toEqual({ ok: true, email: "new@example.com", from: "old@example.com", contactSync: "updated_primary" });
    expect(state.authUpdate).toEqual({
      id: "u1",
      email: "new@example.com",
      email_confirm: true,
    });
    expect(state.users[0]?.email).toBe("new@example.com");
    const primary = state.emails.find((e) => e.is_primary);
    const kept = state.emails.find((e) => e.id === "e1");
    expect(primary?.email).toBe("new@example.com");
    expect(kept?.email).toBe("old@example.com");
    expect(kept?.is_primary).toBe(false);
    expect(state.audits[0]?.action).toBe("email_changed");
    expect(state.audits[0]?.changes).toEqual({
      from: "old@example.com",
      to: "new@example.com",
      contact_sync: "updated_primary",
    });
  });

  it("promotes the new address if this contact already has it, and never takes another contact's address", async () => {
    state.emails = [
      {
        id: "e1",
        contact_id: "c1",
        email: "old@example.com",
        email_normalized: "old@example.com",
        is_primary: true,
      },
      {
        id: "e2",
        contact_id: "c1",
        email: "new@example.com",
        email_normalized: "new@example.com",
        is_primary: false,
      },
    ];
    state.audits = [requested("new@example.com")];
    const promoted = await applyConfirmedEmailChange(admin(), {
      userId: "u1",
      newEmail: "new@example.com",
      issuedAt: REQUEST_IAT,
      findAuthId: async () => null,
    });
    expect(promoted).toMatchObject({ ok: true, contactSync: "promoted_existing" });
    expect(state.emails.find((e) => e.id === "e2")?.is_primary).toBe(true);
    expect(state.emails.find((e) => e.id === "e1")?.is_primary).toBe(false);

    state.users[0]!.email = "old@example.com";
    state.emails = [
      {
        id: "e1",
        contact_id: "c1",
        email: "old@example.com",
        email_normalized: "old@example.com",
        is_primary: true,
      },
      {
        id: "stolen",
        contact_id: "c-other",
        email: "busy@example.com",
        email_normalized: "busy@example.com",
        is_primary: true,
      },
    ];
    state.audits = [requested("busy@example.com")];
    const skipped = await applyConfirmedEmailChange(admin(), {
      userId: "u1",
      newEmail: "busy@example.com",
      issuedAt: REQUEST_IAT,
      findAuthId: async () => null,
    });
    expect(skipped).toMatchObject({ ok: true, contactSync: "skipped_other_contact" });
    expect(state.emails.find((e) => e.id === "e1")?.email).toBe("old@example.com");
    expect(state.users[0]?.email).toBe("busy@example.com");
  });

  it("leaves a different primary alone, and adds a primary when the contact has none", async () => {
    state.emails = [
      {
        id: "e1",
        contact_id: "c1",
        email: "work@example.com",
        email_normalized: "work@example.com",
        is_primary: true,
      },
    ];
    state.audits = [requested("new@example.com")];
    const left = await applyConfirmedEmailChange(admin(), {
      userId: "u1",
      newEmail: "new@example.com",
      issuedAt: REQUEST_IAT,
      findAuthId: async () => null,
    });
    expect(left).toMatchObject({ ok: true, contactSync: "skipped_primary_differs" });
    expect(state.emails[0]?.email).toBe("work@example.com");

    state.users[0]!.email = "old@example.com";
    state.emails = [];
    state.audits = [requested("fresh@example.com")];
    const added = await applyConfirmedEmailChange(admin(), {
      userId: "u1",
      newEmail: "fresh@example.com",
      issuedAt: REQUEST_IAT,
      findAuthId: async () => null,
    });
    expect(added).toMatchObject({ ok: true, contactSync: "added_primary" });
    expect(state.emails[0]).toMatchObject({
      email: "fresh@example.com",
      is_primary: true,
      contact_id: "c1",
    });
  });

  it("refuses a cancelled change, a taken auth address, and an already-used public.users email", async () => {
    state.audits = [
      {
        action: "email_change_cancelled",
        changes: { to: "new@example.com" },
        created_at: new Date().toISOString(),
        resource_type: "users",
        resource_id: "u1",
      },
    ];
    const cancelled = await applyConfirmedEmailChange(admin(), {
      userId: "u1",
      newEmail: "new@example.com",
      findAuthId: async () => null,
    });
    expect(cancelled).toMatchObject({ ok: false, status: 400 });
    expect(state.authUpdate).toBeNull();

    state.audits = [requested("buyer@example.com")];
    const authTaken = await applyConfirmedEmailChange(admin(), {
      userId: "u1",
      newEmail: "buyer@example.com",
      issuedAt: REQUEST_IAT,
      findAuthId: async () => "auth-buyer",
    });
    expect(authTaken).toMatchObject({ ok: false, status: 409 });

    state.audits = [requested("taken@example.com")];
    const pubTaken = await applyConfirmedEmailChange(admin(), {
      userId: "u1",
      newEmail: "taken@example.com",
      issuedAt: REQUEST_IAT,
      findAuthId: async () => null,
    });
    expect(pubTaken).toMatchObject({ ok: false, status: 409 });
    expect(state.authUpdate).toBeNull();
  });
});

describe("stale confirm links", () => {
  const ev = (action: string, to: string | null, at: string): AuditRow => ({
    action,
    changes: to ? { to } : {},
    created_at: at,
    resource_type: "users",
    resource_id: "u1",
  });

  it("P1: a later request for B rejects the earlier link for A", async () => {
    state.audits = [
      ev("email_change_requested", "b@example.com", "2026-11-30T10:01:00Z"),
      ev("email_change_requested", "typo@attacker.test", "2026-11-30T10:00:00Z"),
    ];
    const r = await applyConfirmedEmailChange(admin(), {
      userId: "u1",
      newEmail: "typo@attacker.test",
      issuedAt: Date.parse("2026-11-30T10:00:00Z") / 1000,
      findAuthId: async () => null,
    });
    expect(r.ok).toBe(false);
    expect(state.authUpdate).toBeNull();
  });

  it("P2: cancel then a new request does not revive the cancelled link", async () => {
    state.audits = [
      ev("email_change_requested", "right@example.com", "2026-11-30T10:02:00Z"),
      ev("email_change_cancelled", null, "2026-11-30T10:01:00Z"),
      ev("email_change_requested", "typo@attacker.test", "2026-11-30T10:00:00Z"),
    ];
    const r = await applyConfirmedEmailChange(admin(), {
      userId: "u1",
      newEmail: "typo@attacker.test",
      issuedAt: Date.parse("2026-11-30T10:00:00Z") / 1000,
      findAuthId: async () => null,
    });
    expect(r.ok).toBe(false);
    expect(state.authUpdate).toBeNull();
  });

  it("P3: after a confirmed change, an older still-unexpired link cannot change it again", async () => {
    state.users[0]!.email = "right@example.com";
    state.audits = [
      ev("email_changed", "right@example.com", "2026-11-30T10:03:00Z"),
      ev("email_change_requested", "right@example.com", "2026-11-30T10:02:00Z"),
      ev("email_change_requested", "typo@attacker.test", "2026-11-30T10:00:00Z"),
    ];
    const r = await applyConfirmedEmailChange(admin(), {
      userId: "u1",
      newEmail: "typo@attacker.test",
      issuedAt: Date.parse("2026-11-30T10:00:00Z") / 1000,
      findAuthId: async () => null,
    });
    expect(r.ok).toBe(false);
    expect(state.authUpdate).toBeNull();
    expect(state.users[0]?.email).toBe("right@example.com");
  });

  it("a resend of the same address supersedes the earlier link via iat", async () => {
    state.audits = [ev("email_change_requested", "new@example.com", "2026-11-30T10:02:00.000Z")];
    const oldLink = await applyConfirmedEmailChange(admin(), {
      userId: "u1",
      newEmail: "new@example.com",
      issuedAt: Date.parse("2026-11-30T10:00:00.000Z") / 1000,
      findAuthId: async () => null,
    });
    expect(oldLink.ok).toBe(false);
    expect(state.authUpdate).toBeNull();

    const fresh = await applyConfirmedEmailChange(admin(), {
      userId: "u1",
      newEmail: "new@example.com",
      issuedAt: Date.parse("2026-11-30T10:02:00.000Z") / 1000,
      findAuthId: async () => null,
    });
    expect(fresh).toMatchObject({ ok: true, email: "new@example.com" });
  });
});
