import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { supabaseOpenLinkStore } from "./store";

const payload = {
  teamKind: "host" as const,
  name: "Sipho",
  nameKey: "sipho",
  overall: 5,
  details: "Smooth.",
  teamAnswers: { overall: 5, details: "Smooth." },
};
const row = { orgId: "org-1", sunday: "2026-11-29", at: "2026-12-02T10:00:00.000Z", payload };

/** A tiny stand-in for the service-role client: update(...).match(...).select() and insert(...). */
function fakeAdmin(opts: { existing: boolean; insertError?: { code: string } }) {
  const calls: Array<{ op: string; arg: unknown }> = [];
  let exists = opts.existing;
  const admin = {
    from: (table: string) => {
      expect(table).toBe("missio_sunday_feedback");
      return {
        update: (values: unknown) => ({
          match: (key: unknown) => ({
            select: async () => {
              calls.push({ op: "update", arg: { values, key } });
              return { data: exists ? [{ id: "r1" }] : [], error: null };
            },
          }),
        }),
        insert: async (values: unknown) => {
          calls.push({ op: "insert", arg: values });
          if (opts.insertError) {
            exists = true; // someone else won the race
            return { error: opts.insertError };
          }
          return { error: null };
        },
      };
    },
  };
  return { admin, calls };
}

describe("supabaseOpenLinkStore.save", () => {
  it("inserts a new open_link row with the source marker and no invite or PCO ids", async () => {
    const { admin, calls } = fakeAdmin({ existing: false });
    expect(await supabaseOpenLinkStore(admin).save(row)).toEqual({ ok: true, updated: false });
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
    });
    for (const key of ["invite_id", "pco_plan_id", "pco_team_id", "pco_person_id"]) expect(insert).not.toHaveProperty(key);
  });

  it("updates the earlier entry for the same Sunday + team + name instead of inserting", async () => {
    const { admin, calls } = fakeAdmin({ existing: true });
    expect(await supabaseOpenLinkStore(admin).save(row)).toEqual({ ok: true, updated: true });
    expect(calls.map((c) => c.op)).toEqual(["update"]);
  });

  it("two entries at once: the unique index loser falls back to an update", async () => {
    const { admin, calls } = fakeAdmin({ existing: false, insertError: { code: "23505" } });
    expect(await supabaseOpenLinkStore(admin).save(row)).toEqual({ ok: true, updated: true });
    expect(calls.map((c) => c.op)).toEqual(["update", "insert", "update"]);
  });

  it("reports other database errors by code only", async () => {
    const { admin } = fakeAdmin({ existing: false, insertError: { code: "42703" } });
    expect(await supabaseOpenLinkStore(admin).save(row)).toEqual({ ok: false, code: "42703", constraint: null });
  });
});
