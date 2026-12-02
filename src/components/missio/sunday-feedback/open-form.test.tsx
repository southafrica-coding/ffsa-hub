/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyOpenDraft } from "@/lib/missio/sunday-feedback/open-link/validate";
import { SUNDAY_FEEDBACK_TEAM_KINDS, TEAM_DETAILS_QUESTION, teamCopy, teamOverallQuestion } from "@/lib/missio/sunday-feedback/teams";
import { OpenLinkForm, OpenLinkState } from "./open-form";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function render(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  return { host, unmount: async () => { await act(async () => root.unmount()); host.remove(); } };
}

const form = (preview?: React.ComponentProps<typeof OpenLinkForm>["preview"]) => (
  <OpenLinkForm sunday="2026-11-29" serviceDateLabel="Sunday 29 November" preview={preview} />
);

afterEach(() => vi.unstubAllGlobals());

describe("OpenLinkForm", () => {
  it("starts with the team picker and name; the nine teams are the options", async () => {
    const r = await render(form());
    const options = [...r.host.querySelectorAll("select option")].map((o) => o.textContent);
    expect(options).toEqual(["Choose your team", ...SUNDAY_FEEDBACK_TEAM_KINDS.map((k) => teamCopy(k).displayName)]);
    expect(r.host.querySelector('[data-scheme="B"]')).not.toBeNull();
    expect(r.host.textContent).toContain("Sunday 29 November");
    expect(r.host.textContent).not.toContain("go this Sunday overall");
    await r.unmount();
  });

  it("shows the exact teams.ts wording for the chosen team", async () => {
    for (const kind of SUNDAY_FEEDBACK_TEAM_KINDS) {
      const r = await render(form({ draft: { ...emptyOpenDraft(), teamKind: kind } }));
      const text = r.host.textContent ?? "";
      expect(text).toContain(teamOverallQuestion(teamCopy(kind).displayName));
      expect(text).toContain(TEAM_DETAILS_QUESTION);
      await r.unmount();
    }
  });

  it("has a hidden honeypot that is out of the tab order", async () => {
    const r = await render(form());
    const trap = r.host.querySelector<HTMLInputElement>('input[name="website"]')!;
    expect(trap.tabIndex).toBe(-1);
    expect(trap.closest('[aria-hidden="true"]')).not.toBeNull();
    await r.unmount();
  });

  it("does not post an invalid form; it shows field errors", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const r = await render(form());
    await act(async () => r.host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(r.host.textContent).toContain("Choose your team.");
    expect(r.host.textContent).toContain("Please add your name.");
    await r.unmount();
  });

  it("posts the sunday and the answers, then shows the thank-you; server text is never shown", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const live = await render(form());
    const set = async (el: HTMLElement, value: string) => {
      const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      await act(async () => {
        Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
        el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
      });
    };
    await set(live.host.querySelector("select")!, "worship");
    await set(live.host.querySelector("#open-name")!, "Lerato");
    await act(async () => live.host.querySelector<HTMLInputElement>('input[type="radio"][value="4"]')!.click());
    await set(live.host.querySelector("#open-details")!, "Lovely.");
    await act(async () => live.host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/missio/sunday-feedback/open");
    expect(JSON.parse(init.body)).toMatchObject({ sunday: "2026-11-29", teamKind: "worship", name: "Lerato", overall: 4, details: "Lovely.", website: "" });
    expect(live.host.querySelector('[data-testid="sunday-feedback-thanks"]')).not.toBeNull();
    expect(live.host.textContent).toContain("the worship team");
    await live.unmount();
  });

  it("maps error codes to our own copy", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: "link_closed", error: "SECRET SERVER TEXT" }), { status: 404 })));
    const r = await render(form());
    // Use a valid draft through a keyboard-free path: select + name only is enough to need rating or details, so add details.
    const set = async (el: HTMLElement, value: string) => {
      const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      await act(async () => {
        Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
        el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
      });
    };
    await set(r.host.querySelector("select")!, "host");
    await set(r.host.querySelector("#open-name")!, "Sipho");
    await set(r.host.querySelector("#open-details")!, "Fine");
    await act(async () => r.host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(r.host.textContent).not.toContain("SECRET SERVER TEXT");
    expect(r.host.textContent).toContain("Ask your pastor for this week’s link");
    await r.unmount();
  });

  it("renders the closed state without a form", async () => {
    const r = await render(<OpenLinkState title="This link has closed." body="Ask your pastor." />);
    expect(r.host.querySelector("form")).toBeNull();
    expect(r.host.textContent).toContain("This link has closed.");
    await r.unmount();
  });
});
