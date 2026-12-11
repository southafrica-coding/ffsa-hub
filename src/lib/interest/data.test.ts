import { describe, expect, it, vi } from "vitest";

const upsert = vi.hoisted(() => vi.fn());
vi.mock("@/services/contact-upsert", () => ({ upsertContactWithDedup: upsert }));

import { isMissingTable, liftTopicOptOut, supabaseInterestContactOps } from "./data";

// Records every builder call so we can assert the exact query shape.
function recordingClient() {
  const log: unknown[][] = [];
  const builder: Record<string, unknown> = {};
  for (const m of ["delete", "update", "insert", "upsert", "select", "eq", "not", "in", "is", "or", "limit", "like"]) {
    builder[m] = (...args: unknown[]) => {
      log.push([m, ...args]);
      return builder;
    };
  }
  builder.maybeSingle = async () => ({ data: null, error: null });
  builder.then = (resolve: (v: unknown) => void) => resolve({ data: null, error: null });
  return { log, client: { from: (t: string) => (log.push(["from", t]), builder) } };
}

describe("liftTopicOptOut (topic-only re-subscribe)", () => {
  it("deletes only this label's opt-out, never global rows, never complaint/bounce rows, never touches marketing_status", async () => {
    const { log, client } = recordingClient();
    await liftTopicOptOut(client, "c1", { labelId: "label-topic" });
    expect(log).toEqual([
      ["from", "unsubscribes"],
      ["delete"],
      ["eq", "contact_id", "c1"],
      ["eq", "label_id", "label-topic"],
      ["not", "source", "in", "(complaint,bounce_threshold)"],
    ]);
    expect(log.some((e) => e[0] === "from" && e[1] === "contacts")).toBe(false);
    expect(log.some((e) => e[0] === "is")).toBe(false);
  });
});

describe("promoteInterestPending", () => {
  it("only flips 'pending' contacts the interest flow created", async () => {
    const { log, client } = recordingClient();
    await supabaseInterestContactOps(client).promoteInterestPending("c1");
    expect(log).toEqual([
      ["from", "contacts"],
      ["update", { marketing_status: "subscribed" }],
      ["eq", "id", "c1"],
      ["eq", "marketing_status", "pending"],
      ["like", "source", "interest:%"],
    ]);
  });
});

describe("upsertContact", () => {
  it("matches through upsertContactWithDedup with no label, passing marketing_status for a NEW contact only", async () => {
    upsert.mockResolvedValueOnce({ data: { action: "matched", contactId: "c9", enrichedFields: [] }, error: null });
    const ops = supabaseInterestContactOps({});
    const r = await ops.upsertContact({
      firstName: "T", lastName: "M", email: "t@example.test", phone: null, newMarketingStatus: "pending", source: "interest:x",
    });
    expect(r).toEqual({ contactId: "c9", created: false });
    expect(upsert.mock.calls[0][1]).toMatchObject({
      contact: { marketing_status: "pending", email: "t@example.test" },
      labelId: null,
      addedVia: "interest:x",
    });
  });

  it("throws when dedup queues for review (contact_id is NOT NULL)", async () => {
    upsert.mockResolvedValueOnce({ data: { action: "queued_for_review", reviewId: "r" }, error: null });
    await expect(
      supabaseInterestContactOps({}).upsertContact({
        firstName: "T", lastName: "", email: "t@example.test", phone: null, newMarketingStatus: "subscribed", source: "s",
      })
    ).rejects.toThrow();
  });
});

// A scripted client for grantTopicOnly: per-table results, and a log of writes.
function scripted(opts: {
  status?: string | null;
  probeError?: { code?: string; message?: string } | null;
  optinError?: { code?: string; message?: string } | null;
}) {
  const log: string[] = [];
  const client = {
    from(table: string) {
      const q: Record<string, unknown> = {};
      let op = "select";
      let payload: unknown;
      const chain = () => q;
      for (const m of ["select", "eq", "not", "is", "in", "limit", "like"]) {
        q[m] = (..._a: unknown[]) => {
          void _a;
          return chain();
        };
      }
      q.select = () => q;
      q.insert = (v: unknown) => ((op = "insert"), (payload = v), q);
      q.delete = () => ((op = "delete"), q);
      q.upsert = (v: unknown, o: unknown) => ((op = "upsert"), (payload = { v, o }), q);
      const result = () => {
        log.push(`${op} ${table}${op === "insert" || op === "upsert" ? " " + JSON.stringify(payload) : ""}`);
        if (table === "contacts") return { data: { marketing_status: opts.status ?? "unsubscribed_all" }, error: null };
        if (table === "contact_topic_optins" && op === "select") return { data: null, error: opts.probeError ?? null };
        if (table === "contact_topic_optins") return { data: null, error: opts.optinError ?? null };
        if (table === "consent_events") return { data: { id: "evt-1" }, error: null };
        return { data: null, error: null };
      };
      q.maybeSingle = async () => result();
      q.single = async () => result();
      q.then = (res: (v: unknown) => void) => res(result());
      return q;
    },
  };
  return { client, log };
}

