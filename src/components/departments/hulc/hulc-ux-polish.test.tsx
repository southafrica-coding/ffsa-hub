/** @vitest-environment happy-dom */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HulcMyPerson, HulcPersonDetail } from "@/lib/hulc/contract";
import { CoreHome, matchesMyPeopleSearch } from "./core-home";
import { PersonFlow, appendStoryEntries, contactStoryEntries, stageStoryEntries } from "./person-flow";
import { PERSON } from "./copy";

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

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

async function settle() {
  for (let i = 0; i < 12; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 5));
    });
  }
}

function click(el: Element) {
  act(() => (el as HTMLElement).click());
}

function button(host: ParentNode, text: string): HTMLButtonElement {
  const found = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === text);
  if (!found) throw new Error(`no button ${text}`);
  return found;
}

function setInput(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  act(() => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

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

const people = [
  mine("p1"),
  mine("p2", { displayName: "Sipho D.", nextStep: "Coffee on Friday", stage: "contacted" }),
  mine("p3", { displayName: "Thandi K.", stage: "rooted" }),
];

describe("HULC Your people search", () => {
  it("matches name, next step, stage and status, all words required", () => {
    expect(matchesMyPeopleSearch(people[1], "sipho")).toBe(true);
    expect(matchesMyPeopleSearch(people[1], "COFFEE")).toBe(true);
    expect(matchesMyPeopleSearch(people[2], "rooted")).toBe(true);
    expect(matchesMyPeopleSearch(people[1], "sipho coffee")).toBe(true);
    expect(matchesMyPeopleSearch(people[0], "sipho")).toBe(false);
    expect(matchesMyPeopleSearch(people[0], "")).toBe(true);
  });

  it("filters the list instantly, shows a clear button and a helpful empty state", () => {
    const host = render(<CoreHome state="ready" capped={false} people={people} />);
    const input = host.querySelector<HTMLInputElement>('[data-testid="my-people-search"]')!;
    expect(input).not.toBeNull();
    expect(host.querySelectorAll("[data-person]")).toHaveLength(3);

    setInput(input, "sipho");
    const shown = Array.from(host.querySelectorAll("[data-person]")).map((el) => el.getAttribute("data-person"));
    expect(shown).toEqual(["p2"]);
    expect(host.querySelector('[data-testid="my-people-match-count"]')?.textContent).toContain("1 of 3");

    const clear = host.querySelector<HTMLButtonElement>('button[aria-label="Clear search"]')!;
    expect(clear).not.toBeNull();
    click(clear);
    expect(host.querySelectorAll("[data-person]")).toHaveLength(3);

    setInput(input, "zzz");
    expect(host.querySelectorAll("[data-person]")).toHaveLength(0);
    const empty = host.querySelector('[data-testid="my-people-no-match"]')!;
    expect(empty.textContent).toContain("No one matches");
    click(button(empty, "Clear search"));
    expect(host.querySelectorAll("[data-person]")).toHaveLength(3);
  });
});

const person: HulcPersonDetail = {
  id: "p-1",
  stage: "contacted",
  sideState: null,
  ownerUserId: "u-anri",
  nextStep: "Meet for coffee",
  nextStepAt: null,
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
  responses: [],
  optedOut: false,
  contact: { whatsapp: "+27825550100", email: null, guardianName: null, guardianWhatsapp: null, guardianRelationship: null },
  whatsappLink: null,
  prayerNeeds: null,
  timeline: [
    { kind: "owner_changed", from: null, to: "u-anri", at: "2026-12-04T19:00:00.000Z", actorName: null, fromName: null, toName: null },
  ],
  campusName: "Example Campus",
  ownerName: "Anri K.",
};

describe("HULC Their story live refresh", () => {
  it("adds story entries newest first and leaves a hidden story hidden", () => {
    const entries = contactStoryEntries(person, { ...person }, { channel: "whatsapp" }, "2026-12-06T10:00:00.000Z");
    const next = appendStoryEntries(person, entries);
    expect(next.timeline?.[0].kind).toBe("contact_logged");
    expect(next.timeline).toHaveLength(2);
    expect(appendStoryEntries({ ...person, timeline: null }, entries).timeline).toBeNull();
    expect(stageStoryEntries(person, { stage: "met_up" }, "2026-12-06T10:00:00.000Z")[0]).toMatchObject({
      kind: "stage_changed",
      from: "contacted",
      to: "met_up",
    });
  });

  it("logging contact adds it to Their story straight away, without a reload", async () => {
    const state = { id: "p-1", stage: "contacted" as const, sideState: null, ownerUserId: "u-anri", nextStep: "Meet for coffee", nextStepAt: null };
    const api = {
      getPerson: vi.fn(async () => ({ ok: true, data: person })),
      setStage: vi.fn(async () => ({ ok: true, data: state })),
      setNextStep: vi.fn(async () => ({ ok: true, data: state })),
      logContact: vi.fn(async () => ({ ok: true, data: { contactLogId: "l1", person: state } })),
      reverseOptOut: vi.fn(async () => ({ ok: true, data: state })),
      unassign: vi.fn(async () => ({ ok: true, data: { id: "p-1", ownerUserId: null, stage: "new" } })),
    };
    const host = render(<PersonFlow personId="p-1" isCaptain={false} api={api as never} />);
    await settle();
    expect(host.querySelector('[data-testid="story"]')!.textContent).not.toContain("Contact logged");
    click(button(host, PERSON.logContact));
    const dialog = document.querySelector('[role="dialog"]')!;
    click(dialog.querySelector('input[type="radio"]')!);
    await act(async () => {
      dialog.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle();
    expect(api.logContact).toHaveBeenCalled();
    expect(api.getPerson).toHaveBeenCalledTimes(1);
    const story = host.querySelector('[data-testid="story"]')!;
    expect(story.textContent).toContain("Contact logged");
    expect(story.querySelector("li")!.textContent).toContain("Contact logged");
  });

  it("changing stage adds a Stage changed entry to Their story", async () => {
    const state = { id: "p-1", stage: "met_up" as const, sideState: null, ownerUserId: "u-anri", nextStep: null, nextStepAt: null };
    const api = {
      getPerson: vi.fn(async () => ({ ok: true, data: person })),
      setStage: vi.fn(async () => ({ ok: true, data: state })),
      setNextStep: vi.fn(async () => ({ ok: true, data: state })),
      logContact: vi.fn(async () => ({ ok: true, data: { contactLogId: "l1", person: state } })),
      reverseOptOut: vi.fn(async () => ({ ok: true, data: state })),
      unassign: vi.fn(async () => ({ ok: true, data: { id: "p-1", ownerUserId: null, stage: "new" } })),
    };
    const host = render(<PersonFlow personId="p-1" isCaptain={false} api={api as never} />);
    await settle();
    click(button(host, PERSON.more));
    const dialog = document.querySelector('[role="dialog"]')!;
    click(dialog.querySelector('input[value="met_up"]')!);
    await act(async () => {
      dialog.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle();
    expect(host.querySelector('[data-testid="story"]')!.textContent).toContain("Stage changed");
  });
});

describe("HULC Assign button and sheet Save placement", () => {
  const css = readFileSync(path.resolve(__dirname, "hulc.module.css"), "utf8");

  it("keeps inbox action labels such as Assign on one line", () => {
    const rule = css.slice(css.indexOf(".buttonRow > *"));
    expect(rule.slice(0, rule.indexOf("}"))).toContain("white-space: nowrap");
    const row = css.slice(css.lastIndexOf(".buttonRow {"));
    expect(row.slice(0, row.indexOf("}"))).toContain("flex-wrap: wrap");
  });

  it("pins the sheet Save button in a sticky footer", async () => {
    const footer = css.slice(css.indexOf(".sheetFooter {"));
    const body = footer.slice(0, footer.indexOf("}"));
    expect(body).toContain("position: sticky");
    expect(body).toContain("bottom:");

    const api = {
      getPerson: vi.fn(async () => ({ ok: true, data: person })),
      setStage: vi.fn(),
      setNextStep: vi.fn(),
      logContact: vi.fn(),
      reverseOptOut: vi.fn(),
      unassign: vi.fn(),
    };
    const host = render(<PersonFlow personId="p-1" isCaptain={false} api={api as never} />);
    await settle();
    click(button(host, PERSON.logContact));
    const dialog = document.querySelector('[role="dialog"]')!;
    const foot = dialog.querySelector('[data-testid="sheet-footer"]')!;
    expect(foot).not.toBeNull();
    const save = foot.querySelector('button[type="submit"]')!;
    expect(save.textContent).toBe(PERSON.save);
    expect(save.className).toContain("primary");
  });
});

describe("HULC P2 polish", () => {
  it("does not repeat the Follow-up eyebrow above Your people", () => {
    const src = readFileSync(path.resolve(__dirname, "core-home.tsx"), "utf8");
    expect(src).not.toContain("eyebrow={CORE.eyebrow}");
    const home = readFileSync(path.resolve(__dirname, "follow-up-home.tsx"), "utf8");
    expect(home).toContain("eyebrow={HOME.eyebrow}");
  });

  it("keeps connect card text inputs at least 44px tall", () => {
    const parts = readFileSync(path.resolve(__dirname, "parts.tsx"), "utf8");
    expect(parts).toContain('cx(styles.input, "min-h-11"');
    const css = readFileSync(path.resolve(__dirname, "hulc.module.css"), "utf8");
    const input = css.slice(css.indexOf(".input {"));
    const min = input.slice(0, input.indexOf("}")).match(/min-height:\s*(\d+)px/);
    expect(Number(min?.[1])).toBeGreaterThanOrEqual(44);
  });
});
