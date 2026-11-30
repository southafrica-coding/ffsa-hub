import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const admin = vi.fn();
const applyProviderEvent = vi.fn();
const handleInboundEmail = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => admin() }));
vi.mock("@/lib/email/ledger", () => ({ applyProviderEvent: (...a: unknown[]) => applyProviderEvent(...a) }));
vi.mock("@/lib/consent/record", () => ({ recordConsentEvent: vi.fn() }));
vi.mock("@/lib/email/inbound", () => ({ handleInboundEmail: (...a: unknown[]) => handleInboundEmail(...a) }));

const { POST } = await import("./route");

// Fake test key, base64 after whsec_ like Resend's.
const SECRET = `whsec_${Buffer.from("fake-test-signing-key").toString("base64")}`;
const BODY = JSON.stringify({ type: "email.sent", data: { email_id: "em_1" } });

function sign(id: string, ts: string, body: string, secret = SECRET) {
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  return `v1,${createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest("base64")}`;
}
function req(body: string, headers: Record<string, string>) {
  return new Request("http://localhost/api/integrations/resend/webhook", { method: "POST", body, headers });
}
const signed = (body = BODY) => {
  const ts = String(Math.floor(Date.now() / 1000));
  return req(body, { "svix-id": "msg_1", "svix-timestamp": ts, "svix-signature": sign("msg_1", ts, body) });
};

describe("Resend webhook signing (fail closed)", () => {
  const saved = process.env.RESEND_WEBHOOK_SECRET;
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    admin.mockReset();
    applyProviderEvent.mockReset();
    handleInboundEmail.mockReset();
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.RESEND_WEBHOOK_SECRET;
    else process.env.RESEND_WEBHOOK_SECRET = saved;
    vi.restoreAllMocks();
  });

  it.each([undefined, "", "   "])("refuses every event with 503 when the secret is %j, touching nothing", async (value) => {
    if (value === undefined) delete process.env.RESEND_WEBHOOK_SECRET;
    else process.env.RESEND_WEBHOOK_SECRET = value;
    const res = await POST(signed());
    expect(res.status).toBe(503);
    const inbound = await POST(req(JSON.stringify({ type: "email.received", data: { email_id: "em_2" } }), {}));
    expect(inbound.status).toBe(503);
    expect(admin).not.toHaveBeenCalled();
    expect(applyProviderEvent).not.toHaveBeenCalled();
    expect(handleInboundEmail).not.toHaveBeenCalled();
  });

  it("refuses a missing or wrong signature with 401 when the secret is set", async () => {
    process.env.RESEND_WEBHOOK_SECRET = SECRET;
    expect((await POST(req(BODY, {}))).status).toBe(401);
    const ts = String(Math.floor(Date.now() / 1000));
    const wrong = sign("msg_1", ts, BODY, `whsec_${Buffer.from("other-key").toString("base64")}`);
    expect((await POST(req(BODY, { "svix-id": "msg_1", "svix-timestamp": ts, "svix-signature": wrong }))).status).toBe(401);
    expect(admin).not.toHaveBeenCalled();
  });

  it("accepts a correctly signed event", async () => {
    process.env.RESEND_WEBHOOK_SECRET = SECRET;
    const res = await POST(signed());
    expect(res.status).toBeLessThan(300);
  });
});
