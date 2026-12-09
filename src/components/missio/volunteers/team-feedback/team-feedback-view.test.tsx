/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { FeedbackSunday, FeedbackTeam, TeamFeedbackEntry } from "@/lib/missio/volunteers/team-feedback/types";
import type { EntriesResult } from "./entries-client";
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

const flush = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

// 12:00 SAST on Mon 30 Nov 2026.
const NOW = new Date("2026-11-30T10:00:00.000Z");

function entry(p: Partial<TeamFeedbackEntry> = {}): TeamFeedbackEntry {
  return {
    id: null,
    source: "open_link",
    submitterName: "Example Lead",
    position: null,
    rating: 4,
    details: "Tight set.",
    wentWell: null,
    improve: null,
    issues: null,
    celebrateFollowup: null,
    submittedAt: "2026-11-29T12:00:00Z",
    ...p,
  };
}

function team(key: string, displayName: string, p: Partial<FeedbackTeam> = {}): FeedbackTeam {
  return { key, teamKey: key, displayName, answered: false, entries: [], pending: [], lastRemindedAt: null, nextAllowedAt: null, ...p };
}

const thisWeek: FeedbackSunday = {
  serviceDate: "2026-11-29",
  serviceDateLabel: "Sunday 29 November",
  teams: [
    team("worship", "Worship", { answered: true, entries: [entry(), entry({ submitterName: "Example Lead", details: "Second note." })] }),
    team("host", "Host", { pending: [{ status: "sent", position: "Lead", name: "Example Person" }] }),
    team("kids-church", "Kids Ministry", { lastRemindedAt: "2026-11-30T08:15:00Z", nextAllowedAt: "2026-11-30T14:15:00Z" }),
    team("pco:77", "Car Park", { teamKey: null }),
  ],
};

const week: EntriesResult = { ok: true, range: { from: "2026-11-29", to: "2026-11-29" }, sundays: [thisWeek] };

const earlier: EntriesResult = {
  ok: true,
  range: { from: "2026-08-24", to: "2026-11-22" },
  sundays: [
    {
      serviceDate: "2026-11-22",
      serviceDateLabel: "Sunday 22 November",
      teams: [
        team("host", "Host", { answered: true, entries: [entry({ details: "Coffee ran on time." })] }),
        team("worship", "Worship", { answered: true, entries: [entry({ details: "New song landed." })] }),
        team("welcoming", "Ushers"),
      ],
    },
    { serviceDate: "2026-11-15", serviceDateLabel: "Sunday 15 November", teams: [team("worship", "Worship", { answered: true, entries: [entry({ details: "Older note." })] })] },
    { serviceDate: "2026-11-08", serviceDateLabel: "Sunday 8 November", teams: [team("worship", "Worship")] },
  ],
};

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status });
}

const fixed = { initialWeek: week, initialHistory: earlier, live: false, now: NOW };

