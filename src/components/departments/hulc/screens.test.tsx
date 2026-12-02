/** @vitest-environment happy-dom */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  HulcAddGuestResult,
  HulcGapLine,
  HulcNightDetail,
  HulcRoleGrant,
  HulcViewer,
} from "@/lib/hulc/contract";
import type { ApiResult } from "./api";
import { AddGuest } from "./add-guest";
import { CloseNight, mergeGapLines, unresolvedGaps, type CloseNightProps } from "./close-night";
import { CLOSE, CORE, COUNTER_LABEL, FOLLOW_UP_CARD, GUEST, HOST, PERSON, PLACEHOLDER, WHATSAPP_FIRST_MESSAGE } from "./copy";
import { CoreHome } from "./core-home";
import { hulcErrorMessage } from "./errors";
import { FollowUpCard } from "./follow-up-card";
import { HostCounter } from "./host-counter";
import { HostNightFlow, overlayCounts } from "./host-night-flow";
import { HulcChrome } from "./hulc-chrome";
import { createMemoryOutboxStore, createOutbox, sendWithApi } from "./outbox";
import { PersonScreen } from "./person-screen";
import type { MyPersonRow, PersonView } from "./view-models";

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

function viewer(grants: HulcRoleGrant[], extra: Partial<HulcViewer> = {}): HulcViewer {
  return { canUseHulcFollowUp: true, fieldOnly: false, isFfsaAdmin: false, grants, ...extra };
}

