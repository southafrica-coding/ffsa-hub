/** @vitest-environment happy-dom */
import { act, type ReactNode } from "react";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, settle } from "@/components/missio/house-churches/test-render";
import { demoSeed } from "@/lib/operations/building-access/demo";
import type { Snapshot } from "@/lib/operations/building-access/types";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined, refresh }),
  usePathname: () => "/alarm",
}));

import { A2hsHint, QuickAlarm, QuickAlarmFrame, QuickNoAccess } from "./quick-alarm";
import { ACCESS_API } from "./use-access";

const roots: Parameters<typeof cleanup>[0] = [];
const hosts: HTMLElement[] = [];
afterEach(() => {
  cleanup(roots, hosts);
  vi.unstubAllGlobals();
  window.localStorage.clear();
});
beforeEach(() => refresh.mockReset());

function mount(node: ReactNode) {
  const shown = render(node);
  roots.push(shown.root);
  hosts.push(shown.host);
  return shown.host;
}
const q = (host: HTMLElement, sel: string) => host.querySelector(sel) as HTMLElement | null;
const click = async (el: Element | null) => {
  expect(el).toBeTruthy();
  await act(async () => (el as HTMLElement).click());
  await settle();
};
const live = (persona: Parameters<typeof demoSeed>[0], over: Partial<Snapshot> = {}): Snapshot => ({ ...demoSeed(persona), demo: undefined, alarmControl: "live", ...over });

