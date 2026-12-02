/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { HistorySunday, TeamFeedbackPageData, WeekTeam } from "@/lib/missio/volunteers/team-feedback/types";
import { TeamFeedbackView } from "./team-feedback-view";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function render(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(node);
  });
  return {
    host,
    unmount: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

const flush = () => act(async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
});

// 12:00 SAST on Mon 30 Nov 2026.
const NOW = new Date("2026-11-30T10:00:00.000Z");

const entry = {
  position: "Lead",
  submitterName: "Example Lead",
  rating: 4,
  wentWell: "Tight set.",
  improve: "Start on time.",
  issues: null,
  celebrateFollowup: null,
  teamAnswers: { overall: 4 },
  submittedAt: "2026-11-29T12:00:00Z",
};

const teams: WeekTeam[] = [
  { teamKey: "worship", displayName: "Worship", answered: true, entries: [entry], lastRemindedAt: null, nextAllowedAt: null },
  { teamKey: "host", displayName: "Host", answered: false, entries: [], lastRemindedAt: null, nextAllowedAt: null },
  { teamKey: "kids-church", displayName: "Kids Ministry", answered: false, entries: [], lastRemindedAt: "2026-11-30T08:15:00Z", nextAllowedAt: "2026-11-30T14:15:00Z" },
];

const sundays: HistorySunday[] = [
  {
    serviceDate: "2026-11-22",
    serviceDateLabel: "Sunday 22 November",
    teams: [
      { teamKey: "host", displayName: "Host", entries: [{ ...entry, wentWell: "Coffee ran on time." }] },
      { teamKey: "worship", displayName: "Worship", entries: [{ ...entry, wentWell: "New song landed." }] },
    ],
  },
  {
    serviceDate: "2026-11-15",
    serviceDateLabel: "Sunday 15 November",
    teams: [{ teamKey: "worship", displayName: "Worship", entries: [{ ...entry, wentWell: "Older note." }] }],
  },
];

const base: TeamFeedbackPageData = {
  serviceDate: "2026-11-29",
  serviceDateLabel: "Sunday 29 November",
  history: { status: "ok", sundays },
};

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status });
}

