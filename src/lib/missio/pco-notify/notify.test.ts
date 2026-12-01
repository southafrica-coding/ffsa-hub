import { vi } from "vitest";
vi.mock("server-only", () => ({}));
import { describe, expect, it } from "vitest";
import { handleScheduleReply } from "./inbound";
import { runNotifyCycle } from "./reconcile";
import { COPY } from "./templates";
import { addThread, fakePco, harness, SERVICE_TYPE, type FakePlanPerson } from "./testing/harness";

const NOW = new Date("2026-12-01T08:00:00.000Z");
const SUNDAY = "2026-12-06T07:30:00.000Z"; // 9:30am SAST
const PHONE = "+27820000001"; // fake

function setup(members: FakePlanPerson[] = [{ id: "700000001", personId: "600000001", status: "U", phone: PHONE }], enabled = true) {
  const pco = fakePco({ sortDate: SUNDAY, members });
  const h = harness({ now: NOW, pco, enabled });
  return { pco, ...h };
}

const graphText = (body: Record<string, unknown>) => (body.text as { body?: string } | undefined)?.body;

async function sendOne(h: ReturnType<typeof setup>) {
  const thread = addThread(h.wa, PHONE);
  const result = await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE });
  return { thread, result };
}

function tap(h: ReturnType<typeof setup>, threadId: string, text: string, contextWamid: string | null, wamid = `wamid.IN${Math.random()}`) {
  const thread = h.wa.threads.find((t) => t.id === threadId);
  if (thread) thread.last_inbound_at = h.state.now.toISOString();
  return handleScheduleReply(h.deps, {
    orgId: "org-missio",
    threadId,
    wamid,
    kind: "text",
    text,
    optChange: null,
    contextWamid,
  });
}

describe("flag off", () => {
  it("the cycle and replies do nothing and touch no network", async () => {
    const h = setup(undefined, false);
    addThread(h.wa, PHONE);
    expect(await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE })).toEqual({ status: "disabled" });
    expect(await tap(h, "thr-x", "Accept", "wamid.OUT1")).toBe(false);
    expect(h.pco.calls).toEqual([]);
    expect(h.graph.sent).toEqual([]);
    expect(h.store.ledger).toEqual([]);
  });
});

describe("reconcile + request", () => {
  it("mirrors the plan and sends the approved template once", async () => {
    const h = setup();
    const { result } = await sendOne(h);
    expect(result).toMatchObject({ status: "ok", plans: 1, tracked: 1, due: 1, sent: 1 });
    expect(h.store.assignments[0]).toMatchObject({ planPersonId: "700000001", pcoStatus: "U", pcoTeamName: "Ushers" });
    expect(h.graph.sent).toHaveLength(1);
    const sent = h.graph.sent[0] as { type: string; template: { name: string; components: unknown[] } };
    expect(sent.type).toBe("template");
    expect(sent.template.name).toBe("missio_schedule_request");
    expect(JSON.stringify(sent.template.components)).toContain("Sunday 6 Dec, 9:30am");
    expect(h.store.ledger[0]).toMatchObject({ kind: "request", status: "sent", wamid: "wamid.OUT1" });
    // The pastors' inbox shows it.
    expect(h.wa.messages.some((m) => m.direction === "out" && m.body.includes("Thandi"))).toBe(true);

    // Second cycle: no repeat.
    const again = await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE });
    expect(again).toMatchObject({ status: "ok", due: 0, sent: 0 });
    expect(h.graph.sent).toHaveLength(1);
    // Never a POST to PCO from the cycle.
    expect(h.pco.calls.every((c) => c.method === "GET")).toBe(true);
  });

  it("a new PCO notification_sent_at allows one new request", async () => {
    const h = setup([{ id: "700000001", personId: "600000001", status: "U", phone: PHONE, notificationSentAt: "2026-11-30T10:00:00Z" }]);
    await sendOne(h);
    h.pco.members[0].notificationSentAt = "2026-12-01T07:00:00Z";
    await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE });
    expect(h.graph.sent).toHaveLength(2);
  });

  it("skips Prepared-and-unsent, confirmed, declined and past rows", async () => {
    const h = setup([
      { id: "700000001", personId: "600000001", status: "U", prepare: true, phone: PHONE },
      { id: "700000002", personId: "600000002", status: "C", phone: "+27820000002" },
      { id: "700000003", personId: "600000003", status: "D", phone: "+27820000003" },
    ]);
    addThread(h.wa, PHONE);
    const r = await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE });
    expect(r).toMatchObject({ tracked: 3, due: 0, sent: 0 });
    h.pco.sortDate = "2026-11-29T07:30:00.000Z";
    h.pco.members[0].prepare = false;
    expect(await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE })).toMatchObject({ due: 0 });
  });

  it("needs a Missio thread that isn't opted out, a phone, and an approved template", async () => {
    const h = setup([
      { id: "700000001", personId: "600000001", status: "U", phone: PHONE },
      { id: "700000002", personId: "600000002", status: "U", phone: "+27820000002" },
      { id: "700000003", personId: "600000003", status: "U", phone: null },
    ]);
    addThread(h.wa, PHONE, { opted_out_at: NOW.toISOString() });
    const r = await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE });
    expect(r).toMatchObject({ due: 3, sent: 0, skipped: { opted_out: 1, no_thread: 1, no_phone: 1 } });

    const h2 = setup();
    addThread(h2.wa, PHONE);
    h2.deps.loadTemplates = async () => ({ ok: true, templates: [] });
    expect(await runNotifyCycle(h2.deps, { serviceTypeId: SERVICE_TYPE })).toMatchObject({ sent: 0, skipped: { not_approved: 1 } });
    expect(h2.graph.sent).toEqual([]);
  });

  it("soft-removes someone taken off the plan and never sends to them", async () => {
    const h = setup([
      { id: "700000001", personId: "600000001", status: "U", phone: PHONE, prepare: true },
      { id: "700000002", personId: "600000002", status: "U", phone: "+27820000002", prepare: true },
    ]);
    await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE });
    h.pco.members.splice(0, 1);
    const r = await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE });
    expect(r).toMatchObject({ removed: 1 });
    expect(h.store.assignments).toHaveLength(2);
    expect(h.store.assignments.find((a) => a.planPersonId === "700000001")?.removedFromPcoAt).toBe(NOW.toISOString());
  });

  it("a failed Graph send is recorded once and not retried", async () => {
    const h = setup();
    addThread(h.wa, PHONE);
    h.graph.failNext();
    expect(await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE })).toMatchObject({ failed: 1 });
    h.graph.failNext(false);
    expect(await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE })).toMatchObject({ due: 0, sent: 0 });
    expect(h.store.ledger[0]).toMatchObject({ kind: "request", status: "failed" });
  });
});

