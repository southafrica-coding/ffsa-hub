import { describe, it, expect, vi } from "vitest";
import { getConsentGate, getOutstandingConsents } from "@/services/consent";
import { createFakeSupabase, filterValue, measure, type FakeQuery } from "@/lib/testing/fake-supabase";

type Agreements = Partial<Record<"privacy" | "child_protection" | "nda", string>>;

function client(opts: {
  agreements: Agreements;
  accepted: string[]; // agreement versions the user has a record for
  failRecords?: boolean;
  latencyMs?: number;
}) {
  return createFakeSupabase({
    user: { id: "u1" },
    latencyMs: opts.latencyMs,
    resolve: (q: FakeQuery) => {
      if (q.table === "consent_agreements") {
        const kind = filterValue(q, "eq", "kind") as keyof Agreements;
        const version = opts.agreements[kind];
        return version
          ? { data: { id: `a-${kind}`, version, kind, title: `${kind} title`, body_markdown: "", effective_at: "", is_current: true } }
          : { data: null, error: { message: "not found" } };
      }
      if (q.table === "consent_records") {
        if (opts.failRecords) return { data: null, error: { message: "boom" } };
        const version = filterValue(q, "eq", "agreement_version") as string;
        return { data: opts.accepted.includes(version) ? [{ id: "c" }] : [] };
      }
      return { data: [] };
    },
  });
}

const ALL: Agreements = { privacy: "p2", child_protection: "c1", nda: "n3" };

describe("getOutstandingConsents", () => {
  it("lists every unaccepted agreement, in REQUIRED_CONSENTS order", async () => {
    const f = client({ agreements: ALL, accepted: [] });
    const out = await getOutstandingConsents(f.client, "u1", true);
    expect(out.map((o) => [o.kind, o.agreement.version])).toEqual([
      ["privacy", "p2"],
      ["child_protection", "c1"],
      ["nda", "n3"],
    ]);
  });

  it("the NDA is only for staff", async () => {
    const f = client({ agreements: ALL, accepted: [] });
    const out = await getOutstandingConsents(f.client, "u1", false);
    expect(out.map((o) => o.kind)).toEqual(["privacy", "child_protection"]);
  });

  it("accepted versions drop out; a NEW version re-prompts", async () => {
    const f = client({ agreements: ALL, accepted: ["p1", "c1", "n3"] });
    const out = await getOutstandingConsents(f.client, "u1", true);
    expect(out.map((o) => o.kind)).toEqual(["privacy"]);
  });

  it("skips kinds with nothing published", async () => {
    const f = client({ agreements: { privacy: "p2" }, accepted: [] });
    const out = await getOutstandingConsents(f.client, "u1", true);
    expect(out.map((o) => o.kind)).toEqual(["privacy"]);
  });

  it("fails open when the records read errors", async () => {
    const f = client({ agreements: ALL, accepted: [], failRecords: true });
    expect(await getOutstandingConsents(f.client, "u1", true)).toEqual([]);
  });

  it("reads each agreement once and checks kinds side by side", async () => {
    const f = client({ agreements: ALL, accepted: [], latencyMs: 20 });
    const { roundTrips } = await measure(20, () => getOutstandingConsents(f.client, "u1", true));
    expect(f.queries.filter((q) => q.table === "consent_agreements")).toHaveLength(3);
    expect(roundTrips).toBeLessThanOrEqual(2);
  });
});

// Fail closed (458): when the caller's own read finds no current agreement,
// the service role decides between "nothing published" and "can't read it".
describe("getConsentGate (fails closed)", () => {
  function admin(published: Agreements | "error" | "throw") {
    return () => {
      if (published === "throw") throw new Error("Missing Supabase admin environment variables");
      return createFakeSupabase({
        resolve: (q: FakeQuery) => {
          if (published === "error") return { data: null, error: { message: "boom" } };
          const kind = filterValue(q, "eq", "kind") as keyof Agreements;
          return { data: published[kind] ? [{ id: `a-${kind}` }] : [] };
        },
      }).client;
    };
  }

  it("blocks a kind that is published but the user can't read", async () => {
    const session = client({ agreements: {}, accepted: [] }); // RLS hides every row
    const out = await getConsentGate(session.client, "u1", true, { admin: admin(ALL) });
    expect(out.unreadable).toEqual(["privacy", "child_protection", "nda"]);
    expect(out.outstanding).toEqual([]);
  });

  it("still skips a kind with nothing published", async () => {
    const session = client({ agreements: { privacy: "p2" }, accepted: [] });
    const out = await getConsentGate(session.client, "u1", true, { admin: admin({ privacy: "p2" }) });
    expect(out.unreadable).toEqual([]);
    expect(out.outstanding.map((o) => o.kind)).toEqual(["privacy"]);
  });

  it("fails closed when the service-role check errors or can't be built", async () => {
    const session = client({ agreements: {}, accepted: [] });
    for (const a of [admin("error"), admin("throw")]) {
      const out = await getConsentGate(session.client, "u1", false, { admin: a });
      expect(out.unreadable).toEqual(["privacy", "child_protection"]);
    }
  });

  it("never touches the service role when the user can read every agreement (pre-458 behaviour)", async () => {
    const session = client({ agreements: ALL, accepted: ["p2"] });
    let built = 0;
    const out = await getConsentGate(session.client, "u1", true, {
      admin: () => {
        built += 1;
        return admin(ALL)();
      },
    });
    expect(built).toBe(0);
    expect(out.unreadable).toEqual([]);
    expect(out.outstanding.map((o) => o.kind)).toEqual(["child_protection", "nda"]);
  });

  it("logs the user id and unreadable kinds, nothing else", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const session = client({ agreements: { privacy: "p2" }, accepted: [] });
    await getConsentGate(session.client, "u1", true, { admin: admin(ALL) });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][1]).toEqual({ userId: "u1", kinds: ["child_protection", "nda"] });
    warn.mockRestore();
  });

  it("does not log when every agreement is readable", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const session = client({ agreements: ALL, accepted: [] });
    await getConsentGate(session.client, "u1", true, { admin: admin(ALL) });
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("matches getOutstandingConsents when nothing is unreadable", async () => {
    const session = client({ agreements: ALL, accepted: ["c1"] });
    const gate = await getConsentGate(session.client, "u1", true, { admin: admin(ALL) });
    expect(gate.outstanding).toEqual(await getOutstandingConsents(session.client, "u1", true));
  });
});
