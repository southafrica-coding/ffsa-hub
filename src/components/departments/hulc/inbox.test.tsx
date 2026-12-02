/** @vitest-environment happy-dom */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  HulcInbox,
  HulcInboxPerson,
  HulcNightSummary,
  HulcOwnerOption,
  HulcReconnectRequest,
  HulcViewer,
} from "@/lib/hulc/contract";
import type { ApiResult } from "./api";
import { CampusInbox, canQuickAssign } from "./campus-inbox";
import { canSeeReconnectRequests } from "./roles";
import { CHOOSER, HOME, INBOX } from "./copy";
import { hulcErrorMessage } from "./errors";
import { FollowUpHome, activeNights, nightHref } from "./follow-up-home";
import { OwnerChooser } from "./owner-chooser";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const anri: HulcOwnerOption = { userId: "u-anri", name: "Anri K.", role: "core_team", activeCount: 2, atCap: false };
const sipho: HulcOwnerOption = { userId: "u-sipho", name: "Sipho D.", role: "core_team", activeCount: 5, atCap: true };
const captainBusy: HulcOwnerOption = { userId: "u-capt", name: "Naledi P.", role: "captain", activeCount: 23, atCap: false };
const captainOdd: HulcOwnerOption = { userId: "u-capt5", name: "Kea S.", role: "captain", activeCount: 5, atCap: true };

function person(id: string, extra: Partial<HulcInboxPerson> = {}): HulcInboxPerson {
  return {
    id,
    campusId: "c-1",
    displayName: "Thabo N.",
    stage: "new",
    sideState: null,
    source: "connect_card",
    summary: "Recommitted · Jesus Night · scanned",
    createdAt: "2026-12-04T18:00:00.000Z",
    waitingHours: 2,
    isMinor: false,
    ownerUserId: null,
    suggested: anri,
    ...extra,
  };
}

const adult = person("p-1");
const minor = person("p-2", { displayName: "Zola B.", isMinor: true, summary: "Jesus Night · scanned", waitingHours: 30 });
const fullSuggested = person("p-3", { displayName: "Lindiwe M.", suggested: sipho });

const reconnect: HulcReconnectRequest = {
  id: "rr-1",
  personId: "p-9",
  displayName: "Thandi K.",
  requestedAt: "2026-12-01T08:30:00.000Z",
};

function inboxData(
  canAssignOthers: boolean,
  people = [adult, minor, fullSuggested],
  reconnectRequests: HulcReconnectRequest[] = []
): HulcInbox {
  return {
    campusId: "c-1",
    campusName: "Campus One",
    people,
    owners: [anri, sipho, captainBusy, captainOdd],
    viewer: { userId: "u-capt", canAssignOthers },
    reconnectRequests,
  };
}

let roots: Root[] = [];
afterEach(() => {
  for (const root of roots) act(() => root.unmount());
  roots = [];
  document.body.innerHTML = "";
});

function render(node: ReactNode) {
  const mount = document.createElement("div");
  document.body.appendChild(mount);
  const root = createRoot(mount);
  roots.push(root);
  act(() => root.render(node));
  return mount;
}

function buttons(host: ParentNode, text: string) {
  return Array.from(host.querySelectorAll("button")).filter((b) => b.textContent?.includes(text));
}

function click(el: Element) {
  act(() => {
    (el as HTMLElement).click();
  });
}