function stubFetch(status: number, json: unknown) {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(json), { status, headers: { "Content-Type": "application/json" } }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

describe("/alarm quick page (r10)", () => {
  it("idle: each allowed area shows its state and Arm / Stay / Disarm only", () => {
    const snap = live("member");
    const host = mount(<QuickAlarm mode="live" initial={snap} />);
    for (const a of snap.areas) {
      const sec = q(host, `[data-testid=alarm-area-${a.area}]`)!;
      expect(sec).toBeTruthy();
      expect(sec.textContent).toContain(a.label);
      expect(q(sec, `[data-testid=alarm-state-${a.area}]`)!.textContent).toMatch(/^Now:/);
      expect([...sec.querySelectorAll("button[data-command]")].map((b) => b.getAttribute("data-command"))).toEqual(["arm", "stay", "disarm"]);
    }
    expect(host.textContent).not.toMatch(/Sleep/);
    expect(q(host, "[data-testid=alarm-back]")!.getAttribute("href")).toBe("/dashboard");
  });

  it("area filtering: an area the server didn't send is never drawn", () => {
    const snap = live("member");
    const only = { ...snap, areas: snap.areas.filter((a) => a.area === snap.areas[0]!.area) };
    const host = mount(<QuickAlarm mode="live" initial={only} />);
    expect(host.querySelectorAll("section[data-testid^=alarm-area-]")).toHaveLength(1);
  });

  it("confirm flow: a press asks first, Cancel goes back, nothing is posted", async () => {
    const fetch = stubFetch(200, { ok: true });
    const snap = live("member");
    const host = mount(<QuickAlarm mode="live" initial={snap} />);
    await click(q(host, `[data-testid=alarm-area-${snap.areas[0]!.area}] button[data-command=arm]`));
    const dialog = q(host, "[data-testid=alarm-confirm]")!;
    expect(dialog.getAttribute("role")).toBe("alertdialog");
    expect(dialog.textContent).toContain(`Arm ${snap.areas[0]!.label}?`);
    await click(q(host, "[data-testid=alarm-confirm-cancel]"));
    expect(q(host, "[data-testid=alarm-confirm]")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("success: posts to the existing access route with the existing body, then says so", async () => {
    const fetch = stubFetch(200, { ok: true });
    const snap = live("member");
    const area = snap.areas[0]!.area;
    const host = mount(<QuickAlarm mode="live" initial={snap} />);
    await click(q(host, `[data-testid=alarm-area-${area}] button[data-command=disarm]`));
    expect(q(host, "[data-testid=alarm-confirm]")!.textContent).toMatch(/Only disarm when you're at the building/);
    await click(q(host, "[data-testid=alarm-confirm-yes]"));
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(ACCESS_API);
    expect(url).toBe("/api/operations/access");
    expect(JSON.parse(String(init!.body))).toEqual({ action: "alarm", command: "disarm", area, confirm: true });
    expect(q(host, "[data-testid=alarm-done]")!.textContent).toBe("Disarm: done. The alarm confirmed it.");
    expect(q(host, "[data-testid=alarm-confirm]")).toBeNull();
    expect(refresh).toHaveBeenCalled();
  });

  it("error: the server's words are shown (20 s slot busy, connection needs attention)", async () => {
    stubFetch(429, { error: "The alarm was used a moment ago. Try again in 14 seconds." });
    const snap = live("member");
    const host = mount(<QuickAlarm mode="live" initial={snap} />);
    await click(q(host, "button[data-command=arm]"));
    await click(q(host, "[data-testid=alarm-confirm-yes]"));
    expect(q(host, "[data-testid=alarm-error]")!.textContent).toBe("The alarm was used a moment ago. Try again in 14 seconds.");
    expect(q(host, "[data-testid=alarm-confirm]")).toBeTruthy();

    stubFetch(502, { error: "Alarm connection needs attention. Nothing was sent. Use the keypad, and tell OPS." });
    await click(q(host, "[data-testid=alarm-confirm-yes]"));
    expect(q(host, "[data-testid=alarm-error]")!.textContent).toMatch(/^Alarm connection needs attention/);
  });

  it("the page-load banner when Olarm refused the key", () => {
    const host = mount(<QuickAlarm mode="live" initial={live("member", { alarmHealth: "needs_attention" })} />);
    expect(q(host, "[data-testid=alarm-needs-attention]")!.textContent).toContain("Alarm connection needs attention");
  });

  it("no access: a clear page, no areas, no buttons", () => {
    const host = mount(<QuickAlarm mode="live" initial={live("school")} />);
    expect(q(host, "[data-testid=alarm-no-access]")!.textContent).toContain("No alarm access");
    expect(host.querySelectorAll("button[data-command]")).toHaveLength(0);
    for (const a of demoSeed("school").areas) expect(host.textContent).not.toContain(a.label);

    const server = mount(
      <QuickAlarmFrame>
        <QuickNoAccess />
      </QuickAlarmFrame>
    );
    expect(q(server, "[data-testid=alarm-no-access]")).toBeTruthy();
  });

  it("not connected: says so, no buttons", () => {
    const host = mount(<QuickAlarm mode="live" initial={live("member", { alarmControl: "off" })} />);
    expect(q(host, "[data-testid=alarm-not-connected]")).toBeTruthy();
    expect(host.querySelectorAll("button[data-command]")).toHaveLength(0);
  });

  it("the iOS hint dismisses for good", async () => {
    const host = mount(<A2hsHint force />);
    expect(q(host, "[data-testid=alarm-a2hs-hint]")!.textContent).toContain("Add to Home Screen");
    await click(q(host, "[data-testid=alarm-a2hs-dismiss]"));
    expect(q(host, "[data-testid=alarm-a2hs-hint]")).toBeNull();
    expect(window.localStorage.getItem("ffsa.alarm.a2hs-hint.dismissed.v1")).toBe("1");
  });
});

describe("route reuse: /alarm adds nothing to the alarm path (r10)", () => {
  const root = path.resolve(__dirname, "../../../..");
  const src = readFileSync(path.join(__dirname, "quick-alarm.tsx"), "utf8");
  const page = readFileSync(path.join(root, "src/app/(alarm)/alarm/page.tsx"), "utf8");

  it("the page posts only through useAccess, never its own fetch or Olarm", () => {
    expect(src).toMatch(/from "\.\/use-access"/);
    expect(src).not.toMatch(/\bfetch\(/);
    expect(src).not.toMatch(/["'`]\/api\//);
    expect(src).not.toMatch(/olarm"|service"|live-store"|supabase/);
  });

  it("the server page uses the same resolveAccessMode, and /alarm has no route handler", () => {
    expect(page).toMatch(/resolveAccessMode\(supabase, user\.id, process\.env, \{ alarm: true \}\)/);
    expect(page).toMatch(/requireSignedIn\("\/alarm"\)/);
    expect(readdirSync(path.join(root, "src/app/(alarm)/alarm")).filter((f) => /^route\./.test(f))).toEqual([]);
  });
});
