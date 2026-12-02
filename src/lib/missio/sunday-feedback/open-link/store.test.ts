import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { OPEN_DUPLICATE_WINDOW_SECONDS, supabaseOpenLinkStore } from "./store";

const payload = {
  teamKind: "host" as const,
  name: "Sipho",
  nameKey: "sipho",
  overall: 5,
  details: "Smooth.",
  teamAnswers: { overall: 5, details: "Smooth." },
};
const row = { orgId: "org-1", sunday: "2026-11-29", at: "2026-12-02T10:00:00.000Z", payload };

type Existing = { rating: number | null; team_answers: unknown };

/** A tiny stand-in for the service-role client: select(...).match(...).gte(...).limit(...) and insert(...). There is no update(): the store must never call one. */
function fakeAdmin(opts: { recent?: Existing[]; readError?: { code: string }; insertError?: { code: string } } = {}) {
  const calls: Array<{ op: string; arg: unknown }> = [];
  const admin = {
    from: (table: string) => {
      expect(table).toBe("missio_sunday_feedback");
      return {
        select: (columns: string) => ({
          match: (key: unknown) => ({
            gte: (column: string, cutoff: string) => ({
              limit: async () => {
                calls.push({ op: "select", arg: { columns, key, column, cutoff } });
                return opts.readError ? { data: null, error: opts.readError } : { data: opts.recent ?? [], error: null };
              },
            }),
          }),
        }),
        insert: async (values: unknown) => {
          calls.push({ op: "insert", arg: values });
          return { error: opts.insertError ?? null };
        },
      };
    },
  };
  return { admin, calls };
}

describe("supabaseOpenLinkStore.save (append-only)", () => {
  it("inserts a new open_link row with the source marker and no invite or PCO ids", async () => {
    const { admin, calls } = fakeAdmin();
    expect(await supabaseOpenLinkStore(admin).save(row)).toEqual({ ok: true, duplicate: false });
    const insert = calls.find((c) => c.op === "insert")!.arg as Record<string, unknown>;
    expect(insert).toMatchObject({
      org_id: "org-1",
      service_date: "2026-11-29",
      source: "open_link",
      team_kind: "host",
      submitter_name: "Sipho",
      submitter_key: "sipho",
      rating: 5,
      team_answers: { overall: 5, details: "Smooth." },
      submitted_at: row.at,
    });
    for (const key of ["invite_id", "pco_plan_id", "pco_team_id", "pco_person_id"]) expect(insert).not.toHaveProperty(key);
  });

  it("a second, different note from the same person for the same Sunday and team is another insert, never an update", async () => {
    const earlier: Existing = { rating: 2, team_answers: { overall: 2, details: "Rough." } };
    const { admin, calls } = fakeAdmin({ recent: [earlier] });
    expect(await supabaseOpenLinkStore(admin).save(row)).toEqual({ ok: true, duplicate: false });
    expect(calls.map((c) => c.op)).toEqual(["select", "insert"]);
  });

  it("a note from earlier than the window is a new entry even if the answers are identical", async () => {
    // The read only asks for rows newer than the cutoff, so an old identical row isn't returned.
    const { admin, calls } = fakeAdmin({ recent: [] });
    await supabaseOpenLinkStore(admin).save(row);
    const read = calls[0]!.arg as { cutoff: string; column: string };
    expect(read.column).toBe("submitted_at");
    expect(Date.parse(row.at) - Date.parse(read.cutoff)).toBe(OPEN_DUPLICATE_WINDOW_SECONDS * 1000);
    expect(OPEN_DUPLICATE_WINDOW_SECONDS).toBe(120);
    expect(calls.map((c) => c.op)).toEqual(["select", "insert"]);
  });

  it("double-submit guard: an identical note from the same person moments ago is not stored twice (jsonb key order doesn't matter)", async () => {
    const { admin, calls } = fakeAdmin({ recent: [{ rating: 5, team_answers: { details: "Smooth.", overall: 5 } }] });
    expect(await supabaseOpenLinkStore(admin).save(row)).toEqual({ ok: true, duplicate: true });
    expect(calls.map((c) => c.op)).toEqual(["select"]);
  });

  it("the guard keys on org, Sunday, team and person", async () => {
    const { admin, calls } = fakeAdmin();
    await supabaseOpenLinkStore(admin).save(row);
    expect((calls[0]!.arg as { key: unknown }).key).toEqual({
      org_id: "org-1", service_date: "2026-11-29", source: "open_link", team_kind: "host", submitter_key: "sipho",
    });
  });

  it("if the guard's read fails the note is still saved", async () => {
    const { admin, calls } = fakeAdmin({ readError: { code: "XX000" } });
    expect(await supabaseOpenLinkStore(admin).save(row)).toEqual({ ok: true, duplicate: false });
    expect(calls.map((c) => c.op)).toEqual(["select", "insert"]);
  });

  it("before migration 478 the old unique index answers 23505: reported as a failure, never turned into an update", async () => {
    const { admin, calls } = fakeAdmin({ insertError: { code: "23505" } });
    expect(await supabaseOpenLinkStore(admin).save(row)).toEqual({ ok: false, code: "23505", constraint: null });
    expect(calls.map((c) => c.op)).toEqual(["select", "insert"]);
  });

  it("reports other database errors by code only", async () => {
    const { admin } = fakeAdmin({ insertError: { code: "42703" } });
    expect(await supabaseOpenLinkStore(admin).save(row)).toEqual({ ok: false, code: "42703", constraint: null });
  });
});
