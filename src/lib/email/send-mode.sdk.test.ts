// Review's repro for PR #855 finding 2, kept as a regression test: the REAL
// Resend SDK with fetch stubbed, no env => every way of sending must make
// ZERO network calls in a sandbox.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Resend } from "resend";
import { sandboxResendClient } from "@/lib/email/send-mode";

let calls: string[] = [];
beforeEach(() => {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      calls.push(String(url));
      return new Response(JSON.stringify({ id: "real-1", data: [{ id: "real-b" }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    })
  );
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const payload = { from: "a@ffsahub.com", to: "someone@gmail.com", subject: "x", html: "x" };
const env = {} as Record<string, string | undefined>;
const client = () => sandboxResendClient(new Resend("re_fake"), env);

describe("sandbox with the real SDK (no allowlist, no redirect => ZERO network calls)", () => {
  it("emails.send", async () => { await client().emails.send(payload); expect(calls).toHaveLength(0); });
  it("batch.send", async () => { await client().batch.send([payload]); expect(calls).toHaveLength(0); });
  it("emails.create (documented alias)", async () => { await client().emails.create(payload); expect(calls).toHaveLength(0); });
  it("batch.create (documented alias)", async () => { await client().batch.create([payload]); expect(calls).toHaveLength(0); });
  it("broadcasts.send / events.send / emails.update are refused", async () => {
    const c = client();
    await c.broadcasts.send("b1");
    await c.events.send({ event: "e", email: "someone@gmail.com" } as never);
    await c.emails.update({ id: "e1", scheduledAt: "2027-01-01T00:00:00Z" });
    expect(calls).toHaveLength(0);
  });
  it("sanity: the unwrapped SDK DOES call the network (the stub is live)", async () => {
    await new Resend("re_fake").emails.create(payload);
    expect(calls).toHaveLength(1);
  });
});

describe("sandbox with an allowlist still delivers only to the allowlist, via create too", () => {
  it("emails.create to an allowlisted address reaches the network once; others do not", async () => {
    const c = sandboxResendClient(new Resend("re_fake"), { EMAIL_SANDBOX_ALLOWLIST: "me@ffsahub.com" });
    await c.emails.create({ ...payload, to: "someone@gmail.com" });
    expect(calls).toHaveLength(0);
    await c.emails.create({ ...payload, to: "me@ffsahub.com" });
    expect(calls).toHaveLength(1);
  });
});
