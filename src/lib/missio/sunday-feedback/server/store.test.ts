import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { FEEDBACK, INVITES, SundayFeedbackNotInstalledError, supabaseSundayFeedbackStore } from "./store";

type Call = { table: string; action: string; payload?: unknown; options?: unknown; columns?: string; filters: Array<[string, ...unknown[]]> };

/** Records the PostgREST chain for each query and answers from `reply`. */
function recordingClient(reply: (call: Call) => { data?: unknown; error?: unknown } = () => ({ data: [] })) {
  const calls: Call[] = [];
  const client = {
    from(table: string) {
      const call: Call = { table, action: "select", filters: [] };
      calls.push(call);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {
        select(columns: string) {
          call.columns = columns;
          return b;
        },
        then(ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) {
          const out = reply(call);
          return Promise.resolve({ data: out.data ?? null, error: out.error ?? null }).then(ok, bad);
        },
      };
      for (const action of ["insert", "update", "upsert", "delete"]) {
        b[action] = (payload: unknown, options?: unknown) => {
          Object.assign(call, { action, payload, options });
          return b;
        };
      }
      for (const op of ["eq", "in", "gte", "lte", "gt", "is", "not", "order", "limit"]) {
        b[op] = (...args: unknown[]) => {
          call.filters.push([op, ...args]);
          return b;
        };
      }
      b.single = () => {
        call.filters.push(["single"]);
        return b;
      };
      b.maybeSingle = () => {
        call.filters.push(["maybeSingle"]);
        return b;
      };
      return b;
    },
  };
  return { client: client as never, calls };
}

const AT = "2026-11-30T06:00:00.000Z";

