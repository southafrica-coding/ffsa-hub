/** @vitest-environment happy-dom */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ApiResult } from "./api";
import type { HulcConnectBody } from "@/lib/hulc/contract";
import { ConnectCard } from "./connect-card";
import { ConnectFlow } from "./connect-flow";
import { ConnectSent } from "./connect-sent";
import { isConnectToken } from "./connect-token";
import { CONNECT, SENT, TONIGHT_LABEL } from "./copy";
import { hulcErrorMessage } from "./errors";
import { createMemoryOutboxStore, createOutbox, isIdempotencyKey, sendWithApi } from "./outbox";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TOKEN = "TestToken_0123456789-abcdefghijklmnop";
const KEY = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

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

function setValue(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  act(() => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function click(el: Element) {
  act(() => {
    (el as HTMLElement).click();
  });
}

function inputByLabel(host: HTMLElement, label: string): HTMLInputElement {
  const el = Array.from(host.querySelectorAll("label")).find((l) => l.textContent?.startsWith(label));
  if (!el) throw new Error(`no label ${label}`);
  const input = host.querySelector<HTMLInputElement>(`#${CSS.escape(el.htmlFor)}`);
  if (!input) throw new Error(`no input for ${label}`);
  return input;
}

function radio(host: HTMLElement, value: string): HTMLInputElement {
  return host.querySelector<HTMLInputElement>(`input[type="radio"][value="${value}"]`)!;
}

function submit(host: HTMLElement) {
  const form = host.querySelector("form")!;
  act(() => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

function card(extra: Partial<Parameters<typeof ConnectCard>[0]> = {}) {
  return <ConnectCard token={TOKEN} idempotencyKey={KEY} onSubmit={vi.fn()} {...extra} />;
}

function fillAdult(host: HTMLElement) {
  setValue(inputByLabel(host, CONNECT.firstName), "Lerato");
  setValue(inputByLabel(host, CONNECT.whatsapp), "082 555 0100");
  click(host.querySelector('[data-key="recommitted"]')!);
  click(radio(host, "yes"));
  click(host.querySelector('input[type="checkbox"]')!);
}

describe("ConnectCard", () => {
  it("starts with consent unticked and neither 18+ answer chosen", () => {
    const host = render(card());
    const consent = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(consent.checked).toBe(false);
    expect(radio(host, "yes").checked).toBe(false);
    expect(radio(host, "no").checked).toBe(false);
    expect(host.textContent).toContain("Fire & Fragrance");
  });

  it("has a neutral header and no campus picker (no endpoint names the campus for a token)", () => {
    const host = render(card());
    expect(host.textContent).toContain("HULC · Groot Universities");
    expect(host.textContent).toContain("Welcome!");
    expect(host.querySelector("select")).toBeNull();
    expect(host.textContent).toContain("+27");
  });

  it("Tonight I… has exactly the contract's six responses, in order, with the brief's wording", () => {
    const host = render(card());
    const toggles = Array.from(host.querySelectorAll('[role="checkbox"]'));
    expect(toggles.map((t) => [t.getAttribute("data-key"), t.textContent, t.getAttribute("aria-checked")])).toEqual([
      ["gave_life", "Gave my life to Jesus for the first time", "false"],
      ["recommitted", "Recommitted my life", "false"],
      ["healed", "Was healed or God touched me", "false"],
      ["wants_to_join", "Want to join the society or a small group", "false"],
      ["need_prayer", "Need prayer", "false"],
      ["just_visiting", "Just visiting", "false"],
    ]);
    expect(host.textContent).toContain("Pick any.");
  });

  it("uses the brief's consent wording, still tagged as draft", () => {
    const host = render(card());
    expect(host.textContent).toContain(CONNECT.consent);
    expect(host.textContent).toContain(CONNECT.consentDraftNote);
  });

  it("shows the prayer field only when Need prayer is ticked", () => {
    const host = render(card());
    expect(host.textContent).not.toContain(CONNECT.prayerLabel);
    click(host.querySelector('[data-key="need_prayer"]')!);
    expect(host.textContent).toContain(CONNECT.prayerLabel);
    click(host.querySelector('[data-key="need_prayer"]')!);
    expect(host.textContent).not.toContain(CONNECT.prayerLabel);
  });

  it("has a hidden, empty honeypot outside the tab order", () => {
    const host = render(card());
    const trap = host.querySelector<HTMLInputElement>('input[name="website"]')!;
    expect(trap.value).toBe("");
    expect(trap.tabIndex).toBe(-1);
    expect(trap.closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it("submits HulcConnectAdultBody: token, key, E.164, no campusId, empty honeypot", () => {
    const onSubmit = vi.fn();
    const host = render(card({ onSubmit }));
    fillAdult(host);
    submit(host);
    expect(onSubmit).toHaveBeenCalledWith({
      token: TOKEN,
      idempotencyKey: KEY,
      isAdult: true,
      firstName: "Lerato",
      lastName: null,
      whatsapp: "+27825550100",
      responses: ["recommitted"],
      prayerNeed: null,
      consent: true,
      website: "",
    });
    expect(onSubmit.mock.calls[0]![0]).not.toHaveProperty("campusId");
  });

  it("sends the prayer need only with need_prayer", () => {
    const onSubmit = vi.fn();
    const host = render(card({ onSubmit }));
    fillAdult(host);
    click(host.querySelector('[data-key="need_prayer"]')!);
    setValue(host.querySelector("textarea")!, "  My exams  ");
    submit(host);
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({ responses: ["recommitted", "need_prayer"], prayerNeed: "My exams" });
  });

  it("under 18 shows the short form with optional guardian fields and no responses, prayer or consent", () => {
    const host = render(card());
    click(host.querySelector('[data-key="need_prayer"]')!);
    click(radio(host, "no"));
    expect(host.textContent).toContain(CONNECT.under18Banner);
    const guardian = host.querySelector('[data-testid="guardian-fields"]')!;
    expect(guardian.textContent).toContain(CONNECT.guardianName);
    expect(guardian.textContent).toContain(CONNECT.guardianWhatsapp);
    expect(guardian.querySelectorAll('input[type="radio"]')).toHaveLength(3);
    expect(host.querySelectorAll('[role="checkbox"]')).toHaveLength(0);
    expect(host.textContent).not.toContain(TONIGHT_LABEL.gave_life);
    expect(host.querySelector("textarea")).toBeNull();
    expect(host.textContent).not.toContain(CONNECT.consent);
  });

  it("under 18 with no guardian can still be sent, with no guardian keys at all", () => {
    const onSubmit = vi.fn();
    const host = render(card({ onSubmit }));
    setValue(inputByLabel(host, CONNECT.firstName), "Thabo");
    click(radio(host, "no"));
    setValue(inputByLabel(host, CONNECT.school), "Example High");
    submit(host);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]![0]).toEqual({
      token: TOKEN,
      idempotencyKey: KEY,
      isAdult: false,
      firstName: "Thabo",
      lastName: null,
      school: "Example High",
      website: "",
    });
  });

  it("the guardian-aware tick is optional, tagged as draft wording, and sent only when ticked", () => {
    const onSubmit = vi.fn();
    const host = render(card({ onSubmit }));
    setValue(inputByLabel(host, CONNECT.firstName), "Thabo");
    click(radio(host, "no"));
    setValue(inputByLabel(host, CONNECT.school), "Example High");
    const guardian = host.querySelector('[data-testid="guardian-fields"]')!;
    expect(guardian.textContent).toContain(CONNECT.guardianAware);
    expect(guardian.textContent).toContain(CONNECT.guardianAwareDraftNote);
    const aware = guardian.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(aware.checked).toBe(false);
    click(aware);
    submit(host);
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({ guardianAware: true });
    expect(onSubmit.mock.calls[0]![0]).not.toHaveProperty("guardianName");
  });

  it("sends the under-18 body with the guardian, never their own number", () => {
    const onSubmit = vi.fn();
    const host = render(card({ onSubmit }));
    setValue(inputByLabel(host, CONNECT.firstName), "Thabo");
    setValue(inputByLabel(host, CONNECT.whatsapp), "082 555 0100");
    click(radio(host, "no"));
    setValue(inputByLabel(host, CONNECT.school), "Example High");
    setValue(inputByLabel(host, CONNECT.guardianName), "Mrs N.");
    setValue(inputByLabel(host, CONNECT.guardianWhatsapp), "083 555 0101");
    click(radio(host, "parent"));
    submit(host);
    const body = onSubmit.mock.calls[0]![0] as HulcConnectBody;
    expect(body).toEqual({
      token: TOKEN,
      idempotencyKey: KEY,
      isAdult: false,
      firstName: "Thabo",
      lastName: null,
      school: "Example High",
      guardianName: "Mrs N.",
      guardianWhatsapp: "+27835550101",
      guardianRelationship: "parent",
      website: "",
    });
    expect(JSON.stringify(body)).not.toContain("825550100");
  });

  it("a guardian name with no number: a plain field error on the number, nothing sent", () => {
    const onSubmit = vi.fn();
    const host = render(card({ onSubmit }));
    setValue(inputByLabel(host, CONNECT.firstName), "Thabo");
    click(radio(host, "no"));
    setValue(inputByLabel(host, CONNECT.school), "Example High");
    setValue(inputByLabel(host, CONNECT.guardianName), "Mrs N.");
    submit(host);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="error-summary"]')!.textContent).toContain(hulcErrorMessage("missing_guardian_phone"));
    expect(inputByLabel(host, CONNECT.guardianWhatsapp).getAttribute("aria-invalid")).toBe("true");
  });

  it("only a relationship picked: both the guardian's name and number are needed", () => {
    const onSubmit = vi.fn();
    const host = render(card({ onSubmit }));
    setValue(inputByLabel(host, CONNECT.firstName), "Thabo");
    click(radio(host, "no"));
    setValue(inputByLabel(host, CONNECT.school), "Example High");
    click(radio(host, "parent"));
    submit(host);
    expect(onSubmit).not.toHaveBeenCalled();
    const summary = host.querySelector('[data-testid="error-summary"]')!.textContent;
    expect(summary).toContain(hulcErrorMessage("missing_guardian_name"));
    expect(summary).toContain(hulcErrorMessage("missing_guardian_phone"));
  });

  it("shows an error summary instead of submitting an empty card", () => {
    const onSubmit = vi.fn();
    const host = render(card({ onSubmit }));
    submit(host);
    expect(onSubmit).not.toHaveBeenCalled();
    const summary = host.querySelector('[data-testid="error-summary"]')!;
    for (const code of ["missing_first_name", "missing_phone", "missing_age_answer", "missing_consent"]) {
      expect(summary.textContent).toContain(hulcErrorMessage(code));
    }
    expect(document.activeElement).toBe(summary);
  });

  it("server field errors show OUR sentence for the field key", () => {
    const host = render(card({ submitErrorCode: "invalid_input", serverFieldKeys: ["whatsapp", "token"] }));
    const summary = host.querySelector('[data-testid="error-summary"]')!;
    expect(summary.textContent).toContain(hulcErrorMessage("invalid_phone"));
    expect(host.textContent).toContain(hulcErrorMessage("invalid_input"));
  });

  it("never shows server text for a failed send", () => {
    const server = "insert or update on table hulc_people violates foreign key";
    const html = renderToStaticMarkup(card({ submitErrorCode: server }));
    expect(html).not.toContain("hulc_people");
    expect(html).toContain(hulcErrorMessage("unknown"));
  });
});

describe("ConnectSent", () => {
  it("has no Instagram text, link or slot in any variant", () => {
    for (const variant of ["sent", "queued", "closed"] as const) {
      const html = renderToStaticMarkup(
        <ConnectSent variant={variant} onSaveHub={() => undefined} thisWeek={[{ id: "1", label: "Sunday service", when: "Sun 10:00" }]} />
      );
      expect(html.toLowerCase()).not.toContain("instagram");
    }
  });

  it("thanks them by name; under-18s get no WhatsApp promise", () => {
    expect(renderToStaticMarkup(<ConnectSent variant="sent" firstName="Lerato" />)).toContain("Thank you, Lerato!");
    expect(renderToStaticMarkup(<ConnectSent variant="sent" />)).toContain(SENT.body);
    const minor = renderToStaticMarkup(<ConnectSent variant="sent" under18 />);
    expect(minor).toContain(SENT.bodyUnder18);
    expect(minor).not.toContain("WhatsApp");
  });

  it("the queued variant says it is saved and waiting, and to keep the page open", () => {
    const html = renderToStaticMarkup(<ConnectSent variant="queued" firstName="Lerato" />);
    expect(html).toContain("Saved, Lerato");
    expect(html).toContain("Keep this page open");
  });

  it("the closed state is the one friendly closed sentence", () => {
    const html = renderToStaticMarkup(<ConnectSent variant="closed" />);
    expect(html).toContain("This card isn’t open right now");
    expect(html).not.toContain("<form");
  });
});

describe("isConnectToken", () => {
  it("accepts 32–64 of [A-Za-z0-9_-] only", () => {
    expect(isConnectToken("a".repeat(32))).toBe(true);
    expect(isConnectToken("a".repeat(64))).toBe(true);
    expect(isConnectToken("a".repeat(31))).toBe(false);
    expect(isConnectToken("a".repeat(65))).toBe(false);
    expect(isConnectToken(`${"a".repeat(31)}/`)).toBe(false);
    expect(isConnectToken(undefined)).toBe(false);
  });
});

describe("ConnectFlow", () => {
  async function settle() {
    for (let i = 0; i < 10; i++) {
      await act(async () => {
        await Promise.resolve();
      });
    }
  }

  function flow(reply: ApiResult<{ ok: true }> | (() => ApiResult<{ ok: true }>)) {
    const connect = vi.fn<(body: HulcConnectBody) => Promise<ApiResult<{ ok: true }>>>(async () =>
      typeof reply === "function" ? reply() : reply
    );
    const api = { connect, addGuest: vi.fn(), setCount: vi.fn() };
    const outbox = createOutbox({ store: createMemoryOutboxStore(), send: sendWithApi(api) });
    return { api, outbox, connect };
  }

  it("an invalid link shows the closed state", () => {
    const { api, outbox } = flow({ ok: true, data: { ok: true } });
    const host = render(<ConnectFlow token={null} api={api} outbox={outbox} />);
    expect(host.textContent).toContain(SENT.closedTitle);
    expect(host.querySelector("form")).toBeNull();
  });

  it("sends a card with a fresh, valid idempotency key and shows thank-you", async () => {
    const { api, outbox, connect } = flow({ ok: true, data: { ok: true } });
    const host = render(<ConnectFlow token={TOKEN} api={api} outbox={outbox} />);
    await settle();
    fillAdult(host);
    submit(host);
    await settle();
    expect(connect).toHaveBeenCalledTimes(1);
    const body = connect.mock.calls[0]![0] as HulcConnectBody;
    expect(body.token).toBe(TOKEN);
    expect(isIdempotencyKey(body.idempotencyKey)).toBe(true);
    expect(host.textContent).toContain("Thank you, Lerato!");
  });

  it("404 card_closed and 409 consent_unavailable show the friendly closed state", async () => {
    for (const [code, status] of [
      ["card_closed", 404],
      ["consent_unavailable", 409],
    ] as const) {
      const { api, outbox } = flow({ ok: false, code, retryable: false, status });
      const host = render(<ConnectFlow token={TOKEN} api={api} outbox={outbox} />);
      await settle();
      fillAdult(host);
      submit(host);
      await settle();
      expect(host.textContent, code).toContain(SENT.closedTitle);
      expect(host.querySelector("form"), code).toBeNull();
    }
  });

  it("offline puts the card in the outbox and shows the queued screen; it sends when signal returns", async () => {
    let reply: ApiResult<{ ok: true }> = { ok: false, code: "offline", retryable: true };
    const { api, outbox, connect } = flow(() => reply);
    const host = render(<ConnectFlow token={TOKEN} api={api} outbox={outbox} />);
    await settle();
    fillAdult(host);
    submit(host);
    await settle();
    expect(host.textContent).toContain("Saved, Lerato");
    expect(await outbox.pendingCount()).toBe(1);
    const queuedKey = (connect.mock.calls[0]![0] as HulcConnectBody).idempotencyKey;

    reply = { ok: true, data: { ok: true } };
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    await settle();
    expect(host.textContent).toContain("Thank you, Lerato!");
    // The same card, the same key: the server answers a repeat with 201 and saves nothing new.
    expect(connect.mock.calls.every((call) => (call[0] as HulcConnectBody).idempotencyKey === queuedKey)).toBe(true);
  });

  it("invalid_input keeps the form, with our copy for the refused field", async () => {
    const { api, outbox } = flow({ ok: false, code: "invalid_input", retryable: false, status: 400, fieldKeys: ["whatsapp"] });
    const host = render(<ConnectFlow token={TOKEN} api={api} outbox={outbox} />);
    await settle();
    fillAdult(host);
    submit(host);
    await settle();
    expect(host.querySelector("form")).not.toBeNull();
    expect(host.textContent).toContain(hulcErrorMessage("invalid_phone"));
    expect(await outbox.pendingCount()).toBe(0);
  });
});
