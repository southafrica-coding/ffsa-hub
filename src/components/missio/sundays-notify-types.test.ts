import { describe, expect, it } from "vitest";
import {
  countByState,
  formatNotifyCountLabel,
  groupNotifyItems,
  itemsForPlan,
  itemsForTeam,
  joinNotifyName,
  notifyItemLabel,
  notifyNameSources,
  notifyStateLabel,
  parseNotifyPlanId,
  requestDeliveryLabel,
  shouldRenderNotify,
  writebackNote,
  type NotifyBoard,
  type NotifyBoardItem,
  type NotifyBoardState,
} from "./sundays-notify-types";

/**
 * Mirror of Backend board.ts `stateOf` at a7f7e195935e83fe9c1cd91485dc84828bb9c549
 * (feat/missio-pco-notify). Fixtures go through this so we cannot invent a row
 * Backend would never return (a queued request is "messaged"). Do not import
 * src/lib/missio/pco-notify/ — that module is Backend-owned. A contract test
 * against the exported Backend helper can wait until that module lands here.
 */
export function notifyBoardStateOf(item: Pick<NotifyBoardItem, "pcoStatus" | "awaitingReason" | "request" | "writeback">): NotifyBoardState {
  if (item.pcoStatus === "C") return "accepted";
  if (item.pcoStatus === "D") return "declined";
  if (item.awaitingReason) return "awaiting_reason";
  const writeback = item.writeback;
  if (writeback && (writeback.status === "failed" || writeback.status === "unconfirmed") && (!item.request || writeback.at >= item.request.at)) {
    return "failed";
  }
  if (item.request?.status === "failed" && (!writeback || item.request.at >= writeback.at)) return "failed";
  if (item.request) return "messaged";
  return "pending";
}

export function item(over: Partial<NotifyBoardItem> & Pick<NotifyBoardItem, "assignmentId">): NotifyBoardItem {
  const draft: NotifyBoardItem = {
    updatedAt: "2026-11-30T15:12:00Z",
    planId: "1001",
    planStartsAt: "2026-12-06T07:00:00Z",
    pcoPersonId: "p1",
    pcoTeamId: "av",
    pcoTeamName: "Audio/Visual",
    positionName: "FOH",
    pcoStatus: "U",
    declineReason: null,
    request: null,
    reply: null,
    awaitingReason: false,
    writeback: null,
    state: "pending",
    ...over,
  };
  const desired = over.state;
  if (over.pcoStatus === undefined) {
    if (desired === "accepted") draft.pcoStatus = "C";
    else if (desired === "declined") draft.pcoStatus = "D";
  }
  if (over.awaitingReason === undefined && desired === "awaiting_reason") {
    draft.awaitingReason = true;
    if (over.reply === undefined) draft.reply = { kind: "decline", at: draft.updatedAt };
  }
  if (over.request === undefined && desired === "messaged") {
    draft.request = { status: "sent", at: draft.updatedAt };
  }
  if (over.request === undefined && over.writeback === undefined && desired === "failed") {
    draft.request = { status: "failed", at: draft.updatedAt };
  }
  draft.state = notifyBoardStateOf(draft);
  return draft;
}

export const boardOf = (items: NotifyBoardItem[], over: Partial<NotifyBoard> = {}): NotifyBoard => ({
  enabled: true,
  generatedAt: "2026-11-30T15:12:00Z",
  truncated: false,
  items,
  ...over,
});

describe("notify state labels", () => {
  it("labels each of the six Backend states and has no no_phone or reminder state", () => {
    const labels: Record<NotifyBoardState, string> = {
      pending: "Not messaged yet",
      messaged: "Messaged",
      awaiting_reason: "Declined, waiting for reason",
      accepted: "Accepted",
      declined: "Declined",
      failed: "Couldn't send",
    };
    for (const [state, label] of Object.entries(labels) as Array<[NotifyBoardState, string]>) {
      expect(notifyStateLabel(state)).toBe(label);
    }
    expect(Object.keys(labels)).not.toContain("no_phone");
    expect(JSON.stringify(labels)).not.toMatch(/remind/i);
  });
});

