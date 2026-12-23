import { describe, expect, it, vi } from "vitest";
import {
  escapeSlackMrkdwn,
  formatBurnSlotReminder,
  generateBurnSlotWindows,
  resolveSlotClaimTransition,
  sendBurnSlotReminders,
  summarizeBurnSlots,
} from "./index";

describe("prayer-burn slot generation", () => {
  it("generates contiguous 60-minute windows", () => {
    const res = generateBurnSlotWindows("2026-12-26T18:00:00.000Z", "2026-12-26T21:00:00.000Z", 60);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.windows).toHaveLength(3);
    expect(res.windows[0]).toEqual({ starts_at: "2026-12-26T18:00:00.000Z", ends_at: "2026-12-26T19:00:00.000Z" });
    expect(res.windows[2].ends_at).toBe("2026-12-26T21:00:00.000Z");
  });

  it("trims the last window to endsAt", () => {
    const res = generateBurnSlotWindows("2026-12-26T18:00:00.000Z", "2026-12-26T20:30:00.000Z", 60);
    expect(res.ok && res.windows.at(-1)?.ends_at).toBe("2026-12-26T20:30:00.000Z");
  });

  it("rejects bad ranges, bad slotMinutes and too many slots", () => {
    expect(generateBurnSlotWindows("2026-12-26T21:00:00.000Z", "2026-12-26T18:00:00.000Z", 60).ok).toBe(false);
    expect(generateBurnSlotWindows("2026-12-26T18:00:00.000Z", "2026-12-26T21:00:00.000Z", 5).ok).toBe(false);
    expect(generateBurnSlotWindows("nope", "2026-12-26T21:00:00.000Z", 60).ok).toBe(false);
    expect(generateBurnSlotWindows("2026-01-01T00:00:00.000Z", "2026-03-01T00:00:00.000Z", 60).ok).toBe(false);
  });
});

describe("prayer-burn slot claim conflict checks", () => {
  const openSlot = { worship_leader_id: null, intercessor_id: null, notes: null };

  it("lets a member claim and release their own seat", () => {
    expect(resolveSlotClaimTransition(openSlot, "u1", false, { role: "worship_leader", action: "claim", notes: "Acoustic" }))
      .toEqual({ ok: true, update: { worship_leader_id: "u1", notes: "Acoustic" } });
    expect(resolveSlotClaimTransition({ ...openSlot, worship_leader_id: "u1" }, "u1", false, { role: "worship_leader", action: "release" }))
      .toEqual({ ok: true, update: { worship_leader_id: null } });
  });

  it("blocks overwriting someone else's seat with 409 unless manager", () => {
    const claimed = { worship_leader_id: "u1", intercessor_id: null, notes: null };
    const conflict = resolveSlotClaimTransition(claimed, "u2", false, { role: "worship_leader", action: "claim" });
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) expect(conflict.status).toBe(409);

    const direct = resolveSlotClaimTransition(claimed, "u2", false, { worshipLeaderId: "u2" });
    expect(direct.ok).toBe(false);
    if (!direct.ok) expect(direct.status).toBe(409);

    expect(resolveSlotClaimTransition(claimed, "admin", true, { role: "worship_leader", action: "claim", userId: "u2" }))
      .toEqual({ ok: true, update: { worship_leader_id: "u2" } });
  });

  it("blocks members releasing another seat or assigning a third party", () => {
    const rel = resolveSlotClaimTransition({ ...openSlot, intercessor_id: "u1" }, "u2", false, { role: "intercessor", action: "release" });
    expect(rel.ok).toBe(false);
    if (!rel.ok) expect(rel.status).toBe(403);
    const assign = resolveSlotClaimTransition(openSlot, "u2", false, { intercessorId: "u3" });
    expect(assign.ok).toBe(false);
    if (!assign.ok) expect(assign.status).toBe(403);
  });

  it("rejects empty patches and long notes", () => {
    expect(resolveSlotClaimTransition(openSlot, "u1", false, {}).ok).toBe(false);
    expect(resolveSlotClaimTransition(openSlot, "u1", false, { notes: "x".repeat(501) }).ok).toBe(false);
  });

  it("summarizes fill counts", () => {
    expect(summarizeBurnSlots([
      { id: "s1", burn_id: "b1", starts_at: "", ends_at: "", worship_leader_id: "u1", intercessor_id: "u2", notes: null },
      { id: "s2", burn_id: "b1", starts_at: "", ends_at: "", worship_leader_id: "u1", intercessor_id: null, notes: null },
    ])).toEqual({ totalSlots: 2, filledWorshipSlots: 2, filledIntercessorSlots: 1, fullyFilledSlots: 1, openSlots: 1 });
  });
});

type LedgerResult = { error: { code?: string } | null };

