/** @vitest-environment happy-dom */
import { act, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createInterestClient } from "@/lib/interest/client";
import { defaultFormDefinition, type InterestPage, type InterestQuestion } from "@/lib/interest/types";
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

const PAGE: InterestPage = {
  id: "p1", slug: "send-night-durban-2026", label_id: "l1", title: "Send Night Durban 2026: Interest", blurb: null, cover_image_url: null,
  form_definition: { ...defaultFormDefinition(), questions: [{ id: "q1", type: "text", label: "Which city?", required: false }] },
  opens_at: null, closes_at: null, is_closed: false, created_at: "2026-12-01T08:00:00Z", updated_at: "2026-12-01T08:00:00Z",
  label: { id: "l1", name: "Send Night Durban 2026 Interest", color: null }, signup_count: 2, keep_updated_count: 1,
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
      ? json(200, { signups: [{ id: "s1", page_id: "p1", answers: { q1: "Durban" }, keep_updated: true, source: "whatsapp", created_at: "2026-12-03T08:00:00Z", updated_at: "", contact: { id: "c1", first_name: "Thandi", last_name: "Example", email: "thandi@example.com", phone: null } }], total: 1, nextCursor: null })
      : json(200, { page: PAGE })
  );
  it("lists sign-ups with their answers and offers export", async () => {
    const el = render(<InterestPageDetail pageId="p1" canManage canMessage identities={[]} client={client} />);
    await flush();
    expect(el.textContent).toContain("Thandi Example");
    expect(el.textContent).toContain("Which city?");
    expect(el.textContent).toContain("Durban");
    expect(el.textContent).toMatch(/via whatsapp/);
    expect(el.textContent).toMatch(/Download CSV/);
    expect(el.textContent).toMatch(/Message these people/);
  });
  it("hides Edit, Close and Message for read-only staff", async () => {
    const el = render(<InterestPageDetail pageId="p1" canManage={false} canMessage={false} identities={[]} client={client} />);
    await flush();
    expect(el.textContent).not.toMatch(/Edit page|Close sign-ups|Message these people/);
  });
});

describe("LabelStep", () => {
  it("hides Create after a 403 and shows plain copy", async () => {
    const client = createInterestClient(async () => json(403, { error: "You don't have permission (server text)" }));
    const el = render(<LabelStep labels={[]} selectedId="" onSelect={() => {}} canCreate client={client} onCreated={() => {}} />);
    const input = el.querySelector('input[placeholder^="e.g. Send Night Durban"]') as HTMLInputElement;
    act(() => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, "New label");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => (el.querySelector('[aria-label="Create label"]') as HTMLButtonElement).click());
    await flush();
    expect(el.querySelector('[aria-label="Create label"]')).toBeNull();
    expect(el.textContent).toMatch(/can't create labels/);
    expect(el.textContent).not.toContain("server text");
  });
});
