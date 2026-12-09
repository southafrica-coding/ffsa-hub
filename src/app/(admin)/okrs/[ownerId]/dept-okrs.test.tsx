/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { OkrCycle, OkrKeyResult, OkrObjective } from "@/types/okrs";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh, back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/okrs/m1",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { DeptOkrs, type DeptInfo } from "./dept-okrs";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = "2026-11-30T10:00:00.000Z";
const daysAgo = (d: number) => new Date(Date.parse(NOW) - d * 86_400_000).toISOString();

function kr(id: string, position: number, over: Partial<OkrKeyResult> = {}): OkrKeyResult {
  return {
    id,
    objective_id: "o1",
    position,
    label: null,
    description: `Key result ${id}`,
    notes: null,
    timeline: null,
    owner_note: "Somebody Specific",
    metric_unit: null,
    metric_start: null,
    metric_target: null,
    current_status: "in_progress",
    current_value: null,
    last_checkin_at: daysAgo(43),
    ...over,
  };
}

const objectives: OkrObjective[] = [
  {
    id: "o1",
    cycle_id: "c1",
    scope: "ministry",
    staff_ministry_id: "m1",
    okr_team_id: null,
    subcategory_id: null,
    owner_user_id: "person-1",
    position: 1,
    title: "Local impact : Everything the gym builds reaches the town.",
    description: null,
    notes: null,
    owner_note: "Somebody Specific",
    timeline: null,
    is_archived: false,
    okr_key_results: [
      kr("k1", 1, { description: "Grow local members by 25", metric_start: 0, metric_target: 25, metric_unit: "members", current_value: 9 }),
      kr("k2", 2, { description: "Fund three partners", current_status: "stuck" }),
      kr("k3", 3, { description: "Start an onboarding system", current_status: "not_started", last_checkin_at: null }),
    ],
  },
];

const cycle: OkrCycle = { id: "c1", name: "2026", slug: "2026", starts_on: "2026-01-01", ends_on: "2026-12-31", is_current: true };
const dept: DeptInfo = { name: "Gym", kind: "ministry", cluster: "outward", leaders: ["Pieter V", "Anna K"] };

let root: Root | null = null;
let host: HTMLDivElement | null = null;
const calls: { url: string; method: string; body: unknown }[] = [];
let postStatus = 200;

beforeEach(() => {
  calls.length = 0;
  postStatus = 200;
  refresh.mockClear();
  globalThis.fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (url.endsWith("/history")) {
      return new Response(
        JSON.stringify({
          entries: [
            {
              kind: "checkin",
              at: daysAgo(43),
              author: "Anna Kruger",
              checkin: { id: "ci1", key_result_id: "k2", checkin_on: daysAgo(43).slice(0, 10), status: "stuck", value: null, comment: "Waiting on the board.", author_id: "u1", created_at: daysAgo(43) },
            },
          ],
          truncated: false,
        }),
        { status: 200 }
      );
    }
    if (url.endsWith("/checkins") && method === "POST") {
      if (postStatus !== 200) return new Response(JSON.stringify({ error: "relation okr_checkins violates SECRET" }), { status: postStatus });
      return new Response(JSON.stringify({ success: true, checkin: { created_at: NOW } }), { status: 200 });
    }
    return new Response("{}", { status: 404 });
  }) as unknown as typeof fetch;
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  document.body.innerHTML = "";
});

function render(props: Partial<React.ComponentProps<typeof DeptOkrs>> = {}) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <DeptOkrs
        dept={dept}
        cycle={cycle}
        cycles={[cycle]}
        objectives={objectives}
        canEdit
        canEditOwner
        ministryId="m1"
        teamId={null}
        loadError={false}
        nowIso={NOW}
        {...props}
      />
    )
  );
}

const flush = async () => {
  for (let i = 0; i < 5; i++) await act(async () => await new Promise((r) => setTimeout(r, 0)));
};

function button(text: string | RegExp): HTMLButtonElement {
  const all = Array.from(document.querySelectorAll("button"));
  const b = all.find((el) => (typeof text === "string" ? el.textContent?.trim() === text : text.test(el.textContent ?? "")));
  if (!b) throw new Error(`no button ${text}`);
  return b as HTMLButtonElement;
}

describe("DeptOkrs board", () => {
  it("shows the department, its leaders and coded key results, and no per-person owner", () => {
    render();
    const text = document.body.textContent ?? "";
    expect(text).toContain("Department · Outward mission");
    expect(text).toContain("Department leaders");
    expect(text).toContain("Pieter V · Anna K");
    expect(text).toContain("Local impact");
    expect(text).toContain("Everything the gym builds reaches the town.");
    expect(text).toContain("1.2");
    expect(text).toContain("0 of 3 complete");
    expect(text).not.toContain("Somebody Specific");
    expect(document.querySelector("[data-dept='outward']")).not.toBeNull();
  });

  it("nudges a check-in when the department has gone quiet", () => {
    render();
    expect(document.body.textContent).toContain("Gym’s last department update was 6 weeks ago");
    expect(document.body.textContent).toContain("1 key result has never had an update.");
  });

  it("filters to stuck key results and back", () => {
    render();
    act(() => button(/^Stuck/).click());
    expect(document.body.textContent).toContain("Fund three partners");
    expect(document.body.textContent).not.toContain("Grow local members by 25");
    act(() => button(/^All/).click());
    expect(document.body.textContent).toContain("Grow local members by 25");
  });

  it("shows a load error without any server text", () => {
    render({ loadError: true });
    expect(document.body.textContent).toContain("Gym’s OKRs didn’t load");
    act(() => button("Try again").click());
    expect(refresh).toHaveBeenCalled();
  });

  it("is read-only for readers: no nudge, no post form", async () => {
    render({ canEdit: false, canEditOwner: false });
    expect(document.body.textContent).not.toContain("monthly check-in");
    act(() => button(/Fund three partners/).click());
    await flush();
    expect(document.querySelector("[role=dialog]")).not.toBeNull();
    expect(document.body.textContent).not.toContain("Post Gym update");
    expect(document.body.textContent).toContain("Only Gym’s leaders and admins can post updates.");
  });
});

