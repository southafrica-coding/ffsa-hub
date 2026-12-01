/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SundaysNotifyBoard } from "./sundays-notify-board";
import { SundaysNotifySummary } from "./sundays-notify-summary";
import { fetchNotifyBoard, type FetchNotifyBoard } from "./sundays-notify-data";
import { notifyStateLabel, type NotifyBoardItem, type NotifyBoardState } from "./sundays-notify-types";
import { boardOf, item } from "./sundays-notify-types.test";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const members = [
  { pcoPersonId: "p1", name: "Jordan Hale" },
  { pcoPersonId: "p2", name: "Riley Moss" },
];

const mixItems: NotifyBoardItem[] = [
  item({ assignmentId: "a1", pcoPersonId: "p1" }),
  item({
    assignmentId: "a2",
    pcoPersonId: "p2",
    pcoTeamId: "av",
    positionName: "Slides",
    request: { status: "read", at: "2026-11-30T14:10:00Z" },
  }),
  item({
    assignmentId: "a3",
    pcoPersonId: "p3",
    pcoStatus: "U",
    request: { status: "delivered", at: "2026-11-30T14:10:00Z" },
    reply: { kind: "decline", at: "2026-11-30T14:20:00Z" },
    awaitingReason: true,
  }),
  item({
    assignmentId: "a4",
    pcoPersonId: "p4",
    pcoStatus: "C",
    request: { status: "delivered", at: "2026-11-30T14:05:00Z" },
  }),
  item({
    assignmentId: "a5",
    pcoPersonId: "p5",
    pcoStatus: "D",
    declineReason: "Away that weekend",
    writeback: { action: "decline", status: "failed", at: "2026-11-30T14:30:00Z" },
  }),
  item({ assignmentId: "a6", pcoPersonId: "p6", request: { status: "failed", at: "2026-11-30T14:00:00Z" } }),
  item({
    assignmentId: "a8",
    pcoPersonId: "p8",
    pcoStatus: "U",
    request: { status: "read", at: "2026-11-30T14:10:00Z" },
    reply: { kind: "decline", at: "2026-11-30T14:20:00Z" },
    writeback: { action: "decline", status: "failed", at: "2026-11-30T14:30:00Z" },
  }),
  item({
    assignmentId: "a9",
    pcoPersonId: "p9",
    pcoStatus: "U",
    request: { status: "delivered", at: "2026-11-30T14:08:00Z" },
    reply: { kind: "accept", at: "2026-11-30T14:20:00Z" },
    writeback: { action: "accept", status: "unconfirmed", at: "2026-11-30T14:32:00Z" },
  }),
];

const mix = boardOf(mixItems);