async function settle() {
  for (let i = 0; i < 10; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe("OwnerChooser", () => {
  function chooser(isMinor = false, onPick = vi.fn()) {
    return render(
      <OwnerChooser
        personName="Thabo N."
        options={[anri, sipho, captainBusy, captainOdd]}
        isMinor={isMinor}
        viewerUserId="u-capt"
        onPick={onPick}
        onClose={vi.fn()}
      />
    );
  }

  it("captains are never Full, even with many people or a row saying atCap", () => {
    const host = chooser();
    for (const id of ["u-capt", "u-capt5"]) {
      const option = host.querySelector<HTMLButtonElement>(`[data-owner="${id}"]`)!;
      expect(option.disabled).toBe(false);
      expect(option.textContent).not.toContain(CHOOSER.full);
    }
    expect(host.querySelector(`[data-owner="u-capt"]`)!.textContent).toContain("23 active");
  });

  it("marks core team at the cap Full and disabled; others show n of 5", () => {
    const host = chooser();
    const full = host.querySelector<HTMLButtonElement>('[data-owner="u-sipho"]')!;
    expect(full.disabled).toBe(true);
    expect(full.textContent).toContain(CHOOSER.full);
    expect(host.querySelector('[data-owner="u-anri"]')!.textContent).toContain("2 of 5 active");
  });

  it("picks an owner and marks the viewer's own row", () => {
    const onPick = vi.fn();
    const host = chooser(false, onPick);
    expect(host.querySelector('[data-owner="u-capt"]')!.textContent).toContain("(You)");
    click(host.querySelector('[data-owner="u-anri"]')!);
    expect(onPick).toHaveBeenCalledWith(anri);
  });

  it("an under-18 can only go to a captain", () => {
    const host = chooser(true);
    expect(host.textContent).toContain(CHOOSER.under18Note);
    expect(host.querySelector('[data-owner="u-anri"]')).toBeNull();
    expect(host.querySelector('[data-owner="u-capt"]')).not.toBeNull();
  });
});

describe("CampusInbox", () => {
  function inbox(canAssignOthers: boolean, extra: Partial<Parameters<typeof CampusInbox>[0]> = {}) {
    return <CampusInbox state="ready" inbox={inboxData(canAssignOthers)} onAssign={vi.fn()} {...extra} />;
  }

  it("shows the campus, the waiting count and how many waited over 24 hours", () => {
    const host = render(inbox(true));
    expect(host.textContent).toContain("Follow-up inbox · Campus One");
    expect(host.textContent).toContain("3" + INBOX.waiting);
    expect(host.textContent).toContain("1" + INBOX.over24h);
  });

  it("captains (canAssignOthers) get one-tap Assign for a suggested owner with room, and Choose", () => {
    const onAssign = vi.fn();
    const host = render(inbox(true, { onAssign }));
    const card = host.querySelector('[data-person="p-1"]')!;
    click(buttons(card, INBOX.assign("Anri K."))[0]!);
    expect(onAssign).toHaveBeenCalledWith(adult, anri);
    expect(buttons(card, INBOX.choose)).toHaveLength(1);
  });

  it("a suggested core team owner who is Full isn't offered in one tap", () => {
    expect(canQuickAssign(fullSuggested)).toBe(false);
    const host = render(inbox(true));
    const card = host.querySelector('[data-person="p-3"]')!;
    expect(buttons(card, "Assign")).toHaveLength(0);
    expect(buttons(card, INBOX.choose)).toHaveLength(1);
  });

  it("an under-18 is never quick-assigned to core team", () => {
    expect(canQuickAssign(minor)).toBe(false);
    expect(canQuickAssign({ ...minor, suggested: captainBusy })).toBe(true);
  });

  it("core team (not canAssignOthers) get Take <first name> = assign me, and no Choose", () => {
    const onAssign = vi.fn();
    const host = render(inbox(false, { onAssign }));
    const card = host.querySelector('[data-person="p-1"]')!;
    expect(buttons(card, INBOX.choose)).toHaveLength(0);
    click(buttons(card, INBOX.take("Thabo"))[0]!);
    expect(onAssign).toHaveBeenCalledWith(adult, "me");
  });

  it("core team can't act on an under-18", () => {
    const host = render(inbox(false));
    const card = host.querySelector('[data-person="p-2"]')!;
    expect(card.querySelectorAll("button")).toHaveLength(0);
    expect(card.textContent).toContain(INBOX.under18Note);
  });

  it("disables the row being assigned", () => {
    const host = render(inbox(true, { busyPersonId: "p-1" }));
    for (const b of host.querySelector('[data-person="p-1"]')!.querySelectorAll("button")) expect(b.disabled).toBe(true);
  });

  it("shows who took the person", () => {
    expect(render(inbox(true, { assigned: { personName: "Thabo N.", ownerName: "Anri K." } })).textContent).toContain(
      "Thabo N. is now Anri K.’s."
    );
    expect(render(inbox(false, { assigned: { personName: "Thabo N.", ownerName: null } })).textContent).toContain(
      "Thabo N. is yours now."
    );
  });

  it("owner_at_cap names the owner the caller picked", () => {
    const html = renderToStaticMarkup(inbox(true, { errorCode: "owner_at_cap", errorContext: { ownerName: "Anri K." } }));
    expect(html).toContain("Anri K. already has 5 people. Choose someone else.");
  });

  it("empty and loading states", () => {
    expect(render(<CampusInbox state="ready" inbox={inboxData(true, [])} onAssign={vi.fn()} />).textContent).toContain(
      INBOX.emptyTitle
    );
    const loading = render(<CampusInbox state="loading" inbox={null} onAssign={vi.fn()} />);
    expect(loading.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it("never shows server error text", () => {
    const html = renderToStaticMarkup(
      <CampusInbox state="error" inbox={null} errorCode="permission denied for table hulc_people" onAssign={vi.fn()} />
    );
    expect(html).not.toContain("hulc_people");
    expect(html).toContain(hulcErrorMessage("unknown"));
  });
});

describe("Asked to be contacted again (reconnect requests)", () => {
  const withRequests = (canAssignOthers = true) => inboxData(canAssignOthers, [adult], [reconnect]);

  it("captains / national admins see the section: name, when, a link to the person, and the 'still opted out' line", () => {
    const host = render(<CampusInbox state="ready" inbox={withRequests()} onAssign={vi.fn()} showReconnect />);
    const section = host.querySelector('[data-testid="reconnect-requests"]')!;
    expect(section.querySelector("h3")!.textContent).toBe("Asked to be contacted again");
    expect(section.textContent).toContain(INBOX.reconnectBody);
    expect(section.textContent).toContain("stay opted out until a captain");
    const row = section.querySelector<HTMLAnchorElement>('a[data-reconnect="rr-1"]')!;
    expect(row.getAttribute("href")).toBe("/departments/hulk/follow-up/people/p-9");
    expect(row.textContent).toContain("Thandi K.");
    expect(row.textContent).toContain("Asked Tue 1 Dec, 10:30");
  });

  it("no section (and no empty heading) when the list is empty", () => {
    const host = render(<CampusInbox state="ready" inbox={inboxData(true, [adult], [])} onAssign={vi.fn()} showReconnect />);
    expect(host.querySelector('[data-testid="reconnect-requests"]')).toBeNull();
    expect(host.textContent).not.toContain(INBOX.reconnectTitle);
  });

  it("core team never see it, even if a list arrived", () => {
    const host = render(<CampusInbox state="ready" inbox={withRequests(false)} onAssign={vi.fn()} showReconnect={false} />);
    expect(host.querySelector('[data-testid="reconnect-requests"]')).toBeNull();
    expect(host.textContent).not.toContain("Thandi K.");
  });

  it("canSeeReconnectRequests: captains, national admins and FFSA admins; not core team or hosts", () => {
    const viewer = (role: HulcViewer["grants"][number]["role"] | null, isFfsaAdmin = false): HulcViewer => ({
      canUseHulcFollowUp: true,
      fieldOnly: true,
      isFfsaAdmin,
      grants: role ? [{ role, scopeType: role === "national_admin" ? "national" : "campus", scopeId: "c-1", expiresAt: null }] : [],
    });
    expect(canSeeReconnectRequests(viewer("captain"))).toBe(true);
    expect(canSeeReconnectRequests(viewer("national_admin"))).toBe(true);
    expect(canSeeReconnectRequests(viewer(null, true))).toBe(true);
    expect(canSeeReconnectRequests(viewer("core_team"))).toBe(false);
    expect(canSeeReconnectRequests(viewer("host"))).toBe(false);
  });

  it("FollowUpHome passes showReconnect through; without it nothing shows", async () => {
    const api = homeApi({ getInbox: vi.fn(async () => ({ ok: true, data: withRequests() })) });
    const captain = render(<FollowUpHome showInbox showNights={false} showReconnect api={api} />);
    await settle();
    expect(captain.querySelector('[data-testid="reconnect-requests"]')).not.toBeNull();
    const core = render(<FollowUpHome showInbox showNights={false} api={homeApi({ getInbox: vi.fn(async () => ({ ok: true, data: withRequests(false) })) })} />);
    await settle();
    expect(core.querySelector('[data-testid="reconnect-requests"]')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The follow-up home (container)
// ---------------------------------------------------------------------------

const nightOpen: HulcNightSummary = {
  id: "n-open",
  campusId: "c-1",
  campusName: "Campus One",
  nightTypeName: "Jesus Night",
  title: null,
  location: "Hall 2",
  startsAt: "2026-12-04T17:30:00.000Z",
  status: "open",
};
const nightClosed: HulcNightSummary = { ...nightOpen, id: "n-closed", status: "closed" };
const nightSoon: HulcNightSummary = { ...nightOpen, id: "n-soon", status: "scheduled", startsAt: "2026-12-11T17:30:00.000Z" };
const nightEnded: HulcNightSummary = { ...nightOpen, id: "n-ended", status: "ended", campusId: "c-2", campusName: "Campus Two" };

type HomeApi = NonNullable<Parameters<typeof FollowUpHome>[0]["api"]>;

function homeApi(overrides: Partial<{ [K in keyof HomeApi]: ReturnType<typeof vi.fn> }> = {}): HomeApi {
  return {
    listNights: vi.fn(async () => ({ ok: true, data: [nightOpen, nightClosed, nightSoon, nightEnded] }) as ApiResult<HulcNightSummary[]>),
    getInbox: vi.fn(async () => ({ ok: true, data: inboxData(true) }) as ApiResult<HulcInbox>),
    assign: vi.fn(async () => ({ ok: true, data: { id: "p-1", ownerUserId: "u-anri", stage: "assigned" } }) as never),
    ...overrides,
  } as HomeApi;
}

describe("FollowUpHome", () => {
  it("activeNights: open, then needs closing, then coming up; closed nights left out", () => {
    expect(activeNights([nightSoon, nightClosed, nightEnded, nightOpen]).map((n) => n.id)).toEqual(["n-open", "n-ended", "n-soon"]);
  });

  it("hosts see their nights, linking to the night page, and no inbox", async () => {
    const api = homeApi();
    const host = render(<FollowUpHome showInbox={false} showNights api={api} />);
    await settle();
    expect(api.getInbox).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="campus-inbox"]')).toBeNull();
    const links = Array.from(host.querySelectorAll<HTMLAnchorElement>("a[data-night]"));
    expect(links.map((a) => a.getAttribute("href"))).toEqual([nightHref("n-open"), nightHref("n-ended"), nightHref("n-soon")]);
    expect(links[0]!.getAttribute("href")).toBe("/departments/hulk/follow-up/nights/n-open");
    expect(host.textContent).toContain(HOME.nightEnded);
  });

  it("inbox roles see the inbox and can assign; the person leaves the list", async () => {
    const api = homeApi();
    const host = render(<FollowUpHome showInbox showNights={false} api={api} />);
    await settle();
    expect(api.getInbox).toHaveBeenCalledWith(null);
    click(buttons(host.querySelector('[data-person="p-1"]')!, INBOX.assign("Anri K."))[0]!);
    await settle();
    expect(api.assign).toHaveBeenCalledWith("p-1", { ownerUserId: "u-anri" });
    expect(host.querySelector('[data-person="p-1"]')).toBeNull();
    expect(host.textContent).toContain("Thabo N. is now Anri K.’s.");
  });

  it("owner_at_cap from the server names the picked owner", async () => {
    const api = homeApi({ assign: vi.fn(async () => ({ ok: false, code: "owner_at_cap", retryable: false, status: 409 })) });
    const host = render(<FollowUpHome showInbox showNights={false} api={api} />);
    await settle();
    click(buttons(host.querySelector('[data-person="p-1"]')!, INBOX.assign("Anri K."))[0]!);
    await settle();
    expect(host.textContent).toContain("Anri K. already has 5 people. Choose someone else.");
    expect(host.querySelector('[data-person="p-1"]')).not.toBeNull();
  });

  it("owner_not_eligible on a self-take (Take <name>) uses self wording", async () => {
    const api = homeApi({
      getInbox: vi.fn(async () => ({ ok: true, data: inboxData(false) })),
      assign: vi.fn(async () => ({ ok: false, code: "owner_not_eligible", retryable: false, status: 409 })),
    });
    const host = render(<FollowUpHome showInbox showNights={false} api={api} />);
    await settle();
    click(buttons(host.querySelector('[data-person="p-1"]')!, INBOX.take("Thabo"))[0]!);
    await settle();
    expect(api.assign).toHaveBeenCalledWith("p-1", { ownerUserId: "me" });
    expect(host.textContent).toContain("You can’t take people on this campus.");
    expect(host.textContent).not.toContain("That person can’t follow up");
  });

  it("a viewer covering several campuses picks one, from campuses the nights name", async () => {
    const api = homeApi({
      getInbox: vi.fn(async () => ({ ok: false, code: "invalid_input", retryable: false, status: 400, fieldKeys: ["campusId"] })),
    });
    const host = render(<FollowUpHome showInbox showNights={false} api={api} />);
    await settle();
    const pick = host.querySelector('[data-testid="pick-campus"]')!;
    expect(Array.from(pick.querySelectorAll("a")).map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["Campus One", "/departments/hulk/follow-up?campusId=c-1"],
      ["Campus Two", "/departments/hulk/follow-up?campusId=c-2"],
    ]);
  });

  it("each inbox row links to the person screen", async () => {
    const host = render(<FollowUpHome showInbox showNights={false} api={homeApi()} />);
    await settle();
    const link = host.querySelector<HTMLAnchorElement>('[data-person="p-1"] a')!;
    expect(link.getAttribute("href")).toBe("/departments/hulk/follow-up/people/p-1");
  });

  it("the Team and invites link shows only when asked (captains and above)", async () => {
    const without = render(<FollowUpHome showInbox={false} showNights api={homeApi()} />);
    await settle();
    expect(without.querySelector('[data-testid="team-link"]')).toBeNull();
    const withTeam = render(<FollowUpHome showInbox={false} showNights showTeam api={homeApi()} />);
    await settle();
    expect(withTeam.querySelector('[data-testid="team-link"]')!.getAttribute("href")).toBe("/departments/hulk/follow-up/team");
  });

  it("someone with neither gets a plain line, and nothing is fetched", async () => {
    const api = homeApi();
    const host = render(<FollowUpHome showInbox={false} showNights={false} api={api} />);
    await settle();
    expect(host.textContent).toContain(HOME.nothingTitle);
    expect(api.listNights).not.toHaveBeenCalled();
  });
});