describe("key result sheet", () => {
  it("posts a department update with the picked status and shows it posted", async () => {
    render();
    act(() => button(/Fund three partners/).click());
    await flush();
    const dialog = document.querySelector("[role=dialog]")!;
    expect(dialog.textContent).toContain("Local impact · KR 1.2");
    expect(dialog.textContent).toContain("Gym update");
    expect(dialog.textContent).toContain("Posted by Anna K");
    act(() => (Array.from(dialog.querySelectorAll("[role=radio]")).find((b) => b.textContent === "Moving forward") as HTMLButtonElement).click());
    act(() => button("Waiting on someone").click());
    await act(async () => button("Post Gym update").click());
    await flush();
    const post = calls.find((c) => c.method === "POST");
    expect(post?.url).toBe("/api/okrs/key-results/k2/checkins");
    expect(post?.body).toEqual({ status: "moving_forward", value: null, comment: "Waiting on someone." });
    expect(Object.keys(post!.body as object)).not.toContain("owner_user_id");
    expect(dialog.textContent).toContain("Posted as a Gym update.");
    expect(refresh).toHaveBeenCalled();
  });

  it("maps a failed post to our own words, never the server's", async () => {
    postStatus = 500;
    render();
    act(() => button(/Fund three partners/).click());
    await flush();
    await act(async () => button("Post Gym update").click());
    await flush();
    const alert = document.querySelector("[role=dialog] [role=alert]");
    expect(alert?.textContent).toBe("Something went wrong saving that update. Try again.");
    expect(document.body.textContent).not.toContain("SECRET");
  });

  it("closes on Escape", async () => {
    render();
    act(() => button(/Fund three partners/).click());
    await flush();
    act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(document.querySelector("[role=dialog]")).toBeNull();
  });
});

describe("tracked figures are carried, never wiped", () => {
  it("a blank sheet field posts the current figure and the instant update keeps it", async () => {
    render();
    act(() => button(/Grow local members by 25/).click());
    await flush();
    const dialog = document.querySelector("[role=dialog]")!;
    expect(dialog.textContent).toContain("9 of 25 members");
    expect((dialog.querySelector("input") as HTMLInputElement).value).toBe("");
    await act(async () => button("Post Gym update").click());
    await flush();
    const post = calls.find((c) => c.method === "POST");
    expect(post?.url).toBe("/api/okrs/key-results/k1/checkins");
    expect(post?.body).toMatchObject({ value: 9 });
    expect(dialog.textContent).toContain("Posted as a Gym update.");
    expect(dialog.textContent).toContain("9 of 25 members");
  });

  it("a typed figure replaces it", async () => {
    render();
    act(() => button(/Grow local members by 25/).click());
    await flush();
    const input = document.querySelector("[role=dialog] input") as HTMLInputElement;
    act(() => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, "14");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => button("Post Gym update").click());
    await flush();
    expect(calls.find((c) => c.method === "POST")?.body).toMatchObject({ value: 14 });
  });

  it("the guided check-in posts the current figure", async () => {
    render();
    act(() => button(/Start Gym check-in/).click());
    await flush();
    await act(async () => button(/Post and next/).click()); // k2, stuck, no figure
    await flush();
    act(() => button("Skip").click()); // k3, never updated
    await flush();
    expect(document.body.textContent).toContain("Grow local members by 25");
    await act(async () => button(/Post and finish/).click()); // k1, 9 of 25
    await flush();
    const posts = calls.filter((c) => c.method === "POST");
    expect(posts.map((p) => [p.url, (p.body as { value: unknown }).value])).toEqual([
      ["/api/okrs/key-results/k2/checkins", null],
      ["/api/okrs/key-results/k1/checkins", 9],
    ]);
  });
});

describe("guided department check-in", () => {
  it("walks stuck first, posts, and finishes with a summary", async () => {
    render();
    act(() => button(/Start Gym check-in/).click());
    await flush();
    expect(document.body.textContent).toContain("1 of 3");
    expect(document.body.textContent).toContain("Fund three partners");
    expect(document.body.textContent).toContain("Last Gym update: Stuck, 6 weeks ago");
    act(() => (Array.from(document.querySelectorAll("[role=radio]")).find((b) => b.textContent?.startsWith("Moving forward")) as HTMLButtonElement).click());
    await act(async () => button(/Post and next/).click());
    await flush();
    expect(document.body.textContent).toContain("2 of 3");
    expect(document.body.textContent).toContain("Start an onboarding system");
    act(() => button("Skip").click());
    await flush();
    act(() => button("Skip").click());
    await flush();
    const text = document.body.textContent ?? "";
    expect(text).toContain("Gym check-in done");
    expect(text).toContain("1 key result reviewed");
    expect(text).toContain("What moved");
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
    act(() => button("Back to Gym").click());
    expect(document.body.textContent).toContain("Local impact");
  });

  it("keys 1–5 pick a choice", async () => {
    render();
    act(() => button(/Start Gym check-in/).click());
    await flush();
    act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "4" })));
    const checked = document.querySelector("[role=radio][aria-checked=true]");
    expect(checked?.textContent).toContain("Complete");
  });
});
