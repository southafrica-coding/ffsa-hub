/** @vitest-environment happy-dom */
import { act, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ pathname: "/missio/sundays", refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ refresh: nav.refresh, push: vi.fn(), replace: vi.fn() }),
}));

import { OpenLinkCard } from "./open-link-card";
import { openLinkView } from "./open-link";
import { RunSheetView } from "./run-sheet-view";
import { EXAMPLE_RUN_SHEET } from "./run-sheet.fixtures";
import type { RunSheetState } from "./run-sheet-state";
import { SundaysTabs } from "./sundays-tabs";
import { SundaysShell } from "./sundays-shell";
import { activeSundaysTab, firstSearchParam, sundaysPersistedTab, sundaysTabsFor, volunteersFeedbackRedirect } from "./tabs-model";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function render(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  cleanups.push(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  return host;
}

describe("tabs model", () => {
  it("gives pastors all four tabs and others This Sunday and Run sheet", () => {
    expect(sundaysTabsFor({ pastor: true, feedback: true }).map((tab) => tab.key)).toEqual([
      "this-sunday",
      "run-sheet",
      "volunteers",
      "feedback",
    ]);
    expect(sundaysTabsFor({ pastor: true, feedback: false }).map((tab) => tab.key)).toEqual([
      "this-sunday",
      "run-sheet",
      "volunteers",
    ]);
    expect(sundaysTabsFor({ pastor: false, feedback: true }).map((tab) => tab.key)).toEqual(["this-sunday", "run-sheet"]);
  });

  it("maps paths to tabs, and the roster to none", () => {
    expect(activeSundaysTab("/missio/sundays")).toBe("this-sunday");
    expect(activeSundaysTab("/missio/sundays/")).toBe("this-sunday");
    expect(activeSundaysTab("/missio/sundays/run-sheet")).toBe("run-sheet");
    expect(activeSundaysTab("/missio/sundays/volunteers/form")).toBe("volunteers");
    expect(activeSundaysTab("/missio/sundays/feedback?x=1")).toBe("feedback");
    expect(activeSundaysTab("/missio/sundays/team/123")).toBeNull();
    expect(activeSundaysTab("/missio/people")).toBeNull();
  });
});

describe("SundaysTabs", () => {
  it("renders links with the current tab marked, and a short Feedback label", async () => {
    nav.pathname = "/missio/sundays/feedback";
    const host = await render(<SundaysTabs tabs={["this-sunday", "run-sheet", "volunteers", "feedback"]} />);
    const links = [...host.querySelectorAll("a")];
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/missio/sundays",
      "/missio/sundays/run-sheet",
      "/missio/sundays/volunteers",
      "/missio/sundays/feedback",
    ]);
    const feedback = host.querySelector("[data-testid=sundays-tab-feedback]")!;
    expect(feedback.getAttribute("aria-current")).toBe("page");
    expect(feedback.textContent).toContain("Team feedback");
    expect(feedback.textContent).toContain("Feedback");
    expect(host.querySelectorAll("[aria-current=page]")).toHaveLength(1);
  });

  it("shows a team leader only This Sunday and Run sheet", async () => {
    nav.pathname = "/missio/sundays/run-sheet";
    const host = await render(<SundaysTabs tabs={["this-sunday", "run-sheet"]} />);
    expect([...host.querySelectorAll("a")].map((link) => link.textContent)).toEqual(["This Sunday", "Run sheet"]);
  });

  it("hides on the team roster", async () => {
    nav.pathname = "/missio/sundays/team/1";
    const host = await render(<SundaysTabs tabs={["this-sunday", "run-sheet"]} />);
    expect(host.querySelector("[data-testid=sundays-tabs]")).toBeNull();
  });
});

