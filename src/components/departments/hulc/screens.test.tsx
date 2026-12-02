/** @vitest-environment happy-dom */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HulcAddGuestResult, HulcGapLine, HulcNightDetail, HulcPersonDetail } from "@/lib/hulc/contract";
import type { ApiResult } from "./api";
import { AddGuest } from "./add-guest";
import { CloseNight, mergeGapLines, unresolvedGaps, type CloseNightProps } from "./close-night";
import {
  CLOSE,
  CORE,
  COUNTER_LABEL,
  FOLLOW_UP_CARD,
  GUEST,
  HOST,
  PERSON,
  PLACEHOLDER,
  TONIGHT_LABEL_THEY,
  WHATSAPP_FIRST_MESSAGE,
} from "./copy";
import { CoreHome } from "./core-home";
import { hulcErrorMessage } from "./errors";
import { FollowUpCard } from "./follow-up-card";
import { HostCounter } from "./host-counter";
import { HostNightFlow, overlayCounts } from "./host-night-flow";
import { HulcChrome } from "./hulc-chrome";
import { createMemoryOutboxStore, createOutbox, sendWithApi } from "./outbox";
import { PersonFlow } from "./person-flow";
import { PersonScreen } from "./person-screen";
import type { MyPersonRow } from "./view-models";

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
  gaps: gaps.map((g) => ({ ...g, missing: 0, explained: g.counted - g.added })),
  canClose: true,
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

  it("lists tonight's added people by first name and how they came in", () => {
    const host = counter({
      guests: [
        { personId: "g1", firstName: "Sipho", stage: "new", source: "host_added", capturedAt: "2026-12-04T18:05:00.000Z" },
        { personId: "g2", firstName: "Lerato", stage: "assigned", source: "connect_card", capturedAt: "2026-12-04T18:20:00.000Z" },
      ],
    });
    const list = host.querySelector('[data-testid="guests"]')!;
    expect(Array.from(list.querySelectorAll("[data-guest]")).map((g) => g.querySelector("span span")!.textContent)).toEqual([
      "Sipho",
      "Lerato",
    ]);
    expect(list.textContent).toContain("Added by a host · 20:05");
    expect(list.textContent).toContain(HOST.guestsNote);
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

  it("has no Show QR button (the contract gives the host no card token)", () => {
    expect(counter().textContent).not.toMatch(/QR/);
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

  it("already_connected: exactly the neutral line, with no name, owner or link", () => {
    const connected: HulcAddGuestResult = { personId: null, outcome: "already_connected", noContact: false };
    const host = guest({ state: "saved", result: connected, savedName: "Sipho" });
    expect(host.querySelector("h1")!.textContent).toBe("Already connected. Thanks!");
    expect(host.querySelector("main")!.getAttribute("data-state")).toBe("already_connected");
    expect(host.textContent).not.toContain("Sipho");
    expect(host.querySelector("a")).toBeNull();
    expect(host.querySelector('[role="status"]')).toBeNull();
  });

  it("created and already_saved: the normal saved state; with no contact, not in the inbox", () => {
    const created: HulcAddGuestResult = { personId: "p", outcome: "created", noContact: false };
    const props = { idempotencyKey: KEY, savedName: "Sipho", onSave: vi.fn(), onAddAnother: vi.fn(), onBack: vi.fn() };
    expect(renderToStaticMarkup(<AddGuest state="saved" result={created} {...props} />)).toContain(GUEST.savedBody);
    const replay = renderToStaticMarkup(<AddGuest state="saved" result={{ personId: null, outcome: "already_saved", noContact: false }} {...props} />);
    expect(replay).toContain(GUEST.savedTitle("Sipho"));
    expect(replay).toContain(GUEST.savedBody);
    expect(renderToStaticMarkup(<AddGuest state="saved" result={{ ...created, noContact: true }} {...props} />)).toContain(
      GUEST.savedNoContact
    );
    expect(renderToStaticMarkup(<AddGuest state="queued" {...props} />)).toContain(GUEST.queuedBody);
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
      setCount: vi.fn(async () => ({ ok: true, data: night.counts }) as ApiResult<never>),
      bumpCount: vi.fn(async () => ({ ok: true, data: night.counts }) as ApiResult<never>),
      addGuest: vi.fn(async () => ({ ok: true, data: { personId: "p", outcome: "created", noContact: false } }) as ApiResult<never>),
      explainGap: vi.fn(async () => ({ ok: true, data: resolvedNight }) as ApiResult<HulcNightDetail>),
      closeNight: vi.fn(async () => ({ ok: true, data: { night: { ...resolvedNight, status: "closed" }, closed: { peopleAdded: 16, withOwner: 3, waitingForOwner: 13 } } }) as ApiResult<never>),
      connect: vi.fn(),
      ...overrides,
    } as Record<keyof FlowApi, ReturnType<typeof vi.fn>>;
    const api = mocks as unknown as FlowApi;
    const outbox = createOutbox({ store: createMemoryOutboxStore(), send: sendWithApi(api) });
    return { api, mocks, outbox };
  }

  it("overlayCounts puts this night's pending taps over the server's numbers", () => {
    const items = [
      { id: "a", kind: "counter", payload: { nightId: NIGHT_ID, kind: "in_room", value: 50 }, createdAt: 1, rev: 0, attempts: 0, status: "pending" },
      { id: "b", kind: "counter", payload: { nightId: "other", kind: "healed", value: 99 }, createdAt: 2, rev: 0, attempts: 0, status: "pending" },
    ] as const;
    expect(overlayCounts(night.counts, items as never, NIGHT_ID)).toEqual({ ...night.counts, in_room: 50 });
  });

  it("online taps update the screen at once and send {kind, delta}, never a value", async () => {
    const { api, mocks, outbox } = flowApi({
      bumpCount: vi.fn(async () => ({ ok: true, data: { ...night.counts, in_room: 44 } })),
    });
    const host = render(<HostNightFlow nightId={NIGHT_ID} api={api} outbox={outbox} />);
    await settle();
    click(host.querySelector('[aria-label="One more In the room"]')!);
    click(host.querySelector('[aria-label="One more In the room"]')!);
    expect(host.querySelector('[data-counter="in_room"] output')!.textContent).toBe("44");
    await settle();
    expect(mocks.bumpCount.mock.calls.map((call) => call[1])).toEqual([
      { kind: "in_room", delta: 1 },
      { kind: "in_room", delta: 1 },
    ]);
    expect(mocks.setCount).not.toHaveBeenCalled();
    expect(await outbox.list()).toEqual([]);
    expect(host.querySelector('[data-counter="in_room"] output')!.textContent).toBe("44");
  });

  it("offline taps keep the shown number and replay it as one {kind, value} when signal returns", async () => {
    let online = false;
    const { api, mocks, outbox } = flowApi({
      bumpCount: vi.fn(async () => ({ ok: false, code: "offline", retryable: true })),
      setCount: vi.fn(async () =>
        online ? { ok: true, data: { ...night.counts, in_room: 45 } } : { ok: false, code: "offline", retryable: true }
      ),
    });
    const host = render(<HostNightFlow nightId={NIGHT_ID} api={api} outbox={outbox} />);
    await settle();
    for (let i = 0; i < 3; i++) click(host.querySelector('[aria-label="One more In the room"]')!);
    await settle();
    expect(host.querySelector('[data-counter="in_room"] output')!.textContent).toBe("45");
    const queued = await outbox.list();
    expect(queued).toHaveLength(1);
    expect(queued[0]!.payload).toEqual({ nightId: NIGHT_ID, kind: "in_room", value: 45 });

    online = true;
    await act(async () => {
      await outbox.flush();
    });
    const replays = mocks.setCount.mock.calls.map((call) => call[1]);
    expect(replays.at(-1)).toEqual({ kind: "in_room", value: 45 });
    for (const body of replays) expect(body).not.toHaveProperty("delta");
    expect(await outbox.list()).toEqual([]);
  });

  it("a tap refused for good (night_closed) is counted as failed and the night reloads", async () => {
    const { api, mocks, outbox } = flowApi({
      bumpCount: vi.fn(async () => ({ ok: false, code: "night_closed", retryable: false, status: 409 })),
    });
    const host = render(<HostNightFlow nightId={NIGHT_ID} api={api} outbox={outbox} />);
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
        data: [{ personId: "g1", firstName: "Sipho", stage: "new", source: "host_added", capturedAt: "2026-12-04T18:05:00.000Z" }],
      })),
    });
    const host = render(<HostNightFlow nightId={NIGHT_ID} api={api} outbox={outbox} />);
    await settle();
    expect(host.querySelector('[data-guest="g1"]')!.textContent).toContain("Sipho");
  });

  it("a night that can't be loaded shows the error, never server text", async () => {
    const { api, outbox } = flowApi({ getNight: vi.fn(async () => ({ ok: false, code: "not_found", retryable: false, status: 404 })) });
    const host = render(<HostNightFlow nightId={NIGHT_ID} api={api} outbox={outbox} />);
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
    const host = render(<HostNightFlow nightId={NIGHT_ID} api={api} outbox={outbox} />);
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

  it("add guest: already_connected shows the neutral line; offline queues it", async () => {
    const { api, mocks, outbox } = flowApi({
      addGuest: vi
        .fn()
        .mockResolvedValueOnce({ ok: true, data: { personId: null, outcome: "already_connected", noContact: false } })
        .mockResolvedValueOnce({ ok: false, code: "offline", retryable: true }),
    });
    const host = render(<HostNightFlow nightId={NIGHT_ID} api={api} outbox={outbox} />);
    await settle();

    async function addSipho() {
      setValue(host.querySelectorAll<HTMLInputElement>('input[type="text"]')[0]!, "Sipho");
      click(host.querySelector<HTMLInputElement>('input[type="checkbox"]')!); // no number
      act(() => {
        host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
      await settle();
    }

    click(button(host, HOST.addGuest));
    await addSipho();
    expect(host.textContent).toContain(GUEST.alreadyConnected);
    expect(host.textContent).not.toContain("Sipho");

    click(button(host, GUEST.addAnother));
    await addSipho();
    expect(host.textContent).toContain(GUEST.queuedTitle("Sipho"));
    expect((await outbox.list()).map((i) => i.kind)).toEqual(["add_guest"]);
    const [first, second] = mocks.addGuest.mock.calls.map((call) => (call[1] as { idempotencyKey: string }).idempotencyKey);
    expect(first).not.toBe(second);
  });
});

// ---------------------------------------------------------------------------
// Unwired screens (no endpoint yet): still render from view-models
// ---------------------------------------------------------------------------

const row: MyPersonRow = {
  personId: "p1",
  displayName: "Lerato M.",
  stage: "assigned",
  dueKind: "overdue",
  dueLabel: "2 days late",
  nextStep: "Send a first message",
  campusColour: "#3E7F2B",
  flags: { optedOut: false, noContact: false, under18: false },
};

function home(ownerRole: "core_team" | "captain", extra: Partial<Parameters<typeof CoreHome>[0]> = {}) {
  return renderToStaticMarkup(
    <CoreHome
      state="ready"
      viewerFirstName="Anri"
      ownerRole={ownerRole}
      activeCount={4}
      overdueCount={1}
      todayCount={0}
      dueNow={[row]}
      thisWeek={[]}
      onOpenPerson={vi.fn()}
      onAddPerson={vi.fn()}
      {...extra}
    />
  );
}

describe("CoreHome (not wired)", () => {
  it("core team see n/5 and the capacity card; captains don't", () => {
    expect(home("core_team")).toContain("4/5");
    expect(home("core_team")).toContain('data-testid="capacity"');
    const captain = home("captain", { activeCount: 12 });
    expect(captain).not.toContain("/5");
    expect(captain).not.toContain('data-testid="capacity"');
  });

  it("empty, loading and error states; never server text", () => {
    expect(home("core_team", { dueNow: [] })).toContain(CORE.emptyTitle);
    expect(home("core_team", { state: "loading" })).toContain('data-testid="skeleton"');
    const error = home("core_team", { state: "error", errorCode: "TypeError: Failed to fetch", lastSaved: { whenLabel: "18:02", rows: [row] } });
    expect(error).not.toContain("TypeError");
    expect(error).toContain("Last saved on this phone · 18:02");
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
    { kind: "stage_changed", from: "assigned", to: "contacted", at: "2026-12-05T07:00:00.000Z" },
    { kind: "owner_changed", from: null, to: "u-anri", at: "2026-12-04T19:00:00.000Z" },
  ],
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
      ...overrides,
    } as unknown as FlowApi & Record<keyof FlowApi, ReturnType<typeof vi.fn>>;
  }

  it("loads GET people/:id and shows the person", async () => {
    const api = personApi();
    const host = render(<PersonFlow personId={PERSON_ID} isCaptain={false} api={api} />);
    await settle();
    expect(api.getPerson).toHaveBeenCalledWith(PERSON_ID);
    expect(host.querySelector("h1")!.textContent).toBe("Lerato Mokoena");
  });

  it("a person that can't be seen shows not_found copy, never server text", async () => {
    const api = personApi({ getPerson: vi.fn(async () => ({ ok: false, code: "not_found", retryable: false, status: 404 })) });
    const host = render(<PersonFlow personId={PERSON_ID} isCaptain={false} api={api} />);
    await settle();
    expect(host.textContent).toContain(hulcErrorMessage("not_found"));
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

describe("HulcChrome (not wired)", () => {
  it("field-only viewers get HULC + Me with HULC active and no department strip", () => {
    const host = render(
      <HulcChrome viewer={{ fieldOnly: true }} onNavigate={vi.fn()}>
        <p>content</p>
      </HulcChrome>
    );
    expect(Array.from(host.querySelectorAll("[data-tab]")).map((t) => t.getAttribute("data-tab"))).toEqual(["hulc", "me"]);
    expect(host.querySelector('[data-tab="hulc"]')!.getAttribute("aria-current")).toBe("page");
    expect(host.textContent?.toLowerCase()).not.toContain("department");
  });

  it("students get School, Finance, Prayer, HULC, Me", () => {
    const host = render(
      <HulcChrome viewer={{ fieldOnly: true }} isSchoolStudent onNavigate={vi.fn()}>
        <p>content</p>
      </HulcChrome>
    );
    expect(Array.from(host.querySelectorAll("[data-tab]")).map((t) => t.textContent)).toEqual(["School", "Finance", "Prayer", "HULC", "Me"]);
  });

  it("staff keep the Hub shell: only the children render", () => {
    const html = renderToStaticMarkup(
      <HulcChrome viewer={{ fieldOnly: false }} onNavigate={vi.fn()}>
        <p>content</p>
      </HulcChrome>
    );
    expect(html).toBe("<p>content</p>");
  });
});

describe("FollowUpCard (not wired)", () => {
  it("shows counts only; the needs-a-role variant has no action", () => {
    expect(renderToStaticMarkup(<FollowUpCard variant="counts" counts={{ waiting: 3, overdue: 1, active: 12 }} onOpen={vi.fn()} />)).toContain(
      FOLLOW_UP_CARD.open
    );
    const html = renderToStaticMarkup(<FollowUpCard variant="needs_role" />);
    expect(html).toContain(FOLLOW_UP_CARD.needsRole);
    expect(html).not.toContain("<button");
  });
});
