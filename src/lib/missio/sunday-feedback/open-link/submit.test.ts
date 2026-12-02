import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => { throw new Error("no real client in tests"); } }));

import { submitOpenLinkFeedback } from "./submit";
import type { OpenLinkSave, OpenLinkSaveResult, OpenLinkStore } from "./store";
import { emptyOpenDraft } from "./validate";

const ON: Record<string, string | undefined> = { MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED: "true" };
const NOW = new Date("2026-12-02T12:00:00+02:00");
const SUNDAY = "2026-11-29";

function memoryStore(result?: OpenLinkSaveResult) {
  const rows = new Map<string, OpenLinkSave>();
  const saves: OpenLinkSave[] = [];
  const store: OpenLinkStore = {
    missioOrgId: async () => "org-1",
    save: async (row) => {
      saves.push(row);
      if (result) return result;
      const key = [row.orgId, row.sunday, row.payload.teamKind, row.payload.nameKey].join("|");
      const updated = rows.has(key);
      rows.set(key, row);
      return { ok: true, updated };
    },
  };
  return { store, rows, saves };
}

const draft = (patch = {}) => ({ ...emptyOpenDraft(), teamKind: "host", name: "Sipho", overall: 5, details: "Smooth.", ...patch });
const go = (sunday: unknown, d = draft(), store: OpenLinkStore, env = ON) =>
  submitOpenLinkFeedback({ sunday, draft: d }, { store, now: NOW, env });

describe("submitOpenLinkFeedback", () => {
  it("refuses with 404 flag_off and never touches the store when the flag is off", async () => {
    const m = memoryStore();
    const missioOrgId = vi.spyOn(m.store, "missioOrgId");
    for (const env of [{}, { MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED: "TRUE" }, { MISSIO_SUNDAY_FEEDBACK_ENABLED: "true", PCO_SUNDAYS_ENABLED: "true" }]) {
      expect(await go(SUNDAY, draft(), m.store, env)).toEqual({ ok: false, status: 404, code: "flag_off" });
    }
    expect(missioOrgId).not.toHaveBeenCalled();
    expect(m.saves).toHaveLength(0);
  });

  it("refuses on a preview deployment (shared prod DB) before any write", async () => {
    const m = memoryStore();
    const res = await go(SUNDAY, draft(), m.store, { ...ON, VERCEL_ENV: "preview" });
    expect(res).toMatchObject({ ok: false, status: 403, code: "preview_writes_disabled" });
    expect(m.saves).toHaveLength(0);
  });

  it("saves a valid note for the Missio org", async () => {
    const m = memoryStore();
    expect(await go(SUNDAY, draft(), m.store)).toEqual({ ok: true, status: "submitted" });
    expect(m.saves).toHaveLength(1);
    expect(m.saves[0]).toMatchObject({
      orgId: "org-1",
      sunday: SUNDAY,
      at: NOW.toISOString(),
      payload: { teamKind: "host", name: "Sipho", overall: 5, teamAnswers: { overall: 5, details: "Smooth." } },
    });
  });

  it("a honeypot hit looks like success and writes nothing", async () => {
    const m = memoryStore();
    expect(await go(SUNDAY, draft({ website: "http://spam" }), m.store)).toEqual({ ok: true, status: "submitted" });
    expect(m.saves).toHaveLength(0);
  });

  it("rejects bad, future and closed Sundays without a write", async () => {
    const m = memoryStore();
    expect(await go("2026-11-30", draft(), m.store)).toMatchObject({ ok: false, status: 404, code: "invalid_sunday" });
    expect(await go("2026-12-06", draft(), m.store)).toMatchObject({ ok: false, status: 404, code: "invalid_sunday" });
    expect(await go("2026-11-22", draft(), m.store)).toMatchObject({ ok: false, status: 404, code: "link_closed" });
    expect(m.saves).toHaveLength(0);
  });

  it("returns field errors for bad input without a write", async () => {
    const m = memoryStore();
    const res = await go(SUNDAY, draft({ teamKind: "nope", name: "" }), m.store);
    expect(res).toMatchObject({ ok: false, status: 400, code: "invalid_input", fieldErrors: { teamKind: expect.any(String), name: expect.any(String) } });
    expect(m.saves).toHaveLength(0);
  });

  it("duplicate policy: same Sunday + team + name (any case) updates; another person or team adds", async () => {
    const m = memoryStore();
    await go(SUNDAY, draft({ name: "Sipho" }), m.store);
    await go(SUNDAY, draft({ name: "  SIPHO ", overall: 2 }), m.store);
    expect(m.rows.size).toBe(1);
    await go(SUNDAY, draft({ name: "Thandi" }), m.store);
    await go(SUNDAY, draft({ name: "Sipho", teamKind: "worship" }), m.store);
    await go("2026-11-22", draft({ name: "Sipho" }), m.store); // closed: not saved
    expect(m.rows.size).toBe(3);
  });

  it("maps store failures to 503 without leaking details; the size CHECK to a field error", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failed = memoryStore({ ok: false, code: "42703", constraint: null });
    const res = await go(SUNDAY, draft(), failed.store);
    expect(res).toEqual({ ok: false, status: 503, code: "unavailable" });
    const big = memoryStore({ ok: false, code: "23514", constraint: "missio_sunday_feedback_team_answers_size" });
    expect(await go(SUNDAY, draft(), big.store)).toMatchObject({ ok: false, status: 400, code: "invalid_input" });
    err.mockRestore();
  });
});