describe("notify helpers", () => {
  it("joins roster names by pcoPersonId and falls back without showing a raw id", () => {
    const members = [{ pcoPersonId: "p1", name: "Jordan Hale" }, { pcoPersonId: "p2", name: "  " }];
    expect(joinNotifyName(item({ assignmentId: "a1", state: "pending", pcoPersonId: "p1" }), members)).toBe("Jordan Hale");
    expect(joinNotifyName(item({ assignmentId: "a2", state: "pending", pcoPersonId: "p2" }), members)).toBe("Unknown volunteer");
    expect(joinNotifyName(item({ assignmentId: "a3", state: "pending", pcoPersonId: "p999" }), members)).toBe("Unknown volunteer");
  });

  it("passes only pcoPersonId and name into the client board", () => {
    const slim = notifyNameSources([
      {
        pcoPersonId: "p1",
        name: "Jordan Hale",
        email: "jordan@example.com",
        phone: "011 123 4567",
        phoneE164: "+27821234567",
        declineReason: "holiday",
        blockouts: [{ startsOn: "2026-12-20", endsOn: "2026-12-27", reason: "holiday" }],
      },
    ]);
    expect(slim).toEqual([{ pcoPersonId: "p1", name: "Jordan Hale" }]);
    expect(Object.keys(slim[0]!)).toEqual(["pcoPersonId", "name"]);
  });

  it("filters items by plan and team", () => {
    const rows = [
      item({ assignmentId: "a1", state: "pending", planId: "1001", pcoTeamId: "av" }),
      item({ assignmentId: "a2", state: "messaged", planId: "1002", pcoTeamId: "av" }),
      item({ assignmentId: "a3", state: "accepted", planId: "1001", pcoTeamId: "ushers" }),
    ];
    expect(itemsForPlan(rows, "1001").map((row) => row.assignmentId)).toEqual(["a1", "a3"]);
    expect(itemsForTeam(rows, "av", "1001").map((row) => row.assignmentId)).toEqual(["a1"]);
    expect(itemsForPlan(rows, null)).toHaveLength(3);
  });

  it("parses digit plan ids only", () => {
    expect(parseNotifyPlanId("1001")).toBe("1001");
    expect(parseNotifyPlanId("plan-6")).toBeNull();
    expect(parseNotifyPlanId("")).toBeNull();
    expect(parseNotifyPlanId(null)).toBeNull();
  });

  it("exposes delivery and writeback helpers", () => {
    expect(requestDeliveryLabel("sent")).toBe("Sent");
    expect(requestDeliveryLabel("delivered")).toBe("Delivered");
    expect(requestDeliveryLabel("read")).toBe("Read");
    expect(requestDeliveryLabel("queued")).toBeNull();
    expect(requestDeliveryLabel("failed")).toBeNull();
  });

  it("renders only when enabled and the filtered list has items", () => {
    const rows = [item({ assignmentId: "a1", state: "pending" })];
    expect(shouldRenderNotify(boardOf(rows), rows)).toBe(true);
    expect(shouldRenderNotify(boardOf(rows, { enabled: false }), rows)).toBe(false);
    expect(shouldRenderNotify(boardOf([]), [])).toBe(false);
    expect(shouldRenderNotify(null, rows)).toBe(false);
    expect(groupNotifyItems(rows).map((group) => group.state)).toEqual(["pending"]);
    expect(countByState(rows)).toEqual([{ state: "pending", label: "Not messaged yet", count: 1 }]);
  });
});

describe("notifyBoardStateOf (Backend stateOf mirror)", () => {
  it("treats a queued request as messaged, never pending", () => {
    const queued = item({
      assignmentId: "a1",
      state: "pending",
      request: { status: "queued", at: "2026-11-30T14:00:00Z" },
    });
    expect(queued.state).toBe("messaged");
    expect(notifyItemLabel(queued)).toBe("Messaged");
  });

  it("maps ledger fields the same way Backend stateOf does", () => {
    expect(item({ assignmentId: "a1" }).state).toBe("pending");
    expect(item({ assignmentId: "a2", request: { status: "queued", at: "2026-11-30T14:00:00Z" } }).state).toBe("messaged");
    expect(item({ assignmentId: "a3", request: { status: "failed", at: "2026-11-30T14:00:00Z" } }).state).toBe("failed");
    expect(
      item({
        assignmentId: "a4",
        writeback: { action: "decline", status: "failed", at: "2026-11-30T14:30:00Z" },
      }).state
    ).toBe("failed");
    expect(
      item({
        assignmentId: "a5",
        pcoStatus: "D",
        writeback: { action: "decline", status: "failed", at: "2026-11-30T14:30:00Z" },
      }).state
    ).toBe("declined");
    expect(
      item({
        assignmentId: "a6",
        pcoStatus: "C",
        request: { status: "failed", at: "2026-11-30T14:00:00Z" },
      }).state
    ).toBe("accepted");
    expect(
      item({
        assignmentId: "a7",
        awaitingReason: true,
        reply: { kind: "decline", at: "2026-11-30T14:20:00Z" },
      }).state
    ).toBe("awaiting_reason");
  });
});