async function render(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(node);
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  return {
    host,
    unmount: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

function expectNoSendControl(host: HTMLElement) {
  const board = (host.querySelector("[data-testid=sundays-notify-board], [data-testid=sundays-notify-summary]") as HTMLElement | null) ?? host;
  expect(board.querySelector("button")).toBeNull();
  expect(board.querySelector("form")).toBeNull();
  const text = board.textContent ?? "";
  expect(text).not.toMatch(/\bSend\b/i);
  expect(text).not.toMatch(/remind/i);
  expect(text).not.toMatch(/ECONNREFUSED|TypeError|server_error|status 500/i);
}

describe("SundaysNotifyBoard", () => {
  it("shows each state's label, joined names, delivery, writeback and the unknown fallback", async () => {
    const { host, unmount } = await render(
      <SundaysNotifyBoard planId="1001" pcoTeamId="av" members={members} data={mix} />
    );
    const board = host.querySelector("[data-testid=sundays-notify-board]") as HTMLElement;
    expect(board).not.toBeNull();
    expect(board.textContent).toContain("Jordan Hale");
    expect(board.textContent).toContain("Riley Moss");
    expect(board.textContent).toContain("Unknown volunteer");
    expect(board.textContent).not.toContain("p3");
    expect(board.textContent).not.toContain("p5");
    expect(board.textContent).not.toContain("p6");
    for (const state of ["pending", "messaged", "awaiting_reason", "accepted", "declined"] as NotifyBoardState[]) {
      expect(board.textContent).toContain(notifyStateLabel(state));
    }
    expect(board.textContent).toContain("Read");
    expect(board.textContent).toContain("Delivered");
    expect(board.textContent).toContain("Reason: Away that weekend");
    expect(board.textContent).toContain("Declined, waiting for reason");
    expect(board.querySelector("[data-testid=notify-item-a5]")?.textContent).toContain("Their reason may not be in Planning Center");
    expect(board.querySelector("[data-testid=notify-item-a5]")?.textContent).not.toContain("Not saved to Planning Center");
    expect(board.querySelector("[data-testid=notify-item-a6]")?.textContent).toContain("Couldn't send");
    expect(board.querySelector("[data-testid=notify-item-a6]")?.textContent).not.toContain("Not saved to Planning Center");
    expect(board.querySelector("[data-testid=notify-item-a8]")?.textContent).toContain("Not saved to Planning Center");
    expect(board.querySelector("[data-testid=notify-item-a8]")?.textContent).not.toContain("Couldn't send");
    expect(board.querySelector("[data-testid=notify-item-a9]")?.textContent).toContain("Couldn't confirm in Planning Center");
    expect(board.textContent).not.toContain("Queued");
    expect(board.textContent).not.toMatch(/no_phone|No phone/i);
    expectNoSendControl(host);
    await unmount();
  });

  it("filters to the selected plan and team", async () => {
    const data = boardOf([
      item({ assignmentId: "a1", state: "pending", planId: "1001", pcoTeamId: "av", pcoPersonId: "p1" }),
      item({ assignmentId: "a2", state: "messaged", planId: "1002", pcoTeamId: "av", pcoPersonId: "p2" }),
      item({ assignmentId: "a3", state: "accepted", planId: "1001", pcoTeamId: "ushers", pcoPersonId: "p1" }),
    ]);
    const { host, unmount } = await render(
      <SundaysNotifyBoard planId="1001" pcoTeamId="av" members={members} data={data} />
    );
    const board = host.querySelector("[data-testid=sundays-notify-board]") as HTMLElement;
    expect(board.textContent).toContain("Jordan Hale");
    expect(board.textContent).toContain("Not messaged yet");
    expect(board.textContent).not.toContain("Riley Moss");
    expect(board.textContent).not.toContain("Messaged");
    expect(board.textContent).not.toContain("Accepted");
    await unmount();
  });

  it("shows the truncated note and no send control", async () => {
    const { host, unmount } = await render(
      <SundaysNotifyBoard planId="1001" pcoTeamId="av" members={members} data={boardOf(mixItems, { truncated: true })} />
    );
    expect(host.textContent).toContain("Showing the latest responses");
    expectNoSendControl(host);
    await unmount();
  });

  it("renders nothing for 401, 403, 500, enabled=false and empty items", async () => {
    const errorBody = { code: "server_error", message: "Planning Center exploded" };
    for (const status of [401, 403, 500] as const) {
      const fetchBoard: FetchNotifyBoard = async () => {
        const response = new Response(JSON.stringify(errorBody), { status });
        if (!response.ok) return null;
        return null;
      };
      const view = await render(
        <SundaysNotifyBoard planId="1001" pcoTeamId="av" members={members} fetchBoard={fetchBoard} />
      );
      expect(view.host.querySelector("[data-testid=sundays-notify-board]")).toBeNull();
      expect(view.host.textContent).toBe("");
      expect(view.host.textContent).not.toContain("Planning Center exploded");
      expect(view.host.textContent).not.toContain("server_error");
      await view.unmount();
    }

    const off = await render(
      <SundaysNotifyBoard planId="1001" pcoTeamId="av" members={members} data={boardOf(mixItems, { enabled: false })} />
    );
    expect(off.host.querySelector("[data-testid=sundays-notify-board]")).toBeNull();
    expect(off.host.textContent).toBe("");
    await off.unmount();

    const empty = await render(
      <SundaysNotifyBoard planId="1001" pcoTeamId="av" members={members} data={boardOf([])} />
    );
    expect(empty.host.querySelector("[data-testid=sundays-notify-board]")).toBeNull();
    expect(empty.host.textContent).toBe("");
    await empty.unmount();

    const otherPlan = await render(
      <SundaysNotifyBoard
        planId="1001"
        pcoTeamId="av"
        members={members}
        data={boardOf([item({ assignmentId: "a1", state: "pending", planId: "1002" })])}
      />
    );
    expect(otherPlan.host.querySelector("[data-testid=sundays-notify-board]")).toBeNull();
    await otherPlan.unmount();
    void errorBody;
  });
});

describe("SundaysNotifySummary", () => {
  it("shows names-free counts, team links, and nothing when empty or disabled", async () => {
    const data = boardOf([
      item({ assignmentId: "a1", state: "pending", pcoTeamId: "av", pcoTeamName: "Audio/Visual" }),
      item({ assignmentId: "a2", state: "messaged", pcoTeamId: "av", pcoTeamName: "Audio/Visual" }),
      item({ assignmentId: "a3", state: "accepted", pcoTeamId: "ushers", pcoTeamName: "Ushers", pcoPersonId: "p1" }),
    ]);
    const teams = [
      { pcoTeamId: "av", name: "Audio/Visual", hubTeamId: "tech-team", publicKey: "tech" as const },
      { pcoTeamId: "ushers", name: "Ushers", hubTeamId: "ushers", publicKey: "ushers" as const },
    ];
    const { host, unmount } = await render(
      <SundaysNotifySummary planId="1001" teams={teams} data={data} canOpenRoster />
    );
    const summary = host.querySelector("[data-testid=sundays-notify-summary]") as HTMLElement;
    expect(summary).not.toBeNull();
    expect(summary.textContent).toContain("1 not messaged yet");
    expect(summary.textContent).toContain("1 messaged");
    expect(summary.textContent).toContain("1 accepted");
    expect(summary.textContent).toContain("Audio/Visual");
    expect(summary.textContent).toContain("Ushers");
    expect(summary.textContent).not.toContain("Jordan Hale");
    expect(summary.textContent).not.toContain("p1");
    expect(summary.querySelector("[data-testid=notify-summary-team-av]")?.getAttribute("href")).toBe(
      "/missio/sundays/team/av?plan=1001"
    );
    expectNoSendControl(host);
    await unmount();

    const off = await render(<SundaysNotifySummary planId="1001" data={boardOf(mixItems, { enabled: false })} />);
    expect(off.host.querySelector("[data-testid=sundays-notify-summary]")).toBeNull();
    expect(off.host.textContent).toBe("");
    await off.unmount();
  });
});

describe("fetchNotifyBoard", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("calls the notify API with no-store and returns null on 401, 403, 400 and 500", async () => {
    for (const status of [401, 403, 400, 500]) {
      const fetchMock = vi.fn(async () => new Response(JSON.stringify({ code: "server_error", message: "nope" }), { status }));
      vi.stubGlobal("fetch", fetchMock);
      expect(await fetchNotifyBoard("1001")).toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/missio/sundays/notify?plan=1001",
        expect.objectContaining({ cache: "no-store" })
      );
      vi.unstubAllGlobals();
    }
  });

  it("returns a 200 payload and drops a non-digit plan query", async () => {
    const payload = boardOf([item({ assignmentId: "a1", state: "pending" })]);
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(payload), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await fetchNotifyBoard("1001")).toEqual(payload);
    vi.unstubAllGlobals();

    const all = vi.fn(async () => new Response(JSON.stringify(payload), { status: 200 }));
    vi.stubGlobal("fetch", all);
    await fetchNotifyBoard("plan-6");
    expect(all).toHaveBeenCalledWith("/api/missio/sundays/notify", expect.objectContaining({ cache: "no-store" }));
  });
});
