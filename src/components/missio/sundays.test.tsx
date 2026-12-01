/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { MissioSundays } from "./sundays";
import type { PcoSundayResult, PcoSundayTeam } from "./sundays-types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function team(over: Partial<PcoSundayTeam>): PcoSundayTeam {
  return {
    pcoTeamId: "t",
    name: "Team",
    hubTeamId: null,
    isPublic: false,
    positions: [],
    confirmed: 0,
    pending: 0,
    declined: 0,
    stillNeeded: 0,
    slots: 0,
    publicKey: null,
    ...over,
  };
}

const okResult: PcoSundayResult = {
  status: "ok",
  serviceTypeId: "1846441",
  plan: {
    id: "plan-6",
    title: "Sunday",
    seriesTitle: "BIG CHURCH DECEMBER",
    dates: "December 6, 2026",
    sortDate: "2026-12-06T07:00:00Z",
    serviceTimes: [{ kind: "service", name: null, startsAt: "2026-12-06T07:00:00Z", endsAt: "2026-12-06T09:00:00Z" }],
  },
  fetchedAt: "2026-11-30T15:12:00Z",
  unmatchedHubTeamIds: [],
  teams: [
    team({
      pcoTeamId: "av",
      name: "Audio/Visual",
      hubTeamId: "tech-team",
      isPublic: true,
      publicKey: "tech",
      confirmed: 1,
      pending: 1,
      stillNeeded: 1,
      slots: 3,
      positions: [
        { name: "FOH", confirmed: 1, pending: 0, declined: 0, stillNeeded: 0, slots: 1 },
        { name: "Livestream", confirmed: 0, pending: 0, declined: 0, stillNeeded: 1, slots: 1 },
        { name: "Slides", confirmed: 0, pending: 1, declined: 0, stillNeeded: 0, slots: 1 },
      ],
    }),
    team({
      pcoTeamId: "worship",
      name: "Worship Team",
      isPublic: false,
      confirmed: 8,
      pending: 1,
      stillNeeded: 2,
      slots: 11,
    }),
    team({
      pcoTeamId: "host",
      name: "Host",
      isPublic: false,
      confirmed: 1,
      pending: 0,
      stillNeeded: 0,
      slots: 1,
    }),
    team({
      pcoTeamId: "kids",
      name: "Kids Ministry",
      hubTeamId: "kids-church",
      isPublic: true,
      publicKey: "kids-church",
      confirmed: 2,
      pending: 0,
      stillNeeded: 0,
      slots: 2,
    }),
    team({
      pcoTeamId: "ushers",
      name: "Ushers",
      hubTeamId: "welcoming",
      isPublic: true,
      publicKey: "ushers",
      confirmed: 0,
      pending: 0,
      stillNeeded: 2,
      slots: 2,
    }),
  ],
};

async function render(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(node);
  });
  return { host, root, unmount: async () => { await act(async () => root.unmount()); host.remove(); } };
}