const GCTX = {
  labelId: "label-topic",
  pageSlug: "outreach-2027",
  consentText: "Keep me updated about this",
  source: "qr",
  evidence: { ip: "1.2.3.4", userAgent: "ua" },
};

describe("grantTopicOnly (design D)", () => {
  it("writes the applied:true event, deletes only this label's opt-out, then the allow row with the event id", async () => {
    const { client, log } = scripted({});
    const r = await supabaseInterestContactOps(client).grantTopicOnly("c1", GCTX);
    expect(r).toBe("granted");
    expect(log.map((l) => l.split(" ").slice(0, 2).join(" "))).toEqual([
      "select contacts",
      "select contact_topic_optins", // probe
      "insert consent_events",
      "delete unsubscribes",
      "upsert contact_topic_optins",
    ]);
    const event = JSON.parse(log[2].slice("insert consent_events ".length));
    expect(event).toMatchObject({ kind: "opted_in", source: "web_form", label_id: "label-topic" });
    expect(event.evidence).toMatchObject({ applied: true, page_slug: "outreach-2027", src: "qr", consent_text: "Keep me updated about this" });
    const optin = JSON.parse(log[4].slice("upsert contact_topic_optins ".length));
    expect(optin.v).toEqual({ contact_id: "c1", label_id: "label-topic", source: "interest:outreach-2027", consent_event_id: "evt-1" });
    expect(optin.o).toEqual({ onConflict: "contact_id,label_id", ignoreDuplicates: true });
    // never touches contacts beyond the status read, never a global/other-label write
    expect(log.filter((l) => l.startsWith("update"))).toEqual([]);
  });

  it.each(["42P01", "PGRST205"])("table missing (%s) → unavailable, nothing written", async (code) => {
    const { client, log } = scripted({ probeError: { code, message: "x" } });
    expect(await supabaseInterestContactOps(client).grantTopicOnly("c1", GCTX)).toBe("unavailable");
    expect(log.some((l) => l.startsWith("insert") || l.startsWith("delete") || l.startsWith("upsert"))).toBe(false);
  });

  it.each(["pending", "bounced"])("status %s is not eligible: nothing written", async (status) => {
    const { client, log } = scripted({ status });
    expect(await supabaseInterestContactOps(client).grantTopicOnly("c1", GCTX)).toBe("not_eligible");
    expect(log).toEqual(["select contacts"]);
  });

  it("an unexpected error on the allow-row insert throws (surfaced, not swallowed)", async () => {
    const { client } = scripted({ optinError: { code: "XX000", message: "boom" } });
    await expect(supabaseInterestContactOps(client).grantTopicOnly("c1", GCTX)).rejects.toThrow(/insert failed/);
  });
});

describe("isMissingTable", () => {
  it("recognises 42P01, PGRST205 and the message forms, not other errors", () => {
    expect(isMissingTable({ code: "42P01" })).toBe(true);
    expect(isMissingTable({ code: "PGRST205" })).toBe(true);
    expect(isMissingTable({ message: 'relation "public.contact_topic_optins" does not exist' })).toBe(true);
    expect(isMissingTable({ message: "Could not find the table 'public.contact_topic_optins' in the schema cache" })).toBe(true);
    expect(isMissingTable({ code: "23505" })).toBe(false);
    expect(isMissingTable(null)).toBe(false);
  });
});

describe("addLabel added_via", () => {
  it("writes interest:<slug> through addLabelToContact (insert-ignore)", async () => {
    const { log, client } = recordingClient();
    await supabaseInterestContactOps(client).addLabel("c1", "label-topic", "outreach-2027");
    expect(log.find((e) => e[0] === "from")).toEqual(["from", "contact_labels"]);
    expect(log.find((e) => e[0] === "upsert")).toEqual([
      "upsert",
      { contact_id: "c1", label_id: "label-topic", added_via: "interest:outreach-2027" },
      { onConflict: "contact_id,label_id", ignoreDuplicates: true },
    ]);
  });
});