describe("supabaseSundayFeedbackStore (service-role client; 472 is FORCE RLS)", () => {
  it("claimSend only moves a pending invite, and stores the hash", async () => {
    const r = recordingClient(() => ({ data: [{ id: "i1" }] }));
    const store = supabaseSundayFeedbackStore(r.client);
    expect(await store.claimSend("i1", { at: AT, tokenHash: "a".repeat(64), expiresAt: "x" })).toBe(true);
    expect(r.calls[0]).toMatchObject({
      table: INVITES,
      action: "update",
      payload: { status: "sent", sent_at: AT, token_hash: "a".repeat(64), expires_at: "x" },
      filters: [["eq", "id", "i1"], ["eq", "status", "pending"]],
    });
    const none = recordingClient(() => ({ data: [] }));
    expect(await supabaseSundayFeedbackStore(none.client).claimSend("i1", { at: AT, tokenHash: "a".repeat(64), expiresAt: "x" })).toBe(false);
  });

  it("claimRemind needs status sent and the current hash; claimSubmit needs open status, the hash and an unexpired link", async () => {
    const r = recordingClient(() => ({ data: [{ id: "i1", sent_at: AT, reminded_at: null }] }));
    const store = supabaseSundayFeedbackStore(r.client);
    await store.claimRemind("i1", { at: AT, oldHash: "o".repeat(64), tokenHash: "n".repeat(64), expiresAt: "e" });
    expect(r.calls[0].filters).toEqual([["eq", "id", "i1"], ["eq", "status", "sent"], ["eq", "token_hash", "o".repeat(64)]]);
    await store.claimSubmit("i1", { at: AT, tokenHash: "h".repeat(64) });
    expect(r.calls[1]).toMatchObject({ action: "update", payload: { status: "submitted", submitted_at: AT } });
    expect(r.calls[1].filters).toEqual([
      ["eq", "id", "i1"],
      ["in", "status", ["sent", "reminded"]],
      ["eq", "token_hash", "h".repeat(64)],
      ["gt", "expires_at", AT],
    ]);
  });

  it("ensureInvites upserts with ignoreDuplicates on the natural key (a re-run never resets an invite)", async () => {
    const r = recordingClient(() => ({ data: null }));
    const store = supabaseSundayFeedbackStore(r.client);
    await store.ensureInvites([
      { orgId: "o", serviceDate: "2026-11-29", pcoPlanId: "1", pcoTeamId: "2", pcoPersonId: "3", hubTeamId: null, teamName: "  Host\u00a0\u200b", position: "Lead" },
    ]);
    expect(r.calls[0]).toMatchObject({ table: INVITES, action: "upsert", options: { onConflict: "org_id,pco_plan_id,pco_team_id,pco_person_id", ignoreDuplicates: true } });
    expect(r.calls[0].payload).toEqual([
      { org_id: "o", service_date: "2026-11-29", pco_plan_id: "1", pco_team_id: "2", pco_person_id: "3", hub_team_id: null, team_name: "Host", position: "Lead", channel: "whatsapp", status: "pending" },
    ]);
  });

  it("findInviteByTokenHash looks up by hash only", async () => {
    const r = recordingClient(() => ({ data: null }));
    await supabaseSundayFeedbackStore(r.client).findInviteByTokenHash("f".repeat(64));
    expect(r.calls[0].filters).toEqual([["eq", "token_hash", "f".repeat(64)], ["maybeSingle"]]);
  });

  it("insertFeedback reports the CHECK name on a 23514", async () => {
    const r = recordingClient(() => ({
      error: { code: "23514", message: 'new row for relation "missio_sunday_feedback" violates check constraint "missio_sunday_feedback_team_answers_size"' },
    }));
    const out = await supabaseSundayFeedbackStore(r.client).insertFeedback({ invite: { id: "i1" }, teamAnswers: {} } as never);
    expect(out).toEqual({ ok: false, code: "23514", constraint: "missio_sunday_feedback_team_answers_size" });
    expect(r.calls[0]).toMatchObject({ table: FEEDBACK, action: "insert" });
  });

  it("missing tables → SundayFeedbackNotInstalledError", async () => {
    const r = recordingClient(() => ({ error: { code: "42P01", message: "relation does not exist" } }));
    await expect(supabaseSundayFeedbackStore(r.client).listInvites("o", "2026-11-29")).rejects.toBeInstanceOf(SundayFeedbackNotInstalledError);
  });

  describe("read path and reminders (475, 477)", () => {
    it("listInvitesRange / listFeedbackRange read an inclusive date range for the org; the feedback range skips open-link rows", async () => {
      const r = recordingClient();
      const store = supabaseSundayFeedbackStore(r.client);
      await store.listInvitesRange("o", "2026-11-15", "2026-11-29");
      await store.listFeedbackRange("o", "2026-11-15", "2026-11-29");
      expect(r.calls[0]).toMatchObject({ table: INVITES });
      expect(r.calls[0].filters).toEqual([["eq", "org_id", "o"], ["gte", "service_date", "2026-11-15"], ["lte", "service_date", "2026-11-29"]]);
      expect(r.calls[1]).toMatchObject({ table: FEEDBACK });
      expect(r.calls[1].filters).toEqual([
        ["eq", "org_id", "o"],
        ["not", "invite_id", "is", null],
        ["gte", "service_date", "2026-11-15"],
        ["lte", "service_date", "2026-11-29"],
      ]);
    });

    it("listOpenLinkFeedback reads source = open_link; a missing 475 column is [] (never an error)", async () => {
      const ok = recordingClient(() => ({ data: [{ id: "x" }] }));
      expect(await supabaseSundayFeedbackStore(ok.client).listOpenLinkFeedback("o", "2026-11-29", "2026-11-29")).toEqual([{ id: "x" }]);
      expect(ok.calls[0].filters).toContainEqual(["eq", "source", "open_link"]);
      vi.spyOn(console, "error").mockImplementation(() => {});
      for (const code of ["42703", "PGRST204"]) {
        const missing = recordingClient(() => ({ error: { code, message: "no such column" } }));
        expect(await supabaseSundayFeedbackStore(missing.client).listOpenLinkFeedback("o", "a", "b")).toEqual([]);
      }
      const other = recordingClient(() => ({ error: { code: "XX000", message: "boom" } }));
      await expect(supabaseSundayFeedbackStore(other.client).listOpenLinkFeedback("o", "a", "b")).rejects.toThrow();
    });

    it("reminders: list is [] while 477 isn't applied; insert refuses with NotInstalled (so nothing is sent)", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      for (const code of ["42P01", "PGRST205"]) {
        const r = recordingClient(() => ({ error: { code, message: "relation does not exist" } }));
        const store = supabaseSundayFeedbackStore(r.client);
        expect(await store.listReminders("o", "2026-11-29", "2026-11-29")).toEqual([]);
        await expect(
          store.insertReminder({ orgId: "o", serviceDate: "2026-11-29", teamKind: "worship", at: AT, actorId: "u" })
        ).rejects.toBeInstanceOf(SundayFeedbackNotInstalledError);
      }
    });

    it("reminders: insert, set channels and delete use the 477 table and write no contact details", async () => {
      const r = recordingClient((call) => (call.action === "insert" ? { data: { id: "rem1", channels: [] } } : { data: null }));
      const store = supabaseSundayFeedbackStore(r.client);
      await store.insertReminder({ orgId: "o", serviceDate: "2026-11-29", teamKind: "worship", at: AT, actorId: "u1" });
      await store.setReminderChannels("rem1", ["email", "notification"]);
      await store.deleteReminder("rem1");
      expect(r.calls.map((c) => [c.table, c.action])).toEqual([
        ["missio_sunday_feedback_reminders", "insert"],
        ["missio_sunday_feedback_reminders", "update"],
        ["missio_sunday_feedback_reminders", "delete"],
      ]);
      expect(r.calls[0].payload).toEqual({
        org_id: "o", service_date: "2026-11-29", team_kind: "worship", reminded_at: AT, reminded_by: "u1", channels: [],
      });
      expect(r.calls[1].payload).toEqual({ channels: ["email", "notification"] });
      expect(r.calls[1].filters).toEqual([["eq", "id", "rem1"]]);
      expect(r.calls[2].filters).toEqual([["eq", "id", "rem1"]]);
    });
  });
});
