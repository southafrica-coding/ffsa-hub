import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/missio/whatsapp/server", () => ({ approvedTemplates: vi.fn() }));
import { templateView, type TemplateView } from "@/lib/missio/whatsapp/rules";
import { SUNDAY_FEEDBACK_TEMPLATES, liveSundayFeedbackSender, templateValues } from "./whatsapp";

const CONFIG = { accessToken: "wa-secret", phoneNumberId: "PNID", wabaId: "WABA" };
const BODY =
  "Hi {{1}}, thanks for leading {{2}} on {{3}}. Please share a few quick thoughts on how it went: {{4}}";

function view(overrides: Partial<{ name: string; language: string; category: string; buttons: unknown[] }> = {}): TemplateView {
  return templateView({
    name: overrides.name ?? SUNDAY_FEEDBACK_TEMPLATES.send.name,
    language: overrides.language ?? "en",
    status: "APPROVED",
    category: overrides.category ?? "UTILITY",
    components: [{ type: "BODY", text: BODY }, ...(overrides.buttons ? [{ type: "BUTTONS", buttons: overrides.buttons }] : [])],
  } as never)!;
}

const MESSAGE = { firstName: "Thandi", teamName: "Audio/Visual", dateLabel: "Sunday 29 November", link: "https://hub.test/missio/sunday-feedback/" + "k".repeat(43) };

function graph(ok = true) {
  const calls: Array<{ url: string; body: unknown }> = [];
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init?.body)) });
    return ok
      ? new Response(JSON.stringify({ messages: [{ id: "wamid.1" }] }))
      : new Response(JSON.stringify({ error: { code: 131026, message: "Undeliverable to +27821110001" } }), { status: 400 });
  });
  return { calls, fetcher };
}

afterEach(() => vi.restoreAllMocks());

describe("liveSundayFeedbackSender", () => {
  it("sends the approved UTILITY template with the four body values", async () => {
    const g = graph();
    const s = liveSundayFeedbackSender({ store: { findThread: vi.fn() }, config: CONFIG, loadTemplates: async () => ({ ok: true, templates: [view()] }), fetcher: g.fetcher });
    const prepared = await s.prepare("send");
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect(await prepared.sender.send("+27821110001", MESSAGE)).toEqual({ ok: true });
    expect(g.calls).toHaveLength(1);
    expect(g.calls[0].url).toContain("/PNID/messages");
    expect(g.calls[0].body).toMatchObject({
      messaging_product: "whatsapp",
      to: "+27821110001",
      type: "template",
      template: { name: "missio_sunday_feedback_v1", language: { code: "en" } },
    });
    const params = JSON.stringify(g.calls[0].body);
    for (const v of ["Thandi", "Audio/Visual", "Sunday 29 November", MESSAGE.link]) expect(params).toContain(v);
  });

  it("refuses when settings are missing or the template isn't approved, UTILITY and sendable", async () => {
    const noConfig = liveSundayFeedbackSender({ store: { findThread: vi.fn() }, config: null, loadTemplates: vi.fn() });
    expect(await noConfig.prepare("send")).toEqual({ ok: false, reason: "not_configured" });
    for (const templates of [
      [],
      [view({ name: "something_else" })],
      [view({ language: "en_GB" })],
      [view({ category: "MARKETING" })],
      [view({ buttons: [{ type: "URL", text: "Open", url: "https://hub.test/{{1}}" }] })],
    ]) {
      const s = liveSundayFeedbackSender({ store: { findThread: vi.fn() }, config: CONFIG, loadTemplates: async () => ({ ok: true, templates }) });
      expect(await s.prepare("send")).toEqual({ ok: false, reason: "template_unavailable" });
    }
    const failed = liveSundayFeedbackSender({ store: { findThread: vi.fn() }, config: CONFIG, loadTemplates: async () => ({ ok: false }) });
    expect(await failed.prepare("remind")).toEqual({ ok: false, reason: "template_unavailable" });
  });

  it("a Graph failure returns only the numeric code and logs nothing about the number", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const g = graph(false);
    const s = liveSundayFeedbackSender({ store: { findThread: vi.fn() }, config: CONFIG, loadTemplates: async () => ({ ok: true, templates: [view()] }), fetcher: g.fetcher });
    const prepared = await s.prepare("send");
    if (!prepared.ok) throw new Error("not ready");
    const out = await prepared.sender.send("+27821110001", MESSAGE);
    expect(out).toEqual({ ok: false, reason: "graph_error", code: 131026 });
    expect(JSON.stringify(out)).not.toContain("+27");
    expect(JSON.stringify(errors.mock.calls)).not.toMatch(/\+27|wa-secret|kkkk/);
  });

  it("optOutState reads the thread: out after STOP, unknown (don't send) when the read fails", async () => {
    const findThread = vi.fn(async (_org: string, e164: string) =>
      e164 === "+1" ? ({ opted_out_at: "2026-11-01T00:00:00Z" } as never) : e164 === "+2" ? ({ opted_out_at: null } as never) : null,
    );
    const s = liveSundayFeedbackSender({ store: { findThread }, config: CONFIG });
    expect(await s.optOutState("org", "+1")).toBe("out");
    expect(await s.optOutState("org", "+2")).toBe("in");
    expect(await s.optOutState("org", "+3")).toBe("in");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const broken = liveSundayFeedbackSender({ store: { findThread: vi.fn(async () => { throw new Error("db down +27821110001"); }) }, config: CONFIG });
    expect(await broken.optOutState("org", "+27821110001")).toBe("unknown");
  });

  it("templateValues flattens and trims values; the link is passed whole", () => {
    expect(templateValues({ ...MESSAGE, firstName: "  Thandi\n\tM  ", teamName: "" })).toEqual({
      "body:1": "Thandi M",
      "body:2": "-",
      "body:3": "Sunday 29 November",
      "body:4": MESSAGE.link,
    });
  });
});