describe("write-back and failed-request copy", () => {
  const at = "2026-11-30T14:30:00Z";

  it("does not say Not saved to Planning Center under a matching Declined pill", () => {
    const declined = item({
      assignmentId: "d1",
      pcoStatus: "D",
      declineReason: "Away that weekend",
      writeback: { action: "decline", status: "failed", at },
    });
    expect(declined.state).toBe("declined");
    expect(notifyItemLabel(declined)).toBe("Declined");
    expect(writebackNote(declined)).toBe("Their reason may not be in Planning Center");
    expect(writebackNote(declined)).not.toBe("Not saved to Planning Center");
  });

  it("uses the reason note for a matching decline even when the write-back is unconfirmed", () => {
    const declined = item({
      assignmentId: "d2",
      pcoStatus: "D",
      writeback: { action: "decline", status: "unconfirmed", at },
    });
    expect(declined.state).toBe("declined");
    expect(notifyItemLabel(declined)).toBe("Declined");
    expect(writebackNote(declined)).toBe("Their reason may not be in Planning Center");
  });

  it("says Couldn't confirm in Planning Center when the write-back is unconfirmed and PCO does not match", () => {
    const unconfirmed = item({
      assignmentId: "u1",
      pcoStatus: "U",
      request: { status: "read", at: "2026-11-30T14:10:00Z" },
      reply: { kind: "decline", at: "2026-11-30T14:20:00Z" },
      writeback: { action: "decline", status: "unconfirmed", at },
    });
    expect(unconfirmed.state).toBe("failed");
    expect(notifyItemLabel(unconfirmed)).toBe("Couldn't confirm in Planning Center");
    expect(writebackNote(unconfirmed)).toBeNull();
  });

  it("labels a failed request Couldn't send and a failed write-back Not saved to Planning Center", () => {
    const requestFailed = item({
      assignmentId: "f1",
      request: { status: "failed", at: "2026-11-30T14:00:00Z" },
    });
    expect(requestFailed.state).toBe("failed");
    expect(notifyItemLabel(requestFailed)).toBe("Couldn't send");
    expect(writebackNote(requestFailed)).toBeNull();

    const writebackFailed = item({
      assignmentId: "f2",
      pcoStatus: "U",
      request: { status: "read", at: "2026-11-30T14:10:00Z" },
      writeback: { action: "decline", status: "failed", at },
    });
    expect(writebackFailed.state).toBe("failed");
    expect(notifyItemLabel(writebackFailed)).toBe("Not saved to Planning Center");
    expect(notifyItemLabel(writebackFailed)).not.toBe("Couldn't send");
    expect(writebackNote(writebackFailed)).toBeNull();
  });

  it("keeps Declined, waiting for reason and has no note when a write-back succeeded", () => {
    const waiting = item({
      assignmentId: "w1",
      state: "awaiting_reason",
    });
    expect(waiting.state).toBe("awaiting_reason");
    expect(notifyItemLabel(waiting)).toBe("Declined, waiting for reason");
    expect(notifyStateLabel("awaiting_reason")).toBe("Declined, waiting for reason");
    expect(writebackNote(waiting)).toBeNull();

    const saved = item({
      assignmentId: "w2",
      pcoStatus: "C",
      writeback: { action: "accept", status: "succeeded", at },
    });
    expect(saved.state).toBe("accepted");
    expect(writebackNote(saved)).toBeNull();
  });

  it("splits failed counts and groups by cause label", () => {
    const rows = [
      item({ assignmentId: "f1", request: { status: "failed", at: "2026-11-30T14:00:00Z" } }),
      item({
        assignmentId: "f2",
        writeback: { action: "accept", status: "failed", at: "2026-11-30T14:30:00Z" },
      }),
    ];
    expect(countByState(rows)).toEqual([
      { state: "failed", label: "Couldn't send", count: 1 },
      { state: "failed", label: "Not saved to Planning Center", count: 1 },
    ]);
    expect(groupNotifyItems(rows).map((group) => group.label)).toEqual([
      "Couldn't send",
      "Not saved to Planning Center",
    ]);
  });

  it("names the tap when Planning Center and the write-back disagree", () => {
    const acceptedDeclineFailed = item({
      assignmentId: "x1",
      pcoStatus: "C",
      request: { status: "read", at: "2026-11-30T14:10:00Z" },
      reply: { kind: "decline", at: "2026-11-30T14:20:00Z" },
      writeback: { action: "decline", status: "failed", at: "2026-11-30T14:30:00Z" },
    });
    expect(acceptedDeclineFailed.state).toBe("accepted");
    expect(notifyItemLabel(acceptedDeclineFailed)).toBe("Accepted");
    expect(writebackNote(acceptedDeclineFailed)).toBe("Their Decline wasn't saved to Planning Center");
    expect(writebackNote(acceptedDeclineFailed)).not.toBe("Not saved to Planning Center");

    const acceptedDeclineUnconfirmed = item({
      assignmentId: "x2",
      pcoStatus: "C",
      request: { status: "read", at: "2026-11-30T14:10:00Z" },
      reply: { kind: "decline", at: "2026-11-30T14:20:00Z" },
      writeback: { action: "decline", status: "unconfirmed", at: "2026-11-30T14:30:00Z" },
    });
    expect(acceptedDeclineUnconfirmed.state).toBe("accepted");
    expect(notifyItemLabel(acceptedDeclineUnconfirmed)).toBe("Accepted");
    expect(writebackNote(acceptedDeclineUnconfirmed)).toBe("Couldn't confirm their Decline in Planning Center");

    const declinedAcceptFailed = item({
      assignmentId: "x3",
      pcoStatus: "D",
      request: { status: "read", at: "2026-11-30T14:10:00Z" },
      reply: { kind: "accept", at: "2026-11-30T14:20:00Z" },
      writeback: { action: "accept", status: "failed", at: "2026-11-30T14:30:00Z" },
    });
    expect(declinedAcceptFailed.state).toBe("declined");
    expect(notifyItemLabel(declinedAcceptFailed)).toBe("Declined");
    expect(writebackNote(declinedAcceptFailed)).toBe("Their Accept wasn't saved to Planning Center");
    expect(writebackNote(declinedAcceptFailed)).not.toBe("Not saved to Planning Center");

    const declinedAcceptUnconfirmed = item({
      assignmentId: "x4",
      pcoStatus: "D",
      request: { status: "read", at: "2026-11-30T14:10:00Z" },
      reply: { kind: "accept", at: "2026-11-30T14:20:00Z" },
      writeback: { action: "accept", status: "unconfirmed", at: "2026-11-30T14:30:00Z" },
    });
    expect(declinedAcceptUnconfirmed.state).toBe("declined");
    expect(notifyItemLabel(declinedAcceptUnconfirmed)).toBe("Declined");
    expect(writebackNote(declinedAcceptUnconfirmed)).toBe("Couldn't confirm their Accept in Planning Center");
  });

  it("does not show a stale write-back note under Messaged or Couldn't send", () => {
    const messaged = item({
      assignmentId: "s1",
      pcoStatus: "U",
      writeback: { action: "decline", status: "failed", at: "2026-11-30T14:00:00Z" },
      request: { status: "sent", at: "2026-11-30T14:30:00Z" },
    });
    expect(messaged.state).toBe("messaged");
    expect(notifyItemLabel(messaged)).toBe("Messaged");
    expect(writebackNote(messaged)).toBeNull();

    const couldntSend = item({
      assignmentId: "s2",
      pcoStatus: "U",
      writeback: { action: "accept", status: "unconfirmed", at: "2026-11-30T14:00:00Z" },
      request: { status: "failed", at: "2026-11-30T14:30:00Z" },
    });
    expect(couldntSend.state).toBe("failed");
    expect(notifyItemLabel(couldntSend)).toBe("Couldn't send");
    expect(writebackNote(couldntSend)).toBeNull();
  });

  it("keeps Planning Center capitalised in summary counts", () => {
    expect(formatNotifyCountLabel("Not saved to Planning Center")).toBe("not saved to Planning Center");
    expect(formatNotifyCountLabel("Couldn't confirm in Planning Center")).toBe("couldn't confirm in Planning Center");
    expect(formatNotifyCountLabel("Couldn't send")).toBe("couldn't send");
    expect(formatNotifyCountLabel("Not messaged yet")).toBe("not messaged yet");
  });
});

