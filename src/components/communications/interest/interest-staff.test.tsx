/** @vitest-environment happy-dom */
import { act, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createInterestClient } from "@/lib/interest/client";
import { defaultFormDefinition, type InterestPageWithCounts, type InterestQuestion } from "@/lib/interest/types";
import { InterestPageDetail } from "./interest-page-detail";
import { InterestPagesList } from "./interest-pages-list";
import { LabelStep } from "./label-step";
import { QuestionsEditor } from "./questions-editor";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
function render(el: ReactElement) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(el));
  return host;
}
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const PAGE: InterestPageWithCounts = {
  id: "p1", slug: "send-night-durban-2026", labelId: "l1", labelName: "Send Night Durban 2026 Interest", title: "Send Night Durban 2026: Interest", blurb: null, coverImageUrl: null,
  formDefinition: { ...defaultFormDefinition(), questions: [{ id: "q1", type: "text", label: "Which city?", required: false }] },
  opensAt: null, closesAt: null, isClosed: false, createdAt: "2026-12-01T08:00:00Z", updatedAt: "2026-12-01T08:00:00Z",
  state: "open", signupCount: 2, keepUpdatedCount: 1,
};

describe("QuestionsEditor", () => {
  function Harness({ initial }: { initial: InterestQuestion[] }) {
    const [qs, setQs] = useState(initial);
    return (<><QuestionsEditor questions={qs} onChange={setQs} /><pre data-out>{JSON.stringify(qs.map((q) => q.id))}</pre></>);
  }
  it("adds, reorders and removes questions", () => {
    const el = render(<Harness initial={[{ id: "q1", type: "text", label: "A", required: false }]} />);
    const out = () => JSON.parse(el.querySelector("[data-out]")!.textContent!);
    act(() => (Array.from(el.querySelectorAll("button")).find((b) => /add another question/i.test(b.textContent!)) as HTMLButtonElement).click());
    expect(out()).toEqual(["q1", "q2"]);
    act(() => (el.querySelector('[aria-label="Move question 2 up"]') as HTMLButtonElement).click());
    expect(out()).toEqual(["q2", "q1"]);
    act(() => (el.querySelector('[aria-label="Remove question 1"]') as HTMLButtonElement).click());
    expect(out()).toEqual(["q1"]);
  });
});

describe("InterestPagesList", () => {
  it("shows a calm 'not available yet' when the route isn't there", async () => {
    const el = render(<InterestPagesList canManage client={createInterestClient(async () => new Response("", { status: 404 }))} />);
    await flush();
    expect(el.textContent).toMatch(/Not available yet/);
  });
  it("hides New sign-up page from viewers", async () => {
    const el = render(<InterestPagesList canManage={false} client={createInterestClient(async () => json(200, { pages: [PAGE] }))} />);
    await flush();
    expect(el.textContent).toContain(PAGE.title);
    expect(el.textContent).not.toMatch(/New sign-up page/);
  });
});

describe("InterestPageDetail", () => {
  const client = createInterestClient(async (url) =>
    url.includes("/signups")
      ? json(200, { signups: [{ id: "s1", pageId: "p1", contactId: "c1", firstName: "Thandi", lastName: "Example", email: "thandi@example.com", phone: null, answers: { q1: "Durban" }, keepUpdated: true, consentText: "Keep me updated about this", source: "whatsapp", createdAt: "2026-12-03T08:00:00Z" }], total: 1 })
      : json(200, { page: PAGE })
  );
  it("lists sign-ups with their answers and offers export", async () => {
    const el = render(<InterestPageDetail pageId="p1" canManage canMessage identities={[]} client={client} />);
    await flush();
    expect(el.textContent).toContain("Thandi Example");
    expect(el.textContent).toContain("Which city?");
    expect(el.textContent).toContain("Durban");
    expect(el.textContent).toMatch(/via whatsapp/);
    expect(el.querySelector('a[href="/api/communications/interest-pages/p1/export"]')?.textContent).toMatch(/Download CSV/);
    expect(el.textContent).toMatch(/Message these people/);
  });
  it("closes through POST …/:id/close", async () => {
    const calls: string[] = [];
    const c = createInterestClient(async (url, init) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.endsWith("/close")) return json(200, { page: { ...PAGE, isClosed: true, state: "closed" } });
      return url.includes("/signups") ? json(200, { signups: [], total: 0 }) : json(200, { page: PAGE });
    });
    const prev = window.confirm;
    window.confirm = () => true;
    const el = render(<InterestPageDetail pageId="p1" canManage canMessage={false} identities={[]} client={c} />);
    await flush();
    await act(async () => (Array.from(el.querySelectorAll("button")).find((b) => /Close sign-ups now/.test(b.textContent!)) as HTMLButtonElement).click());
    await flush();
    expect(calls).toContain("POST /api/communications/interest-pages/p1/close");
    expect(el.textContent).toMatch(/Reopen sign-ups/);
    window.confirm = prev;
  });
  it("warns in Message these people that some sign-ups didn't tick", async () => {
    const el = render(<InterestPageDetail pageId="p1" canManage canMessage identities={[]} client={client} initialOpen="message" />);
    await flush();
    expect(el.querySelector("[data-consent-caution]")?.textContent).toMatch(/1 person on this label didn't tick/);
  });
  it("hides Edit, Close and Message for read-only staff", async () => {
    const el = render(<InterestPageDetail pageId="p1" canManage={false} canMessage={false} identities={[]} client={client} />);
    await flush();
    expect(el.textContent).not.toMatch(/Edit page|Close sign-ups|Message these people/);
  });
});

describe("LabelStep", () => {
  it("names a new label without calling any API (the server creates it with the page)", () => {
    const onNewName = vi.fn();
    const el = render(<LabelStep labels={[{ id: "l1", name: "Missions Trips", color: null }]} selectedId="" newName="" onSelect={() => {}} onNewName={onNewName} canCreate />);
    const input = el.querySelector('input[placeholder^="e.g. Send Night Durban"]') as HTMLInputElement;
    act(() => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, " Send Night Interest ");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => (el.querySelector('[aria-label="Use this new label"]') as HTMLButtonElement).click());
    expect(onNewName).toHaveBeenCalledWith("Send Night Interest");
  });
  it("picks the existing label when the new name matches one", () => {
    const onSelect = vi.fn();
    const onNewName = vi.fn();
    const el = render(<LabelStep labels={[{ id: "l1", name: "Missions Trips", color: null }]} selectedId="" newName="" onSelect={onSelect} onNewName={onNewName} canCreate />);
    const input = el.querySelector('input[placeholder^="e.g. Send Night Durban"]') as HTMLInputElement;
    act(() => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, "missions trips");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => (el.querySelector('[aria-label="Use this new label"]') as HTMLButtonElement).click());
    expect(onSelect).toHaveBeenCalledWith("l1");
    expect(onNewName).not.toHaveBeenCalled();
  });
});
