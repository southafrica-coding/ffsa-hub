/** @vitest-environment happy-dom */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  HulcAddGuestResult,
  HulcCampusOption,
  HulcCloseResult,
  HulcConnectLink,
  HulcGapLine,
  HulcHeldCapture,
  HulcMyPerson,
  HulcNightDetail,
  HulcPersonDetail,
} from "@/lib/hulc/contract";
import type { ApiResult } from "./api";
import { AddGuest } from "./add-guest";
import { CloseNight, mergeGapLines, unresolvedGaps, type CloseNightProps } from "./close-night";
import {
  CLOSE,
  COMMON,
  CORE,
  COUNTER_LABEL,
  GUEST,
  HOST,
  PERSON,
  PLACEHOLDER,
  TONIGHT_LABEL_THEY,
  WHATSAPP_FIRST_MESSAGE,
} from "./copy";
import { CoreHome, dueKind, isActive } from "./core-home";
import { hulcErrorMessage } from "./errors";
import { HostCounter } from "./host-counter";
import { HostNightFlow, isNumberRefusal, overlayCounts } from "./host-night-flow";
import { createMemoryOutboxStore, createOutbox, sendWithApi } from "./outbox";
import { PersonFlow } from "./person-flow";
import { PersonScreen, canUnassign, timelineText } from "./person-screen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

function button(host: ParentNode, text: string): HTMLButtonElement {
  const found = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.includes(text));
  if (!found) throw new Error(`no button ${text}`);
  return found;
}

function click(el: Element) {
  act(() => {
    (el as HTMLElement).click();
  });
}

function setValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  act(() => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function settle() {
  for (let i = 0; i < 12; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

// ---------------------------------------------------------------------------
// Night data
// ---------------------------------------------------------------------------

const NIGHT_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_NIGHT_ID = "33333333-3333-4333-8333-333333333333";
const USER_ID = "user-host-0001";

/** Deterministic batch keys that fit Backend's key shape. */
function batchKeys() {
  let n = 0;
  return () => `batch-key-${String(++n).padStart(8, "0")}`;
}

const gaps: HulcGapLine[] = [
  { kind: "gave_life", counted: 3, added: 3, explained: 0, missing: 0 },
  { kind: "recommitted", counted: 2, added: 0, explained: 0, missing: 2 },
  { kind: "healed", counted: 6, added: 5, explained: 1, missing: 0 },
  { kind: "need_prayer", counted: 9, added: 8, explained: 0, missing: 1 },
];

const night: HulcNightDetail = {
  id: NIGHT_ID,
  campusId: "c-1",
  campusName: "Example Campus",
  nightTypeName: "Jesus Night",
  title: null,
  location: null,
  startsAt: "2026-12-04T17:30:00.000Z",
  status: "open",
  counts: { in_room: 42, gave_life: 3, recommitted: 2, healed: 6, need_prayer: 9 },
  added: { total: 16, connectCard: 14, hostAdded: 2, afterTheNight: 0 },
  gaps,
  canClose: false,
};

const resolvedNight: HulcNightDetail = {
  ...night,
  gaps: gaps.map((g) => ({ ...g, missing: 0, explained: g.counted - (g.added ?? 0) })),
  canClose: true,
};

const hostCampusOption: HulcCampusOption = {
  id: "c-1",
  name: "Example Campus",
  regionId: "r-1",
  city: null,
  roles: ["host"],
  can: { inbox: false, createNight: true, assign: false, manageTeam: false },
};
const captainCampusOption: HulcCampusOption = {
  ...hostCampusOption,
  roles: ["captain"],
  can: { inbox: true, createNight: true, assign: true, manageTeam: true },
};

/** A made-up token in the real shape: never a real one. */
const LINK_TOKEN = "LinkTokenMadeUp_0123456789abcdef";
const LINK: HulcConnectLink = {
  nightId: NIGHT_ID,
  campusId: "c-1",
  token: LINK_TOKEN,
  path: `/connect/hulc/${LINK_TOKEN}`,
  url: `https://hub.example.test/connect/hulc/${LINK_TOKEN}`,
  createdAt: "2026-12-04T16:00:00.000Z",
};

describe("HostCounter", () => {
  function counter(extra: Partial<Parameters<typeof HostCounter>[0]> = {}) {
    return render(
      <HostCounter
        night={night}
        counts={night.counts}
        pendingCount={0}
        online
        onTap={vi.fn()}
        onAddGuest={vi.fn()}
        onFinish={vi.fn()}
        {...extra}
      />
    );
  }

  it("names the night in SAST and shows All saved when nothing is waiting", () => {
    const host = counter();
    expect(host.textContent).toContain("Host · Jesus Night · Fri 4 Dec");
    expect(host.textContent).toContain(HOST.allSaved);
  });

  it("shows the waiting count, and the offline banner only when offline with changes waiting", () => {
    expect(counter({ pendingCount: 2 }).textContent).toContain(HOST.waiting(2));
    expect(counter({ pendingCount: 2 }).querySelector('[data-testid="offline-banner"]')).toBeNull();
    expect(counter({ pendingCount: 2, online: false }).querySelector('[data-testid="offline-banner"]')).not.toBeNull();
  });

  it("shows exactly the contract's five counters, in order", () => {
    const host = counter();
    expect(Array.from(host.querySelectorAll("[data-counter]")).map((c) => c.getAttribute("data-counter"))).toEqual([
      "in_room",
      "gave_life",
      "recommitted",
      "healed",
      "need_prayer",
    ]);
  });

  it("a tap reports +1 or -1 for its counter", () => {
    const onTap = vi.fn();
    const host = counter({ onTap });
    click(host.querySelector('[aria-label="One more In the room"]')!);
    click(host.querySelector('[aria-label="One less Healed"]')!);
    expect(onTap.mock.calls).toEqual([
      ["in_room", 1],
      ["healed", -1],
    ]);
  });

  it("lists tonight's added people by typed first name and how they came in, keyed by captureId, with no links or stage chips", () => {
    const host = counter({
      guests: [
        { captureId: "cap-1", firstName: "Sipho", source: "host_added", capturedAt: "2026-12-04T18:05:00.000Z" },
        { captureId: "cap-2", firstName: "Lerato", source: "connect_card", capturedAt: "2026-12-04T18:20:00.000Z" },
      ],
    });
    const list = host.querySelector('[data-testid="guests"]')!;
    const rows = Array.from(list.querySelectorAll("[data-guest]"));
    expect(rows.map((g) => g.getAttribute("data-guest"))).toEqual(["cap-1", "cap-2"]);
    expect(rows.map((g) => g.textContent)).toEqual([expect.stringContaining("Sipho"), expect.stringContaining("Lerato")]);
    expect(list.querySelector("a")).toBeNull();
    expect(list.querySelector('[data-testid="guest-stage"]')).toBeNull();
    expect(list.textContent).toContain("Added by a host · 20:05");
    expect(list.textContent).toContain(HOST.guestsNote);
  });

  it("renders firstName as the API returns it for every source, including a real name on a connect_card row; never forces 'Card guest'", () => {
    const host = counter({
      guests: [
        { captureId: "cap-1", firstName: "Card guest", source: "connect_card", capturedAt: "2026-12-04T18:10:00.000Z" },
        { captureId: "cap-2", firstName: "Thandi", source: "connect_card", capturedAt: "2026-12-04T18:10:00.000Z" },
        { captureId: "cap-3", firstName: "Thandi", source: "host_added", capturedAt: "2026-12-04T18:10:00.000Z" },
      ],
    });
    const rows = Array.from(host.querySelectorAll('[data-testid="guests"] [data-guest]'));
    expect(rows).toHaveLength(3);
    const names = rows.map((row) => row.querySelector('[class*="rowName"]')?.textContent);
    // cap-2 is a card row with a real name (what a campus captain may see); not rewritten to "Card guest".
    expect(names).toEqual(["Card guest", "Thandi", "Thandi"]);
    expect(host.textContent).not.toMatch(/A self-submitted card is named Card guest/);
    for (const row of rows) expect(row.querySelector("a")).toBeNull();
  });

  it("an empty guest list says so; a failed one shows the error by code", () => {
    expect(counter({ guests: [] }).querySelector('[data-testid="guests"]')!.textContent).toContain(HOST.guestsEmpty);
    const failed = counter({ guests: null, guestsErrorCode: "forbidden" });
    expect(failed.querySelector('[data-testid="guests"]')!.textContent).toContain(hulcErrorMessage("forbidden"));
  });

  it("disables − at zero", () => {
    const host = counter({ counts: { ...night.counts, recommitted: 0 } });
    expect(host.querySelector<HTMLButtonElement>(`[aria-label="One less ${COUNTER_LABEL.recommitted}"]`)!.disabled).toBe(true);
  });

  it("shows the QR slot on an open night only, and the held answers slot when given", () => {
    const open = counter({ qr: <button data-testid="qr-slot">qr</button>, held: <section data-testid="held-slot" /> });
    expect(open.querySelector('[data-testid="qr-slot"]')).not.toBeNull();
    expect(open.querySelector('[data-testid="held-slot"]')).not.toBeNull();
    const closed = counter({ night: { ...night, status: "closed" }, qr: <button data-testid="qr-slot">qr</button> });
    expect(closed.querySelector('[data-testid="qr-slot"]')).toBeNull();
  });

  it("a closed night: counters locked, no Finish, the added numbers shown", () => {
    const host = counter({ night: { ...night, status: "closed" } });
    expect(host.querySelector('[data-testid="closed-banner"]')).not.toBeNull();
    for (const b of host.querySelectorAll<HTMLButtonElement>("[data-counter] button")) expect(b.disabled).toBe(true);
    expect(host.textContent).not.toContain(HOST.finish);
    expect(host.textContent).toContain("14" + HOST.addedCard);
  });

  it("says when changes failed for good", () => {
    expect(counter({ failedCount: 1 }).querySelector('[data-testid="failed-banner"]')).not.toBeNull();
  });
});

describe("AddGuest", () => {
  const KEY = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  function guest(extra: Partial<Parameters<typeof AddGuest>[0]> = {}) {
    return render(
      <AddGuest state="editing" idempotencyKey={KEY} onSave={vi.fn()} onAddAnother={vi.fn()} onBack={vi.fn()} {...extra} />
    );
  }

  it("adults only: no age question and no under-18 form", () => {
    const host = guest();
    expect(host.querySelectorAll('input[type="radio"]')).toHaveLength(0);
    expect(host.textContent).toContain(GUEST.lede);
  });

  it("no-contact disables the number field and shows the banner", () => {
    const host = guest();
    click(host.querySelector<HTMLInputElement>('input[type="checkbox"]')!);
    expect(host.querySelector('[data-testid="no-contact-banner"]')).not.toBeNull();
    expect(host.querySelector<HTMLInputElement>('input[type="tel"]')!.disabled).toBe(true);
  });

  function submitForm(host: HTMLElement) {
    act(() => {
      host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
  }

  it("saves HulcAddGuestBody with its idempotency key and consentConfirmed: true", () => {
    const onSave = vi.fn();
    const host = guest({ onSave });
    const inputs = host.querySelectorAll<HTMLInputElement>('input[type="text"]');
    setValue(inputs[0]!, "Sipho");
    setValue(host.querySelector<HTMLInputElement>('input[type="tel"]')!, "082 555 0100");
    click(host.querySelector('[data-key="healed"]')!);
    const consent = Array.from(host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')).at(-1)!;
    click(consent);
    submitForm(host);
    expect(onSave).toHaveBeenCalledWith({
      idempotencyKey: KEY,
      firstName: "Sipho",
      lastName: null,
      whatsapp: "+27825550100",
      responses: ["healed"],
      consentConfirmed: true,
    });
  });

  it("a number without the consent tick is not saved; the tick's wording is tagged as draft", () => {
    const onSave = vi.fn();
    const host = guest({ onSave });
    setValue(host.querySelectorAll<HTMLInputElement>('input[type="text"]')[0]!, "Sipho");
    setValue(host.querySelector<HTMLInputElement>('input[type="tel"]')!, "082 555 0100");
    expect(host.textContent).toContain(GUEST.consentDraftNote);
    submitForm(host);
    expect(onSave).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="error-summary"]')!.textContent).toContain(hulcErrorMessage("missing_consent"));
  });

  it("no contact: no consent tick and no email field, and no consentConfirmed in the body", () => {
    const onSave = vi.fn();
    const host = guest({ onSave });
    setValue(host.querySelectorAll<HTMLInputElement>('input[type="text"]')[0]!, "Pieter");
    click(host.querySelector<HTMLInputElement>('input[type="checkbox"]')!);
    expect(host.querySelectorAll('input[type="checkbox"]')).toHaveLength(1);
    expect(host.querySelector('input[type="email"]')).toBeNull();
    submitForm(host);
    expect(onSave.mock.calls[0]![0]).toEqual({ idempotencyKey: KEY, firstName: "Pieter", lastName: null, whatsapp: null, responses: [] });
  });

  it("uses they-wording for the six responses", () => {
    expect(guest().textContent).toContain("Gave their life to Jesus");
  });

  it("one neutral saved state: no 'already connected', no owner, no link", () => {
    const saved: HulcAddGuestResult = { outcome: "saved", noContact: false };
    const host = guest({ state: "saved", result: saved, savedName: "Sipho" });
    expect(host.querySelector("h1")!.textContent).toBe(GUEST.savedTitle("Sipho"));
    expect(host.querySelector("main")!.getAttribute("data-state")).toBe("saved");
    expect(host.textContent).toContain(GUEST.savedBody);
    expect(host.textContent).not.toMatch(/Already connected|already/i);
    expect(host.querySelector("a")).toBeNull();
    expect(GUEST).not.toHaveProperty("alreadyConnected");
  });

  it("with no contact, says they won't reach the inbox; queued says it's on this phone", () => {
    const props = { idempotencyKey: KEY, savedName: "Sipho", onSave: vi.fn(), onAddAnother: vi.fn(), onBack: vi.fn() };
    expect(renderToStaticMarkup(<AddGuest state="saved" result={{ outcome: "saved", noContact: true }} {...props} />)).toContain(
      GUEST.savedNoContact
    );
    expect(renderToStaticMarkup(<AddGuest state="queued" {...props} />)).toContain(GUEST.queuedBody);
  });

  it("once saved, the surname and number typed are wiped from the form (only the first name is shown back)", () => {
    const onSave = vi.fn();
    const props = { idempotencyKey: KEY, onSave, onAddAnother: vi.fn(), onBack: vi.fn() };
    const mount = document.createElement("div");
    document.body.appendChild(mount);
    const root = createRoot(mount);
    roots.push(root);
    act(() => root.render(<AddGuest state="editing" {...props} />));
    const texts = mount.querySelectorAll<HTMLInputElement>('input[type="text"]');
    setValue(texts[0]!, "Sipho");
    setValue(texts[1]!, "Exampleson");
    setValue(mount.querySelector<HTMLInputElement>('input[type="tel"]')!, "082 555 0100");
    act(() => root.render(<AddGuest state="saved" result={{ outcome: "saved", noContact: false }} savedName="Sipho" {...props} />));
    expect(mount.textContent).not.toContain("Exampleson");
    act(() => root.render(<AddGuest state="editing" {...props} />));
    expect(mount.querySelectorAll<HTMLInputElement>('input[type="text"]')[1]!.value).toBe("");
    expect(mount.querySelector<HTMLInputElement>('input[type="tel"]')!.value).toBe("");
  });

  it("429 on guests has its own plain copy", () => {
    expect(guest({ errorCode: "guest_rate_limited" }).textContent).toContain(
      "You’ve added a lot of guests this hour. Try again a bit later."
    );
  });

  it("server field errors show our sentence (consentConfirmed lands on the tick)", () => {
    const host = guest({ errorCode: "invalid_input", serverFieldKeys: ["whatsapp", "consentConfirmed"] });
    const summary = host.querySelector('[data-testid="error-summary"]')!.textContent;
    expect(summary).toContain(hulcErrorMessage("invalid_phone"));
    expect(summary).toContain(hulcErrorMessage("missing_consent"));
  });

  it("consent_unavailable has plain copy", () => {
    expect(guest({ errorCode: "consent_unavailable" }).textContent).toContain("Sign-up isn’t open yet. Ask your captain.");
  });
});

describe("CloseNight", () => {
  function close(extra: Partial<CloseNightProps> = {}) {
    return render(
      <CloseNight
        night={night}
        state="open"
        onAddNow={vi.fn()}
        onExplain={vi.fn(async () => true)}
        onClose={vi.fn()}
        onBack={vi.fn()}
        {...extra}
      />
    );
  }

  it("compares only the four gap kinds, not In the room", () => {
    const host = close();
    expect(Array.from(host.querySelectorAll("[data-row]")).map((r) => r.getAttribute("data-row"))).toEqual([
      "gave_life",
      "recommitted",
      "healed",
      "need_prayer",
    ]);
  });

  it("shows counted, added, explained and missing from the gap lines", () => {
    const host = close();
    expect(host.querySelector('[data-row="recommitted"]')!.textContent).toContain(CLOSE.missingPill(2));
    expect(host.querySelector('[data-row="healed"]')!.textContent).toContain("explained 1");
    expect(host.querySelector('[data-row="healed"]')!.textContent).toContain(CLOSE.explainedPill);
    expect(host.querySelector('[data-row="gave_life"]')!.textContent).toContain(CLOSE.donePill);
  });

  it("Close night stays disabled while there are gaps, and says how many", () => {
    const host = close();
    expect(button(host, CLOSE.closeNight).disabled).toBe(true);
    expect(host.textContent).toContain(CLOSE.resolveFirst(2));
    expect(host.querySelectorAll("[data-gap]")).toHaveLength(2);
  });

  it("is ready once the server says canClose", () => {
    const onClose = vi.fn();
    const host = close({ night: resolvedNight, onClose });
    expect(host.textContent).toContain(CLOSE.ready);
    click(button(host, CLOSE.closeNight));
    expect(onClose).toHaveBeenCalled();
  });

  it("stays disabled while changes are still waiting to send", () => {
    const host = close({ night: resolvedNight, pendingCount: 2 });
    expect(button(host, CLOSE.closeNight).disabled).toBe(true);
    expect(host.querySelector('[data-testid="still-sending"]')!.textContent).toContain(CLOSE.stillSending(2));
  });

  it("explaining a gap needs a reason, and sends kind, reason and how many (up to missing)", async () => {
    const onExplain = vi.fn(async () => true);
    const host = close({ onExplain });
    click(button(host.querySelector('[data-gap="recommitted"]')!, CLOSE.leftNoDetails));
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(button(dialog, CLOSE.reasonSave).disabled).toBe(true);
    click(dialog.querySelector('input[value="declined_number"]')!);
    expect(dialog.querySelector('[data-testid="quantity"]')!.textContent).toContain("up to 2");
    click(dialog.querySelector(`[aria-label="${CLOSE.fewer}"]`)!);
    await act(async () => {
      button(dialog, CLOSE.reasonSave).click();
    });
    expect(onExplain).toHaveBeenCalledWith({ kind: "recommitted", reason: "declined_number", quantity: 1, note: null });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("unresolvedGaps and mergeGapLines (a 409 carries only the lines still missing)", () => {
    expect(unresolvedGaps(gaps).map((g) => g.kind)).toEqual(["recommitted", "need_prayer"]);
    const merged = mergeGapLines(resolvedNight.gaps, [{ kind: "healed", counted: 7, added: 5, explained: 1, missing: 1 }]);
    expect(merged.map((g) => [g.kind, g.missing])).toEqual([
      ["gave_life", 0],
      ["recommitted", 0],
      ["healed", 1],
      ["need_prayer", 0],
    ]);
  });

  it("closed: the HulcCloseResult summary", () => {
    const html = renderToStaticMarkup(
      <CloseNight
        night={night}
        state="closed"
        closed={{ peopleAdded: 15, withOwner: 4, waitingForOwner: 11 }}
        onAddNow={vi.fn()}
        onExplain={vi.fn()}
        onClose={vi.fn()}
        onBack={vi.fn()}
      />
    );
    expect(html).toContain(CLOSE.closedTitle);
    expect(html).toContain("15 people are in follow-up");
    expect(html).toContain(">11<");
  });

  function closedScreen(closed: HulcCloseResult) {
    return render(
      <CloseNight night={night} state="closed" closed={closed} onAddNow={vi.fn()} onExplain={vi.fn()} onClose={vi.fn()} onBack={vi.fn()} />
    );
  }

  it("closed, host ({ capturesAdded } only): numbers added, no owner split, peopleAdded is not read", () => {
    const host = closedScreen({ capturesAdded: 9 });
    expect(host.textContent).toContain(CLOSE.closedTitle);
    expect(host.textContent).toContain(CLOSE.closedBodyHost(9));
    expect(host.textContent).toContain("Thanks for hosting");
    expect(host.textContent).toContain(CLOSE.summaryNumbers);
    expect(host.textContent).not.toContain("people are in follow-up");
    expect(host.textContent).not.toContain(CLOSE.summaryWithOwner);
    expect(host.textContent).not.toContain(CLOSE.summaryWaiting);
  });

  it("closed, captain: peopleAdded, withOwner and waitingForOwner", () => {
    const host = closedScreen({ peopleAdded: 9, withOwner: 4, waitingForOwner: 5 });
    expect(host.textContent).toContain("9 people are in follow-up.");
    expect(host.textContent).not.toContain("Thanks for hosting");
    expect(host.textContent).toContain(CLOSE.summaryWithOwner);
    expect(host.textContent).toContain(CLOSE.summaryWaiting);
  });

  it("host gap lines (no `added`): counted, explained and missing show; no added label", () => {
    const hostNight: HulcNightDetail = {
      ...night,
      gaps: [
        { kind: "gave_life", counted: 3, explained: 0, missing: 0 },
        { kind: "recommitted", counted: 4, explained: 1, missing: 2 },
      ],
    };
    const host = close({ night: hostNight });
    const row = host.querySelector('[data-row="recommitted"]')!;
    expect(row.textContent).toContain(`${CLOSE.counted} 4`);
    expect(row.textContent).toContain("explained 1");
    expect(row.textContent).toContain(CLOSE.missingPill(2));
    for (const r of Array.from(host.querySelectorAll("[data-row]"))) expect(r.textContent).not.toContain(`${CLOSE.added} `);
    // A captain's line shows added.
    const captain = close();
    expect(captain.querySelector('[data-row="recommitted"]')!.textContent).toContain(CLOSE.added);
  });
});

// ---------------------------------------------------------------------------
// The host's night (container)
// ---------------------------------------------------------------------------

describe("HostNightFlow", () => {
  type FlowApi = NonNullable<Parameters<typeof HostNightFlow>[0]["api"]>;

  function flowApi(overrides: Partial<Record<keyof FlowApi, ReturnType<typeof vi.fn>>> = {}) {
    const mocks = {
      getNight: vi.fn(async () => ({ ok: true, data: night }) as ApiResult<HulcNightDetail>),
      listGuests: vi.fn(async () => ({ ok: true, data: [] }) as ApiResult<never>),
      bumpCount: vi.fn(async () => ({ ok: true, data: night.counts }) as ApiResult<never>),
      addGuest: vi.fn(async () => ({ ok: true, data: { outcome: "saved", noContact: false } }) as ApiResult<never>),
      explainGap: vi.fn(async () => ({ ok: true, data: resolvedNight }) as ApiResult<HulcNightDetail>),
      closeNight: vi.fn(async () => ({ ok: true, data: { night: { ...resolvedNight, status: "closed" }, closed: { peopleAdded: 16, withOwner: 3, waitingForOwner: 13 } } }) as ApiResult<never>),
      // A host: the night's campus without can.assign (no rotate, no held answers).
      listCampuses: vi.fn(async () => ({ ok: true, data: [hostCampusOption] }) as ApiResult<never>),
      getConnectLink: vi.fn(async () => ({ ok: true, data: null }) as ApiResult<never>),
      createConnectLink: vi.fn(async () => ({ ok: true, data: LINK }) as ApiResult<never>),
      listHeldCaptures: vi.fn(async () => ({ ok: true, data: [] }) as ApiResult<never>),
      attachHeldCapture: vi.fn(async () => ({ ok: true, data: true }) as ApiResult<never>),
      ...overrides,
    } as Record<keyof FlowApi, ReturnType<typeof vi.fn>>;
    const api = mocks as unknown as FlowApi;
    const outbox = createOutbox({ store: createMemoryOutboxStore(), send: sendWithApi(api), ownerUserId: USER_ID, newKey: batchKeys() });
    return { api, mocks, outbox };
  }

  it("overlayCounts adds this night's pending deltas to the server's numbers (floored at 0)", () => {
    const items = [
      { id: "a", kind: "counter", payload: { nightId: NIGHT_ID, kind: "in_room", delta: 8 }, createdAt: 1, rev: 0, attempts: 0 },
      { id: "a2", kind: "counter", payload: { nightId: NIGHT_ID, kind: "in_room", delta: 2, idempotencyKey: "batch-key-00000001" }, createdAt: 1, rev: 0, attempts: 0 },
      { id: "c", kind: "counter", payload: { nightId: NIGHT_ID, kind: "healed", delta: -50 }, createdAt: 1, rev: 0, attempts: 0 },
      { id: "b", kind: "counter", payload: { nightId: "other", kind: "healed", delta: 99 }, createdAt: 2, rev: 0, attempts: 0 },
    ] as const;
    expect(overlayCounts(night.counts, items as never, NIGHT_ID)).toEqual({ ...night.counts, in_room: night.counts.in_room + 10, healed: 0 });
  });

  it("online taps update the screen at once and send {kind, delta} with no key (unchanged)", async () => {
    const { api, mocks, outbox } = flowApi({
      bumpCount: vi.fn(async () => ({ ok: true, data: { ...night.counts, in_room: 44 } })),
    });
    const host = render(<HostNightFlow nightId={NIGHT_ID} userId={USER_ID} api={api} outbox={outbox} />);
    await settle();
    click(host.querySelector('[aria-label="One more In the room"]')!);
    click(host.querySelector('[aria-label="One more In the room"]')!);
    expect(host.querySelector('[data-counter="in_room"] output')!.textContent).toBe("44");
    await settle();
    expect(mocks.bumpCount.mock.calls.map((call) => call[1])).toEqual([
      { kind: "in_room", delta: 1 },
      { kind: "in_room", delta: 1 },
    ]);
    expect(await outbox.list()).toEqual([]);
    expect(host.querySelector('[data-counter="in_room"] output')!.textContent).toBe("44");
  });

  it("offline taps are saved on the phone and sent as ONE summed change with a key when signal returns", async () => {
    let online = false;
    const { api, mocks, outbox } = flowApi({
      bumpCount: vi.fn(async (_night: string, body: { delta: number }) =>
        online ? { ok: true, data: { ...night.counts, in_room: night.counts.in_room + body.delta } } : { ok: false, code: "offline", retryable: true }
      ),
    });
    const host = render(<HostNightFlow nightId={NIGHT_ID} userId={USER_ID} api={api} outbox={outbox} />);
    await settle();
    for (let i = 0; i < 3; i++) click(host.querySelector('[aria-label="One more In the room"]')!);
    await settle();
    expect(host.querySelector('[data-counter="in_room"] output')!.textContent).toBe("45");
    const queued = await outbox.list();
    expect(queued.map((i) => i.payload)).toEqual([expect.objectContaining({ nightId: NIGHT_ID, kind: "in_room", delta: 3 })]);
    expect(queued[0]!.ownerUserId).toBe(USER_ID);

    online = true;
    await act(async () => {
      await outbox.flush();
    });
    const calls = mocks.bumpCount.mock.calls.map((call) => call[1]);
    expect(calls.at(-1)).toEqual({ kind: "in_room", delta: 3, idempotencyKey: "batch-key-00000001" });
    for (const body of calls) expect(body).not.toHaveProperty("value");
    // Earlier tries of that batch (while still offline) used the same key: one change.
    const keyed = calls.filter((body) => "idempotencyKey" in (body as object)) as Array<{ idempotencyKey: string; delta: number }>;
    expect(new Set(keyed.map((body) => body.idempotencyKey))).toEqual(new Set(["batch-key-00000001"]));
    expect(keyed.every((body) => body.delta === 3)).toBe(true);
    expect(await outbox.list()).toEqual([]);
  });

  it("the failures list shows refused changes for EVERY night, and each can be dismissed", async () => {
    const { api, outbox } = flowApi({
      addGuest: vi.fn(async () => ({ ok: false, code: "night_closed", retryable: false, status: 409 })),
      bumpCount: vi.fn(async () => ({ ok: false, code: "not_found", retryable: false, status: 404 })),
    });
    await outbox.enqueueGuest(OTHER_NIGHT_ID, { idempotencyKey: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", firstName: "Sipho", responses: [] });
    await outbox.enqueueCounter(NIGHT_ID, "healed", 2);
    await outbox.flush();
    const host = render(<HostNightFlow nightId={NIGHT_ID} userId={USER_ID} api={api} outbox={outbox} />);
    await settle();
    const rows = Array.from(host.querySelectorAll("[data-failure]"));
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain(HOST.failureGuest);
    expect(rows[0]!.textContent).toContain(HOST.failureOtherNight);
    expect(rows[0]!.textContent).not.toContain("Sipho");
    expect(rows[1]!.textContent).toContain(HOST.failureCounter(COUNTER_LABEL.healed, 2));
    expect(rows[1]!.textContent).not.toContain(HOST.failureOtherNight);
    const dismiss = rows[0]!.querySelector("button")!;
    expect(dismiss.className).toContain("link");
    click(dismiss);
    expect(host.querySelectorAll("[data-failure]")).toHaveLength(1);
    expect(outbox.dropped()).toHaveLength(1);
  });

  it("a tap refused for good (night_closed) is counted as failed and the night reloads", async () => {
    const { api, mocks, outbox } = flowApi({
      bumpCount: vi.fn(async () => ({ ok: false, code: "night_closed", retryable: false, status: 409 })),
    });
    const host = render(<HostNightFlow nightId={NIGHT_ID} userId={USER_ID} api={api} outbox={outbox} />);
    await settle();
    click(host.querySelector('[aria-label="One more In the room"]')!);
    await settle();
    expect(host.querySelector('[data-testid="failed-banner"]')).not.toBeNull();
    expect(mocks.getNight).toHaveBeenCalledTimes(2);
    expect(host.querySelector('[data-counter="in_room"] output')!.textContent).toBe("42");
    expect(await outbox.list()).toEqual([]);
  });

  it("shows tonight's guests from GET nights/:id/guests", async () => {
    const { api, outbox } = flowApi({
      listGuests: vi.fn(async () => ({
        ok: true,
        data: [{ captureId: "cap-1", firstName: "Sipho", source: "host_added", capturedAt: "2026-12-04T18:05:00.000Z" }],
      })),
    });
    const host = render(<HostNightFlow nightId={NIGHT_ID} userId={USER_ID} api={api} outbox={outbox} />);
    await settle();
    expect(host.querySelector('[data-guest="cap-1"]')!.textContent).toContain("Sipho");
  });

  it("a night that can't be loaded shows the error, never server text", async () => {
    const { api, outbox } = flowApi({ getNight: vi.fn(async () => ({ ok: false, code: "not_found", retryable: false, status: 404 })) });
    const host = render(<HostNightFlow nightId={NIGHT_ID} userId={USER_ID} api={api} outbox={outbox} />);
    await settle();
    expect(host.textContent).toContain(hulcErrorMessage("not_found"));
  });

  it("finish → gaps; a 409 gap_unresolved re-renders the gaps; then explain and close", async () => {
    const { api, outbox } = flowApi({
      getNight: vi.fn(async () => ({ ok: true, data: resolvedNight })),
      closeNight: vi
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          code: "gap_unresolved",
          retryable: false,
          status: 409,
          gaps: [{ kind: "healed", counted: 7, added: 5, explained: 1, missing: 1 }],
        })
        .mockResolvedValueOnce({
          ok: true,
          data: { night: { ...resolvedNight, status: "closed" }, closed: { peopleAdded: 16, withOwner: 3, waitingForOwner: 13 } },
        }),
    });
    const host = render(<HostNightFlow nightId={NIGHT_ID} userId={USER_ID} api={api} outbox={outbox} />);
    await settle();
    click(button(host, HOST.finish));
    await settle();
    click(button(host, CLOSE.closeNight));
    await settle();
    expect(host.textContent).toContain(hulcErrorMessage("gap_unresolved"));
    expect(host.querySelector('[data-gap="healed"]')).not.toBeNull();
    expect(button(host, CLOSE.closeNight).disabled).toBe(true);

    click(button(host.querySelector('[data-gap="healed"]')!, CLOSE.leftNoDetails));
    const dialog = document.querySelector('[role="dialog"]')!;
    click(dialog.querySelector('input[value="left_before_details"]')!);
    click(button(dialog, CLOSE.reasonSave));
    await settle();
    expect(api.explainGap).toHaveBeenCalledWith(NIGHT_ID, { kind: "healed", reason: "left_before_details", quantity: 1, note: null });
    click(button(host, CLOSE.closeNight));
    await settle();
    expect(host.textContent).toContain(CLOSE.closedTitle);
    expect(host.textContent).toContain("16 people are in follow-up");
  });

  async function addSipho(host: HTMLElement) {
    setValue(host.querySelectorAll<HTMLInputElement>('input[type="text"]')[0]!, "Sipho");
    click(host.querySelector<HTMLInputElement>('input[type="checkbox"]')!); // no number
    act(() => {
      host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle();
  }

  it("add guest: one neutral saved state; offline queues it under a new key", async () => {
    const { api, mocks, outbox } = flowApi({
      addGuest: vi
        .fn()
        .mockResolvedValueOnce({ ok: true, data: { outcome: "saved", noContact: true } })
        .mockResolvedValueOnce({ ok: false, code: "offline", retryable: true }),
    });
    const host = render(<HostNightFlow nightId={NIGHT_ID} userId={USER_ID} api={api} outbox={outbox} />);
    await settle();

    click(button(host, HOST.addGuest));
    await addSipho(host);
    expect(host.querySelector("h1")!.textContent).toBe(GUEST.savedTitle("Sipho"));
    expect(host.textContent).toContain(GUEST.savedNoContact);

    click(button(host, GUEST.addAnother));
    await addSipho(host);
    expect(host.textContent).toContain(GUEST.queuedTitle("Sipho"));
    expect((await outbox.list()).map((i) => i.kind)).toEqual(["add_guest"]);
    const [first, second] = mocks.addGuest.mock.calls.map((call) => (call[1] as { idempotencyKey: string }).idempotencyKey);
    expect(first).not.toBe(second);
  });

  it("add guest: 429 shows the plain 'a lot of guests' copy, keeps the form, and queues nothing", async () => {
    const { api, outbox } = flowApi({ addGuest: vi.fn(async () => ({ ok: false, code: "rate_limited", retryable: true, status: 429 })) });
    const host = render(<HostNightFlow nightId={NIGHT_ID} userId={USER_ID} api={api} outbox={outbox} />);
    await settle();
    click(button(host, HOST.addGuest));
    await addSipho(host);
    expect(host.textContent).toContain("You’ve added a lot of guests this hour. Try again a bit later.");
    expect(host.querySelector("form")).not.toBeNull();
    expect(await outbox.list()).toEqual([]);
  });

  it("a queued guest refused for good is deleted from the outbox and counted as failed", async () => {
    const { api, outbox } = flowApi({
      addGuest: vi
        .fn()
        .mockResolvedValueOnce({ ok: false, code: "network", retryable: true })
        .mockResolvedValue({ ok: false, code: "night_closed", retryable: false, status: 409 }),
    });
    const host = render(<HostNightFlow nightId={NIGHT_ID} userId={USER_ID} api={api} outbox={outbox} />);
    await settle();
    click(button(host, HOST.addGuest));
    await addSipho(host);
    expect(await outbox.pendingCount()).toBe(1);
    await act(async () => {
      await outbox.flush();
    });
    expect(await outbox.list()).toEqual([]);
    click(button(host, GUEST.backToNight));
    await settle();
    expect(host.querySelector('[data-testid="failed-banner"]')).not.toBeNull();
  });

  it("401 (or 403 forbidden) on any call: HULC data is cleared (role lost) and the screen says so", async () => {
    for (const failure of [
      { ok: false, code: "not_authenticated", retryable: false, status: 401 },
      { ok: false, code: "forbidden", retryable: false, status: 403 },
    ]) {
      const clear = vi.fn(async () => undefined);
      const { api, outbox } = flowApi({ getNight: vi.fn(async () => failure) });
      const host = render(<HostNightFlow nightId={NIGHT_ID} userId={USER_ID} api={api} outbox={outbox} clear={clear} />);
      await settle();
      expect(clear, failure.code).toHaveBeenCalledTimes(1);
      expect(clear).toHaveBeenCalledWith({ reason: "role_lost" });
      expect(host.querySelector('[data-testid="access-lost"]')!.textContent).toContain("You don’t have access to HULC any more.");
      expect(host.querySelector("[data-counter]")).toBeNull();
    }
  });

  it("other refusals (404, 409) are not lost access", async () => {
    const clear = vi.fn(async () => undefined);
    const { api, outbox } = flowApi({ getNight: vi.fn(async () => ({ ok: false, code: "not_found", retryable: false, status: 404 })) });
    const host = render(<HostNightFlow nightId={NIGHT_ID} userId={USER_ID} api={api} outbox={outbox} clear={clear} />);
    await settle();
    expect(clear).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="access-lost"]')).toBeNull();
  });
});

describe("HostNightFlow: QR, held answers, a refused number", () => {
  type FlowApi = NonNullable<Parameters<typeof HostNightFlow>[0]["api"]>;
  function api(overrides: Partial<Record<keyof FlowApi, ReturnType<typeof vi.fn>>> = {}) {
    const mocks = {
      getNight: vi.fn(async () => ({ ok: true, data: night })),
      listGuests: vi.fn(async () => ({ ok: true, data: [] })),
      bumpCount: vi.fn(async () => ({ ok: true, data: night.counts })),
      addGuest: vi.fn(async () => ({ ok: true, data: { outcome: "saved", noContact: false } })),
      explainGap: vi.fn(async () => ({ ok: true, data: night })),
      closeNight: vi.fn(),
      listCampuses: vi.fn(async () => ({ ok: true, data: [hostCampusOption] })),
      getConnectLink: vi.fn(async () => ({ ok: true, data: null })),
      createConnectLink: vi.fn(async () => ({ ok: true, data: LINK })),
      listHeldCaptures: vi.fn(async () => ({ ok: true, data: [] })),
      attachHeldCapture: vi.fn(async () => ({ ok: true, data: true })),
      ...overrides,
    } as Record<keyof FlowApi, ReturnType<typeof vi.fn>>;
    const typed = mocks as unknown as FlowApi;
    const outbox = createOutbox({ store: createMemoryOutboxStore(), send: sendWithApi(typed), ownerUserId: USER_ID, newKey: batchKeys() });
    return { api: typed, mocks, outbox };
  }

  it("a host: Show QR GETs the link; none yet: 'Get a QR code' POSTs (no body) and draws it as inline SVG; no rotate", async () => {
    const { api: a, mocks, outbox } = api();
    const host = render(<HostNightFlow nightId={NIGHT_ID} userId={USER_ID} api={a} outbox={outbox} />);
    await settle();
    click(host.querySelector('[data-testid="show-qr"]')!);
    await settle();
    expect(mocks.getConnectLink).toHaveBeenCalledWith(NIGHT_ID);
    expect(host.textContent).toContain(HOST.qrNone);
    click(host.querySelector('[data-testid="get-link"]')!);
    await settle();
    expect(mocks.createConnectLink).toHaveBeenCalledWith(NIGHT_ID, {});
    const svg = host.querySelector('[data-testid="qr-svg"]')!;
    expect(svg.tagName.toLowerCase()).toBe("svg");
    expect(svg.getAttribute("aria-label")).toBe(HOST.qrAlt);
    expect((svg as SVGElement).style.minWidth).toBe("240px");
    // The token is drawn, never written out as text.
    expect(host.textContent).not.toContain(LINK_TOKEN);
    expect(host.querySelector('[data-testid="rotate-link"]')).toBeNull();
    expect(host.querySelector('[data-testid="held-captures"]')).toBeNull();
    expect(mocks.listHeldCaptures).not.toHaveBeenCalled();
  });

  it("a captain (can.assign): Make a new link asks first, then POSTs {rotate: true}", async () => {
    const { api: a, mocks, outbox } = api({
      listCampuses: vi.fn(async () => ({ ok: true, data: [captainCampusOption] })),
      getConnectLink: vi.fn(async () => ({ ok: true, data: LINK })),
      createConnectLink: vi.fn(async () => ({ ok: true, data: { ...LINK, token: "RotatedTokenMadeUp_0123456789abcd" } })),
    });
    const host = render(<HostNightFlow nightId={NIGHT_ID} userId={USER_ID} api={a} outbox={outbox} />);
    await settle();
    click(host.querySelector('[data-testid="show-qr"]')!);
    await settle();
    click(host.querySelector('[data-testid="rotate-link"]')!);
    expect(mocks.createConnectLink).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain(HOST.rotateBody);
    click(document.querySelector('[data-testid="rotate-confirm"]')!);
    await settle();
    expect(mocks.createConnectLink).toHaveBeenCalledWith(NIGHT_ID, { rotate: true });
    expect(host.textContent).toContain(HOST.rotated);
  });

  it("409 night_closed on the link: plain copy; hiding the code drops the link from the screen", async () => {
    const { api: a, outbox } = api({ createConnectLink: vi.fn(async () => ({ ok: false, code: "night_closed", retryable: false, status: 409, scoped: true })) });
    const host = render(<HostNightFlow nightId={NIGHT_ID} userId={USER_ID} api={a} outbox={outbox} />);
    await settle();
    click(host.querySelector('[data-testid="show-qr"]')!);
    await settle();
    click(host.querySelector('[data-testid="get-link"]')!);
    await settle();
    expect(host.textContent).toContain(hulcErrorMessage("link_night_closed"));
    click(button(host, HOST.hideQr));
    expect(host.querySelector('[data-testid="host-qr"]')).toBeNull();
  });

  const HELD: HulcHeldCapture = {
    captureId: "cap-9",
    source: "connect_card",
    capturedAt: "2026-12-04T18:30:00.000Z",
    firstName: "Ayanda",
    lastName: "Z.",
    email: null,
    responses: ["gave_life"],
    prayerNeed: "Example prayer need for a test",
    appliedAt: null,
  };

  it("captains see held answers; the prayer need is behind 'Show prayer need' and never stored", async () => {
    localStorage.clear();
    sessionStorage.clear();
    const { api: a, outbox } = api({
      listCampuses: vi.fn(async () => ({ ok: true, data: [captainCampusOption] })),
      listHeldCaptures: vi.fn(async () => ({ ok: true, data: [HELD] })),
    });
    const host = render(<HostNightFlow nightId={NIGHT_ID} userId={USER_ID} api={a} outbox={outbox} />);
    await settle();
    const section = host.querySelector('[data-testid="held-captures"]')!;
    const row = section.querySelector('[data-held="cap-9"]')!;
    expect(row.textContent).toContain("Ayanda Z.");
    expect(row.textContent).toContain(TONIGHT_LABEL_THEY.gave_life);
    expect(row.querySelector("a")).toBeNull();
    expect(row.textContent).not.toContain(HELD.prayerNeed!);
    click(button(row, HOST.heldShowPrayer));
    expect(row.querySelector('[data-testid="held-prayer"]')!.textContent).toBe(HELD.prayerNeed);
    // Nothing about it reaches the phone's storage or the outbox (which the service worker never reads either).
    const stored = JSON.stringify([
      { ...localStorage },
      { ...sessionStorage },
      await outbox.list(),
    ]);
    expect(stored).not.toContain("Example prayer need");
    click(button(row, HOST.heldHidePrayer));
    expect(row.textContent).not.toContain(HELD.prayerNeed!);
  });

  it("a 403 on held answers hides the section (it is not lost access)", async () => {
    const clear = vi.fn(async () => undefined);
    const { api: a, outbox } = api({
      listCampuses: vi.fn(async () => ({ ok: true, data: [captainCampusOption] })),
      listHeldCaptures: vi.fn(async () => ({ ok: false, code: "forbidden", retryable: false, status: 403, scoped: true })),
    });
    const host = render(<HostNightFlow nightId={NIGHT_ID} userId={USER_ID} api={a} outbox={outbox} clear={clear} />);
    await settle();
    expect(host.querySelector('[data-testid="held-captures"]')).toBeNull();
    expect(host.querySelector('[data-testid="access-lost"]')).toBeNull();
    expect(clear).not.toHaveBeenCalled();
  });

  async function attach(reply: unknown, reason = "Same person, she said so") {
    const attachHeldCapture = vi.fn(async () => reply);
    const { api: a, outbox } = api({
      listCampuses: vi.fn(async () => ({ ok: true, data: [captainCampusOption] })),
      listHeldCaptures: vi.fn(async () => ({ ok: true, data: [HELD] })),
      attachHeldCapture,
    });
    const host = render(<HostNightFlow nightId={NIGHT_ID} userId={USER_ID} api={a} outbox={outbox} />);
    await settle();
    click(button(host.querySelector('[data-held="cap-9"]')!, HOST.heldAttach));
    const sheet = document.querySelector<HTMLElement>('[role="dialog"]') ?? document.body;
    const textarea = sheet.querySelector<HTMLTextAreaElement>("textarea")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, reason);
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      textarea.closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle();
    return { host, attachHeldCapture };
  }

  it("attach needs a reason (checked here); with one it POSTs and says so", async () => {
    const empty = await attach({ ok: true, data: true }, "   ");
    expect(empty.attachHeldCapture).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain(hulcErrorMessage("missing_reason_text"));
    document.body.innerHTML = "";
    const done = await attach({ ok: true, data: true });
    expect(done.attachHeldCapture).toHaveBeenCalledWith(NIGHT_ID, "cap-9", { reason: "Same person, she said so" });
    expect(done.host.textContent).toContain(HOST.heldAttached);
  });

  it("attach: an over-long reason is caught here (never sent); a server 400 invalid_input shows friendly reason copy", async () => {
    const long = await attach({ ok: true, data: true }, "x".repeat(501));
    expect(long.attachHeldCapture).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain(hulcErrorMessage("reason_too_long"));
    document.body.innerHTML = "";
    const refused = await attach({ ok: false, code: "invalid_input", retryable: false, status: 400, scoped: true });
    expect(refused.attachHeldCapture).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain(hulcErrorMessage("check_reason"));
    expect(document.body.textContent).not.toContain(hulcErrorMessage("invalid_input"));
  });

  it("attach 404: plain 'Not found, or it’s not in your area.' on the row", async () => {
    await attach({ ok: false, code: "not_found", retryable: false, status: 404, scoped: true });
    expect(document.body.textContent).toContain("Not found, or it’s not in your area.");
  });

  it("attach errors by code: use_confirm_reconnect points to the inbox; opt_out_locked, minor_not_allowed, 404, 403 plain", async () => {
    await attach({ ok: false, code: "use_confirm_reconnect", retryable: false, status: 409, scoped: true });
    expect(document.body.textContent).toContain(hulcErrorMessage("use_confirm_reconnect"));
    expect(document.querySelector('[data-testid="go-to-inbox"]')!.getAttribute("href")).toBe("/departments/hulk/follow-up?campusId=c-1");
    for (const [code, status, shown] of [
      ["opt_out_locked", 409, "opt_out_locked"],
      ["minor_not_allowed", 400, "minor_not_allowed"],
      // 404: the inline "no longer available" note on the row, not an error page.
      ["not_found", 404, "no_longer_available"],
      ["forbidden", 403, "forbidden"],
    ] as const) {
      document.body.innerHTML = "";
      await attach({ ok: false, code, retryable: false, status, scoped: true });
      expect(document.body.textContent, code).toContain(shown === "no_longer_available" ? COMMON.noLongerAvailable : hulcErrorMessage(shown));
      expect(document.querySelector('[data-testid="access-lost"]'), code).toBeNull();
    }
  });

  it("host add 403 with fieldErrors.whatsapp: 'Check this number.' under the WhatsApp field, NOT access lost", async () => {
    const clear = vi.fn(async () => undefined);
    const { api: a, outbox } = api({
      addGuest: vi.fn(async () => ({ ok: false, code: "forbidden", retryable: false, status: 403, fieldKeys: ["whatsapp"] })),
    });
    const host = render(<HostNightFlow nightId={NIGHT_ID} userId={USER_ID} api={a} outbox={outbox} clear={clear} />);
    await settle();
    click(button(host, HOST.addGuest));
    setValue(host.querySelector<HTMLInputElement>('input[autocomplete="given-name"], input[type="text"]')!, "Sipho");
    setValue(host.querySelector<HTMLInputElement>('input[type="tel"]')!, "082 555 0100");
    const consent = Array.from(host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')).find((c) =>
      c.closest("label")?.textContent?.includes(GUEST.consent)
    )!;
    click(consent);
    await act(async () => {
      host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle();
    expect(clear).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="access-lost"]')).toBeNull();
    const phone = host.querySelector<HTMLInputElement>('input[type="tel"]')!;
    expect(phone.getAttribute("aria-invalid")).toBe("true");
    expect(host.textContent).toContain("Check this number.");
    expect(await outbox.list()).toEqual([]);
  });

  it("isNumberRefusal: only a 403 that names the whatsapp field", () => {
    expect(isNumberRefusal({ status: 403, fieldKeys: ["whatsapp"] })).toBe(true);
    expect(isNumberRefusal({ status: 403 })).toBe(false);
    expect(isNumberRefusal({ status: 400, fieldKeys: ["whatsapp"] })).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Your people (GET my-people)
// ---------------------------------------------------------------------------

const NOW = Date.parse("2026-12-04T10:00:00.000Z");
const mine = (id: string, extra: Partial<HulcMyPerson> = {}): HulcMyPerson => ({
  id,
  campusId: "c-1",
  displayName: "Lerato M.",
  stage: "assigned",
  sideState: null,
  source: "connect_card",
  summary: "",
  isMinor: false,
  createdAt: "2026-12-01T10:00:00.000Z",
  ownerAssignedAt: "2026-12-02T10:00:00.000Z",
  nextStep: "Send a first message",
  nextStepAt: null,
  ...extra,
});

function home(capped: boolean, extra: Partial<Parameters<typeof CoreHome>[0]> = {}) {
  return renderToStaticMarkup(
    <CoreHome
      state="ready"
      capped={capped}
      now={NOW}
      people={[
        mine("p1", { nextStepAt: "2026-12-03T08:00:00.000Z" }),
        mine("p2", { displayName: "Sipho D.", nextStepAt: "2026-12-04T15:00:00.000Z" }),
        mine("p3", { displayName: "Thandi K.", stage: "rooted" }),
      ]}
      {...extra}
    />
  );
}

describe("CoreHome (your people)", () => {
  it("core team see n/5 (active only) and the capacity card; captains have no cap", () => {
    expect(home(true)).toContain("2/5");
    expect(home(true)).toContain('data-testid="capacity"');
    const captain = home(false);
    expect(captain).not.toContain("/5");
    expect(captain).not.toContain('data-testid="capacity"');
  });

  it("overdue first, then today; each row links to the person page", () => {
    const html = home(true);
    expect(html.indexOf("Lerato M.")).toBeLessThan(html.indexOf("Sipho D."));
    expect(html).toContain('href="/departments/hulk/follow-up/people/p1"');
    expect(dueKind(mine("x", { nextStepAt: "2026-12-03T08:00:00.000Z" }), NOW)).toBe("overdue");
    expect(dueKind(mine("x", { nextStepAt: "2026-12-04T15:00:00.000Z" }), NOW)).toBe("today");
    expect(dueKind(mine("x", { nextStepAt: "2026-12-09T15:00:00.000Z" }), NOW)).toBe("later");
    expect(dueKind(mine("x"), NOW)).toBe("none");
    expect(isActive(mine("x", { sideState: "meetup_needed" }))).toBe(true);
    expect(isActive(mine("x", { sideState: "opted_out" }))).toBe(false);
  });

  it("empty, loading and error states; never server text", () => {
    expect(home(true, { people: [] })).toContain(CORE.emptyTitle);
    expect(home(true, { state: "loading" })).toContain('data-testid="skeleton"');
    const error = home(true, { state: "error", errorCode: "TypeError: Failed to fetch" });
    expect(error).not.toContain("TypeError");
    expect(error).toContain(hulcErrorMessage("unknown"));
  });
});

const PERSON_ID = "22222222-2222-4222-8222-222222222222";
/** Whatever Backend sends; the screen must use it exactly. */
const SERVER_LINK = "https://wa.me/27825550100?text=Hi%20Lerato%20%5BPLACEHOLDER%5D";

const person: HulcPersonDetail = {
  id: PERSON_ID,
  stage: "contacted",
  sideState: null,
  ownerUserId: "u-anri",
  nextStep: "Meet for coffee",
  nextStepAt: "2026-12-05T08:00:00.000Z",
  access: "full",
  campusId: "c-1",
  firstName: "Lerato",
  lastName: "Mokoena",
  isMinor: false,
  schoolName: null,
  residence: null,
  yearOfStudy: null,
  source: "connect_card",
  createdAt: "2026-12-04T18:00:00.000Z",
  responses: ["recommitted", "need_prayer"],
  optedOut: false,
  contact: { whatsapp: "+27825550100", email: null, guardianName: null, guardianWhatsapp: null, guardianRelationship: null },
  whatsappLink: SERVER_LINK,
  prayerNeeds: [{ body: "My exams", createdAt: "2026-12-04T18:00:00.000Z" }],
  timeline: [
    { kind: "stage_changed", from: "assigned", to: "contacted", at: "2026-12-05T07:00:00.000Z", actorName: null, fromName: null, toName: null },
    { kind: "owner_changed", from: null, to: "u-anri", at: "2026-12-04T19:00:00.000Z", actorName: null, fromName: null, toName: null },
  ],
  campusName: "Example Campus",
  ownerName: "Anri K.",
};

const optedOutPerson: HulcPersonDetail = { ...person, sideState: "opted_out", optedOut: true, whatsappLink: null };

const minorPerson: HulcPersonDetail = {
  ...person,
  isMinor: true,
  schoolName: "Example High",
  responses: [],
  whatsappLink: null,
  prayerNeeds: [],
  contact: { whatsapp: null, email: null, guardianName: "Mrs M.", guardianWhatsapp: "+27835550101", guardianRelationship: "parent" },
};

function personScreen(p: HulcPersonDetail, isCaptain: boolean, extra: Partial<Parameters<typeof PersonScreen>[0]> = {}) {
  return render(
    <PersonScreen
      person={p}
      isCaptain={isCaptain}
      onStage={vi.fn(async () => true)}
      onNextStep={vi.fn(async () => true)}
      onLogContact={vi.fn(async () => true)}
      onReverseOptOut={vi.fn(async () => true)}
      {...extra}
    />
  );
}

async function submitIn(scope: ParentNode) {
  await act(async () => {
    scope.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

describe("PersonScreen", () => {
  it("shows the full name, the stage, the number and the story", () => {
    const host = personScreen(person, false);
    expect(host.querySelector("h1")!.textContent).toBe("Lerato Mokoena");
    expect(host.querySelector('[data-testid="contact"]')!.textContent).toContain("+27 82 555 0100");
    expect(host.querySelector('[data-testid="story"]')!.textContent).toContain("Stage changed · Assigned → Contacted");
    // Ids in the timeline never show.
    expect(host.textContent).not.toContain("u-anri");
  });

  it("keeps the prayer need behind a tap", () => {
    const host = personScreen(person, false);
    expect(host.querySelector('[data-testid="prayer"]')!.textContent).not.toContain("My exams");
    click(button(host, PERSON.prayerReveal));
    expect(host.querySelector('[data-testid="prayer"]')!.textContent).toContain("My exams");
  });

  it("the WhatsApp button opens Backend's link exactly as given, with the placeholder label", () => {
    expect(WHATSAPP_FIRST_MESSAGE.status).toBe(PLACEHOLDER);
    const host = personScreen(person, false);
    click(button(host, PERSON.whatsapp));
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector('[data-testid="placeholder-label"]')!.textContent).toBe(PERSON.placeholderLabel);
    expect(dialog.querySelector("a")!.getAttribute("href")).toBe(SERVER_LINK);
  });

  it("after WhatsApp, 'Yes, I sent it' logs a WhatsApp contact", async () => {
    const onLogContact = vi.fn(async () => true);
    const host = personScreen(person, false, { onLogContact });
    click(button(host, PERSON.whatsapp));
    const link = document.querySelector<HTMLAnchorElement>('[role="dialog"] a')!;
    // No navigation (and no network) from the test.
    link.addEventListener("click", (event) => event.preventDefault());
    click(link);
    await act(async () => {
      button(document.querySelector('[role="dialog"]')!, PERSON.didYouYes).click();
    });
    expect(onLogContact).toHaveBeenCalledWith({ channel: "whatsapp", markContacted: true });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("whatsappLink null: no WhatsApp button; no number shows the no-contact state", () => {
    const host = personScreen({ ...person, whatsappLink: null, contact: { ...person.contact!, whatsapp: null } }, false);
    expect(host.querySelector('[data-testid="whatsapp"]')).toBeNull();
    expect(host.querySelector('[data-testid="no-contact"]')!.textContent).toBe(PERSON.noContactBanner);
  });

  it("whatsappLink absent (no_contact person): no WhatsApp action and the no-contact state, null or undefined alike", () => {
    const { whatsappLink: _drop, ...withoutLink } = person;
    void _drop;
    for (const p of [withoutLink as HulcPersonDetail, { ...person, whatsappLink: null }]) {
      const host = personScreen(p, false);
      expect(host.querySelector('[data-testid="whatsapp"]')).toBeNull();
      expect(host.querySelector('[data-testid="no-contact"]')!.textContent).toBe(PERSON.noContactBanner);
      expect(host.textContent).not.toContain(PERSON.openWhatsapp);
    }
  });

  it("inbox access: no contact, prayer or story, and a note instead", () => {
    const host = personScreen({ ...person, access: "inbox", lastName: "M.", contact: null, whatsappLink: null, prayerNeeds: null, timeline: null }, false);
    expect(host.querySelector('[data-testid="inbox-only"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="contact"]')).toBeNull();
    expect(host.querySelector('[data-testid="prayer"]')).toBeNull();
    expect(host.textContent).not.toContain(PERSON.logContact);
  });

  it("opted out: do-not-contact, no WhatsApp, no number, no actions; only a captain can undo", () => {
    const host = personScreen(optedOutPerson, false);
    expect(host.querySelector('[data-testid="do-not-contact"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="whatsapp"]')).toBeNull();
    expect(host.textContent).not.toContain("+27 82 555 0100");
    expect(host.textContent).not.toContain(PERSON.logContact);
    expect(host.textContent).not.toContain(PERSON.reverse);
    expect(personScreen(optedOutPerson, true).textContent).toContain(PERSON.reverse);
  });

  it("undo opt-out needs a reason before anything is sent", async () => {
    const onReverseOptOut = vi.fn(async () => true);
    const host = personScreen(optedOutPerson, true, { onReverseOptOut });
    click(button(host, PERSON.reverse));
    const dialog = document.querySelector('[role="dialog"]')!;
    await submitIn(dialog);
    expect(onReverseOptOut).not.toHaveBeenCalled();
    expect(dialog.textContent).toContain(hulcErrorMessage("missing_reason_text"));
    const textarea = dialog.querySelector("textarea")!;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    act(() => {
      setter.call(textarea, "  They asked to hear from us again  ");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await submitIn(dialog);
    expect(onReverseOptOut).toHaveBeenCalledWith("They asked to hear from us again");
  });

  it("change stage: leaving the side state as it is leaves it out of the body", async () => {
    const onStage = vi.fn(async () => true);
    const host = personScreen(person, false, { onStage });
    click(button(host, PERSON.more));
    const dialog = document.querySelector('[role="dialog"]')!;
    click(dialog.querySelector('input[value="met_up"]')!);
    await submitIn(dialog);
    expect(onStage).toHaveBeenCalledWith({ stage: "met_up" });
  });

  it("log contact needs a channel and sends {channel, note, markContacted}", async () => {
    const onLogContact = vi.fn(async () => true);
    const host = personScreen(person, false, { onLogContact });
    click(button(host, PERSON.logContact));
    const dialog = document.querySelector('[role="dialog"]')!;
    await submitIn(dialog);
    expect(onLogContact).not.toHaveBeenCalled();
    click(dialog.querySelector('input[value="call"]')!);
    await submitIn(dialog);
    expect(onLogContact).toHaveBeenCalledWith({ channel: "call", note: null, markContacted: true });
  });

  it("a failed action keeps the sheet open and shows the error by code", async () => {
    const host = personScreen(person, false, { onStage: vi.fn(async () => false), errorCode: "opt_out_locked" });
    click(button(host, PERSON.more));
    const dialog = document.querySelector('[role="dialog"]')!;
    await submitIn(dialog);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(dialog.textContent).toContain(hulcErrorMessage("opt_out_locked"));
  });

  it("under 18: hidden from non-captains; captains see the guardian and school, no answers, no prayer, no WhatsApp", () => {
    expect(personScreen(minorPerson, false).textContent).toContain(PERSON.under18Hidden);
    const host = personScreen(minorPerson, true);
    expect(host.querySelector('[data-testid="guardian"]')!.textContent).toContain("+27 83 555 0101");
    expect(host.querySelector('[data-testid="guardian"]')!.textContent).toContain("Parent");
    expect(host.textContent).toContain("Example High");
    expect(host.querySelector('[data-testid="prayer"]')).toBeNull();
    expect(host.querySelector('[data-testid="whatsapp"]')).toBeNull();
    expect(host.textContent).not.toContain(TONIGHT_LABEL_THEY.recommitted);
  });
});

describe("PersonFlow", () => {
  type FlowApi = NonNullable<Parameters<typeof PersonFlow>[0]["api"]>;
  const state = { id: PERSON_ID, stage: "met_up" as const, sideState: null, ownerUserId: "u-anri", nextStep: "Coffee", nextStepAt: null };

  function personApi(overrides: Partial<Record<keyof FlowApi, ReturnType<typeof vi.fn>>> = {}) {
    return {
      getPerson: vi.fn(async () => ({ ok: true, data: person })),
      setStage: vi.fn(async () => ({ ok: true, data: state })),
      setNextStep: vi.fn(async () => ({ ok: true, data: state })),
      logContact: vi.fn(async () => ({ ok: true, data: { contactLogId: "l1", person: state } })),
      reverseOptOut: vi.fn(async () => ({ ok: true, data: state })),
      unassign: vi.fn(async () => ({ ok: true, data: { id: PERSON_ID, ownerUserId: null, stage: "new" } })),
      ...overrides,
    } as unknown as FlowApi & Record<keyof FlowApi, ReturnType<typeof vi.fn>>;
  }

  it("Unassign: shown to captains and to the current owner only; asks first, POSTs unassign, then applies the response (stage new, no owner)", async () => {
    expect(canUnassign(person, false, "u-anri")).toBe(true);
    expect(canUnassign(person, true, "u-other")).toBe(true);
    expect(canUnassign(person, false, "u-other")).toBe(false);
    expect(canUnassign({ ownerUserId: null }, true, "u-anri")).toBe(false);
    const stranger = render(<PersonFlow personId={PERSON_ID} isCaptain={false} userId="u-other" api={personApi()} />);
    await settle();
    expect(stranger.querySelector('[data-testid="unassign"]')).toBeNull();
    const api = personApi();
    const host = render(<PersonFlow personId={PERSON_ID} isCaptain={false} userId="u-anri" api={api} />);
    await settle();
    click(host.querySelector('[data-testid="unassign"]')!);
    expect(api.unassign).not.toHaveBeenCalled();
    click(document.querySelector('[data-testid="unassign-confirm"]')!);
    await settle();
    expect(api.unassign).toHaveBeenCalledWith(PERSON_ID);
    // The screen is refreshed from the unassign body, not from a second GET.
    expect(api.getPerson).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain(PERSON.unassigned);
    expect(host.querySelector('[data-testid="owner-name"]')!.textContent).toBe(PERSON.ownerNone);
    expect(host.querySelector('[data-testid="unassign"]')).toBeNull();
  });

  it("Unassign refused: plain copy by code, the sheet stays, never access lost", async () => {
    const clear = vi.fn(async () => undefined);
    const api = personApi({ unassign: vi.fn(async () => ({ ok: false, code: "forbidden", retryable: false, status: 403, scoped: true })) });
    const host = render(<PersonFlow personId={PERSON_ID} isCaptain userId="u-capt" api={api} clear={clear} />);
    await settle();
    click(host.querySelector('[data-testid="unassign"]')!);
    click(document.querySelector('[data-testid="unassign-confirm"]')!);
    await settle();
    expect(document.body.textContent).toContain(hulcErrorMessage("forbidden"));
    expect(document.querySelector('[data-testid="unassign-confirm"]')).not.toBeNull();
    expect(clear).not.toHaveBeenCalled();
  });

  it("campus and owner names show when the server gives them; neutral words when not", async () => {
    const named = render(<PersonFlow personId={PERSON_ID} isCaptain={false} api={personApi()} />);
    await settle();
    const panel = named.querySelector('[data-testid="person-campus-owner"]')!;
    expect(panel.textContent).toContain("Example Campus");
    expect(panel.textContent).toContain("Anri K.");
    const unnamed = render(
      <PersonFlow
        personId={PERSON_ID}
        isCaptain={false}
        api={personApi({ getPerson: vi.fn(async () => ({ ok: true, data: { ...person, campusName: null, ownerName: null } })) })}
      />
    );
    await settle();
    const plain = unnamed.querySelector('[data-testid="person-campus-owner"]')!;
    expect(plain.textContent).not.toContain("Example Campus");
    expect(plain.querySelector('[data-testid="owner-name"]')!.textContent).toBe(PERSON.ownerSomeone);
  });

  it("timeline: actor, from and to names when given; the plain wording when not", () => {
    expect(timelineText({ kind: "stage_changed", from: "assigned", to: "contacted", actorName: "Anri K." })).toBe(
      "Stage changed · Assigned → Contacted · by Anri K."
    );
    expect(timelineText({ kind: "owner_changed", from: "u-1", to: "u-2", fromName: "Sipho D.", toName: "Anri K.", actorName: null })).toBe(
      "Owner changed · Sipho D. → Anri K."
    );
    expect(timelineText({ kind: "owner_changed", from: null, to: "u-2", fromName: null, toName: null })).toBe("Owner changed");
    expect(timelineText({ kind: "stage_changed", from: "assigned", to: "contacted" })).toBe("Stage changed · Assigned → Contacted");
    // Ids never show.
    expect(timelineText({ kind: "owner_changed", from: "u-1", to: "u-2" })).not.toContain("u-");
  });

  it("loads GET people/:id and shows the person", async () => {
    const api = personApi();
    const host = render(<PersonFlow personId={PERSON_ID} isCaptain={false} api={api} />);
    await settle();
    expect(api.getPerson).toHaveBeenCalledWith(PERSON_ID);
    expect(host.querySelector("h1")!.textContent).toBe("Lerato Mokoena");
  });

  it("a person that can't be seen: the neutral 'We can’t open this person.', never server text", async () => {
    const api = personApi({ getPerson: vi.fn(async () => ({ ok: false, code: "not_found", retryable: false, status: 404 })) });
    const host = render(<PersonFlow personId={PERSON_ID} isCaptain={false} api={api} />);
    await settle();
    expect(host.textContent).toContain("We can’t open this person.");
    expect(host.textContent).not.toContain(hulcErrorMessage("not_found"));
  });

  it("undo opt-out answered 404: the same neutral copy; 409 opt_out_locked keeps its own", async () => {
    for (const [failure, text] of [
      [{ ok: false, code: "not_found", retryable: false, status: 404 }, "We can’t open this person."],
      [{ ok: false, code: "opt_out_locked", retryable: false, status: 409 }, hulcErrorMessage("opt_out_locked")],
    ] as const) {
      const api = personApi({
        getPerson: vi.fn(async () => ({ ok: true, data: optedOutPerson })),
        reverseOptOut: vi.fn(async () => failure),
      });
      const host = render(<PersonFlow personId={PERSON_ID} isCaptain api={api} />);
      await settle();
      click(button(host, PERSON.reverse));
      const dialog = document.querySelector('[role="dialog"]')!;
      const textarea = dialog.querySelector("textarea")!;
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, "They asked again");
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await submitIn(dialog);
      await settle();
      expect(document.querySelector('[role="dialog"]')!.textContent, failure.code).toContain(text);
      act(() => roots.pop()!.unmount());
      document.body.innerHTML = "";
    }
  });

  it("403 forbidden on a captain-only action counts as lost access (documented behaviour)", async () => {
    const clear = vi.fn(async () => undefined);
    const api = personApi({
      getPerson: vi.fn(async () => ({ ok: true, data: optedOutPerson })),
      reverseOptOut: vi.fn(async () => ({ ok: false, code: "forbidden", retryable: false, status: 403 })),
    });
    const host = render(<PersonFlow personId={PERSON_ID} isCaptain api={api} clear={clear} />);
    await settle();
    click(button(host, PERSON.reverse));
    const dialog = document.querySelector('[role="dialog"]')!;
    const textarea = dialog.querySelector("textarea")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, "They asked again");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await submitIn(dialog);
    await settle();
    expect(clear).toHaveBeenCalledWith({ reason: "role_lost" });
    expect(host.querySelector('[data-testid="access-lost"]')).not.toBeNull();
  });

  it("a saved stage merges the new state; 409 opt_out_locked shows plain copy", async () => {
    const api = personApi({
      setStage: vi
        .fn()
        .mockResolvedValueOnce({ ok: true, data: state })
        .mockResolvedValueOnce({ ok: false, code: "opt_out_locked", retryable: false, status: 409 }),
    });
    const host = render(<PersonFlow personId={PERSON_ID} isCaptain={false} api={api} />);
    await settle();
    click(button(host, PERSON.more));
    click(document.querySelector('[role="dialog"] input[value="met_up"]')!);
    await submitIn(document.querySelector('[role="dialog"]')!);
    await settle();
    expect(api.setStage).toHaveBeenCalledWith(PERSON_ID, { stage: "met_up" });
    expect(host.textContent).toContain(PERSON.saved);
    expect(host.querySelector('[role="progressbar"]')!.getAttribute("aria-valuetext")).toBe("Met up");

    click(button(host, PERSON.more));
    await submitIn(document.querySelector('[role="dialog"]')!);
    await settle();
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain(hulcErrorMessage("opt_out_locked"));
  });

  it("setting opted_out drops the WhatsApp button at once", async () => {
    const api = personApi({ setStage: vi.fn(async () => ({ ok: true, data: { ...state, sideState: "opted_out" } })) });
    const host = render(<PersonFlow personId={PERSON_ID} isCaptain={false} api={api} />);
    await settle();
    expect(host.querySelector('[data-testid="whatsapp"]')).not.toBeNull();
    click(button(host, PERSON.more));
    const dialog = document.querySelector('[role="dialog"]')!;
    const select = dialog.querySelector("select")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, "opted_out");
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await submitIn(dialog);
    await settle();
    expect(api.setStage).toHaveBeenCalledWith(PERSON_ID, { stage: "contacted", sideState: "opted_out" });
    expect(host.querySelector('[data-testid="whatsapp"]')).toBeNull();
    expect(host.querySelector('[data-testid="do-not-contact"]')).not.toBeNull();
  });

  it("undoing an opt-out posts the reason and reloads the person", async () => {
    const api = personApi({ getPerson: vi.fn(async () => ({ ok: true, data: optedOutPerson })) });
    const host = render(<PersonFlow personId={PERSON_ID} isCaptain api={api} />);
    await settle();
    click(button(host, PERSON.reverse));
    const dialog = document.querySelector('[role="dialog"]')!;
    const textarea = dialog.querySelector("textarea")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, "Asked to hear from us");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await submitIn(dialog);
    await settle();
    expect(api.reverseOptOut).toHaveBeenCalledWith(PERSON_ID, { reason: "Asked to hear from us" });
    expect(api.getPerson).toHaveBeenCalledTimes(2);
  });
});

