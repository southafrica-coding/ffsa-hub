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

  it("rejects slotMinutes that are not multiples of 15 (536 CHECK)", () => {
    expect(generateBurnSlotWindows("2026-12-26T18:00:00.000Z", "2026-12-26T21:00:00.000Z", 20).ok).toBe(false);
    expect(generateBurnSlotWindows("2026-12-26T18:00:00.000Z", "2026-12-26T21:00:00.000Z", 45).ok).toBe(true);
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
    expect(resolveSlotClaimTransition(openSlot, "u1", false, { role: "worship_leader", action: "claim" }))
      .toEqual({ ok: true, update: { worship_leader_id: "u1" } });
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

  it("lets only coordinators edit slot notes", () => {
    const member = resolveSlotClaimTransition(openSlot, "u1", false, { notes: "hi" });
    expect(member.ok).toBe(false);
    if (!member.ok) expect(member.status).toBe(403);
    expect(resolveSlotClaimTransition(openSlot, "admin", true, { notes: "hi" })).toEqual({ ok: true, update: { notes: "hi" } });
  });

  it("summarizes fill counts", () => {
    expect(summarizeBurnSlots([
      { id: "s1", burn_id: "b1", starts_at: "", ends_at: "", worship_leader_id: "u1", intercessor_id: "u2", notes: null },
      { id: "s2", burn_id: "b1", starts_at: "", ends_at: "", worship_leader_id: "u1", intercessor_id: null, notes: null },
    ])).toEqual({ totalSlots: 2, filledWorshipSlots: 2, filledIntercessorSlots: 1, fullyFilledSlots: 1, openSlots: 1 });
  });
});

function fakeAdmin(opts: { claimError?: boolean; alreadySent?: boolean; inactive?: string[] } = {}) {
  const state = { reminderSentAt: opts.alreadySent ? "2026-12-26T17:00:00.000Z" : (null as string | null), claims: 0 };
  const admin = {
    state,
    from: (table: string) => {
      if (table === "prayer_burn_slots") {
        const chain = {
          select: () => chain, is: () => chain, gte: () => chain, lte: () => chain, in: () => chain,
          order: async () => ({
            data: state.reminderSentAt ? [] : [{
              id: "slot-1", burn_id: "burn-1", starts_at: "2026-12-26T19:00:00.000Z", ends_at: "2026-12-26T20:00:00.000Z",
              worship_leader_id: "user-w", intercessor_id: "user-i", notes: "Acoustic set",
              burn: { id: "burn-1", title: "New Year Burn", status: "live" },
            }],
            error: null,
          }),
          update: (patch: { reminder_sent_at: string }) => {
            const u = {
              eq: () => u,
              is: () => u,
              select: async () => {
                if (opts.claimError) return { data: null, error: { code: "42703" } };
                state.claims += 1;
                if (state.reminderSentAt) return { data: [], error: null };
                state.reminderSentAt = patch.reminder_sent_at;
                return { data: [{ id: "slot-1" }], error: null };
              },
            };
            return u;
          },
        };
        return chain;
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

  it("DMs both seats once and is idempotent across runs via reminder_sent_at", async () => {
    const admin = fakeAdmin();
    const deps = fakeSlack();
    const run = () => sendBurnSlotReminders(admin, { now: new Date("2026-12-26T18:00:00.000Z"), env: { SLACK_BOT_TOKEN: "x" }, slackDeps: deps });
    const first = await run();
    expect(first.sent).toBe(2);
    expect(admin.state.reminderSentAt).toBe("2026-12-26T18:00:00.000Z");
    const second = await run();
    expect(second.sent).toBe(0);
    expect(deps.postMessage).toHaveBeenCalledTimes(2);
  });

  it("does not send when another run already claimed the slot", async () => {
    const admin = fakeAdmin();
    admin.state.reminderSentAt = null;
    const deps = fakeSlack();
    // Simulate a concurrent claim landing between the read and this run's claim.
    const original = admin.from;
    admin.from = ((table: string) => {
      const t = original(table) as Record<string, unknown>;
      if (table === "prayer_burn_slots") {
        const chain = t as { order: () => Promise<{ data: unknown[]; error: null }> };
        const order = chain.order;
        chain.order = async () => { const res = await order(); admin.state.reminderSentAt = "2026-12-26T17:59:00.000Z"; return res; };
      }
      return t;
    }) as typeof admin.from;
    const res = await sendBurnSlotReminders(admin, { env: { SLACK_BOT_TOKEN: "x" }, slackDeps: deps });
    expect(res.sent).toBe(0);
    expect(res.results.some((r) => r.skipped === "already_sent")).toBe(true);
    expect(deps.postMessage).not.toHaveBeenCalled();
  });

  it("sends nothing when the slot claim fails", async () => {
    const admin = fakeAdmin({ claimError: true });
    const deps = fakeSlack();
    const res = await sendBurnSlotReminders(admin, { env: { SLACK_BOT_TOKEN: "x" }, slackDeps: deps });
    expect(res.sent).toBe(0);
    expect(res.skipped).toBe("claim_failed");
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