describe("RunSheetView", () => {
  it("renders the plan: times, both stamps, dividers, keys, lengths and clocks", async () => {
    const host = await render(<RunSheetView state={{ kind: "ok", sheet: EXAMPLE_RUN_SHEET }} />);
    expect(host.querySelector("h1")?.textContent).toBe("Sunday Gathering");
    expect(host.querySelector("[data-testid=run-sheet-times]")?.textContent).toContain("Sat 14:00–15:30");
    const stamps = host.querySelector("[data-testid=run-sheet-stamps]")?.textContent;
    expect(stamps).toContain("Updated in Planning Center 2 Dec 2026, 11:05 SAST");
    expect(stamps).toContain("Synced 2 Dec 2026, 14:37 SAST");
    expect(host.querySelector("[data-testid=run-sheet-total]")?.textContent).toBe("Service 54 min recorded");
    expect(host.querySelector("[data-testid=run-sheet-header-h-2]")?.textContent).toBe("Worship");
    expect(host.querySelector("[data-testid=run-sheet-item-s-1]")?.textContent).toContain("G");
    expect(host.querySelector("[data-testid=run-sheet-clock-pre-1]")?.textContent).toBe("08:15");
    expect(host.querySelector("[data-testid=run-sheet-clock-d-3]")?.textContent).toBe("");
    expect(host.querySelector("[data-testid=run-sheet-item-d-3]")?.textContent).toContain("No length");
    expect(host.querySelector("[data-testid=run-sheet-clock-d-4]")?.textContent).toBe("≈09:20");
    expect(host.querySelector("[data-testid=run-sheet-approx-hint]")).toBeTruthy();
    expect([...host.querySelectorAll("h2")].map((h) => h.textContent)).toEqual([
      "Before the service",
      "During the service",
      "After the service",
    ]);
  });

  it("drops the PCO update time when it is null, keeping the sync time", async () => {
    const sheet = { ...EXAMPLE_RUN_SHEET, plan: { ...EXAMPLE_RUN_SHEET.plan, updatedAt: null } };
    const host = await render(<RunSheetView state={{ kind: "ok", sheet }} />);
    expect(host.querySelector("[data-testid=run-sheet-stamps]")?.textContent).toBe("Synced 2 Dec 2026, 14:37 SAST");
  });

  it.each([
    ["loading", "Loading this Sunday’s run sheet…"],
    ["no_upcoming_plan", "No run sheet yet."],
    ["disabled", "The run sheet isn’t turned on yet."],
    ["not_configured", "Sundays aren’t linked yet."],
    ["unavailable", "We couldn’t load this Sunday’s plan."],
    ["unauthenticated", "Sign in required."],
    ["forbidden", "You don’t have access."],
  ] as const)("shows our own copy for %s", async (kind, title) => {
    const host = await render(<RunSheetView state={{ kind } as RunSheetState} />);
    expect(host.querySelector("[data-testid=run-sheet]")?.getAttribute("data-status")).toBe(kind);
    expect(host.textContent).toContain(title);
  });

  it("retries an unavailable sheet, and links sign-in", async () => {
    nav.refresh.mockClear();
    const host = await render(<RunSheetView state={{ kind: "unavailable" }} />);
    await act(async () => host.querySelector<HTMLButtonElement>("[data-testid=run-sheet-retry]")!.click());
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    const signIn = await render(<RunSheetView state={{ kind: "unauthenticated" }} />);
    expect(signIn.querySelector("[data-testid=run-sheet-sign-in]")?.getAttribute("href")).toBe("/login");
  });
});

describe("OpenLinkCard", () => {
  const view = openLinkView("https://www.ffsahub.com", new Date("2026-12-02T15:00:00+02:00"));

  it("shows the link, WhatsApp share and closing time", async () => {
    const host = await render(<OpenLinkCard view={view} clipboard={null} />);
    expect(host.querySelector<HTMLTextAreaElement>("[data-testid=open-link-url]")?.value).toBe(
      "https://www.ffsahub.com/missio/sunday-feedback/open?sunday=2026-11-29"
    );
    const wa = host.querySelector("[data-testid=open-link-whatsapp]")!;
    expect(wa.getAttribute("href")).toBe(view.whatsappUrl);
    expect(wa.getAttribute("href")!.startsWith("https://wa.me/?text=")).toBe(true);
    expect(host.querySelector("[data-testid=open-link-closes]")?.textContent).toBe(
      "Link closes Saturday 5 December at 23:59 SAST."
    );
  });

  it("copies with the clipboard and says Copied", async () => {
    const writeText = vi.fn(async () => {});
    const host = await render(<OpenLinkCard view={view} clipboard={{ writeText }} />);
    await act(async () => host.querySelector<HTMLButtonElement>("[data-testid=open-link-copy]")!.click());
    expect(writeText).toHaveBeenCalledWith(view.url);
    expect(host.querySelector("[data-testid=open-link-copy]")?.textContent).toBe("Copied");
  });

  it("falls back to selecting the link when the clipboard fails", async () => {
    const writeText = vi.fn(async () => {
      throw new Error("denied");
    });
    const host = await render(<OpenLinkCard view={view} clipboard={{ writeText }} />);
    await act(async () => host.querySelector<HTMLButtonElement>("[data-testid=open-link-copy]")!.click());
    const field = host.querySelector<HTMLTextAreaElement>("[data-testid=open-link-url]")!;
    expect(document.activeElement).toBe(field);
    const note = host.querySelector("[data-testid=open-link-copy-note]")?.textContent ?? "";
    const copied = host.querySelector("[data-testid=open-link-copy]")?.textContent === "Copied";
    expect(copied || note.includes("Couldn’t copy")).toBe(true);
  });
});

