/** @vitest-environment happy-dom */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  HulcCampusOption,
  HulcInbox,
  HulcInboxPerson,
  HulcMyPerson,
  HulcNightSummary,
  HulcNightTypeOption,
  HulcOwnerOption,
  HulcReconnectRequest,
  HulcViewer,
} from "@/lib/hulc/contract";
import type { ApiResult } from "./api";
import { CampusInbox, canQuickAssign } from "./campus-inbox";
import { canSeeReconnectRequests } from "./roles";
import { CHOOSER, COMMON, HOME, INBOX } from "./copy";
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
    // S5: the summary tile now uses the 48h threshold; the 30h fixture is not over 48h.
    expect(host.textContent).toContain("0" + INBOX.over48hTile);
    expect(host.textContent).not.toContain(INBOX.over24h);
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
    expect(render(inbox(true, { assigned: { personId: "p-1", personName: "Thabo N.", ownerName: "Anri K." } })).textContent).toContain(
      "Thabo N. is now Anri K.’s."
    );
    expect(render(inbox(false, { assigned: { personId: "p-1", personName: "Thabo N.", ownerName: null } })).textContent).toContain(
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
    const row = section.querySelector('[data-reconnect="rr-1"]')!;
    expect(row.querySelector("a")!.getAttribute("href")).toBe("/departments/hulk/follow-up/people/p-9");
    expect(row.textContent).toContain("Thandi K.");
    expect(row.textContent).toContain("Asked Tue 1 Dec, 10:30");
  });

  it("Confirm needs a reason (checked here, plain copy), then POSTs reconnect-requests/:id/confirm with it", async () => {
    const onConfirm = vi.fn(async () => null);
    const host = render(<CampusInbox state="ready" inbox={withRequests()} onAssign={vi.fn()} showReconnect onConfirmReconnect={onConfirm} />);
    click(buttons(host.querySelector('[data-reconnect="rr-1"]')!, INBOX.reconnectConfirm)[0]!);
    const form = document.querySelector<HTMLFormElement>('[data-testid="confirm-reconnect"]')!;
    act(() => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(form.textContent).toContain(hulcErrorMessage("missing_reason_text"));
    const reason = form.querySelector<HTMLTextAreaElement>("textarea")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(reason, "  She asked on WhatsApp  ");
      reason.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle();
    expect(onConfirm).toHaveBeenCalledWith(reconnect, "She asked on WhatsApp");
    expect(document.querySelector('[data-testid="confirm-reconnect"]')).toBeNull();
  });

  it("without onConfirm (not a captain on this campus) there is no Confirm button", () => {
    const host = render(<CampusInbox state="ready" inbox={withRequests()} onAssign={vi.fn()} showReconnect />);
    expect(buttons(host, INBOX.reconnectConfirm)).toHaveLength(0);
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

  it("FollowUpHome shows it with showReconnect on a can.assign campus; never for core team", async () => {
    const api = homeApi({ getInbox: vi.fn(async () => ({ ok: true, data: withRequests() })) });
    const captain = render(<FollowUpHome showInbox showNights={false} showReconnect api={api} />);
    await settle();
    expect(captain.querySelector('[data-testid="reconnect-requests"]')).not.toBeNull();
    const core = render(
      <FollowUpHome
        showInbox
        showNights={false}
        showReconnect
        api={homeApi({
          listCampuses: vi.fn(async () => ({ ok: true, data: [coreCampus] })),
          getInbox: vi.fn(async () => ({ ok: true, data: withRequests(false) })),
        })}
      />
    );
    await settle();
    expect(core.querySelector('[data-testid="reconnect-requests"]')).toBeNull();
  });

  async function confirmWith(reply: unknown, text = "She asked again") {
    const confirmReconnect = vi.fn(async () => reply);
    const getInbox = vi.fn(async () => ({ ok: true, data: withRequests() }));
    const api = homeApi({ getInbox, confirmReconnect });
    const host = render(<FollowUpHome showInbox showNights={false} showReconnect api={api} />);
    await settle();
    click(buttons(host.querySelector('[data-reconnect="rr-1"]')!, INBOX.reconnectConfirm)[0]!);
    const form = document.querySelector<HTMLFormElement>('[data-testid="confirm-reconnect"]')!;
    const reason = form.querySelector<HTMLTextAreaElement>("textarea")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(reason, text);
      reason.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle();
    return { host, confirmReconnect, getInbox };
  }

  it("confirm: a blank or over-long reason is caught here and never sent; a server 400 invalid_input shows friendly reason copy", async () => {
    const blank = await confirmWith({ ok: true, data: true }, "   ");
    expect(blank.confirmReconnect).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain(hulcErrorMessage("missing_reason_text"));
    document.body.innerHTML = "";
    const long = await confirmWith({ ok: true, data: true }, "y".repeat(501));
    expect(long.confirmReconnect).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain(hulcErrorMessage("reason_too_long"));
    document.body.innerHTML = "";
    const refused = await confirmWith({ ok: false, code: "invalid_input", retryable: false, status: 400, scoped: true });
    expect(refused.confirmReconnect).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-testid="confirm-reconnect"]')!.textContent).toContain(hulcErrorMessage("check_reason"));
    expect(document.body.textContent).not.toContain(hulcErrorMessage("invalid_input"));
  });

  it("confirm 404: the sheet closes and the row says 'Not found, or it’s not in your area.'", async () => {
    await confirmWith({ ok: false, code: "not_found", retryable: false, status: 404, scoped: true });
    expect(document.querySelector('[data-testid="confirm-reconnect"]')).toBeNull();
    expect(document.querySelector('[data-testid="no-longer-available"]')!.textContent).toBe("Not found, or it’s not in your area.");
  });

  it("confirm: the request id and reason are sent, a plain notice shows, and the inbox is read again", async () => {
    const { host, confirmReconnect, getInbox } = await confirmWith({ ok: true, data: true });
    expect(confirmReconnect).toHaveBeenCalledWith("rr-1", { reason: "She asked again" });
    expect(host.textContent).toContain(INBOX.reconnectConfirmed("Thandi K."));
    expect(getInbox).toHaveBeenCalledTimes(2);
  });

  it("confirm errors by code: 409 already_resolved (and a refresh), 400 minor_not_allowed, 404 neutral, 403; never server text", async () => {
    const resolved = await confirmWith({ ok: false, code: "already_resolved", retryable: false, status: 409, scoped: true });
    expect(document.body.textContent).toContain(hulcErrorMessage("already_resolved"));
    expect(resolved.getInbox).toHaveBeenCalledTimes(2);
    for (const [code, status, shown] of [
      ["minor_not_allowed", 400, "minor_not_allowed"],
      // 404: the inline "no longer available" note on the row (and a refresh), not an error page.
      ["not_found", 404, "no_longer_available"],
      ["forbidden", 403, "forbidden"],
      ["invalid_input", 400, "check_reason"],
    ] as const) {
      document.body.innerHTML = "";
      await confirmWith({ ok: false, code, retryable: false, status, scoped: true });
      expect(document.body.textContent, code).toContain(shown === "no_longer_available" ? COMMON.noLongerAvailable : hulcErrorMessage(shown));
      // A scoped 403 is not access lost: the screen stays.
      expect(document.querySelector('[data-testid="access-lost"]'), code).toBeNull();
    }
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

const ALL_CAN = { inbox: true, createNight: true, assign: true, manageTeam: true };
const captainCampus: HulcCampusOption = { id: "c-1", name: "Campus One", regionId: "r-1", city: null, roles: ["captain"], can: ALL_CAN };
const captainCampus2: HulcCampusOption = { ...captainCampus, id: "c-2", name: "Campus Two" };
const coreCampus: HulcCampusOption = {
  ...captainCampus,
  roles: ["core_team"],
  can: { inbox: true, createNight: false, assign: false, manageTeam: false },
};
const hostCampus: HulcCampusOption = {
  ...captainCampus,
  roles: ["host"],
  can: { inbox: false, createNight: true, assign: false, manageTeam: false },
};

const myPerson: HulcMyPerson = {
  id: "p-7",
  campusId: "c-1",
  displayName: "Ayanda Z.",
  stage: "assigned",
  sideState: null,
  source: "connect_card",
  summary: "Gave their life · Jesus Night",
  isMinor: false,
  createdAt: "2026-12-01T10:00:00.000Z",
  ownerAssignedAt: "2026-12-02T10:00:00.000Z",
  nextStep: "Send a first message",
  nextStepAt: null,
};

function homeApi(overrides: Partial<{ [K in keyof HomeApi]: ReturnType<typeof vi.fn> }> = {}): HomeApi {
  return {
    listCampuses: vi.fn(async () => ({ ok: true, data: [captainCampus] }) as ApiResult<HulcCampusOption[]>),
    listNights: vi.fn(async () => ({ ok: true, data: [nightOpen, nightClosed, nightSoon, nightEnded] }) as ApiResult<HulcNightSummary[]>),
    getInbox: vi.fn(async () => ({ ok: true, data: inboxData(true) }) as ApiResult<HulcInbox>),
    assign: vi.fn(async () => ({ ok: true, data: { id: "p-1", ownerUserId: "u-anri", stage: "assigned" } }) as never),
    unassign: vi.fn(async () => ({ ok: true, data: { id: "p-1", ownerUserId: null, stage: "new" } }) as never),
    confirmReconnect: vi.fn(async () => ({ ok: true, data: true }) as never),
    listMyPeople: vi.fn(async () => ({ ok: true, data: [] }) as ApiResult<HulcMyPerson[]>),
    listNightTypes: vi.fn(
      async () =>
        ({
          ok: true,
          data: [
            { id: "t-1", slug: "jesus_night", name: "Jesus Night", countsResponses: true },
            { id: "t-2", slug: "living_room_night", name: "Living Room Night", countsResponses: false },
          ],
        }) as ApiResult<HulcNightTypeOption[]>
    ),
    createNight: vi.fn(async () => ({ ok: true, data: nightSoon }) as never),
    ...overrides,
  } as HomeApi;
}

describe("FollowUpHome", () => {
  it("activeNights: open, then needs closing, then coming up; closed nights left out", () => {
    expect(activeNights([nightSoon, nightClosed, nightEnded, nightOpen]).map((n) => n.id)).toEqual(["n-open", "n-ended", "n-soon"]);
  });

  it("hosts see their nights, linking to the night page, and no inbox", async () => {
    const api = homeApi({ listCampuses: vi.fn(async () => ({ ok: true, data: [hostCampus] })) });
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
    expect(api.getInbox).toHaveBeenCalledWith("c-1");
    click(buttons(host.querySelector('[data-person="p-1"]')!, INBOX.assign("Anri K."))[0]!);
    await settle();
    expect(api.assign).toHaveBeenCalledWith("p-1", { ownerUserId: "u-anri" });
    expect(host.querySelector('[data-person="p-1"]')).toBeNull();
    expect(host.textContent).toContain("Thabo N. is now Anri K.’s.");
  });

  it("Undo on the assigned banner: POST people/:id/unassign, a plain line, and the inbox is read again", async () => {
    const api = homeApi();
    const host = render(<FollowUpHome showInbox showNights={false} api={api} />);
    await settle();
    click(buttons(host.querySelector('[data-person="p-1"]')!, INBOX.assign("Anri K."))[0]!);
    await settle();
    click(host.querySelector('[data-testid="undo-assign"]')!);
    await settle();
    expect(api.unassign).toHaveBeenCalledWith("p-1");
    expect(host.querySelector('[data-testid="assigned"]')!.textContent).toBe(INBOX.undone("Thabo N."));
    expect(host.querySelector('[data-testid="undo-assign"]')).toBeNull();
    expect(api.getInbox).toHaveBeenCalledTimes(2);
  });

  it("a failed Undo shows plain copy by code (never server text) and keeps the banner's Undo", async () => {
    const api = homeApi({ unassign: vi.fn(async () => ({ ok: false, code: "forbidden", retryable: false, status: 403, scoped: true })) });
    const host = render(<FollowUpHome showInbox showNights={false} api={api} />);
    await settle();
    click(buttons(host.querySelector('[data-person="p-1"]')!, INBOX.assign("Anri K."))[0]!);
    await settle();
    click(host.querySelector('[data-testid="undo-assign"]')!);
    await settle();
    expect(host.textContent).toContain(hulcErrorMessage("forbidden"));
    expect(host.querySelector('[data-testid="access-lost"]')).toBeNull();
    expect(host.querySelector('[data-testid="undo-assign"]')).not.toBeNull();
  });

  it("assign buttons need can.assign: a campus without it gets Take, whatever the inbox says", async () => {
    const api = homeApi({ listCampuses: vi.fn(async () => ({ ok: true, data: [coreCampus] })) });
    const host = render(<FollowUpHome showInbox showNights={false} api={api} />);
    await settle();
    const row = host.querySelector('[data-person="p-1"]')!;
    expect(buttons(row, INBOX.assign("Anri K."))).toHaveLength(0);
    expect(buttons(row, INBOX.take("Thabo"))).toHaveLength(1);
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
      listCampuses: vi.fn(async () => ({ ok: true, data: [coreCampus] })),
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

  it("a viewer with several inbox campuses picks one from GET campuses (no nights needed), starting on ?campusId=", async () => {
    const api = homeApi({
      listCampuses: vi.fn(async () => ({ ok: true, data: [captainCampus, captainCampus2, hostCampus] })),
      listNights: vi.fn(async () => ({ ok: true, data: [] })),
    });
    const host = render(<FollowUpHome showInbox showNights campusId="c-2" api={api} />);
    await settle();
    const select = host.querySelector<HTMLSelectElement>('[data-testid="inbox-campus"] select')!;
    // Only can.inbox campuses (hostCampus shares c-1's id but is the same campus; names come from GET campuses).
    expect(Array.from(select.options).map((o) => [o.value, o.textContent])).toEqual([
      ["c-1", "Campus One"],
      ["c-2", "Campus Two"],
    ]);
    expect(select.value).toBe("c-2");
    expect(api.getInbox).toHaveBeenLastCalledWith("c-2");
    act(() => {
      select.value = "c-1";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await settle();
    expect(api.getInbox).toHaveBeenLastCalledWith("c-1");
  });

  it("no can.inbox campus: no inbox, even with showInbox", async () => {
    const api = homeApi({ listCampuses: vi.fn(async () => ({ ok: true, data: [hostCampus] })) });
    const host = render(<FollowUpHome showInbox showNights={false} api={api} />);
    await settle();
    expect(api.getInbox).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="campus-inbox"]')).toBeNull();
  });

  it("each inbox row links to the person screen", async () => {
    const host = render(<FollowUpHome showInbox showNights={false} api={homeApi()} />);
    await settle();
    const link = host.querySelector<HTMLAnchorElement>('[data-person="p-1"] a')!;
    expect(link.getAttribute("href")).toBe("/departments/hulk/follow-up/people/p-1");
  });

  it("the Team and invites link needs showTeam AND a campus with can.manageTeam", async () => {
    const without = render(<FollowUpHome showInbox={false} showNights api={homeApi()} />);
    await settle();
    expect(without.querySelector('[data-testid="team-link"]')).toBeNull();
    const withTeam = render(<FollowUpHome showInbox={false} showNights showTeam api={homeApi()} />);
    await settle();
    expect(withTeam.querySelector('[data-testid="team-link"]')!.getAttribute("href")).toBe("/departments/hulk/follow-up/team");
    const noManage = render(
      <FollowUpHome showInbox={false} showNights showTeam api={homeApi({ listCampuses: vi.fn(async () => ({ ok: true, data: [coreCampus] })) })} />
    );
    await settle();
    expect(noManage.querySelector('[data-testid="team-link"]')).toBeNull();
  });

  it("someone with no campus and no nights gets a plain line; nights and the inbox are not fetched", async () => {
    const api = homeApi({ listCampuses: vi.fn(async () => ({ ok: true, data: [] })) });
    const host = render(<FollowUpHome showInbox={false} showNights={false} api={api} />);
    await settle();
    expect(host.textContent).toContain(HOME.nothingTitle);
    expect(api.listNights).not.toHaveBeenCalled();
    expect(api.getInbox).not.toHaveBeenCalled();
    expect(api.listMyPeople).not.toHaveBeenCalled();
  });

  it("your people (GET my-people): rows link to the person; core team see n/5, captains have no cap", async () => {
    const core = homeApi({
      listCampuses: vi.fn(async () => ({ ok: true, data: [coreCampus] })),
      listMyPeople: vi.fn(async () => ({ ok: true, data: [myPerson] })),
    });
    const host = render(<FollowUpHome showInbox showNights={false} api={core} />);
    await settle();
    const section = host.querySelector('[data-testid="my-people"]')!;
    expect(section.querySelector<HTMLAnchorElement>('a[data-person="p-7"]')!.getAttribute("href")).toBe("/departments/hulk/follow-up/people/p-7");
    expect(section.textContent).toContain("Ayanda Z.");
    expect(section.textContent).toContain("Send a first message");
    expect(section.textContent).toContain("1/5");
    expect(section.querySelector('[data-testid="capacity"]')).not.toBeNull();
    const captain = homeApi({ listMyPeople: vi.fn(async () => ({ ok: true, data: [myPerson] })) });
    const capHost = render(<FollowUpHome showInbox showNights={false} api={captain} />);
    await settle();
    const capSection = capHost.querySelector('[data-testid="my-people"]')!;
    expect(capSection.textContent).not.toContain("/5");
    expect(capSection.querySelector('[data-testid="capacity"]')).toBeNull();
  });

  it("your people: empty and error states, never server text; hosts don't get the section", async () => {
    const empty = render(<FollowUpHome showInbox showNights={false} api={homeApi({ listCampuses: vi.fn(async () => ({ ok: true, data: [coreCampus] })) })} />);
    await settle();
    expect(empty.querySelector('[data-testid="my-people"]')!.textContent).toContain("Nothing waiting for you.");
    const failed = render(
      <FollowUpHome
        showInbox
        showNights={false}
        api={homeApi({ listMyPeople: vi.fn(async () => ({ ok: false, code: "server_error", retryable: true, status: 500 })) })}
      />
    );
    await settle();
    expect(failed.querySelector('[data-testid="my-people"]')!.textContent).toContain(hulcErrorMessage("server_error"));
    const host = homeApi({ listCampuses: vi.fn(async () => ({ ok: true, data: [hostCampus] })) });
    const hostView = render(<FollowUpHome showInbox={false} showNights api={host} />);
    await settle();
    expect(hostView.querySelector('[data-testid="my-people"]')).toBeNull();
    expect(host.listMyPeople).not.toHaveBeenCalled();
  });

  it("set up a night: only for can.createNight; the type's countsResponses picks the hint; POST nights sends contract fields only", async () => {
    const api = homeApi({ listCampuses: vi.fn(async () => ({ ok: true, data: [hostCampus] })) });
    const host = render(<FollowUpHome showInbox={false} showNights api={api} />);
    await settle();
    click(host.querySelector('[data-testid="new-night-button"]')!);
    await settle();
    const form = host.querySelector<HTMLFormElement>('[data-testid="create-night"]')!;
    const selects = form.querySelectorAll("select");
    // One campus: chosen already. Pick a type.
    expect((selects[0] as HTMLSelectElement).value).toBe("c-1");
    act(() => {
      (selects[1] as HTMLSelectElement).value = "t-2";
      selects[1]!.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(form.querySelector('[data-testid="night-type-hint"]')!.textContent).toBe(HOME.newNightNoCounts);
    act(() => {
      (selects[1] as HTMLSelectElement).value = "t-1";
      selects[1]!.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(form.querySelector('[data-testid="night-type-hint"]')!.textContent).toBe(HOME.newNightCounts);
    act(() => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle();
    expect(api.createNight).toHaveBeenCalledWith({ campusId: "c-1", nightTypeId: "t-1" });
    expect(host.textContent).toContain(HOME.newNightCreated);
    // The nights list is read again.
    expect(api.listNights).toHaveBeenCalledTimes(2);
  });

  it("set up a night: no type chosen is a plain field error, nothing sent; a core-team-only viewer has no button", async () => {
    const api = homeApi({ listCampuses: vi.fn(async () => ({ ok: true, data: [hostCampus] })) });
    const host = render(<FollowUpHome showInbox={false} showNights api={api} />);
    await settle();
    click(host.querySelector('[data-testid="new-night-button"]')!);
    await settle();
    const form = host.querySelector<HTMLFormElement>('[data-testid="create-night"]')!;
    act(() => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle();
    expect(api.createNight).not.toHaveBeenCalled();
    expect(form.textContent).toContain(hulcErrorMessage("missing_night_type"));
    const core = render(<FollowUpHome showInbox showNights={false} api={homeApi({ listCampuses: vi.fn(async () => ({ ok: true, data: [coreCampus] })) })} />);
    await settle();
    expect(core.querySelector('[data-testid="new-night-button"]')).toBeNull();
  });

  it("set up a night: a host's 429 is the 3-nights-today copy, with no retry control", async () => {
    const api = homeApi({
      listCampuses: vi.fn(async () => ({ ok: true, data: [hostCampus] })),
      createNight: vi.fn(async () => ({ ok: false, code: "rate_limited", retryable: true, status: 429 })),
    });
    const host = render(<FollowUpHome showInbox={false} showNights api={api} />);
    await settle();
    click(host.querySelector('[data-testid="new-night-button"]')!);
    await settle();
    const form = host.querySelector<HTMLFormElement>('[data-testid="create-night"]')!;
    act(() => {
      const type = form.querySelectorAll("select")[1] as HTMLSelectElement;
      type.value = "t-1";
      type.dispatchEvent(new Event("change", { bubbles: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle();
    expect(api.createNight).toHaveBeenCalledTimes(1);
    expect(form.textContent).toContain(hulcErrorMessage("night_create_rate_limited"));
    expect(form.textContent).not.toContain(hulcErrorMessage("rate_limited"));
    expect(form.querySelector("button[data-testid='retry'], button.retry")).toBeNull();
    expect([...form.querySelectorAll("button")].map((b) => b.textContent).join(" ")).not.toMatch(/try again|retry/i);
  });
});