describe("Accept", () => {
  it("POSTs accept once, confirms from PCO's row and says so", async () => {
    const h = setup();
    const { thread } = await sendOne(h);
    expect(await tap(h, thread.id, "Accept", "wamid.OUT1", "wamid.TAP1")).toBe(true);
    const posts = h.pco.calls.filter((c) => c.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0].url).toBe("https://api.planningcenteronline.com/services/v2/people/600000001/schedules/700000001/accept");
    expect(posts[0].body).toBeUndefined();
    expect(h.store.writebacks[0]).toMatchObject({ action: "accept", status: "succeeded", httpStatus: 204 });
    expect(h.store.assignments[0].pcoStatus).toBe("C");
    expect(graphText(h.graph.sent[1])).toBe(COPY.confirmed(SUNDAY, "Usher"));

    // Redelivered tap: nothing new, still ours (menu stays out).
    expect(await tap(h, thread.id, "Accept", "wamid.OUT1", "wamid.TAP1")).toBe(true);
    expect(h.pco.calls.filter((c) => c.method === "POST")).toHaveLength(1);
    expect(h.graph.sent).toHaveLength(2);
  });

  it("2xx but no change in PCO is unconfirmed, with the error copy, and isn't retried", async () => {
    const h = setup();
    const { thread } = await sendOne(h);
    h.pco.postNoop = true;
    await tap(h, thread.id, "Accept", "wamid.OUT1");
    expect(h.store.writebacks[0].status).toBe("unconfirmed");
    expect(graphText(h.graph.sent[1])).toBe(COPY.writebackError);
    expect(h.pco.calls.filter((c) => c.method === "POST")).toHaveLength(1);
  });

  it("a refused POST is failed", async () => {
    const h = setup();
    const { thread } = await sendOne(h);
    h.pco.postStatus = 403;
    await tap(h, thread.id, "Accept", "wamid.OUT1");
    expect(h.store.writebacks[0]).toMatchObject({ status: "failed", httpStatus: 403 });
    expect(graphText(h.graph.sent[1])).toBe(COPY.writebackError);
  });

  it("already answered in PCO: no POST, already-recorded copy", async () => {
    const h = setup();
    const { thread } = await sendOne(h);
    h.store.assignments[0].pcoStatus = "C";
    await tap(h, thread.id, "Decline", "wamid.OUT1");
    expect(h.pco.calls.filter((c) => c.method === "POST")).toEqual([]);
    expect(graphText(h.graph.sent[1])).toBe(COPY.alreadyRecorded("C"));
    expect(h.store.ledger.find((l) => l.direction === "in")?.status).toBe("ignored");
  });

  it("soft-removed: no POST, no-longer-on-the-plan copy", async () => {
    const h = setup();
    const { thread } = await sendOne(h);
    h.store.assignments[0].removedFromPcoAt = NOW.toISOString();
    await tap(h, thread.id, "Accept", "wamid.OUT1");
    expect(h.pco.calls.filter((c) => c.method === "POST")).toEqual([]);
    expect(graphText(h.graph.sent[1])).toBe(COPY.noLongerOnPlan);
  });

  it("a tap that isn't on one of our requests is left to the menu", async () => {
    const h = setup();
    const { thread } = await sendOne(h);
    expect(await tap(h, thread.id, "Accept", "wamid.SOMETHING_ELSE")).toBe(false);
    expect(await tap(h, thread.id, "hello", null)).toBe(false);
    expect(h.store.ledger.filter((l) => l.direction === "in")).toEqual([]);
  });
});