describe("volunteers ?tab=feedback redirect", () => {
  it("unwraps a string[] search param the same way a string is handled", () => {
    expect(firstSearchParam("feedback")).toBe("feedback");
    expect(firstSearchParam(["feedback"])).toBe("feedback");
    expect(firstSearchParam(["feedback", "signups"])).toBe("feedback");
    expect(firstSearchParam(["signups", "feedback"])).toBe("signups");
    expect(firstSearchParam(undefined)).toBeUndefined();
    expect(volunteersFeedbackRedirect("feedback")).toBe("/missio/sundays/feedback");
    expect(volunteersFeedbackRedirect(["feedback"])).toBe("/missio/sundays/feedback");
    expect(volunteersFeedbackRedirect(["feedback", "signups"])).toBe("/missio/sundays/feedback");
    expect(volunteersFeedbackRedirect(["signups"])).toBeNull();
    expect(volunteersFeedbackRedirect("signups")).toBeNull();
    expect(volunteersFeedbackRedirect(undefined)).toBeNull();
  });
});

describe("sundaysPersistedTab", () => {
  it("persists only the Volunteers and Feedback tab roots, not form settings or the roster", () => {
    expect(sundaysPersistedTab("/missio/sundays/volunteers")).toBe("volunteers");
    expect(sundaysPersistedTab("/missio/sundays/volunteers/")).toBe("volunteers");
    expect(sundaysPersistedTab("/missio/sundays/feedback")).toBe("feedback");
    expect(sundaysPersistedTab("/missio/sundays/volunteers/form")).toBeNull();
    expect(sundaysPersistedTab("/missio/sundays/team/abc")).toBeNull();
    expect(sundaysPersistedTab("/missio/sundays")).toBeNull();
    expect(sundaysPersistedTab("/missio/sundays/run-sheet")).toBeNull();
  });
});

function Counter({ label }: { label: string }) {
  const [n, setN] = useState(0);
  return (
    <button type="button" data-testid={`count-${label}`} onClick={() => setN((x) => x + 1)}>
      {label}:{n}
    </button>
  );
}

describe("SundaysShell", () => {
  it("keeps Volunteers and Feedback UI state when switching tabs", async () => {
    const tabs = ["this-sunday", "run-sheet", "volunteers", "feedback"] as const;
    function Host({ path }: { path: string }) {
      nav.pathname = path;
      let children: ReactNode = <div data-testid="other">other</div>;
      if (path === "/missio/sundays/volunteers") children = <Counter label="vol" />;
      if (path === "/missio/sundays/feedback") children = <Counter label="fb" />;
      return <SundaysShell tabs={tabs}>{children}</SundaysShell>;
    }

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => root.render(<Host path="/missio/sundays/volunteers" />));
    await act(async () => host.querySelector<HTMLButtonElement>("[data-testid=count-vol]")!.click());
    expect(host.querySelector("[data-testid=count-vol]")?.textContent).toBe("vol:1");
    expect(host.querySelector<HTMLElement>("[data-testid=sundays-panel-volunteers]")?.hidden).toBe(false);

    await act(async () => root.render(<Host path="/missio/sundays/feedback" />));
    expect(host.querySelector<HTMLElement>("[data-testid=sundays-panel-volunteers]")?.hidden).toBe(true);
    expect(host.querySelector("[data-testid=count-vol]")?.textContent).toBe("vol:1");
    await act(async () => host.querySelector<HTMLButtonElement>("[data-testid=count-fb]")!.click());
    expect(host.querySelector("[data-testid=count-fb]")?.textContent).toBe("fb:1");

    await act(async () => root.render(<Host path="/missio/sundays/run-sheet" />));
    expect(host.querySelector("[data-testid=other]")?.textContent).toBe("other");
    expect(host.querySelector<HTMLElement>("[data-testid=sundays-panel-volunteers]")?.hidden).toBe(true);
    expect(host.querySelector<HTMLElement>("[data-testid=sundays-panel-feedback]")?.hidden).toBe(true);
    expect(host.querySelector("[data-testid=count-vol]")?.textContent).toBe("vol:1");
    expect(host.querySelector("[data-testid=count-fb]")?.textContent).toBe("fb:1");

    await act(async () => root.render(<Host path="/missio/sundays/volunteers" />));
    expect(host.querySelector<HTMLElement>("[data-testid=sundays-panel-volunteers]")?.hidden).toBe(false);
    expect(host.querySelector("[data-testid=count-vol]")?.textContent).toBe("vol:1");
    expect(host.querySelector("[data-testid=count-fb]")?.textContent).toBe("fb:1");

    await act(async () => root.unmount());
    host.remove();
  });
});
