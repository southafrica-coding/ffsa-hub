/** @vitest-environment happy-dom */
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createInterestClient } from "@/lib/interest/client";
import { defaultFormDefinition, type PublicInterestPage } from "@/lib/interest/types";
import { InterestClosedView, InterestPublicView } from "./interest-public-view";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const page: PublicInterestPage = {
  slug: "send-night-durban-2026",
  title: "Send Night Durban 2026: Interest",
  blurb: "Thinking about coming?",
  state: "open",
  coverImageUrl: null,
  opensAt: null,
  closesAt: null,
  formDefinition: {
    ...defaultFormDefinition(),
    fields: {
      ...defaultFormDefinition().fields,
      phone: { show: true, required: false, label: "Phone" },
    },
    questions: [
      { id: "q1", type: "single_choice", label: "Which city?", required: true, options: [{ value: "durban", label: "Durban" }, { value: "pmb", label: "PMB" }] },
      { id: "q2", type: "text", label: "Anything else?", required: false },
    ],
  },
};

let root: Root | null = null;
let host: HTMLDivElement | null = null;

function render(props: Partial<ComponentProps<typeof InterestPublicView>> = {}) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(<InterestPublicView page={page} src="whatsapp" {...props} />);
  });
  return host;
}

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

describe("InterestPublicView", () => {
  it("renders exactly the definition: first/last name, phone, questions and wording", () => {
    const el = render();
    expect(el.textContent).toContain("Send Night Durban 2026: Interest");
    expect(el.querySelector('[data-field="first_name"]')).toBeTruthy();
    expect(el.querySelector('[data-field="last_name"]')).toBeTruthy();
    expect(el.querySelector('[data-field="email"]')).toBeTruthy();
    expect(el.querySelector('[data-field="phone"]')).toBeTruthy();
    expect(el.textContent).toContain("Which city?");
    expect(el.textContent).toContain("Anything else?");
    expect(el.querySelector('[data-consent]')?.textContent).toContain("Keep me updated about this");
    expect((el.querySelector('[data-consent] input') as HTMLInputElement).checked).toBe(false);
    expect(el.querySelector('a[href="/legal/consent"]')).toBeTruthy();
    expect((el.querySelector('button[type="submit"]') as HTMLButtonElement).textContent).toMatch(/Sign me up/i);
  });

  it("shows field errors and does not call the API when invalid", async () => {
    const submit = vi.fn();
    const el = render({ client: createInterestClient(async () => { submit(); return new Response("{}", { status: 200 }); }) });
    await act(async () => {
      el.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(el.textContent).toMatch(/first name/i);
    expect(el.textContent).toMatch(/email/i);
    expect(el.textContent).toMatch(/choose an answer/i);
    expect(submit).not.toHaveBeenCalled();
  });

  it("shows thank-you after a successful sign-up (counts straight away)", async () => {
    const client = createInterestClient(async () => new Response(JSON.stringify({ ok: true, status: "signed_up", signedUpAt: "2026-12-10T08:00:00Z", keepUpdated: true }), { status: 201, headers: { "Content-Type": "application/json" } }));
    const el = render({
      client,
      initialValues: { fields: { first_name: "Thandi", last_name: "Example", email: "thandi@example.com", phone: "" }, answers: { q1: "durban" }, keepUpdated: true },
    });
    await act(async () => {
      el.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(el.getAttribute("data-state") ?? el.querySelector("[data-interest-public]")?.getAttribute("data-state")).toBe("thanks");
    expect(el.textContent).toMatch(/Thanks, Thandi/);
    expect(el.textContent).toContain(page.formDefinition.wording.success_message);
  });

  it("shows the already-signed-up state", () => {
    const el = render({ initialState: { kind: "already", contact: "thandi@example.com", signedUpAt: "2026-11-01T08:00:00Z" } });
    expect(el.textContent).toMatch(/already signed up/i);
    expect(el.textContent).toContain("thandi@example.com");
  });

  async function submitWith(status: number, body: unknown) {
    const client = createInterestClient(async () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
    const el = render({
      client,
      initialValues: { fields: { first_name: "Thandi", last_name: "", email: "thandi@example.com", phone: "" }, answers: { q1: "durban" }, keepUpdated: false },
    });
    await act(async () => {
      el.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    return el;
  }

  it("maps a 404 to calm copy, never server text", async () => {
    const el = await submitWith(404, { ok: false, error: "not_found", message: "relation does not exist" });
    expect(el.textContent).not.toContain("relation");
    expect(el.textContent).toMatch(/isn't available/i);
  });

  it("says sign-ups are off on a preview (403 preview_writes_disabled)", async () => {
    const el = await submitWith(403, { ok: false, error: "preview_writes_disabled", message: "This preview deployment cannot save sign-ups." });
    expect(el.textContent).toContain("Sign-ups are turned off on this preview.");
    expect(el.textContent).not.toContain("deployment");
  });

  it("marks fields from a 400's fieldErrors with our own copy", async () => {
    const el = await submitWith(400, { ok: false, error: "invalid", message: "x", fieldErrors: { email: "server says no", "answers.q2": "too long" } });
    expect(el.textContent).not.toContain("server says no");
    expect(el.textContent).toMatch(/check your email address/);
    expect(el.textContent).toContain("Please check this answer.");
  });

  it("switches to the closed view on a 410", async () => {
    const el = await submitWith(410, { ok: false, error: "closed", message: "This sign-up is closed." });
    expect(el.textContent).toMatch(/Sign-ups are closed/);
    expect(el.textContent).toMatch(/Join FFSA News/);
  });

  it("renders the honeypot visually hidden and empty", () => {
    const el = render();
    const hp = el.querySelector('input[name="website"]') as HTMLInputElement;
    expect(hp).toBeTruthy();
    expect(hp.value).toBe("");
    expect(hp.tabIndex).toBe(-1);
    expect(hp.closest('[aria-hidden="true"]')).toBeTruthy();
  });
});

describe("InterestClosedView", () => {
  it("shows the closed message and Join FFSA News", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const r = createRoot(host);
    act(() => {
      r.render(<InterestClosedView title="Send Night" closedMessage="This sign-up is closed. Thank you for your interest." />);
    });
    expect(host.textContent).toMatch(/Sign-ups are closed/);
    expect(host.textContent).toContain("This sign-up is closed");
    expect(host.querySelector('a[href="/subscribe/ffsa-family"]')?.textContent).toMatch(/Join FFSA News/);
    act(() => r.unmount());
    host.remove();
  });
});