describe("TeamFeedbackView", () => {
  it("shows answered teams first, pending teams with Remind, and an answered count", async () => {
    const { host, unmount } = await render(<TeamFeedbackView {...base} initialWeek={{ ok: true, teams }} live={false} now={NOW} />);
    const cards = [...host.querySelectorAll("[data-testid^=week-team-]")].map((card) => card.getAttribute("data-testid"));
    expect(cards).toEqual(["week-team-worship", "week-team-host", "week-team-kids-church"]);
    expect(host.textContent).toContain("Sunday 29 November · 1 of 3 answered");
    const worshipCard = host.querySelector("[data-testid=week-team-worship]")?.textContent ?? "";
    expect(worshipCard).toContain("Tight set.");
    // rating 4 and team overall 4 show once, as Overall with dots.
    expect(worshipCard).toContain("Overall 4/5");
    expect(worshipCard).not.toContain("Rating");
    expect(host.querySelector("[data-testid=remind-worship]")).toBeNull();
    const idle = host.querySelector<HTMLButtonElement>("[data-testid=remind-host]")!;
    expect(idle.textContent).toBe("Remind");
    expect(idle.disabled).toBe(false);
    const reminded = host.querySelector<HTMLButtonElement>("[data-testid=remind-kids-church]")!;
    expect(reminded.textContent).toBe("Reminded at 10:15");
    expect(reminded.disabled).toBe(true);
    await unmount();
  });

  it("sends a reminder, then disables the button with the SAST time and channels", async () => {
    let release: (response: Response) => void = () => {};
    const fetchImpl = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        }),
    );
    const { host, unmount } = await render(
      <TeamFeedbackView {...base} initialWeek={{ ok: true, teams }} live={false} fetchImpl={fetchImpl} now={NOW} />,
    );
    const button = () => host.querySelector<HTMLButtonElement>("[data-testid=remind-host]")!;
    await act(async () => button().click());
    expect(button().textContent).toBe("Sending…");
    expect(button().disabled).toBe(true);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/missio/sunday-feedback/remind");
    expect(JSON.parse(String(init.body))).toEqual({ serviceDate: "2026-11-29", team: "host" });
    await act(async () => {
      release(json(200, { team: "host", remindedAt: "2026-11-30T10:00:00Z", nextAllowedAt: "2026-11-30T16:00:00Z", channels: ["email", "notification"] }));
    });
    await flush();
    expect(button().textContent).toBe("Reminded at 12:00");
    expect(button().disabled).toBe(true);
    expect(host.textContent).toContain("Sent by email · notification. You can remind again at 18:00.");
    await unmount();
  });

  it("maps errors to our own copy, never the server's", async () => {
    const fetchImpl = vi.fn(async () => json(503, { error: "channel_unavailable", message: "Twilio 21610" }));
    const { host, unmount } = await render(
      <TeamFeedbackView {...base} initialWeek={{ ok: true, teams }} live={false} fetchImpl={fetchImpl} now={NOW} />,
    );
    await act(async () => host.querySelector<HTMLButtonElement>("[data-testid=remind-host]")!.click());
    await flush();
    const button = host.querySelector<HTMLButtonElement>("[data-testid=remind-host]")!;
    expect(button.getAttribute("data-remind-state")).toBe("error");
    expect(button.disabled).toBe(false);
    expect(host.textContent).toContain("Couldn’t reach this team’s lead.");
    expect(host.textContent).not.toContain("Twilio");
    await unmount();
  });

  it("disables every Remind when the route isn't deployed", async () => {
    const fetchImpl = vi.fn(async () => new Response("<html>Not found</html>", { status: 404 }));
    const { host, unmount } = await render(
      <TeamFeedbackView {...base} initialWeek={{ ok: true, teams }} live={false} fetchImpl={fetchImpl} now={NOW} />,
    );
    await act(async () => host.querySelector<HTMLButtonElement>("[data-testid=remind-host]")!.click());
    await flush();
    for (const key of ["host", "kids-church"]) {
      const button = host.querySelector<HTMLButtonElement>(`[data-testid=remind-${key}]`)!;
      expect(button.disabled).toBe(true);
      expect(button.getAttribute("data-remind-state")).toBe("unavailable");
    }
    expect(host.querySelector("[data-testid=remind-unavailable]")?.textContent).toBe("Reminders aren’t available yet.");
    expect(host.textContent?.split("Reminders aren’t available yet.").length).toBe(2);
    expect(host.textContent).not.toContain("Not found");
    await unmount();
  });

  it("flips a team to answered on already_submitted", async () => {
    const fetchImpl = vi.fn(async () => json(409, { error: "already_submitted" }));
    const { host, unmount } = await render(
      <TeamFeedbackView {...base} initialWeek={{ ok: true, teams }} live={false} fetchImpl={fetchImpl} now={NOW} />,
    );
    await act(async () => host.querySelector<HTMLButtonElement>("[data-testid=remind-host]")!.click());
    await flush();
    expect(host.querySelector("[data-testid=week-team-host]")?.getAttribute("data-state")).toBe("answered");
    expect(host.querySelector("[data-testid=remind-host]")).toBeNull();
    expect(host.textContent).toContain("This team has already answered. Refresh to see their note.");
    await unmount();
  });

  it("loads this week from the GET when live, with loading and error states", async () => {
    let release: (response: Response) => void = () => {};
    const fetchImpl = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        }),
    );
    const { host, unmount } = await render(<TeamFeedbackView {...base} fetchImpl={fetchImpl} now={NOW} />);
    expect(host.querySelector("[data-testid=team-feedback-loading]")).toBeTruthy();
    expect((fetchImpl.mock.calls[0] as unknown as [string])[0]).toContain("serviceDate=2026-11-29");
    await act(async () => release(json(500, { error: "stack trace here" })));
    await flush();
    const alert = host.querySelector("[data-testid=team-feedback-error]");
    expect(alert?.textContent).toContain("Team feedback didn’t load. Try again in a few minutes.");
    expect(alert?.textContent).not.toContain("stack trace");
    await unmount();
  });

  it("uses the team's overall answer when the row has no rating, and keeps a different team rating", async () => {
    const openLink = { ...entry, rating: null, teamAnswers: { overall: 3 } };
    const both = { ...entry, rating: 2, teamAnswers: { overall: 5 } };
    const { host, unmount } = await render(
      <TeamFeedbackView
        {...base}
        initialWeek={{ ok: true, teams: [{ ...teams[0], entries: [openLink, both] }] }}
        live={false}
        now={NOW}
      />,
    );
    const text = host.querySelector("[data-testid=week-team-worship]")?.textContent ?? "";
    expect(text).toContain("Overall 3/5");
    expect(text).toContain("Overall 2/5");
    expect(text).toContain("Team rating");
    expect(text).toContain("5/5");
    await unmount();
  });

  it("shows the empty week state", async () => {
    const { host, unmount } = await render(<TeamFeedbackView {...base} initialWeek={{ ok: true, teams: [] }} live={false} now={NOW} />);
    expect(host.querySelector("[data-testid=team-feedback-week-empty]")?.textContent).toContain("No teams for this Sunday yet");
    await unmount();
  });

  it("filters Past feedback by team, grouped by Sunday", async () => {
    const { host, unmount } = await render(<TeamFeedbackView {...base} initialWeek={{ ok: true, teams }} live={false} now={NOW} />);
    const history = () => host.querySelector("[data-testid=team-feedback-history]")!;
    expect(history().textContent).toContain("Sunday 22 November");
    expect(history().textContent).toContain("Coffee ran on time.");
    const worship = host.querySelector<HTMLButtonElement>("[data-testid=history-filter-worship]")!;
    await act(async () => worship.click());
    expect(worship.getAttribute("aria-pressed")).toBe("true");
    expect(history().textContent).not.toContain("Coffee ran on time.");
    expect(history().textContent).toContain("New song landed.");
    expect(history().textContent).toContain("Older note.");
    expect(host.querySelector("[data-testid=history-2026-11-22-host]")).toBeNull();
    await unmount();
  });

  it("shows Past feedback empty and error states without server text", async () => {
    const empty = await render(<TeamFeedbackView {...base} history={{ status: "ok", sundays: [] }} initialWeek={{ ok: true, teams }} live={false} now={NOW} />);
    expect(empty.host.querySelector("[data-testid=team-feedback-history-empty]")?.textContent).toContain("No past feedback yet");
    await empty.unmount();
    const failed = await render(<TeamFeedbackView {...base} history={{ status: "error" }} initialWeek={{ ok: true, teams }} live={false} now={NOW} />);
    expect(failed.host.textContent).toContain("Past feedback didn’t load. Try again in a few minutes.");
    await failed.unmount();
  });
});