function fakeAdmin(opts: { ledger?: (key: Record<string, string>) => LedgerResult; inactive?: string[] } = {}) {
  const ledger: Record<string, string>[] = [];
  const admin = {
    ledger,
    from: (table: string) => {
      if (table === "prayer_burn_slots") {
        const chain = {
          select: () => chain, gte: () => chain, lte: () => chain, in: () => chain,
          order: async () => ({
            data: [{
              id: "slot-1", burn_id: "burn-1", starts_at: "2026-12-26T19:00:00.000Z", ends_at: "2026-12-26T20:00:00.000Z",
              worship_leader_id: "user-w", intercessor_id: "user-i", notes: "Acoustic set",
              burn: { id: "burn-1", title: "New Year Burn", status: "open" },
            }],
            error: null,
          }),
        };
        return chain;
      }
      if (table === "prayer_burn_reminders") {
        return {
          insert: async (key: Record<string, string>) => {
            if (opts.ledger) return opts.ledger(key);
            if (ledger.some((k) => k.slot_id === key.slot_id && k.recipient_key === key.recipient_key && k.slot_starts_at === key.slot_starts_at)) {
              return { error: { code: "23505" } };
            }
            ledger.push(key);
            return { error: null };
          },
        };
      }
      return {
        select: () => ({
          in: async () => ({
            data: [
              { id: "user-w", first_name: "Sarah", last_name: "K", email: "sarah@example.org", is_active: !(opts.inactive ?? []).includes("user-w") },
              { id: "user-i", first_name: "David", last_name: "M", email: "david@example.org", is_active: !(opts.inactive ?? []).includes("user-i") },
            ],
            error: null,
          }),
        }),
      };
    },
  };
  return admin;
}

function fakeSlack() {
  return {
    lookupUserByEmail: vi.fn(async (email: string) => ({ ok: true, user: { id: email.startsWith("sarah") ? "U_S" : "U_D" } })),
    openConversation: vi.fn(async (uid: string) => ({ ok: true, channel: { id: `D_${uid}` } })),
    postMessage: vi.fn(async () => ({ ok: true, ts: "1.2" })),
  };
}

describe("prayer-burn 1-hour Slack reminders", () => {
  it("escapes Slack mrkdwn characters", () => {
    expect(escapeSlackMrkdwn("Prayer & <Worship>")).toBe("Prayer &amp; &lt;Worship&gt;");
    const f = formatBurnSlotReminder({
      burnId: "b", burnTitle: "24h Burn <Q1> & Friends", startsAt: "2026-12-26T18:00:00.000Z", endsAt: "2026-12-26T19:00:00.000Z",
      worshipLeaderName: "A & B", intercessorName: "C <Lead>", notes: "Bring capo & <chart>", recipientRole: "worship_leader",
    });
    expect(f.text).toContain("24h Burn &lt;Q1&gt; &amp; Friends");
    const blocks = JSON.stringify(f.blocks);
    expect(blocks).toContain("Bring capo &amp; &lt;chart&gt;");
    expect(blocks).toContain("A &amp; B");
  });

  it("skips cleanly when Slack is not configured", async () => {
    expect(await sendBurnSlotReminders({}, { env: {} })).toEqual({ ok: false, skipped: "not_configured", attempted: 0, sent: 0, results: [] });
  });

  it("DMs both seats once and is idempotent across runs via the ledger", async () => {
    const admin = fakeAdmin();
    const deps = fakeSlack();
    const run = () => sendBurnSlotReminders(admin, { now: new Date("2026-12-26T18:00:00.000Z"), env: { SLACK_BOT_TOKEN: "x" }, slackDeps: deps });
    const first = await run();
    expect(first.sent).toBe(2);
    const second = await run();
    expect(second.sent).toBe(0);
    expect(second.results.every((r) => r.skipped === "already_sent")).toBe(true);
    expect(deps.postMessage).toHaveBeenCalledTimes(2);
  });

  it("sends nothing when the reminder ledger is unavailable", async () => {
    const admin = fakeAdmin({ ledger: () => ({ error: { code: "42P01" } }) });
    const deps = fakeSlack();
    const res = await sendBurnSlotReminders(admin, { env: { SLACK_BOT_TOKEN: "x" }, slackDeps: deps });
    expect(res.sent).toBe(0);
    expect(res.skipped).toBe("ledger_unavailable");
    expect(deps.postMessage).not.toHaveBeenCalled();
  });

  it("skips inactive users", async () => {
    const admin = fakeAdmin({ inactive: ["user-i"] });
    const deps = fakeSlack();
    const res = await sendBurnSlotReminders(admin, { env: { SLACK_BOT_TOKEN: "x" }, slackDeps: deps });
    expect(res.sent).toBe(1);
    expect(res.results.some((r) => r.skipped === "inactive")).toBe(true);
  });
});
