import { describe, expect, it } from "vitest";
import { cronAuthorized } from "./cron-auth";

const req = (auth?: string) => new Request("http://x", { headers: auth ? { authorization: auth } : {} });
const env = (CRON_SECRET?: string) => ({ CRON_SECRET }) as unknown as NodeJS.ProcessEnv;

describe("cronAuthorized", () => {
  it("refuses everything when CRON_SECRET isn't set", () => {
    expect(cronAuthorized(req(), env())).toBe(false);
    expect(cronAuthorized(req("Bearer "), env(""))).toBe(false);
    expect(cronAuthorized(req("Bearer undefined"), env())).toBe(false);
  });
  it("accepts only the exact bearer secret", () => {
    expect(cronAuthorized(req("Bearer s3cret"), env("s3cret"))).toBe(true);
    expect(cronAuthorized(req("Bearer s3cre"), env("s3cret"))).toBe(false);
    expect(cronAuthorized(req("s3cret"), env("s3cret"))).toBe(false);
    expect(cronAuthorized(req(), env("s3cret"))).toBe(false);
  });
});

import { createHmac } from "node:crypto";
import { dripToken, dripTokenAuthorized, dripWindow, sendScheduledAuthorized } from "./cron-auth";

describe("drip token (pg_cron → send-scheduled)", () => {
  const SECRET = "fake-secret";
  const now = 1_764_500_000_000; // fixed clock
  const w = dripWindow(now);
  const drip = (win: number, secret = SECRET) => `Drip ${dripToken(secret, win)}`;

  it("uses 5-minute windows and HMAC-SHA256(secret, 'drip:'+w) in hex", () => {
    expect(w).toBe(Math.floor(now / 1000 / 300));
    const hex = createHmac("sha256", SECRET).update(`drip:${w}`).digest("hex");
    expect(dripToken(SECRET, w)).toBe(`${w}.${hex}`);
    expect(dripToken(SECRET, w)).not.toContain(SECRET);
  });
  it("accepts the current window and one either side", () => {
    for (const win of [w - 1, w, w + 1]) expect(dripTokenAuthorized(req(drip(win)), env(SECRET), now)).toBe(true);
  });
  it("refuses stale or future windows", () => {
    expect(dripTokenAuthorized(req(drip(w - 2)), env(SECRET), now)).toBe(false);
    expect(dripTokenAuthorized(req(drip(w + 2)), env(SECRET), now)).toBe(false);
  });
  it("refuses a token made with another key, or a window swapped onto a valid MAC", () => {
    expect(dripTokenAuthorized(req(drip(w, "other")), env(SECRET), now)).toBe(false);
    const mac = dripToken(SECRET, w).split(".")[1];
    expect(dripTokenAuthorized(req(`Drip ${w - 1}.${mac}`), env(SECRET), now)).toBe(false);
  });
  it("refuses malformed headers", () => {
    const good = drip(w);
    for (const bad of [good.toUpperCase(), good.replace("Drip ", "drip "), good + "0", good.slice(0, -1), `Drip ${w}`, `Drip .${"a".repeat(64)}`, `Drip -${w}.${"a".repeat(64)}`, `Bearer ${dripToken(SECRET, w)}`])
      expect(dripTokenAuthorized(req(bad), env(SECRET), now)).toBe(false);
  });
  it("fails closed without CRON_SECRET", () => {
    expect(dripTokenAuthorized(req(drip(w, "")), env(""), now)).toBe(false);
    expect(dripTokenAuthorized(req(drip(w, "undefined")), env(), now)).toBe(false);
    expect(sendScheduledAuthorized(req(drip(w, "")), env(""), now)).toBe(false);
    expect(sendScheduledAuthorized(req("Bearer "), env(""), now)).toBe(false);
  });
  it("send-scheduled takes either the Vercel bearer or a drip token", () => {
    expect(sendScheduledAuthorized(req(`Bearer ${SECRET}`), env(SECRET), now)).toBe(true);
    expect(sendScheduledAuthorized(req(drip(w)), env(SECRET), now)).toBe(true);
    expect(sendScheduledAuthorized(req(), env(SECRET), now)).toBe(false);
    expect(sendScheduledAuthorized(req(`Bearer x`), env(SECRET), now)).toBe(false);
  });
});