describe("Decline", () => {
  it("asks for a reason, then POSTs decline with it", async () => {
    const h = setup();
    const { thread } = await sendOne(h);
    await tap(h, thread.id, "Decline", "wamid.OUT1");
    expect(graphText(h.graph.sent[1])).toBe(COPY.reasonPrompt);
    expect(h.pco.calls.filter((c) => c.method === "POST")).toEqual([]);

    h.advance(60_000);
    expect(await tap(h, thread.id, "  Away   in Joburg ", null)).toBe(true);
    const post = h.pco.calls.find((c) => c.method === "POST");
    expect(post?.url).toMatch(/\/schedules\/700000001\/decline$/);
    expect(JSON.parse(post?.body ?? "{}")).toEqual({ data: { type: "ScheduleDecline", attributes: { reason: "Away in Joburg" } } });
    expect(h.store.writebacks[0]).toMatchObject({ action: "decline", status: "succeeded", reason: "Away in Joburg" });
    expect(graphText(h.graph.sent[2])).toBe(COPY.declined);
    expect(COPY.declined).not.toMatch(/team leader/i);

    // The next text is the menu's again.
    expect(await tap(h, thread.id, "hi", null)).toBe(false);
  });

  it("SKIP declines without a reason", async () => {
    const h = setup();
    const { thread } = await sendOne(h);
    await tap(h, thread.id, "Decline", "wamid.OUT1");
    await tap(h, thread.id, "skip", null);
    expect(h.store.writebacks[0]).toMatchObject({ action: "decline", reason: null, status: "succeeded" });
  });

  it("after 15 minutes the cycle declines without a reason, once", async () => {
    const h = setup();
    const { thread } = await sendOne(h);
    await tap(h, thread.id, "Decline", "wamid.OUT1");
    h.advance(16 * 60_000);
    // A late text is the menu's, not a reason.
    expect(await tap(h, thread.id, "sorry", null)).toBe(false);
    const r = await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE });
    expect(r).toMatchObject({ declinesFinished: 1 });
    expect(h.store.writebacks).toHaveLength(1);
    expect(h.store.writebacks[0]).toMatchObject({ action: "decline", reason: null, status: "succeeded" });
    expect(await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE })).toMatchObject({ declinesFinished: 0 });
  });

  it("STOP while waiting is left to the opt-out handling", async () => {
    const h = setup();
    const { thread } = await sendOne(h);
    await tap(h, thread.id, "Decline", "wamid.OUT1");
    const handled = await handleScheduleReply(h.deps, {
      orgId: "org-missio",
      threadId: thread.id,
      wamid: "wamid.STOP",
      kind: "text",
      text: "STOP",
      optChange: "opt_out",
    });
    expect(handled).toBe(false);
  });
});

