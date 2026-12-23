/** @vitest-environment happy-dom */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiResult } from "./api";
import { HULC_TURNSTILE_ACTION, type HulcConnectBody, type HulcConnectCardInfo } from "@/lib/hulc/contract";
import { createCardOutbox, type CardOutboxItem } from "./card-outbox";
import { ConnectCard } from "./connect-card";
import { ConnectFlow, connectErrorCode } from "./connect-flow";
import { ConnectClosed, ConnectQueued, ConnectSent } from "./connect-sent";
import { createMemoryOutboxStore } from "./outbox";
import { isConnectToken } from "./connect-token";
import { CONNECT, SENT, TONIGHT_LABEL } from "./copy";
import { hulcErrorMessage } from "./errors";
import { PhoneField } from "./parts";
import type { TurnstileApi, TurnstileRenderOptions } from "./turnstile-widget";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TOKEN = "TestToken_0123456789-abcdefghijklmnop";
const SITE_KEY = "test-site-key-not-real";

/** A fake window.turnstile: no script, no network. `solve` plays Cloudflare answering. */
function fakeTurnstile() {
  let options: TurnstileRenderOptions | null = null;
  const api = {
    render: vi.fn<TurnstileApi["render"]>((_el, opts) => {
      options = opts;
      return "widget-1";
    }),
    reset: vi.fn<TurnstileApi["reset"]>(),
    remove: vi.fn<TurnstileApi["remove"]>(),
  };
  const loader = vi.fn(async () => api as TurnstileApi);
  return {
    api,
    loader,
    solve: (token: string) => act(() => options?.callback(token)),
    expire: () => act(() => options?.["expired-callback"]()),
    fail: () => act(() => options?.["error-callback"]()),
    options: () => options,
  };
}

let ts = fakeTurnstile();
beforeEach(() => {
  ts = fakeTurnstile();
});