describe("TeamFeedbackView", () => {
  it("shows answered teams first with every note, then pending teams with Remind", async () => {
    const { host, unmount } = await render(<TeamFeedbackView {...fixed} />);
    const cards = [...host.querySelectorAll("[data-testid^=week-team-]")].map((card) => card.getAttribute("data-testid"));
    expect(cards).toEqual(["week-team-worship", "week-team-host", "week-team-kids-church", "week-team-pco:77"]);
    expect(host.textContent).toContain("Sunday 29 November · 1 of 4 answered");
    const worship = host.querySelector("[data-testid=week-team-worship]")?.textContent ?? "";
    expect(worship).toContain("Tight set.");
    expect(worship).toContain("Second note.");
    expect(worship).toContain("Overall 4/5");
    expect(host.querySelector("[data-testid=week-team-host]")?.textContent).toContain("Waiting on Example Person (Lead, asked)");
    expect(host.querySelector<HTMLButtonElement>("[data-testid=remind-host]")?.textContent).toBe("Remind");
    const reminded = host.querySelector<HTMLButtonElement>("[data-testid=remind-kids-church]")!;
    expect(reminded.textContent).toBe("Reminded at 10:15");
    expect(reminded.disabled).toBe(true);
    // An unmapped PCO team can't be reminded.
    expect(host.querySelector("[data-testid='remind-pco:77']")).toBeNull();
    expect(host.textContent).toContain("This team isn’t set up for reminders.");
    await unmount();
  });

  it("sends a reminder for the loaded Sunday, then shows the SAST time, channels and skip line", async () => {
    let release: (response: Response) => void = () => {};
    const fetchImpl = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        }),
    );
    const { host, unmount } = await render(<TeamFeedbackView {...fixed} fetchImpl={fetchImpl} />);
    const button = () => host.querySelector<HTMLButtonElement>("[data-testid=remind-host]")!;
    await act(async () => button().click());
    expect(button().textContent).toBe("Sending…");
    expect(button().disabled).toBe(true);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/missio/sunday-feedback/remind");
    expect(JSON.parse(String(init.body))).toEqual({ serviceDate: "2026-11-29", team: "host" });
    await act(async () => {
      release(
        json(200, {
          team: "host",
          remindedAt: "2026-11-30T10:00:00Z",
          nextAllowedAt: "2026-11-30T16:00:00Z",
          channels: ["email"],
          skipped: [
            { channel: "whatsapp", reason: "template_not_suitable" },
            { channel: "notification", reason: "no_hub_account" },
          ],
        }),
      );
    });
    await flush();
    expect(button().textContent).toBe("Reminded at 12:00");
    expect(button().disabled).toBe(true);
    expect(host.textContent).toContain("Sent by email. They don’t have a Hub account. You can remind again at 18:00.");
    expect(host.textContent).not.toMatch(/whatsapp|template/i);
    await unmount();
  });

  it("maps errors to our own copy, never the server's", async () => {
    const fetchImpl = vi.fn(async () => json(404, { error: "no_lead", message: "Lead has phone only" }));
    const { host, unmount } = await render(<TeamFeedbackView {...fixed} fetchImpl={fetchImpl} />);
    await act(async () => host.querySelector<HTMLButtonElement>("[data-testid=remind-host]")!.click());
    await flush();
    const button = host.querySelector<HTMLButtonElement>("[data-testid=remind-host]")!;
    expect(button.getAttribute("data-remind-state")).toBe("error");
    expect(button.disabled).toBe(false);
    expect(host.textContent).toContain("No team lead with email or a Hub account.");
    expect(host.textContent).not.toContain("phone only");
    await unmount();
  });

  it("disables every Remind once, with one notice, when the route isn't deployed", async () => {
    const fetchImpl = vi.fn(async () => new Response("<html>Not found</html>", { status: 404 }));
    const { host, unmount } = await render(<TeamFeedbackView {...fixed} fetchImpl={fetchImpl} />);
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
    const { host, unmount } = await render(<TeamFeedbackView {...fixed} fetchImpl={fetchImpl} />);
    await act(async () => host.querySelector<HTMLButtonElement>("[data-testid=remind-host]")!.click());
    await flush();
    expect(host.querySelector("[data-testid=week-team-host]")?.getAttribute("data-state")).toBe("answered");
    expect(host.querySelector("[data-testid=remind-host]")).toBeNull();
    await unmount();
  });

  it("when live: loads this week with no query, then the 91-day window before it", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.includes("from=")) return json(200, { range: { from: "2026-08-30", to: "2026-11-28" }, sundays: [] });
      return json(200, {
        range: { from: "2026-11-29", to: "2026-11-29" },
        sundays: [{ serviceDate: "2026-11-29", serviceDateLabel: "Sunday 29 November", teams: [{ key: "host", teamKey: "host", displayName: "Host", answered: false, entries: [], pending: [] }] }],
      });
    });
    const { host, unmount } = await render(<TeamFeedbackView fetchImpl={fetchImpl} now={NOW} />);
    await flush();
    await flush();
    const urls = fetchImpl.mock.calls.map((call) => call[0]);
    // One empty 91-day window reads the next one too; two empty windows in a row end the paging.
    expect(urls).toEqual([
      "/api/missio/sundays/feedback-entries",
      "/api/missio/sundays/feedback-entries?from=2026-08-30&to=2026-11-28",
      "/api/missio/sundays/feedback-entries?from=2026-05-31&to=2026-08-29",
    ]);
    expect(host.querySelector("[data-testid=week-team-host]")).toBeTruthy();
    expect(host.querySelector("[data-testid=team-feedback-history-empty]")).toBeTruthy();
    await unmount();
  });

  it("shows 'not available yet' for a switched-off read route (plain 404)", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 404 }));
    const { host, unmount } = await render(<TeamFeedbackView fetchImpl={fetchImpl} now={NOW} />);
    await flush();
    expect(host.querySelector("[data-testid=team-feedback-error]")?.textContent).toContain("This Sunday’s team feedback isn’t available yet.");
    expect(host.querySelector("[data-testid=team-feedback-history]")).toBeNull();
    await unmount();
  });

  it("shows a load error with retry, without server text", async () => {
    const { host, unmount } = await render(
      <TeamFeedbackView initialWeek={{ ok: false, code: "server_error" }} live={false} now={NOW} />,
    );
    const alert = host.querySelector("[data-testid=team-feedback-error]");
    expect(alert?.textContent).toContain("Team feedback didn’t load. Try again in a few minutes.");
    expect(alert?.querySelector("button")?.textContent).toBe("Try again");
    await unmount();
  });

  it("shows the empty week state", async () => {
    const empty: EntriesResult = { ok: true, range: null, sundays: [] };
    const { host, unmount } = await render(<TeamFeedbackView initialWeek={empty} initialHistory={empty} live={false} now={NOW} />);
    expect(host.querySelector("[data-testid=team-feedback-week-empty]")?.textContent).toContain("No teams for this Sunday yet");
    expect(host.querySelector("[data-testid=team-feedback-history-empty]")?.textContent).toContain("No past feedback yet");
    await unmount();
  });

  it("filters Past feedback by team, hides Sundays with no notes, and pages earlier windows", async () => {
    const fetchImpl = vi.fn(async () =>
      json(200, {
        range: { from: "2026-05-25", to: "2026-08-23" },
        sundays: [{ serviceDate: "2026-08-23", serviceDateLabel: "Sunday 23 August", teams: [{ key: "worship", teamKey: "worship", displayName: "Worship", answered: true, entries: [{ overall: 3, details: "August note." }], pending: [] }] }],
      }),
    );
    const { host, unmount } = await render(<TeamFeedbackView {...fixed} fetchImpl={fetchImpl} />);
    const history = () => host.querySelector("[data-testid=team-feedback-history]")!;
    expect(history().textContent).toContain("Coffee ran on time.");
    expect(history().textContent).not.toContain("Sunday 8 November");
    expect(host.querySelector("[data-testid=history-2026-11-22-welcoming]")).toBeNull();
    const worship = host.querySelector<HTMLButtonElement>("[data-testid=history-filter-worship]")!;
    await act(async () => worship.click());
    expect(worship.getAttribute("aria-pressed")).toBe("true");
    expect(history().textContent).not.toContain("Coffee ran on time.");
    expect(history().textContent).toContain("Older note.");
    await act(async () => host.querySelector<HTMLButtonElement>("[data-testid=team-feedback-history-more]")!.click());
    await flush();
    expect((fetchImpl.mock.calls[0] as unknown as [string])[0]).toBe("/api/missio/sundays/feedback-entries?from=2026-05-25&to=2026-08-23");
    expect(history().textContent).toContain("August note.");
    await unmount();
  });

  it("shows a Past feedback error without server text", async () => {
    const { host, unmount } = await render(
      <TeamFeedbackView initialWeek={week} initialHistory={{ ok: false, code: "server_error" }} live={false} now={NOW} />,
    );
    expect(host.querySelector("[data-testid=team-feedback-history-error]")?.textContent).toContain(
      "Past feedback didn’t load. Try again in a few minutes.",
    );
    await unmount();
  });

  it("pages past a single empty 91-day window, and stops after two empty windows in a row", async () => {
    const older = {
      range: { from: "2026-02-23", to: "2026-05-24" },
      sundays: [
        { serviceDate: "2026-04-05", serviceDateLabel: "Sunday 5 April", teams: [team("host", "Host", { answered: true, entries: [entry({ details: "Easter ran long." })] })] },
      ],
    };
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.includes("to=2026-08-23")) return json(200, { range: { from: "2026-05-25", to: "2026-08-23" }, sundays: [] });
      if (url.includes("to=2026-05-24")) return json(200, older);
      return json(200, { range: null, sundays: [] });
    });
    const { host, unmount } = await render(<TeamFeedbackView {...fixed} fetchImpl={fetchImpl} />);
    await act(async () => host.querySelector<HTMLButtonElement>("[data-testid=team-feedback-history-more]")!.click());
    await flush();
    await flush();
    expect(fetchImpl.mock.calls.map((call) => call[0])).toEqual([
      "/api/missio/sundays/feedback-entries?from=2026-05-25&to=2026-08-23",
      "/api/missio/sundays/feedback-entries?from=2026-02-23&to=2026-05-24",
    ]);
    expect(host.querySelector("[data-testid=history-2026-04-05-host]")).toBeTruthy();
    await act(async () => host.querySelector<HTMLButtonElement>("[data-testid=team-feedback-history-more]")!.click());
    await flush();
    await flush();
    expect(fetchImpl).toHaveBeenCalledTimes(4);
    expect(host.querySelector("[data-testid=team-feedback-history-more]")).toBeNull();
    expect(host.textContent).toContain("That’s everything from earlier Sundays.");
    await unmount();
  });

  it("aborts in-flight reads on unmount", async () => {
    const signals: AbortSignal[] = [];
    const fetchImpl = vi.fn((_url: string, init?: RequestInit) => {
      if (init?.signal) signals.push(init.signal);
      return new Promise<Response>(() => {});
    });
    const { unmount } = await render(<TeamFeedbackView fetchImpl={fetchImpl} now={NOW} />);
    await flush();
    expect(signals.length).toBeGreaterThan(0);
    expect(signals.every((signal) => !signal.aborted)).toBe(true);
    await unmount();
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });

  it("aborts a history page when the team filter changes, and offers the same page again", async () => {
    const signals: AbortSignal[] = [];
    const fetchImpl = vi.fn((_url: string, init?: RequestInit) => {
      if (init?.signal) signals.push(init.signal);
      return new Promise<Response>(() => {});
    });
    const { host, unmount } = await render(<TeamFeedbackView {...fixed} fetchImpl={fetchImpl} />);
    await act(async () => host.querySelector<HTMLButtonElement>("[data-testid=team-feedback-history-more]")!.click());
    expect(host.querySelector("[data-testid=team-feedback-history-more]")).toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>("[data-testid=history-filter-host]")!.click());
    expect(signals[0]?.aborted).toBe(true);
    expect(host.querySelector("[data-testid=team-feedback-history-more]")).toBeTruthy();
    await act(async () => host.querySelector<HTMLButtonElement>("[data-testid=team-feedback-history-more]")!.click());
    expect(fetchImpl.mock.calls.map((call) => call[0])).toEqual([
      "/api/missio/sundays/feedback-entries?from=2026-05-25&to=2026-08-23",
      "/api/missio/sundays/feedback-entries?from=2026-05-25&to=2026-08-23",
    ]);
    await unmount();
  });
});