describe("Missio Sundays tab", () => {
  it("keeps the original empty state when the flag is off", async () => {
    const { host, unmount } = await render(<MissioSundays />);
    const page = host.querySelector("[data-testid=missio-sundays]") as HTMLElement;
    expect(page.querySelector("h1")?.textContent).toBe("Sundays aren’t linked yet");
    expect(page.textContent).toContain("Sundays will show the Planning Center run sheet here");
    expect(page.textContent).not.toMatch(/\d/);
    expect(page.querySelector("a, button")).toBeNull();
    await unmount();
  });

  it("still shows the original empty state when the flag is forced off, even if a result is passed", async () => {
    const { host, unmount } = await render(<MissioSundays enabled={false} result={okResult} />);
    expect(host.textContent).toContain("Sundays aren’t linked yet");
    expect(host.textContent).not.toContain("BIG CHURCH DECEMBER");
    await unmount();
  });

  it("renders the plan title and service time from Planning Center, with no invented clock", async () => {
    const { host, unmount } = await render(<MissioSundays enabled result={okResult} canOpenRoster />);
    expect(host.textContent).toContain("BIG CHURCH DECEMBER");
    expect(host.textContent).toContain("09:00");
    expect(host.textContent).toContain("From Planning Center");
    expect(host.textContent).toContain("Kids Ministry");
    expect(host.textContent).toContain("Ushers");
    expect(host.textContent).not.toContain("Coming soon");
    await unmount();
  });

  it("shows every team to a team_leader (the filter seam returns all teams today)", async () => {
    const { host, unmount } = await render(
      <MissioSundays
        enabled
        result={okResult}
        viewer={{ roles: ["team_leader"], ledTeamIds: ["not-used"] }}
        canOpenRoster
      />
    );
    expect(host.textContent).toContain("Kids Ministry");
    expect(host.textContent).toContain("Ushers");
    expect(host.textContent).toContain("Audio/Visual");
    expect(host.querySelector("[data-testid=sundays-team-worship]")).not.toBeNull();
    expect(host.querySelector("a[href='/missio/sundays/team/av']")).not.toBeNull();
    await unmount();
  });

  it("shows counts to a coach or house church leader but does not link to the roster page", async () => {
    for (const role of ["coach", "house_church_leader"] as const) {
      const { host, unmount } = await render(
        <MissioSundays enabled result={okResult} viewer={{ roles: [role] }} canOpenRoster={false} />
      );
      expect(host.textContent).toContain("Kids Ministry");
      expect(host.textContent).toContain("Ushers");
      expect(host.textContent).toContain("Audio/Visual");
      const hrefs = [...host.querySelectorAll("a")].map((anchor) => anchor.getAttribute("href") ?? "");
      expect(hrefs.some((href) => href.includes("/missio/sundays/team/"))).toBe(false);
      expect(host.textContent).not.toContain("View roster");
      expect(host.textContent).not.toContain("ECONNREFUSED");
      expect(host.textContent).not.toContain("forbidden");
      await unmount();
    }
  });

  it("offers join links only on public teams, preselected, and never on Worship, Service Leaders or Host", async () => {
    const { host, unmount } = await render(<MissioSundays enabled result={okResult} canOpenRoster />);
    const hrefs = [...host.querySelectorAll("a")].map((anchor) => anchor.getAttribute("href") ?? "");
    expect(hrefs.some((href) => href.includes("/serve/missio/join?team=tech"))).toBe(true);
    expect(hrefs.some((href) => href.includes("/serve/missio/join?team=ushers"))).toBe(true);
    expect(hrefs.some((href) => href.includes("/serve/missio/join?team=kids-church"))).toBe(true);
    const worship = host.querySelector("[data-testid=sundays-team-worship]") as HTMLElement;
    const hostTeam = host.querySelector("[data-testid=sundays-team-host]") as HTMLElement;
    expect(worship.textContent).toContain("Invite-only");
    expect(worship.querySelector("a[href*='/serve/missio/join']")).toBeNull();
    expect(hostTeam.querySelector("a[href*='/serve/missio/join']")).toBeNull();
    expect(host.querySelector("a[href='/missio/sundays/team/av']")).not.toBeNull();
    await unmount();
  });

  it("shows generic copy for empty and error states, never raw server text", async () => {
    for (const status of ["not_configured", "no_upcoming_plan", "unavailable"] as const) {
      const { host, unmount } = await render(
        <MissioSundays
          enabled
          result={{
            status,
            serviceTypeId: "1846441",
            plan: null,
            teams: [],
            unmatchedHubTeamIds: [],
            fetchedAt: status === "no_upcoming_plan" ? "2026-11-30T15:12:00Z" : null,
          }}
        />
      );
      const text = host.textContent ?? "";
      expect(text).not.toContain("ECONNREFUSED");
      expect(text).not.toContain("Planning Center Services unavailable");
      if (status === "not_configured") expect(text).toContain("Sundays aren’t linked yet");
      if (status === "no_upcoming_plan") expect(text).toContain("No upcoming Sunday plan");
      if (status === "unavailable") {
        expect(text).toContain("We couldn’t load this Sunday’s plan");
        expect(text).toContain("Planning Center didn’t respond. Try again in a few minutes.");
        expect(text).not.toMatch(/last plan/i);
      }
      await unmount();
    }
  });

  const debrief = {
    serviceDate: "2026-11-29",
    serviceDateLabel: "Sunday 29 November",
    teams: [
      {
        key: "tech-team",
        label: "Audio/Visual",
        kind: "tech-team" as const,
        notes: [
          {
            inviteId: "i1",
            position: "Lead",
            state: "submitted" as const,
            rating: 4,
            wentWell: "Tight set.",
            improve: "Start on time.",
            issues: null,
            celebrateFollowup: "Lerato — Played beautifully",
            teamAnswers: { av_quality: 5 },
          },
        ],
      },
    ],
  };

  it("shows the Last Sunday debrief when it is passed, including on the empty state", async () => {
    const on = await render(<MissioSundays enabled result={okResult} debrief={debrief} />);
    expect(on.host.querySelector("[data-testid=sunday-feedback-debrief]")?.textContent).toContain("Tight set.");
    expect(on.host.textContent).toContain("Last Sunday");
    await on.unmount();

    const empty = await render(<MissioSundays enabled={false} debrief={debrief} />);
    expect(empty.host.querySelector("[data-testid=sunday-feedback-debrief]")).toBeTruthy();
    expect(empty.host.textContent).toContain("Sundays aren’t linked yet");
    await empty.unmount();
  });

  it("hides the debrief when it is not passed (team leaders and flag off)", async () => {
    const { host, unmount } = await render(<MissioSundays enabled result={okResult} />);
    expect(host.querySelector("[data-testid=sunday-feedback-debrief]")).toBeNull();
    await unmount();
  });

  it("shows the empty debrief copy when no notes were requested", async () => {
    const { host, unmount } = await render(
      <MissioSundays enabled result={okResult} debrief={{ serviceDate: "2026-11-29", serviceDateLabel: "Sunday 29 November", teams: [] }} />,
    );
    expect(host.textContent).toContain("No notes were requested for last Sunday.");
    await unmount();
  });
});