async function settle() {
  for (let i = 0; i < 10; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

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
  return <ConnectCard token={TOKEN} siteKey={SITE_KEY} turnstileLoader={ts.loader} onSubmit={vi.fn()} {...extra} />;
}

/** Lets the fake script "load", then answers the check. */
async function passCheck(token = "turnstile-token-1") {
  await settle();
  ts.solve(token);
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

  it("the header names the campus and night from the card info; no campus picker", () => {
    const host = render(
      card({ header: { campusName: "Ridgeview Campus", nightName: "Jesus Night", nightDate: "2026-12-04T17:00:00Z" } })
    );
    expect(host.textContent).toContain("HULC · Ridgeview Campus");
    expect(host.textContent).toContain("Jesus Night");
    expect(host.querySelector('[data-testid="card-night-date"]')!.textContent).toContain("19:00");
    expect(host.textContent).not.toContain("Groot Universities ·");
    expect(host.querySelector("select")).toBeNull();
    expect(host.textContent).toContain("+27");
  });

  it("a campus card (no night) says Welcome; no card info at all (no signal) says plain HULC", () => {
    const campusCard = render(card({ header: { campusName: "Ridgeview Campus", nightName: null, nightDate: null } }));
    expect(campusCard.textContent).toContain("HULC · Ridgeview Campus");
    expect(campusCard.textContent).toContain("Welcome.");
    expect(campusCard.querySelector('[data-testid="card-night-date"]')).toBeNull();
    const plain = render(card());
    expect(plain.querySelector("h1")?.textContent).toBe("Welcome.");
    expect(plain.textContent).toContain("HULC");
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

  it("uses warm consent wording with no draft or placeholder badge on the public card", () => {
    const host = render(card());
    expect(host.textContent).toContain(CONNECT.consent);
    expect(host.textContent).not.toMatch(/Draft wording|Placeholder wording|PROVISIONAL/i);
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

  it("submits HulcConnectAdultBody: token, the Turnstile token, E.164, no campusId, no idempotencyKey, empty honeypot", async () => {
    const onSubmit = vi.fn();
    const host = render(card({ onSubmit }));
    await passCheck();
    fillAdult(host);
    submit(host);
    expect(onSubmit).toHaveBeenCalledWith({
      token: TOKEN,
      turnstileToken: "turnstile-token-1",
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
    expect(onSubmit.mock.calls[0]![0]).not.toHaveProperty("idempotencyKey");
  });

  it("sends the prayer need only with need_prayer", async () => {
    const onSubmit = vi.fn();
    const host = render(card({ onSubmit }));
    await passCheck();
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

  it("under 18 with no guardian can still be sent, with no guardian keys at all", async () => {
    const onSubmit = vi.fn();
    const host = render(card({ onSubmit }));
    await passCheck();
    setValue(inputByLabel(host, CONNECT.firstName), "Thabo");
    click(radio(host, "no"));
    setValue(inputByLabel(host, CONNECT.school), "Example High");
    submit(host);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]![0]).toEqual({
      token: TOKEN,
      turnstileToken: "turnstile-token-1",
      isAdult: false,
      firstName: "Thabo",
      lastName: null,
      school: "Example High",
      website: "",
    });
  });

  it("the guardian-aware tick is optional, tagged as draft wording, and sent only when ticked", async () => {
    const onSubmit = vi.fn();
    const host = render(card({ onSubmit }));
    await passCheck();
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

  it("sends the under-18 body with the guardian, never their own number", async () => {
    const onSubmit = vi.fn();
    const host = render(card({ onSubmit }));
    await passCheck();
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
      turnstileToken: "turnstile-token-1",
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

describe("ConnectCard: Turnstile", () => {
  it("loads the check through the injected loader and renders it with the site key", async () => {
    const host = render(card());
    await settle();
    expect(ts.loader).toHaveBeenCalledTimes(1);
    expect(ts.api.render).toHaveBeenCalledTimes(1);
    // The server refuses a token made for any other action.
    expect(ts.options()).toMatchObject({ sitekey: SITE_KEY, action: HULC_TURNSTILE_ACTION });
    expect(HULC_TURNSTILE_ACTION).toBe("hulc-connect");
    expect(host.querySelector('[data-testid="turnstile"]')).not.toBeNull();
  });

  it("no token yet: nothing is sent, and 'Please try the check again.' shows beside the widget", async () => {
    const onSubmit = vi.fn();
    const host = render(card({ onSubmit }));
    await settle();
    fillAdult(host);
    submit(host);
    expect(onSubmit).not.toHaveBeenCalled();
    const field = host.querySelector('[data-testid="turnstile-field"]')!;
    expect(field.textContent).toContain("Please try the check again.");
    expect(host.querySelector('[data-testid="error-summary"]')!.textContent).toContain("Please try the check again.");
  });

  it("an expired or failed check clears the token, so the next send is blocked until it's answered again", async () => {
    const onSubmit = vi.fn();
    const host = render(card({ onSubmit }));
    await passCheck("first");
    ts.expire();
    fillAdult(host);
    submit(host);
    expect(onSubmit).not.toHaveBeenCalled();
    ts.solve("second");
    ts.fail();
    submit(host);
    expect(onSubmit).not.toHaveBeenCalled();
    ts.solve("third");
    expect(host.querySelector('[data-testid="turnstile-field"]')!.textContent).not.toContain("Please try the check again.");
    submit(host);
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({ turnstileToken: "third" });
  });

  it("fieldErrors.turnstileToken from the server shows OUR copy beside the widget", () => {
    const host = render(card({ submitErrorCode: "invalid_input", serverFieldKeys: ["turnstileToken"] }));
    const field = host.querySelector('[data-testid="turnstile-field"]')!;
    expect(field.textContent).toContain(hulcErrorMessage("turnstile_retry"));
    expect(hulcErrorMessage("turnstile_retry")).toBe("Please try the check again.");
  });

  it("bumping turnstileReset resets the widget and clears the token", async () => {
    const onSubmit = vi.fn();
    const props = { onSubmit, siteKey: SITE_KEY, token: TOKEN, turnstileLoader: ts.loader };
    const mount = document.createElement("div");
    document.body.appendChild(mount);
    const root = createRoot(mount);
    roots.push(root);
    act(() => root.render(<ConnectCard {...props} turnstileReset={0} />));
    await passCheck("used-once");
    act(() => root.render(<ConnectCard {...props} turnstileReset={1} />));
    expect(ts.api.reset).toHaveBeenCalledWith("widget-1");
    fillAdult(mount);
    submit(mount);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("a check script that can't load says so plainly", async () => {
    const failing = vi.fn(async (): Promise<TurnstileApi> => {
      throw new Error("blocked");
    });
    const host = render(card({ turnstileLoader: failing }));
    await settle();
    expect(host.querySelector('[data-testid="turnstile-field"]')!.textContent).toContain(hulcErrorMessage("turnstile_unavailable"));
  });

  it("removes the widget when the card goes away", async () => {
    const mount = document.createElement("div");
    document.body.appendChild(mount);
    const root = createRoot(mount);
    act(() => root.render(card()));
    await settle();
    act(() => root.unmount());
    expect(ts.api.remove).toHaveBeenCalledWith("widget-1");
  });
});

describe("ConnectSent", () => {
  it("has no Instagram text, link or slot anywhere after the card", () => {
    const html = renderToStaticMarkup(
      <ConnectSent onSaveHub={() => undefined} thisWeek={[{ id: "1", label: "Sunday service", when: "Sun 10:00" }]} />
    );
    expect(html.toLowerCase()).not.toContain("instagram");
    expect(renderToStaticMarkup(<ConnectClosed />).toLowerCase()).not.toContain("instagram");
    expect(renderToStaticMarkup(<ConnectQueued firstName="Lerato" />).toLowerCase()).not.toContain("instagram");
    expect(html).not.toContain(SENT.queuedBody);
  });

  it("the queued state: saved on this phone, sends with signal; plain, no exclamation marks", () => {
    const html = renderToStaticMarkup(<ConnectQueued firstName="Lerato" />);
    expect(html).toContain("Thanks, Lerato.");
    expect(html).toContain("Saved on this phone. It sends when you have signal.");
    expect(html).not.toContain("!");
    const failed = renderToStaticMarkup(<ConnectQueued failed onAgain={() => undefined} />);
    expect(failed).toContain(SENT.queuedFailedTitle);
    expect(failed).toContain(SENT.queuedFailedAgain);
    expect(failed).not.toContain("!");
  });

  it("thanks them by name; under-18s get no WhatsApp promise", () => {
    expect(renderToStaticMarkup(<ConnectSent firstName="Lerato" />)).toContain("Thank you, Lerato.");
    expect(renderToStaticMarkup(<ConnectSent />)).toContain(SENT.body);
    const minor = renderToStaticMarkup(<ConnectSent under18 />);
    expect(minor).toContain(SENT.bodyUnder18);
    expect(minor).not.toContain("WhatsApp");
  });

  it("the closed state is the one friendly closed sentence", () => {
    const html = renderToStaticMarkup(<ConnectClosed />);
    expect(html).toContain("This card isn’t open right now");
    expect(html).not.toContain("<form");
  });

  it("there is no separate 'not available' copy: a missing site key reuses the closed state", () => {
    expect(SENT).not.toHaveProperty("unavailableTitle");
    expect(SENT).not.toHaveProperty("unavailableBody");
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
  type Reply = ApiResult<{ ok: true }>;
  type InfoReply = ApiResult<HulcConnectCardInfo>;
  type FlowApi = {
    connect: (body: HulcConnectBody) => Promise<Reply>;
    connectInfo: (token: string) => Promise<InfoReply>;
  };

  const CARD_INFO: HulcConnectCardInfo = { campusName: "Ridgeview Campus", nightName: "Jesus Night", nightDate: "2026-12-04T17:00:00Z" };

  function flow(reply: Reply | (() => Reply), info: InfoReply = { ok: true, data: CARD_INFO }) {
    const connect = vi.fn<(body: HulcConnectBody) => Promise<Reply>>(async () => (typeof reply === "function" ? reply() : reply));
    const connectInfo = vi.fn<(token: string) => Promise<InfoReply>>(async () => info);
    return { api: { connect, connectInfo }, connect, connectInfo };
  }

  let keyCount = 0;
  const newKey = () => `card-key-${String(++keyCount).padStart(8, "0")}`;
  /** The card's queue on a memory store (inspectable); the tag is a fixed stand-in for the hash. */
  let store = createMemoryOutboxStore<CardOutboxItem>();
  beforeEach(() => {
    keyCount = 0;
    store = createMemoryOutboxStore<CardOutboxItem>();
  });

  function mountFlow(api: FlowApi, siteKey: string | null = SITE_KEY) {
    const cardOutbox = createCardOutbox({
      store,
      tag: async (t) => `tag-of-${t.length}`,
      send: async (body) => {
        const r = await api.connect(body);
        return r.ok ? { ok: true } : { ok: false, code: r.code, retryable: r.retryable };
      },
    });
    return render(
      <ConnectFlow
        token={TOKEN}
        siteKey={siteKey}
        api={api}
        turnstileLoader={ts.loader}
        cardOutbox={cardOutbox}
        newKey={newKey}
        retryEveryMs={null}
      />
    );
  }

  it("shows the campus and night from GET connect?token= in the header", async () => {
    const { api, connectInfo } = flow({ ok: true, data: { ok: true } });
    const host = mountFlow(api);
    await settle();
    expect(connectInfo).toHaveBeenCalledWith(TOKEN);
    expect(host.textContent).toContain("HULC · Ridgeview Campus");
    expect(host.querySelector("h1")?.textContent).toBe("Jesus Night");
  });

  it("header 404 card_closed: the same closed state", async () => {
    const closed = mountFlow(flow({ ok: true, data: { ok: true } }, { ok: false, code: "card_closed", retryable: false, status: 404 }).api);
    await settle();
    expect(closed.innerHTML).toBe(renderToStaticMarkup(<ConnectClosed />));
    expect(closed.querySelector("form")).toBeNull();
  });

  it("header GET fails (no signal, network, 429, 5xx, a bad body): the form shows anyway, with a neutral title and no error", async () => {
    const failures: InfoReply[] = [
      { ok: false, code: "offline", retryable: true },
      { ok: false, code: "network", retryable: true },
      { ok: false, code: "rate_limited", retryable: true, status: 429 },
      { ok: false, code: "server_error", retryable: true, status: 500 },
      { ok: false, code: "server_error", retryable: true, status: 503 },
    ];
    for (const info of failures) {
      const host = mountFlow(flow({ ok: true, data: { ok: true } }, info).api);
      await settle();
      expect(host.querySelector("form"), info.ok ? "" : info.code).not.toBeNull();
      expect(host.querySelector("h1")?.textContent).toBe("Welcome.");
      expect(host.textContent).toContain("HULC");
      expect(host.textContent).not.toContain("Ridgeview");
      expect(host.textContent).not.toContain(hulcErrorMessage("card_rate_limited"));
      expect(host.querySelector('[role="alert"]')).toBeNull();
      expect(host.textContent).not.toContain(SENT.closedTitle);
    }
  });

  async function fillAndSend(host: HTMLElement, token = "turnstile-token-1") {
    await passCheck(token);
    fillAdult(host);
    submit(host);
    await settle();
  }

  it("an invalid link shows the closed state, and asks nothing about it", () => {
    const { api, connectInfo } = flow({ ok: true, data: { ok: true } });
    expect(connectInfo).not.toHaveBeenCalled();
    const host = render(<ConnectFlow token={null} siteKey={SITE_KEY} api={api} turnstileLoader={ts.loader} />);
    expect(host.textContent).toContain(SENT.closedTitle);
    expect(host.querySelector("form")).toBeNull();
  });

  it("no site key (missing or blank): the SAME closed state as card_closed, no form and no script", async () => {
    const closedHtml = renderToStaticMarkup(<ConnectClosed />);
    for (const siteKey of [null, "", "   "]) {
      const { api, connect } = flow({ ok: true, data: { ok: true } });
      const host = mountFlow(api, siteKey);
      await settle();
      expect(host.innerHTML, String(siteKey)).toBe(closedHtml);
      expect(host.textContent).toContain(SENT.closedTitle);
      expect(host.textContent).toContain(SENT.closedBody);
      expect(host.querySelector("form")).toBeNull();
      expect(connect).not.toHaveBeenCalled();
    }
    expect(ts.loader).not.toHaveBeenCalled();
    expect(document.querySelector('script[src*="challenges.cloudflare.com"]')).toBeNull();
  });

  it("sends the widget's token with a fresh idempotencyKey and shows thank-you; nothing is queued", async () => {
    const { api, connect } = flow({ ok: true, data: { ok: true } });
    const host = mountFlow(api);
    await fillAndSend(host);
    expect(connect).toHaveBeenCalledTimes(1);
    const body = connect.mock.calls[0]![0];
    expect(body).toMatchObject({ token: TOKEN, turnstileToken: "turnstile-token-1", idempotencyKey: "card-key-00000001" });
    expect(host.textContent).toContain("Thank you, Lerato.");
    expect(await store.getAll()).toEqual([]);
  });

  it("the sending state shows while the (>= 400 ms) answer is on its way: one send, no flash back to the form", async () => {
    let answer!: (r: Reply) => void;
    const connect = vi.fn(() => new Promise<Reply>((resolve) => (answer = resolve)));
    const host = mountFlow({ connect, connectInfo: async () => ({ ok: true, data: CARD_INFO }) });
    await passCheck();
    fillAdult(host);
    submit(host);
    await settle();
    const button = host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(button.disabled).toBe(true);
    expect(button.textContent).toBe(CONNECT.sending);
    submit(host);
    await settle();
    expect(connect).toHaveBeenCalledTimes(1);
    answer({ ok: true, data: { ok: true } });
    await settle();
    expect(host.textContent).toContain("Thank you, Lerato.");
  });

  it("each NEW submit after a refusal gets a fresh key and needs a fresh widget token", async () => {
    let reply: Reply = { ok: false, code: "server_error", retryable: true, status: 500 };
    const { api, connect } = flow(() => reply);
    const host = mountFlow(api);
    await fillAndSend(host, "first-token");
    expect(ts.api.reset).toHaveBeenCalledTimes(1);
    reply = { ok: true, data: { ok: true } };
    ts.solve("second-token");
    submit(host);
    await settle();
    expect(connect.mock.calls.map((c) => [c[0].idempotencyKey, c[0].turnstileToken])).toEqual([
      ["card-key-00000001", "first-token"],
      ["card-key-00000002", "second-token"],
    ]);
  });

  it("no signal: the card is queued (no token stored), the queued screen shows, and a replay sends the SAME key", async () => {
    let reply: Reply = { ok: false, code: "offline", retryable: true };
    const { api, connect } = flow(() => reply);
    const host = mountFlow(api);
    await fillAndSend(host, "first-token");
    expect(host.querySelector("form")).toBeNull();
    expect(host.textContent).toContain("Saved on this phone. It sends when you have signal.");
    expect(host.textContent).not.toContain("!");
    // A queued network failure keeps the widget token: it goes with the card.
    expect(ts.api.reset).not.toHaveBeenCalled();
    const queued = await store.getAll();
    expect(queued).toHaveLength(1);
    expect(queued[0]!.id).toBe("card-key-00000001");
    expect(queued[0]!.body).toMatchObject({ idempotencyKey: "card-key-00000001", turnstileToken: "first-token", firstName: "Lerato" });
    expect(JSON.stringify(queued)).not.toContain(TOKEN);
    // Signal returns: the same body, with the token put back from the page, and the SAME key.
    reply = { ok: true, data: { ok: true } };
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await settle();
    expect(connect).toHaveBeenCalledTimes(2);
    expect(connect.mock.calls[1]![0]).toMatchObject({ token: TOKEN, idempotencyKey: "card-key-00000001", turnstileToken: "first-token" });
    expect(host.textContent).toContain("Thank you, Lerato.");
    expect(await store.getAll()).toEqual([]);
  });

  it("a queued card the server then refuses for good is deleted and the person is asked to fill it in again", async () => {
    let reply: Reply = { ok: false, code: "network", retryable: true };
    const { api } = flow(() => reply);
    const host = mountFlow(api);
    await fillAndSend(host);
    reply = { ok: false, code: "invalid_input", retryable: false, status: 400, fieldKeys: ["turnstileToken"] };
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await settle();
    expect(await store.getAll()).toEqual([]);
    expect(host.textContent).toContain(SENT.queuedFailedTitle);
    click(Array.from(host.querySelectorAll("button")).find((b) => b.textContent === SENT.queuedFailedAgain)!);
    await settle();
    expect(host.querySelector("form")).not.toBeNull();
    expect(inputByLabel(host, CONNECT.firstName).value).toBe("");
  });

  it("404 card_closed and 409 consent_unavailable show the friendly closed state", async () => {
    for (const [code, status] of [
      ["card_closed", 404],
      ["consent_unavailable", 409],
    ] as const) {
      const { api } = flow({ ok: false, code, retryable: false, status });
      const host = mountFlow(api);
      await fillAndSend(host);
      expect(host.textContent, code).toContain(SENT.closedTitle);
      expect(host.querySelector("form"), code).toBeNull();
    }
  });

  it("no signal on a phone that can't queue (no WebCrypto): the form stays filled, the widget resets, plain copy", async () => {
    let reply: Reply = { ok: false, code: "offline", retryable: true };
    const { api, connect } = flow(() => reply);
    const cardOutbox = createCardOutbox({ store, tag: async () => null, send: async () => ({ ok: true }) });
    const host = render(
      <ConnectFlow token={TOKEN} siteKey={SITE_KEY} api={api} turnstileLoader={ts.loader} cardOutbox={cardOutbox} newKey={newKey} retryEveryMs={null} />
    );
    await fillAndSend(host, "first-token");
    expect(host.querySelector("form")).not.toBeNull();
    expect(host.textContent).toContain("No signal. Check your connection and try again.");
    expect(inputByLabel(host, CONNECT.firstName).value).toBe("Lerato");
    expect(ts.api.reset).toHaveBeenCalledTimes(1);
    expect(await store.getAll()).toEqual([]);
    reply = { ok: true, data: { ok: true } };
    ts.solve("second-token");
    submit(host);
    await settle();
    expect(connect).toHaveBeenCalledTimes(2);
    expect(connect.mock.calls[1]![0]).toMatchObject({ firstName: "Lerato", turnstileToken: "second-token", idempotencyKey: "card-key-00000002" });
  });

  it("429 rate_limited: own copy, the form stays, the widget resets", async () => {
    const { api } = flow({ ok: false, code: "rate_limited", retryable: true, status: 429 });
    const host = mountFlow(api);
    await fillAndSend(host);
    expect(host.textContent).toContain("Lots of people are sending right now. Please try again in a minute.");
    expect(host.querySelector("form")).not.toBeNull();
    expect(ts.api.reset).toHaveBeenCalledTimes(1);
  });

  it("400 fieldErrors.turnstileToken: our 'try the check again' beside the widget, never server text, and a reset", async () => {
    const { api } = flow({ ok: false, code: "invalid_input", retryable: false, status: 400, fieldKeys: ["turnstileToken"] });
    const host = mountFlow(api);
    await fillAndSend(host);
    const field = host.querySelector('[data-testid="turnstile-field"]')!;
    expect(field.textContent).toContain("Please try the check again.");
    expect(ts.api.reset).toHaveBeenCalledTimes(1);
    // A fresh answer clears the line.
    ts.solve("fresh");
    expect(host.querySelector('[data-testid="turnstile-field"]')!.textContent).not.toContain("Please try the check again.");
  });

  it("invalid_input keeps the form, with our copy for the refused field", async () => {
    const { api } = flow({ ok: false, code: "invalid_input", retryable: false, status: 400, fieldKeys: ["whatsapp"] });
    const host = mountFlow(api);
    await fillAndSend(host);
    expect(host.querySelector("form")).not.toBeNull();
    expect(host.textContent).toContain(hulcErrorMessage("invalid_phone"));
    expect(ts.api.reset).toHaveBeenCalledTimes(1);
  });

  it("maps the card's own words by code", () => {
    expect(connectErrorCode("offline")).toBe("card_no_signal");
    expect(connectErrorCode("network")).toBe("card_no_signal");
    expect(connectErrorCode("rate_limited")).toBe("card_rate_limited");
    expect(connectErrorCode("server_error")).toBe("server_error");
  });
});

describe("Turnstile script stays on the card", () => {
  it("only turnstile-widget.tsx names Cloudflare's script, and only the connect card uses the widget", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const dir = join(process.cwd(), "src/components/departments/hulc");
    const sources = readdirSync(dir).filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\./.test(f));
    const naming = sources.filter((f) => readFileSync(join(dir, f), "utf8").includes("challenges.cloudflare.com"));
    expect(naming).toEqual(["turnstile-widget.tsx"]);
    const importing = sources.filter((f) => /from "\.\/turnstile-widget"/.test(readFileSync(join(dir, f), "utf8")));
    expect(importing.sort()).toEqual(["connect-card.tsx", "connect-flow.tsx"]);
    // connect-flow only takes the loader's type, to pass it through.
    expect(readFileSync(join(dir, "connect-flow.tsx"), "utf8")).toMatch(/import type \{ TurnstileLoader \} from "\.\/turnstile-widget"/);
  });

  it("the real loader adds the script once, explicit render, and resolves window.turnstile", async () => {
    const { loadTurnstileScript, TURNSTILE_SCRIPT_URL } = await import("./turnstile-widget");
    expect(TURNSTILE_SCRIPT_URL).toBe("https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit");
    const appended: HTMLScriptElement[] = [];
    const doc = {
      createElement: () => ({}) as HTMLScriptElement,
      head: { appendChild: (el: HTMLScriptElement) => appended.push(el) },
    } as unknown as Document;
    const win: { turnstile?: TurnstileApi } = {};
    const first = loadTurnstileScript(doc, win);
    const second = loadTurnstileScript(doc, win);
    expect(appended).toHaveLength(1);
    expect(appended[0]!.src).toBe(TURNSTILE_SCRIPT_URL);
    win.turnstile = ts.api;
    appended[0]!.onload!(new Event("load"));
    expect(await first).toBe(ts.api);
    expect(await second).toBe(ts.api);
    // Already there: no second script.
    expect(await loadTurnstileScript(doc, win)).toBe(ts.api);
    expect(appended).toHaveLength(1);
  });
});

describe("PhoneField (any country, as the server allows)", () => {
  it("shows +27 by default; steps aside once the person types their own + or 00; takes up to 40 characters", () => {
    const za = renderToStaticMarkup(<PhoneField id="p" label="WhatsApp" value="082 555 0100" onChange={vi.fn()} />);
    expect(za).toContain('data-testid="country-code"');
    expect(za).toContain('maxLength="40"');
    expect(za).toContain('autoComplete="tel"');
    for (const value of ["+44 7911 123456", " 0044 7911 123456"]) {
      const intl = renderToStaticMarkup(<PhoneField id="p" label="WhatsApp" value={value} onChange={vi.fn()} />);
      expect(intl, value).not.toContain('data-testid="country-code"');
    }
  });

  it("the card's hint says how to give a number from another country", () => {
    expect(CONNECT.whatsappHint).toMatch(/country code/);
    expect(CONNECT.whatsappHint).not.toMatch(/9 digits/);
  });
});

describe("the card keeps only its queue", () => {
  it("no card source touches localStorage, sessionStorage or a raw IndexedDB; only connect-flow queues, through card-outbox", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const dir = join(process.cwd(), "src/components/departments/hulc");
    for (const file of ["connect-card.tsx", "connect-flow.tsx", "connect-sent.tsx", "connect-validate.ts", "turnstile-widget.tsx", "card-outbox.ts"]) {
      const source = readFileSync(join(dir, file), "utf8");
      expect(source, file).not.toMatch(/localStorage|sessionStorage|indexedDB\.open|console\./);
    }
    for (const file of ["connect-card.tsx", "connect-sent.tsx", "connect-validate.ts", "turnstile-widget.tsx"]) {
      expect(readFileSync(join(dir, file), "utf8"), file).not.toMatch(/enqueue/);
    }
  });

  it("on load, the first card queue (which kept tokens) is deleted (best effort)", async () => {
    const deleteDatabase = vi.fn();
    vi.stubGlobal("indexedDB", { deleteDatabase });
    try {
      render(
        <ConnectFlow
          token={TOKEN}
          siteKey={SITE_KEY}
          turnstileLoader={ts.loader}
          api={{ connect: vi.fn(), connectInfo: vi.fn(async () => ({ ok: false as const, code: "offline" as const, retryable: true })) }}
          cardOutbox={createCardOutbox({ store: createMemoryOutboxStore<CardOutboxItem>(), send: async () => ({ ok: true }) })}
          retryEveryMs={null}
        />
      );
      await act(async () => {
        await Promise.resolve();
      });
      expect(deleteDatabase).toHaveBeenCalledWith("hulc-connect-outbox");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