function grant(role: HulcRoleGrant["role"]): HulcRoleGrant {
  return { role, scopeType: "campus", scopeId: "c-1", expiresAt: null };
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
        onSet={vi.fn()}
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

  it("a tap sends the new ABSOLUTE value, never a delta", () => {
    const onSet = vi.fn();
    const host = counter({ onSet });
    click(host.querySelector('[aria-label="One more In the room"]')!);
    click(host.querySelector('[aria-label="One less Healed"]')!);
    expect(onSet.mock.calls).toEqual([
      ["in_room", 43],
      ["healed", 5],
    ]);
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

  it("saves HulcAddGuestBody with its idempotency key", () => {
    const onSave = vi.fn();
    const host = guest({ onSave });
    const inputs = host.querySelectorAll<HTMLInputElement>('input[type="text"]');
    setValue(inputs[0]!, "Sipho");
    setValue(host.querySelector<HTMLInputElement>('input[type="tel"]')!, "082 555 0100");
    click(host.querySelector('[data-key="healed"]')!);
    const consent = Array.from(host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')).at(-1)!;
    click(consent);
    act(() => {
      host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(onSave).toHaveBeenCalledWith({
      idempotencyKey: KEY,
      firstName: "Sipho",
      lastName: null,
      whatsapp: "+27825550100",
      responses: ["healed"],
    });
  });

  it("uses they-wording for the six responses", () => {
    expect(guest().textContent).toContain("Gave their life to Jesus");
  });

  it("matched: the already-known banner with the owner's name when there is one", () => {
    const matched: HulcAddGuestResult = { personId: "p", outcome: "matched", noContact: false, ownerName: "Anri K." };
    const html = renderToStaticMarkup(
      <AddGuest state="saved" idempotencyKey={KEY} result={matched} savedName="Sipho" onSave={vi.fn()} onAddAnother={vi.fn()} onBack={vi.fn()} />
    );
    expect(html).toContain(GUEST.matchedTitle("Sipho"));
    expect(html).toContain("Anri K. follows them up.");
    const noOwner = renderToStaticMarkup(
      <AddGuest state="saved" idempotencyKey={KEY} result={{ ...matched, ownerName: null }} savedName="Sipho" onSave={vi.fn()} onAddAnother={vi.fn()} onBack={vi.fn()} />
    );
    expect(noOwner).toContain(GUEST.matchedNoOwner);
  });

  it("created: in the inbox, or with no contact, not", () => {
    const created: HulcAddGuestResult = { personId: "p", outcome: "created", noContact: false, ownerName: null };
    const props = { idempotencyKey: KEY, savedName: "Sipho", onSave: vi.fn(), onAddAnother: vi.fn(), onBack: vi.fn() };
    expect(renderToStaticMarkup(<AddGuest state="saved" result={created} {...props} />)).toContain(GUEST.savedBody);
    expect(renderToStaticMarkup(<AddGuest state="saved" result={{ ...created, noContact: true }} {...props} />)).toContain(
      GUEST.savedNoContact
    );
    expect(renderToStaticMarkup(<AddGuest state="queued" {...props} />)).toContain(GUEST.queuedBody);
  });

  it("server field errors show our sentence", () => {
    const host = guest({ errorCode: "invalid_input", serverFieldKeys: ["whatsapp"] });
    expect(host.querySelector('[data-testid="error-summary"]')!.textContent).toContain(hulcErrorMessage("invalid_phone"));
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
      setCount: vi.fn(async () => ({ ok: true, data: night.counts }) as ApiResult<never>),
      addGuest: vi.fn(async () => ({ ok: true, data: { personId: "p", outcome: "created", noContact: false, ownerName: null } }) as ApiResult<never>),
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

  it("taps update the screen at once and send the latest absolute value", async () => {
    const { api, mocks, outbox } = flowApi();
    const host = render(<HostNightFlow nightId={NIGHT_ID} api={api} outbox={outbox} />);
    await settle();
    click(host.querySelector('[aria-label="One more In the room"]')!);
    click(host.querySelector('[aria-label="One more In the room"]')!);
    expect(host.querySelector('[data-counter="in_room"] output')!.textContent).toBe("44");
    await settle();
    const values = mocks.setCount.mock.calls.map((call) => call[1] as { kind: string; value: number });
    expect(values.at(-1)).toEqual({ kind: "in_room", value: 44 });
    for (const value of values) expect(value.value).toBeGreaterThan(42);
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

  it("add guest: matched shows the known-person banner; offline queues it", async () => {
    const { api, mocks, outbox } = flowApi({
      addGuest: vi
        .fn()
        .mockResolvedValueOnce({ ok: true, data: { personId: "p", outcome: "matched", noContact: false, ownerName: "Anri K." } })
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
    expect(host.textContent).toContain(GUEST.matchedTitle("Sipho"));
    expect(host.textContent).toContain("Anri K. follows them up.");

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

const person: PersonView = {
  id: "p1",
  firstName: "Lerato",
  surname: "M.",
  stage: "contacted",
  campusName: "Example Campus",
  campusColour: "#3E7F2B",
  ownerName: "Anri K.",
  phoneE164: "+27825550100",
  responses: ["recommitted", "need_prayer"],
  nextStep: { label: "Meet for coffee", dueLabel: "Fri" },
  hasPrayerNeed: true,
  story: [{ id: "s1", whenLabel: "Thu 4 Dec", text: "Filled in a card", byName: null }],
  flags: { optedOut: false, noContact: false, under18: false },
};

function personScreen(p: PersonView, v: HulcViewer, extra: Partial<Parameters<typeof PersonScreen>[0]> = {}) {
  return render(
    <PersonScreen
      person={p}
      viewer={v}
      senderName="Anri"
      onRevealPrayer={vi.fn()}
      onLogContact={vi.fn()}
      onMore={vi.fn()}
      onAddNumber={vi.fn()}
      onDidMessage={vi.fn()}
      {...extra}
    />
  );
}

const core = viewer([grant("core_team")]);
const captain = viewer([grant("captain")]);

describe("PersonScreen (not wired)", () => {
  it("keeps the prayer need behind a tap", () => {
    const onRevealPrayer = vi.fn();
    const host = personScreen(person, core, { onRevealPrayer });
    expect(host.querySelector('[data-testid="prayer"]')!.textContent).toContain(PERSON.prayerReveal);
    click(button(host, PERSON.prayerReveal));
    expect(onRevealPrayer).toHaveBeenCalled();
  });

  it("the WhatsApp sheet shows the placeholder message with its label and a wa.me link", () => {
    expect(WHATSAPP_FIRST_MESSAGE.status).toBe(PLACEHOLDER);
    const host = personScreen(person, core);
    click(button(host, PERSON.whatsapp));
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector('[data-testid="placeholder-label"]')!.textContent).toBe(PERSON.placeholderLabel);
    expect(dialog.querySelector("a")!.getAttribute("href")).toMatch(/^https:\/\/wa\.me\/27825550100\?text=Hi%20Lerato/);
  });

  it("opted out: do-not-contact banner, WhatsApp off, no number", () => {
    const host = personScreen({ ...person, flags: { optedOut: true, noContact: false, under18: false } }, core);
    expect(host.querySelector('[data-testid="do-not-contact"]')).not.toBeNull();
    expect(button(host, PERSON.whatsapp).disabled).toBe(true);
    expect(host.textContent).not.toContain("+27 82 555 0100");
  });

  it("under 18: hidden from core team; captains see the guardian, no answers, no prayer", () => {
    const minorPerson = { ...person, phoneE164: null, flags: { optedOut: false, noContact: false, under18: true }, guardian: { name: "Mrs M.", phoneE164: "+27835550101" } };
    expect(personScreen(minorPerson, core).textContent).toContain(PERSON.under18Hidden);
    const host = personScreen(minorPerson, captain);
    expect(host.querySelector('[data-testid="guardian"]')!.textContent).toContain("+27 83 555 0101");
    expect(host.querySelector('[data-testid="prayer"]')).toBeNull();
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
