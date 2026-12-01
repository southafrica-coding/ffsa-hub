/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { MissioSundayTeam } from "./sundays-team";
import type { PcoRosterMember, PcoSundayRoster } from "./sundays-types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function member(over: Partial<PcoRosterMember> & { name: string; pcoPersonId: string }): PcoRosterMember {
  return {
    positions: over.selectedPlan?.positions ?? ["Team"],
    selectedPlan: { status: "confirmed", positions: ["Team"], declineReason: null },
    email: null,
    phone: null,
    phoneE164: null,
    lastServedAt: null,
    blockouts: [],
    upcoming: [],
    ...over,
  };
}

const roster: PcoSundayRoster = {
  status: "ok",
  team: { pcoTeamId: "av", name: "Audio/Visual", hubTeamId: "tech-team", isPublic: true, publicKey: "tech" },
  plan: {
    id: "plan-6",
    title: "Sunday",
    seriesTitle: "BIG CHURCH DECEMBER",
    dates: "December 6, 2026",
    sortDate: "2026-12-06T07:00:00Z",
    serviceTimes: [{ kind: "service", name: null, startsAt: "2026-12-06T07:00:00Z", endsAt: null }],
  },
  plans: [
    {
      id: "plan-6",
      title: null,
      seriesTitle: "BIG CHURCH DECEMBER",
      dates: "December 6, 2026",
      sortDate: "2026-12-06T07:00:00Z",
      serviceTimes: [],
    },
    {
      id: "plan-13",
      title: null,
      seriesTitle: null,
      dates: "December 13, 2026",
      sortDate: "2026-12-13T07:00:00Z",
      serviceTimes: [],
    },
  ],
  partial: true,
  fetchedAt: "2026-11-30T15:12:00Z",
  members: [
    member({
      pcoPersonId: "p1",
      name: "Jordan Hale",
      selectedPlan: { status: "confirmed", positions: ["FOH"], declineReason: null },
      phone: "082 000 0101",
      phoneE164: "+27820000101",
      email: "jordan.hale@example.com",
      lastServedAt: "2026-11-22T08:00:00Z",
      blockouts: [],
    }),
    member({
      pcoPersonId: "p2",
      name: "Riley Moss",
      selectedPlan: { status: "pending", positions: ["Slides"], declineReason: null },
      blockouts: null,
      lastServedAt: null,
    }),
    member({
      pcoPersonId: "p3",
      name: "Casey Wren",
      selectedPlan: { status: "declined", positions: ["Livestream"], declineReason: "Away that weekend" },
      blockouts: [{ startsAt: "2026-12-06T00:00:00Z", endsAt: "2026-12-06T00:00:00Z", reason: "Family", repeats: false }],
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
  return { host, unmount: async () => { await act(async () => root.unmount()); host.remove(); } };
}

describe("Missio Sunday team roster", () => {
  it("keeps the empty state when the flag is off and does not show names", async () => {
    const { host, unmount } = await render(<MissioSundayTeam enabled={false} roster={roster} />);
    expect(host.textContent).toContain("Sundays aren’t linked yet");
    expect(host.textContent).not.toContain("Jordan Hale");
    expect(host.textContent).not.toContain("082");
    await unmount();
  });

  it("hides the roster when access is denied", async () => {
    const { host, unmount } = await render(<MissioSundayTeam enabled accessDenied roster={roster} />);
    expect(host.textContent).toContain("You don’t have access");
    expect(host.textContent).not.toContain("Jordan Hale");
    expect(host.textContent).not.toContain("jordan.hale@example.com");
    await unmount();
  });

  it("renders name, position, status, contact actions, last served, blockouts and the dates strip", async () => {
    const { host, unmount } = await render(<MissioSundayTeam enabled roster={roster} canViewContacts notify={null} />);
    expect(host.textContent).toContain("Jordan Hale");
    expect(host.textContent).toContain("FOH");
    expect(host.textContent).toContain("Confirmed");
    expect(host.querySelector("#sundays-roster-title")?.textContent).toBe("Roster");
    expect(host.querySelector("a[href='tel:+27820000101']")).not.toBeNull();
    expect(host.querySelector("a[href='https://wa.me/27820000101']")).not.toBeNull();
    expect(host.querySelector("a[href='mailto:jordan.hale@example.com']")).not.toBeNull();
    expect(host.textContent).toContain("Last served");
    expect(host.textContent).toContain("Some blockouts or last-served dates couldn’t load from Planning Center. Everything else is current.");
    expect(host.textContent).toContain("Blockouts unavailable");
    expect(host.textContent).toContain("Away that weekend");
    expect(host.querySelector("a[href='/missio/sundays/team/av?plan=plan-13']")).not.toBeNull();
    expect(host.querySelector("a[href='/serve/missio/join?team=tech']")).not.toBeNull();
    // lastServedAt null is hidden, not shown as a dash on Riley
    const riley = host.querySelector("[data-testid=roster-member-p2]") as HTMLElement;
    expect(riley.textContent).not.toContain("Last served");
    await unmount();
  });

  it("hides contact details and tap actions when the contact gate is off", async () => {
    const { host, unmount } = await render(<MissioSundayTeam enabled roster={roster} canViewContacts={false} notify={null} />);
    expect(host.textContent).toContain("Jordan Hale");
    expect(host.querySelector("a[href^='tel:']")).toBeNull();
    expect(host.querySelector("a[href*='wa.me']")).toBeNull();
    expect(host.querySelector("a[href^='mailto:']")).toBeNull();
    expect(host.textContent).not.toContain("+27820000101");
    expect(host.textContent).not.toContain("082 000 0101");
    expect(host.textContent).not.toContain("jordan.hale@example.com");
    await unmount();
  });

  it("shows an unparseable phone as plain text with no href", async () => {
    const unsafe = {
      ...roster,
      members: [
        member({
          pcoPersonId: "p-unsafe",
          name: "Alex Pine",
          phone: "javascript:alert(1)",
          phoneE164: null,
          email: "alex@example.com?cc=other@example.com",
        }),
      ],
    };
    const { host, unmount } = await render(<MissioSundayTeam enabled roster={unsafe} canViewContacts notify={null} />);
    const card = host.querySelector("[data-testid=roster-member-p-unsafe]") as HTMLElement;
    expect(card.textContent).toContain("javascript:alert(1)");
    expect(card.querySelector("a[href^='tel:']")).toBeNull();
    expect(card.querySelector("a[href*='javascript']")).toBeNull();
    expect(card.querySelector("a[href^='mailto:']")).toBeNull();
    expect(card.textContent).not.toContain("alex@example.com?cc=");
    await unmount();
  });

  it("never builds links from the display phone when phoneE164 is null", async () => {
    const displayOnly = {
      ...roster,
      members: [
        member({
          pcoPersonId: "p-display",
          name: "Alex Pine",
          phone: "+27820000999",
          phoneE164: null,
        }),
      ],
    };
    const { host, unmount } = await render(<MissioSundayTeam enabled roster={displayOnly} canViewContacts notify={null} />);
    const card = host.querySelector("[data-testid=roster-member-p-display]") as HTMLElement;
    expect(card.textContent).toContain("+27820000999");
    expect(card.querySelector("a[href^='tel:']")).toBeNull();
    expect(card.querySelector("a[href*='wa.me']")).toBeNull();
    await unmount();
  });

  it("does not offer a join CTA on an invite-only team", async () => {
    const { host, unmount } = await render(
      <MissioSundayTeam
        enabled
        notify={null}
        roster={{ ...roster, team: { pcoTeamId: "host", name: "Host", hubTeamId: null, isPublic: false, publicKey: null }, members: [] }}
      />
    );
    expect(host.querySelector("a[href*='/serve/missio/join']")).toBeNull();
    expect(host.textContent).toContain("No public join link");
    expect(host.textContent).toContain("No one is on this team for this Sunday.");
    await unmount();
  });

  it("uses generic copy for roster error states", async () => {
    const { host, unmount } = await render(
      <MissioSundayTeam
        enabled
        roster={{ status: "unavailable", team: null, plan: null, plans: [], members: [], partial: false, fetchedAt: "2026-11-30T15:12:00Z" }}
      />
    );
    expect(host.textContent).toContain("We couldn’t load this Sunday’s plan");
    expect(host.textContent).toContain("Planning Center didn’t respond. Try again in a few minutes.");
    expect(host.textContent).not.toMatch(/last plan/i);
    expect(host.textContent).not.toContain("Planning Center Services unavailable");
    await unmount();
  });
});