describe("taps are bound to the request's own chat (Review, 30 Nov 2026)", () => {
  it("ignores a tap on the request from another thread", async () => {
    const h = setup();
    await sendOne(h);
    const other = addThread(h.wa, "+27820000099");
    expect(await tap(h, other.id, "Accept", "wamid.OUT1")).toBe(false);
    expect(h.pco.calls.filter((c) => c.method === "POST")).toHaveLength(0);
    expect(h.store.ledger.filter((l) => l.direction === "in")).toHaveLength(0);
    expect(h.store.assignments[0].pcoStatus).toBe("U");
  });

  it("ignores a tap from another org on the right thread id", async () => {
    const h = setup();
    const { thread } = await sendOne(h);
    const handled = await handleScheduleReply(h.deps, {
      orgId: "org-other",
      threadId: thread.id,
      wamid: "wamid.FOREIGN",
      kind: "text",
      text: "Accept",
      optChange: null,
      contextWamid: "wamid.OUT1",
    });
    expect(handled).toBe(false);
    expect(h.pco.calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });
});

describe("the latest tap wins (Lead, 30 Nov 2026)", () => {
  const posts = (h: ReturnType<typeof setup>) =>
    h.pco.calls.filter((c) => c.method === "POST").map((c) => c.url.split("/").pop());

  it("Decline then Accept (confirmed): accepted, and the next text is not taken as a reason", async () => {
    const h = setup();
    const { thread } = await sendOne(h);
    await tap(h, thread.id, "Decline", "wamid.OUT1");
    await tap(h, thread.id, "Accept", "wamid.OUT1");
    expect(h.pco.members[0].status).toBe("C");
    expect(h.store.ledger.find((l) => l.kind === "decline")?.status).toBe("ignored");
    expect(await tap(h, thread.id, "thanks!", null)).toBe(false);
    h.advance(16 * 60_000);
    await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE });
    expect(posts(h)).toEqual(["accept"]);
    expect(h.pco.members[0].status).toBe("C");
  });

  it("Decline then Accept (unconfirmed): the cron retries the Accept and never posts the Decline", async () => {
    const h = setup();
    const { thread } = await sendOne(h);
    await tap(h, thread.id, "Decline", "wamid.OUT1");
    h.pco.postNoop = true;
    await tap(h, thread.id, "Accept", "wamid.OUT1");
    h.pco.postNoop = false;
    h.advance(16 * 60_000);
    const r = await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE });
    expect(r).toMatchObject({ status: "ok", acceptsRetried: 1, declinesFinished: 0 });
    expect(posts(h)).toEqual(["accept", "accept"]);
    expect(h.pco.members[0].status).toBe("C");
    expect(graphText(h.graph.sent.at(-1)!)).toBe(COPY.confirmed(SUNDAY, h.store.assignments[0].positionName));
  });

  it("a decline already claimed is not posted once a newer Accept exists", async () => {
    const h = setup();
    const { thread } = await sendOne(h);
    await tap(h, thread.id, "Decline", "wamid.OUT1");
    const decline = h.store.ledger.find((l) => l.kind === "decline")!;
    const pending = { tap: { ...decline }, assignment: { ...h.store.assignments[0] } };
    // An Accept that landed while the decline was being finished (no supersede yet).
    h.advance(1000);
    await h.store.insertLedger({
      orgId: decline.orgId, assignmentId: decline.assignmentId, threadId: thread.id, direction: "in",
      kind: "accept", idempotencyKey: "in:wamid.RACE", wamid: "wamid.RACE", contextWamid: "wamid.OUT1", status: "processed",
    });
    const { finishDecline } = await import("./inbound");
    expect(await finishDecline(h.deps, pending, "busy")).toBe(true);
    expect(posts(h)).toEqual([]);
    expect(h.store.ledger.find((l) => l.id === decline.id)?.status).toBe("ignored");
  });

  it("Accept after their own Decline already reached PCO still goes through", async () => {
    const h = setup();
    const { thread } = await sendOne(h);
    await tap(h, thread.id, "Decline", "wamid.OUT1");
    await tap(h, thread.id, "away that weekend", null);
    expect(h.pco.members[0].status).toBe("D");
    h.advance(60_000);
    await tap(h, thread.id, "Accept", "wamid.OUT1");
    expect(posts(h)).toEqual(["decline", "accept"]);
    expect(h.pco.members[0].status).toBe("C");
  });

  it("does not override a Declined a leader set (no Decline tap from them)", async () => {
    const h = setup([{ id: "700000001", personId: "600000001", status: "U", phone: PHONE }]);
    const { thread } = await sendOne(h);
    h.pco.members[0].status = "D";
    await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE });
    await tap(h, thread.id, "Accept", "wamid.OUT1");
    expect(posts(h)).toEqual([]);
    expect(graphText(h.graph.sent.at(-1)!)).toBe(COPY.alreadyRecorded("D"));
  });

  it("stops retrying after MAX_ACCEPT_ATTEMPTS and outside the window", async () => {
    const { MAX_ACCEPT_ATTEMPTS, ACCEPT_RETRY_WINDOW_MS } = await import("./inbound");
    const h = setup();
    const { thread } = await sendOne(h);
    h.pco.postNoop = true;
    await tap(h, thread.id, "Accept", "wamid.OUT1");
    for (let i = 0; i < MAX_ACCEPT_ATTEMPTS + 2; i += 1) {
      h.advance(5 * 60_000);
      await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE });
    }
    expect(posts(h)).toHaveLength(MAX_ACCEPT_ATTEMPTS);
    // One writeback-error message for the tap, not one per attempt.
    expect(h.graph.sent.filter((b) => graphText(b) === COPY.writebackError)).toHaveLength(1);
    const h2 = setup();
    const t2 = (await sendOne(h2)).thread;
    h2.pco.postNoop = true;
    await tap(h2, t2.id, "Accept", "wamid.OUT1");
    h2.advance(ACCEPT_RETRY_WINDOW_MS + 60_000);
    await runNotifyCycle(h2.deps, { serviceTypeId: SERVICE_TYPE });
    expect(posts(h2)).toHaveLength(1);
  });

  it("does not retry an Accept over a Declined a leader set afterwards (Review Q1)", async () => {
    const h = setup();
    const { thread } = await sendOne(h);
    h.pco.postNoop = true;
    await tap(h, thread.id, "Accept", "wamid.OUT1");
    h.pco.postNoop = false;
    h.pco.members[0].status = "D";
    h.advance(5 * 60_000);
    const r = await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE });
    expect(r).toMatchObject({ acceptsRetried: 0 });
    expect(posts(h)).toEqual(["accept"]);
    expect(h.pco.members[0].status).toBe("D");
  });

  it("an old Accept tapped again doesn't override a leader's later Declined (Review Q2)", async () => {
    const h = setup();
    const { thread } = await sendOne(h);
    await tap(h, thread.id, "Decline", "wamid.OUT1");
    await tap(h, thread.id, "skip", null);
    h.advance(60_000);
    await tap(h, thread.id, "Accept", "wamid.OUT1");
    expect(h.pco.members[0].status).toBe("C");
    h.pco.members[0].status = "D";
    await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE });
    h.advance(60_000);
    await tap(h, thread.id, "Accept", "wamid.OUT1");
    expect(posts(h)).toEqual(["decline", "accept"]);
    expect(h.pco.members[0].status).toBe("D");
    expect(graphText(h.graph.sent.at(-1)!)).toBe(COPY.alreadyRecorded("D"));
  });

  it("does not retry once the service has started", async () => {
    const h = setup();
    const { thread } = await sendOne(h);
    h.pco.postNoop = true;
    await tap(h, thread.id, "Accept", "wamid.OUT1");
    h.store.assignments[0].planStartsAt = new Date(h.state.now.getTime() + 60_000).toISOString();
    h.advance(5 * 60_000);
    const { retryUnconfirmedAccepts } = await import("./inbound");
    expect(await retryUnconfirmedAccepts(h.deps, "org-missio")).toBe(0);
    expect(posts(h)).toEqual(["accept"]);
  });

  it("a typed 'decline' while a decline waits is SKIP: one prompt, one decline with no reason (Review Q4)", async () => {
    const h = setup();
    const { thread } = await sendOne(h);
    await tap(h, thread.id, "Decline", "wamid.OUT1");
    const n = h.graph.sent.length;
    expect(await tap(h, thread.id, "decline", null)).toBe(true);
    expect(h.store.writebacks.map((w) => [w.action, w.reason])).toEqual([["decline", null]]);
    expect(h.graph.sent.slice(n).map(graphText)).toEqual([COPY.declined]);
    expect(h.store.ledger.filter((l) => l.kind === "decline")).toHaveLength(1);
  });

  it("Decline + SKIP whose POST failed, then a leader's D: a later Accept doesn't override it (Review E1)", async () => {
    const h = setup();
    const { thread } = await sendOne(h);
    await tap(h, thread.id, "Decline", "wamid.OUT1");
    h.pco.postStatus = 500;
    await tap(h, thread.id, "skip", null);
    expect(h.store.writebacks[0]).toMatchObject({ action: "decline", status: "failed" });
    h.pco.postStatus = 204;
    h.pco.members[0].status = "D";
    await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE });
    h.advance(60_000);
    await tap(h, thread.id, "Accept", "wamid.OUT1");
    await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE });
    expect(posts(h)).toEqual(["decline"]);
    expect(h.pco.members[0].status).toBe("D");
    expect(graphText(h.graph.sent.at(-1)!)).toBe(COPY.alreadyRecorded("D"));
  });

  it("a leader sets D while the decline waits, then the reason and an Accept: no POST, stays D (Review E2)", async () => {
    const h = setup();
    const { thread } = await sendOne(h);
    await tap(h, thread.id, "Decline", "wamid.OUT1");
    h.pco.members[0].status = "D";
    await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE });
    h.advance(60_000);
    await tap(h, thread.id, "away", null);
    expect(h.store.ledger.find((l) => l.kind === "decline")?.status).toBe("processed");
    h.advance(60_000);
    await tap(h, thread.id, "Accept", "wamid.OUT1");
    await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE });
    expect(posts(h)).toEqual([]);
    expect(h.pco.members[0].status).toBe("D");
    expect(graphText(h.graph.sent.at(-1)!)).toBe(COPY.alreadyRecorded("D"));
  });

  describe("a leader's later status change wins (Lead, 30 Nov 2026)", () => {
    const sync = async (h: ReturnType<typeof setup>, status: "U" | "C" | "D") => {
      h.advance(60_000);
      h.pco.members[0].status = status;
      await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE });
    };

    it("own decline written back, then a leader re-sets D (D, U, D): a new Accept doesn't override it", async () => {
      const h = setup();
      const { thread } = await sendOne(h);
      await tap(h, thread.id, "Decline", "wamid.OUT1");
      await tap(h, thread.id, "skip", null);
      expect(h.store.assignments[0]).toMatchObject({ pcoStatus: "D", pcoStatusChangeSource: "writeback" });
      await sync(h, "U");
      await sync(h, "D");
      expect(h.store.assignments[0].pcoStatusChangeSource).toBe("sync");
      h.advance(60_000);
      await tap(h, thread.id, "Accept", "wamid.OUT1");
      expect(posts(h)).toEqual(["decline"]);
      expect(h.pco.members[0].status).toBe("D");
      expect(graphText(h.graph.sent.at(-1)!)).toBe(COPY.alreadyRecorded("D"));
    });

    it("an unconfirmed Accept isn't retried after a leader's D then U", async () => {
      const h = setup();
      const { thread } = await sendOne(h);
      h.pco.postNoop = true;
      await tap(h, thread.id, "Accept", "wamid.OUT1");
      h.pco.postNoop = false;
      await sync(h, "D");
      await sync(h, "U");
      h.advance(5 * 60_000);
      const r = await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE });
      expect(r).toMatchObject({ acceptsRetried: 0 });
      expect(posts(h)).toEqual(["accept"]);
      expect(h.pco.members[0].status).toBe("U");
    });

    it("a waiting Decline isn't posted after a leader's C then U", async () => {
      const h = setup();
      const { thread } = await sendOne(h);
      await tap(h, thread.id, "Decline", "wamid.OUT1");
      await sync(h, "C");
      await sync(h, "U");
      await tap(h, thread.id, "away", null);
      // They get an answer to their reason, not silence (Review nit 3).
      expect(graphText(h.graph.sent.at(-1)!)).toBe(COPY.leaderUpdated);
      h.advance(16 * 60_000);
      await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE });
      expect(posts(h)).toEqual([]);
      expect(h.pco.members[0].status).toBe("U");
      expect(h.graph.sent.filter((b) => graphText(b) === COPY.leaderUpdated)).toHaveLength(1);
    });

    it("an Accept while their decline POST is in flight gets a holding reply, then the retry posts it (Review E8)", async () => {
      const h = setup();
      const { thread } = await sendOne(h);
      await tap(h, thread.id, "Decline", "wamid.OUT1");
      const decline = h.store.ledger.find((l) => l.kind === "decline")!;
      expect(await h.store.claimTap(decline.id)).toBe(true);
      const assignmentId = h.store.assignments[0].id;
      const inFlight = await h.store.insertWriteback({ orgId: "org-missio", assignmentId, inboundMessageId: decline.id, action: "decline", reason: null });
      h.advance(5_000);
      await tap(h, thread.id, "Accept", "wamid.OUT1");
      expect(graphText(h.graph.sent.at(-1)!)).toBe(COPY.answerInFlight);
      expect(posts(h)).toEqual([]);
      // The decline lands in PCO and is mirrored as ours.
      await h.store.finishWriteback(inFlight!.id, { status: "succeeded", httpStatus: 204, errorTitle: null, confirmedAt: h.state.now.toISOString() });
      h.pco.members[0].status = "D";
      await h.store.updateAssignmentFromPco(assignmentId, { pcoStatus: "D", declineReason: null, at: h.state.now.toISOString(), ownWriteback: true });
      h.advance(5 * 60_000);
      const r = await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE });
      expect(r).toMatchObject({ acceptsRetried: 1 });
      expect(posts(h)).toEqual(["accept"]);
      expect(h.pco.members[0].status).toBe("C");
      expect(h.graph.sent.filter((b) => graphText(b) === COPY.answerInFlight)).toHaveLength(1);
    });

    it("a pending writeback older than 10 minutes is swept to failed and unblocks the assignment (Review a7f7e195 nit 2)", async () => {
      const { STALE_WRITEBACK_MS } = await import("./reconcile");
      const h = setup();
      const { thread } = await sendOne(h);
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const assignmentId = h.store.assignments[0].id;
      const stuck = await h.store.insertWriteback({ orgId: "org-missio", assignmentId, inboundMessageId: null, action: "accept", reason: null });
      h.advance(STALE_WRITEBACK_MS - 60_000);
      expect(await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE })).toMatchObject({ writebacksSwept: 0 });
      h.advance(2 * 60_000);
      expect(await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE })).toMatchObject({ writebacksSwept: 1 });
      expect(h.store.writebacks.find((w) => w.id === stuck!.id)?.status).toBe("failed");
      // A late finish after the sweep is a no-op, as in prod (Review b478bd44 nit 3).
      await h.store.finishWriteback(stuck!.id, { status: "succeeded", httpStatus: 204, errorTitle: null, confirmedAt: h.state.now.toISOString() });
      expect(h.store.writebacks.find((w) => w.id === stuck!.id)?.status).toBe("failed");
      expect(warn.mock.calls.some((c) => String(c[0]).includes("swept stale pending writebacks"))).toBe(true);
      await tap(h, thread.id, "Accept", "wamid.OUT1");
      expect(posts(h)).toEqual(["accept"]);
      expect(h.pco.members[0].status).toBe("C");
      warn.mockRestore();
    });

    it("an Accept that lands during the decline POST: no 'declined' follow-up, the retry confirms (Review a7f7e195 nit 1)", async () => {
      const h = setup();
      const { thread } = await sendOne(h);
      await tap(h, thread.id, "Decline", "wamid.OUT1");
      const original = h.store.finishWriteback.bind(h.store);
      let fired = false;
      h.store.finishWriteback = async (id, patch) => {
        if (!fired) {
          fired = true;
          h.advance(1_000);
          // The Accept tap arrives while the decline writeback is still pending.
          await tap(h, thread.id, "Accept", "wamid.OUT1");
        }
        await original(id, patch);
      };
      await tap(h, thread.id, "skip", null);
      h.store.finishWriteback = original;
      expect(posts(h)).toEqual(["decline"]);
      const texts = h.graph.sent.slice(1).map(graphText);
      expect(texts).toContain(COPY.answerInFlight);
      expect(texts).not.toContain(COPY.declined);
      expect(texts).not.toContain(COPY.writebackError);
      h.advance(5 * 60_000);
      await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE });
      expect(posts(h)).toEqual(["decline", "accept"]);
      expect(h.pco.members[0].status).toBe("C");
      expect(graphText(h.graph.sent.at(-1)!)).toBe(COPY.confirmed(SUNDAY, h.store.assignments[0].positionName));
    });

    it("a Decline that meets an in-flight Accept is asked to answer again (Review a7f7e195 nit 3)", async () => {
      const h = setup();
      const { thread } = await sendOne(h);
      const assignmentId = h.store.assignments[0].id;
      await h.store.insertWriteback({ orgId: "org-missio", assignmentId, inboundMessageId: null, action: "accept", reason: null });
      h.advance(1_000);
      await tap(h, thread.id, "Decline", "wamid.OUT1");
      await tap(h, thread.id, "skip", null);
      expect(posts(h)).toEqual([]);
      expect(graphText(h.graph.sent.at(-1)!)).toBe(COPY.answerAgain);
      expect(h.graph.sent.filter((b) => graphText(b) === COPY.answerAgain)).toHaveLength(1);
    });

    it("a swept Decline with nothing behind it gets the error reply once (Review b478bd44 nit 1)", async () => {
      const { STALE_WRITEBACK_MS } = await import("./reconcile");
      const h = setup();
      const { thread } = await sendOne(h);
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      await tap(h, thread.id, "Decline", "wamid.OUT1");
      const decline = h.store.ledger.find((l) => l.kind === "decline")!;
      expect(await h.store.claimTap(decline.id)).toBe(true);
      const assignmentId = h.store.assignments[0].id;
      await h.store.insertWriteback({ orgId: "org-missio", assignmentId, inboundMessageId: decline.id, action: "decline", reason: null });
      h.advance(STALE_WRITEBACK_MS + 60_000);
      expect(await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE })).toMatchObject({ writebacksSwept: 1 });
      expect(graphText(h.graph.sent.at(-1)!)).toBe(COPY.writebackError);
      h.advance(60_000);
      await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE });
      expect(h.graph.sent.filter((b) => graphText(b) === COPY.writebackError)).toHaveLength(1);
      expect(posts(h)).toEqual([]);
      warn.mockRestore();
    });

    it("a swept Decline with a newer Accept behind it stays quiet and the Accept is posted", async () => {
      const { STALE_WRITEBACK_MS } = await import("./reconcile");
      const h = setup();
      const { thread } = await sendOne(h);
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      await tap(h, thread.id, "Decline", "wamid.OUT1");
      const decline = h.store.ledger.find((l) => l.kind === "decline")!;
      expect(await h.store.claimTap(decline.id)).toBe(true);
      const assignmentId = h.store.assignments[0].id;
      await h.store.insertWriteback({ orgId: "org-missio", assignmentId, inboundMessageId: decline.id, action: "decline", reason: null });
      h.advance(5_000);
      await tap(h, thread.id, "Accept", "wamid.OUT1");
      expect(graphText(h.graph.sent.at(-1)!)).toBe(COPY.answerInFlight);
      h.advance(STALE_WRITEBACK_MS + 60_000);
      expect(await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE })).toMatchObject({ writebacksSwept: 1, acceptsRetried: 1 });
      expect(posts(h)).toEqual(["accept"]);
      expect(h.pco.members[0].status).toBe("C");
      const texts = h.graph.sent.map(graphText);
      expect(texts).not.toContain(COPY.writebackError);
      expect(texts.at(-1)).toBe(COPY.confirmed(SUNDAY, h.store.assignments[0].positionName));
      warn.mockRestore();
    });

    /** The process dies after an Accept tap is saved, before it's claimed: it stays 'received'. */
    async function crashedAccept(h: ReturnType<typeof setup>, threadId: string) {
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      const claim = h.store.claimTap;
      h.store.claimTap = async () => {
        throw new Error("crash");
      };
      await tap(h, threadId, "Accept", "wamid.OUT1");
      h.store.claimTap = claim;
      err.mockRestore();
      const row = [...h.store.ledger].reverse().find((l) => l.kind === "accept")!;
      expect(row.status).toBe("received");
      return row;
    }

    it("a swept Decline that PCO already shows as D is told 'declined', not the error (Review 39936aef nit 1)", async () => {
      const { STALE_WRITEBACK_MS } = await import("./reconcile");
      const h = setup();
      const { thread } = await sendOne(h);
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      await tap(h, thread.id, "Decline", "wamid.OUT1");
      const decline = h.store.ledger.find((l) => l.kind === "decline")!;
      expect(await h.store.claimTap(decline.id)).toBe(true);
      const assignmentId = h.store.assignments[0].id;
      await h.store.insertWriteback({ orgId: "org-missio", assignmentId, inboundMessageId: decline.id, action: "decline", reason: null });
      // The POST landed, then the process died before finishing the row.
      h.pco.members[0].status = "D";
      h.advance(STALE_WRITEBACK_MS + 60_000);
      expect(await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE })).toMatchObject({ writebacksSwept: 1 });
      const texts = h.graph.sent.map(graphText);
      expect(texts.at(-1)).toBe(COPY.declined);
      expect(texts).not.toContain(COPY.writebackError);
      warn.mockRestore();
    });

    it("one swept notice failing doesn't stop the next (Review 39936aef nit 2)", async () => {
      const { STALE_WRITEBACK_MS } = await import("./reconcile");
      const h = setup([
        { id: "700000001", personId: "600000001", status: "U", phone: PHONE },
        { id: "700000002", personId: "600000002", status: "U", phone: "+27820000002" },
      ]);
      const t1 = addThread(h.wa, PHONE);
      const t2 = addThread(h.wa, "+27820000002");
      await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE });
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      const requests = h.store.ledger.filter((l) => l.kind === "request");
      expect(requests).toHaveLength(2);
      for (const [thread, request] of [[t1, requests.find((r) => r.threadId === t1.id)!], [t2, requests.find((r) => r.threadId === t2.id)!]] as const) {
        await tap(h, thread.id, "Decline", request.wamid);
        const decline = [...h.store.ledger].reverse().find((l) => l.kind === "decline")!;
        expect(await h.store.claimTap(decline.id)).toBe(true);
        await h.store.insertWriteback({ orgId: "org-missio", assignmentId: request.assignmentId, inboundMessageId: decline.id, action: "decline", reason: null });
      }
      const getTap = h.store.getTap.bind(h.store);
      let first = true;
      h.store.getTap = async (id) => {
        if (first) {
          first = false;
          throw new Error("db blip");
        }
        return getTap(id);
      };
      h.advance(STALE_WRITEBACK_MS + 60_000);
      expect(await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE })).toMatchObject({ status: "ok", writebacksSwept: 2 });
      expect(h.graph.sent.filter((b) => graphText(b) === COPY.writebackError)).toHaveLength(1);
      expect(err.mock.calls.some((c) => String(c[0]).includes("swept decline notice failed"))).toBe(true);
      warn.mockRestore();
      err.mockRestore();
    });

    it("the retry skips a crash-left Accept when it loses the claim (Review 39936aef nit 3)", async () => {
      const { STALE_WRITEBACK_MS } = await import("./reconcile");
      const h = setup();
      const { thread } = await sendOne(h);
      await crashedAccept(h, thread.id);
      h.advance(STALE_WRITEBACK_MS + 60_000);
      const claim = h.store.claimTap;
      h.store.claimTap = async () => false;
      expect(await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE })).toMatchObject({ acceptsRetried: 0 });
      h.store.claimTap = claim;
      expect(posts(h)).toEqual([]);
    });

    it("picking up a crash-left Accept supersedes an older Decline still waiting (Review 39936aef nit 3)", async () => {
      const { STALE_WRITEBACK_MS } = await import("./reconcile");
      const { retryUnconfirmedAccepts } = await import("./inbound");
      const h = setup();
      const { thread } = await sendOne(h);
      await tap(h, thread.id, "Decline", "wamid.OUT1");
      const decline = h.store.ledger.find((l) => l.kind === "decline")!;
      h.advance(1_000);
      await crashedAccept(h, thread.id);
      h.advance(STALE_WRITEBACK_MS + 60_000);
      expect(await retryUnconfirmedAccepts(h.deps, "org-missio")).toBe(1);
      expect(h.store.ledger.find((l) => l.id === decline.id)?.status).toBe("ignored");
      expect(posts(h)).toEqual(["accept"]);
    });

    it("a crash-left Accept that's refused is marked ignored, so an earlier waiting Decline is still answered (Review 39936aef nit 4)", async () => {
      const h = setup();
      const { thread } = await sendOne(h);
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      await tap(h, thread.id, "Decline", "wamid.OUT1");
      h.advance(1_000);
      const accept = await crashedAccept(h, thread.id);
      // A leader changes it after both taps: their taps no longer count.
      await sync(h, "D");
      await sync(h, "U");
      h.advance(16 * 60_000);
      await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE });
      expect(h.store.ledger.find((l) => l.id === accept.id)?.status).toBe("ignored");
      expect(posts(h)).toEqual([]);
      expect(graphText(h.graph.sent.at(-1)!)).toBe(COPY.leaderUpdated);
      warn.mockRestore();
    });

    it("an Accept left unclaimed by a crash is claimed and posted by the retry once it's stale (Review b478bd44 nit 5)", async () => {
      const { STALE_WRITEBACK_MS } = await import("./reconcile");
      const h = setup();
      const { thread } = await sendOne(h);
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      // The process dies after the tap is saved, before it's claimed.
      const claim = h.store.claimTap;
      h.store.claimTap = async () => {
        throw new Error("crash");
      };
      await tap(h, thread.id, "Accept", "wamid.OUT1");
      h.store.claimTap = claim;
      const crashed = h.store.ledger.find((l) => l.kind === "accept")!;
      expect(crashed.status).toBe("received");
      expect(posts(h)).toEqual([]);
      h.advance(STALE_WRITEBACK_MS - 60_000);
      expect(await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE })).toMatchObject({ acceptsRetried: 0 });
      expect(posts(h)).toEqual([]);
      h.advance(2 * 60_000);
      expect(await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE })).toMatchObject({ acceptsRetried: 1 });
      expect(posts(h)).toEqual(["accept"]);
      expect(h.pco.members[0].status).toBe("C");
      expect(h.store.ledger.find((l) => l.id === crashed.id)?.status).toBe("processed");
      expect(graphText(h.graph.sent.at(-1)!)).toBe(COPY.confirmed(SUNDAY, h.store.assignments[0].positionName));
      err.mockRestore();
    });

    it("a failed own mirror is logged and the follow-up still goes out; later overrides fail closed (Review nit 2)", async () => {
      const h = setup();
      const { thread } = await sendOne(h);
      const err = vi.spyOn(console, "error").mockImplementation(() => {});
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const original = h.store.updateAssignmentFromPco;
      h.store.updateAssignmentFromPco = async () => {
        throw new Error("db down");
      };
      await tap(h, thread.id, "Decline", "wamid.OUT1");
      await tap(h, thread.id, "skip", null);
      h.store.updateAssignmentFromPco = original;
      expect(graphText(h.graph.sent.at(-1)!)).toBe(COPY.declined);
      expect(err.mock.calls.some((c) => String(c[0]).includes("own writeback mirror failed"))).toBe(true);
      // The next sync mirrors our D as 'sync', so a later Accept is refused and logged.
      h.advance(60_000);
      await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE });
      expect(h.store.assignments[0].pcoStatusChangeSource).toBe("sync");
      h.advance(60_000);
      await tap(h, thread.id, "Accept", "wamid.OUT1");
      expect(posts(h)).toEqual(["decline"]);
      expect(warn.mock.calls.some((c) => String(c[0]).includes("accept refused"))).toBe(true);
      err.mockRestore();
      warn.mockRestore();
    });

    it("a tap after the leader's change is newer and still counts", async () => {
      const h = setup();
      const { thread } = await sendOne(h);
      await sync(h, "D");
      await sync(h, "U");
      h.advance(60_000);
      await tap(h, thread.id, "Accept", "wamid.OUT1");
      expect(posts(h)).toEqual(["accept"]);
      expect(h.store.assignments[0]).toMatchObject({ pcoStatus: "C", pcoStatusChangeSource: "writeback" });
    });

    it("our own confirmed Accept isn't mistaken for a leader's change", async () => {
      const h = setup();
      const { thread } = await sendOne(h);
      await tap(h, thread.id, "Decline", "wamid.OUT1");
      await tap(h, thread.id, "skip", null);
      h.advance(60_000);
      await runNotifyCycle(h.deps, { serviceTypeId: SERVICE_TYPE });
      await tap(h, thread.id, "Accept", "wamid.OUT1");
      expect(posts(h)).toEqual(["decline", "accept"]);
      expect(h.pco.members[0].status).toBe("C");
    });
  });

  it("a typed 'accept' while a decline waits is an Accept, not the reason", async () => {
    const h = setup();
    const { thread } = await sendOne(h);
    await tap(h, thread.id, "Decline", "wamid.OUT1");
    expect(await tap(h, thread.id, "accept", null)).toBe(true);
    expect(h.store.writebacks.map((w) => [w.action, w.reason])).toEqual([["accept", null]]);
    expect(h.pco.members[0].status).toBe("C");
  });
});
