/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyOpenDraft } from "@/lib/missio/sunday-feedback/open-link/validate";
import { OPEN_DETAILS_HINT, OPEN_DETAILS_LABEL, SENDING_LABEL, TEAM_PICKER_HINT } from "@/lib/missio/sunday-feedback/open-link/copy";
import { SUNDAY_FEEDBACK_TEAM_KINDS, teamCopy, teamOverallQuestion } from "@/lib/missio/sunday-feedback/teams";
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
      expect(text).toContain(OPEN_DETAILS_LABEL);
      expect(text).toContain(OPEN_DETAILS_HINT);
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

  describe("preselect and polish", () => {
    const initial = (initialTeam?: string) => <OpenLinkForm sunday="2026-11-29" serviceDateLabel="Sunday 29 November" initialTeam={initialTeam} />;

    it("preselects a valid team from the link, and shows that team's questions", async () => {
      const r = await render(initial("worship"));
      expect(r.host.querySelector("select")!.value).toBe("worship");
      expect(r.host.textContent).toContain(teamOverallQuestion(teamCopy("worship").displayName));
      expect(r.host.textContent).not.toContain(TEAM_PICKER_HINT);
      await r.unmount();
    });

    it.each([undefined, "", "Worship", "nope", "worship,host", "constructor"])("ignores %j: no team is chosen", async (value) => {
      const r = await render(initial(value));
      expect(r.host.querySelector("select")!.value).toBe("");
      expect(r.host.textContent).toContain(TEAM_PICKER_HINT);
      await r.unmount();
    });

    it("hints that the team questions appear after a team is picked, and the select points at the hint", async () => {
      const r = await render(form());
      expect(r.host.textContent).toContain(TEAM_PICKER_HINT);
      const select = r.host.querySelector("select")!;
      expect(r.host.querySelector(`#${select.getAttribute("aria-describedby")}`)?.textContent).toBe(TEAM_PICKER_HINT);
      await r.unmount();
    });

    it("splits the details label from its hint (the hint is not inside the label), and drops the duplicate 1 / 5 end labels", async () => {
      const r = await render(form({ draft: { ...emptyOpenDraft(), teamKind: "host" } }));
      const label = r.host.querySelector('label[for="open-details"]')!;
      expect(label.textContent).toBe(`${OPEN_DETAILS_LABEL} Optional`);
      const hint = r.host.querySelector("#open-details-hint")!;
      expect(hint.textContent).toBe(OPEN_DETAILS_HINT);
      expect(label.contains(hint)).toBe(false);
      expect(r.host.querySelector("#open-details")!.getAttribute("aria-describedby")).toBe("open-details-hint");
      expect(r.host.textContent).not.toContain("Totally up to you");
      expect(r.host.querySelectorAll('[class*="scaleEnds"]')).toHaveLength(0);
      await r.unmount();
    });

    it("shows Sending… with aria-busy while the send is in flight, and moves focus to the banner after a failed send", async () => {
      let finish: (r: Response) => void = () => undefined;
      vi.stubGlobal("fetch", vi.fn().mockReturnValue(new Promise<Response>((resolve) => (finish = resolve))));
      const scroll = vi.fn();
      Element.prototype.scrollIntoView = scroll;
      const r = await render(form({ draft: { ...emptyOpenDraft(), teamKind: "host", name: "Lerato", details: "Good." } }));
      // `preview` blocks sending, so re-render the live form with the same answers through the DOM.
      await r.unmount();
      const live = await render(initial("host"));
      const set = async (el: HTMLElement, value: string) => {
        const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        await act(async () => {
          Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
          el.dispatchEvent(new Event("input", { bubbles: true }));
        });
      };
      await set(live.host.querySelector("#open-name")!, "Lerato");
      await set(live.host.querySelector("#open-details")!, "Good.");
      const button = live.host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
      expect(button.textContent).toBe("Send this week’s note");
      expect(button.getAttribute("aria-busy")).toBe("false");
      await act(async () => live.host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
      expect(button.textContent).toBe(SENDING_LABEL);
      expect(button.getAttribute("aria-busy")).toBe("true");
      expect(button.disabled).toBe(true);
      await act(async () => finish(new Response(JSON.stringify({ code: "rate_limited" }), { status: 429 })));
      expect(button.textContent).toBe("Send this week’s note");
      expect(button.getAttribute("aria-busy")).toBe("false");
      const banner = live.host.querySelector<HTMLElement>('[role="alert"]')!;
      expect(document.activeElement).toBe(banner);
      expect(banner.tabIndex).toBe(-1);
      expect(scroll).toHaveBeenCalledWith({ block: "center" });
      await live.unmount();
    });

    it("a failed validation also moves focus to the banner", async () => {
      Element.prototype.scrollIntoView = vi.fn();
      const r = await render(initial());
      await act(async () => r.host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
      expect(document.activeElement).toBe(r.host.querySelector('[role="alert"]'));
      await r.unmount();
    });
  });
});
