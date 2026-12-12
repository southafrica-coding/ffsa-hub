// FFSA Hub — Email send mode (stream 0B, finding F3).
//
// Preview deployments share the production database, so a preview that can
// reach Resend can email real contacts. The send mode closes that door:
//
//   live     only when VERCEL_ENV === "production" and EMAIL_SEND_MODE is not
//            "sandbox". Every email goes where it was addressed.
//   sandbox  everywhere else — previews, local dev, tests. A recipient on
//            EMAIL_SANDBOX_ALLOWLIST is delivered; anyone else is rerouted to
//            EMAIL_SANDBOX_REDIRECT when that is set, and otherwise skipped.
//            With neither set (the default), a sandbox makes ZERO Resend
//            calls.
//
// EMAIL_SEND_MODE=live outside production does NOT turn sending on: there is
// deliberately no switch that lets a preview email real people.
//
// The guard is applied to the shared Resend client (getResend() in
// ./resend.ts), so every send path — resend-send.ts, campaign-send.ts,
// send-transactional.ts and the raw getResend().emails.send() callers — is
// covered without touching each one.

import type { Resend } from "resend";
import { randomUUID } from "node:crypto";

export type EmailSendMode = "live" | "sandbox";

type Env = Record<string, string | undefined>;

export function getEmailSendMode(env: Env = process.env): EmailSendMode {
  if (env.VERCEL_ENV !== "production") return "sandbox";
  return env.EMAIL_SEND_MODE?.trim().toLowerCase() === "sandbox" ? "sandbox" : "live";
}

/**
 * EMAIL_SANDBOX_ALLOWLIST: comma/space separated. An entry is either a full
 * address (jack@example.com) or a whole domain written "@example.com".
 */
export function sandboxAllowlist(env: Env = process.env): string[] {
  return (env.EMAIL_SANDBOX_ALLOWLIST ?? "")
    .split(/[\s,;]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function sandboxRedirect(env: Env = process.env): string | null {
  const r = env.EMAIL_SANDBOX_REDIRECT?.trim();
  return r && /^[^\s@]+@[^\s@]+$/.test(r) ? r : null;
}

/** The bare address out of "Name <a@b.c>" or "a@b.c". */
function bareAddress(v: string): string {
  const m = /<([^>]+)>/.exec(v);
  return (m ? m[1] : v).trim().toLowerCase();
}

export function isAllowlisted(address: string, allow: string[]): boolean {
  // A header-style list ("x@evil.com, y@ffsahub.com") is allowed only when
  // EVERY address in it is, never because the last one happens to match.
  const parts = address.split(",").map(bareAddress).filter(Boolean);
  if (parts.length === 0) return false;
  return parts.every((a) => {
    const domain = a.slice(a.lastIndexOf("@"));
    return allow.some((e) => (e.startsWith("@") ? domain === e : a === e));
  });
}

type Addr = string | string[] | undefined;
const list = (v: Addr): string[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

/** send: the payload to deliver, or null to skip it entirely. */
type SandboxPlan<P> = { send: P | null; rerouted: number; skipped: number };

/**
 * Decide what a sandbox does with one outgoing email: the payload to send
 * (recipients filtered/rerouted, subject marked) or null to skip it.
 */
export function planSandboxSend<
  P extends { to: Addr; cc?: Addr; bcc?: Addr; subject?: string; headers?: Record<string, string> }
>(payload: P, env: Env = process.env): SandboxPlan<P> {
  const allow = sandboxAllowlist(env);
  const redirect = sandboxRedirect(env);
  const all = [...list(payload.to), ...list(payload.cc), ...list(payload.bcc)];

  const to = list(payload.to).filter((a) => isAllowlisted(a, allow));
  const cc = list(payload.cc).filter((a) => isAllowlisted(a, allow));
  const bcc = list(payload.bcc).filter((a) => isAllowlisted(a, allow));
  const rerouted = all.length - to.length - cc.length - bcc.length;
  if (rerouted > 0 && redirect && !to.some((a) => bareAddress(a) === redirect.toLowerCase())) {
    to.push(redirect);
  }
  if (to.length === 0) return { send: null, rerouted: 0, skipped: all.length };

  return {
    send: {
      ...payload,
      to,
      cc: cc.length ? cc : undefined,
      bcc: bcc.length ? bcc : undefined,
      subject: payload.subject ? `[Sandbox] ${payload.subject}` : "[Sandbox]",
      headers: {
        ...(payload.headers ?? {}),
        "X-FFSA-Send-Mode": "sandbox",
        ...(rerouted > 0 ? { "X-FFSA-Sandbox-Rerouted": String(rerouted) } : {}),
      },
    },
    rerouted,
    skipped: 0,
  };
}

/** Prefix of the ids handed back for skipped sandbox sends. */
export const SANDBOX_ID_PREFIX = "sandbox-skipped-";

/** Ids handed back for skipped sandbox sends, so callers' ledgers stay sane. */
export function sandboxMessageId(): string {
  return `${SANDBOX_ID_PREFIX}${randomUUID()}`;
}

/**
 * True when a message id is the placeholder for an email the sandbox did NOT
 * send. Anything that records "sent" in the (shared) database must check
 * this and record a skip instead.
 */
export function isSandboxSkippedId(id: string | null | undefined): boolean {
  return typeof id === "string" && id.startsWith(SANDBOX_ID_PREFIX);
}

// Counts only: recipient addresses are personal information and never logged.
function log(msg: string) {
  console.info(`[email-sandbox] ${msg}`);
}

/**
 * Wrap a Resend client so emails.send and batch.send obey the sandbox. All
 * other members (domains, receiving, get, …) pass straight through.
 */
export function sandboxResendClient(real: Resend, env: Env = process.env): Resend {
  type SendArgs = Parameters<Resend["emails"]["send"]>;
  type BatchArgs = Parameters<Resend["batch"]["send"]>;

  const send = async (...[payload, options]: SendArgs) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const plan = planSandboxSend(payload as any, env);
    if (!plan.send) {
      log(`skipped 1 email (${plan.skipped} recipient(s)); nothing sent`);
      return { data: { id: sandboxMessageId() }, error: null, headers: null };
    }
    log(`sending 1 email to allowlist (${plan.rerouted} rerouted)`);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return real.emails.send(plan.send as any, options);
  };

  const batchSend = async (...[payloads, options]: BatchArgs) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const plans = payloads.map((p) => planSandboxSend(p as any, env));
    const keptIdx: number[] = [];
    plans.forEach((p, i) => p.send && keptIdx.push(i));
    log(`batch of ${payloads.length}: ${keptIdx.length} to allowlist, ${payloads.length - keptIdx.length} skipped`);

    const ids: ({ id: string } | null)[] = payloads.map(() => null);
    const errors: { index: number; message: string }[] = [];
    if (keptIdx.length > 0) {
      const res = await real.batch.send(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        keptIdx.map((i) => plans[i].send) as any,
        options?.idempotencyKey
          ? { ...options, idempotencyKey: `${options.idempotencyKey}:sandbox` }
          : options
      );
      if (res.error) return res;
      // Map the real response back onto input positions (permissive mode
      // omits rejected emails from `data` and names them in `errors`).
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const body = res.data as any;
      const rejected = new Map<number, string>();
      for (const e of body?.errors ?? []) rejected.set(keptIdx[e.index], e.message);
      const got: { id: string }[] = body?.data ?? [];
      const positional = got.length === keptIdx.length;
      let next = 0;
      keptIdx.forEach((orig, k) => {
        if (rejected.has(orig)) return;
        const r = positional ? got[k] : got[next++];
        if (r?.id) ids[orig] = { id: r.id };
      });
      for (const [index, message] of rejected) errors.push({ index, message });
    }
    plans.forEach((p, i) => {
      if (!p.send) ids[i] = { id: sandboxMessageId() };
    });
    const data = ids.filter((x): x is { id: string } => !!x);
    return {
      data: { data, ...(errors.length ? { errors } : {}) },
      error: null,
      headers: null,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any;
  };

  // The SDK documents `create` as the primary name and `send` as its alias,
  // for both emails and batch; override both so neither is a way around the
  // guard. (The real client's own send/create are only ever reached through
  // `real.…` above, so they never loop back into these.)
  const emails = Object.create(real.emails, {
    send: { value: send },
    create: { value: send },
  });
  const batch = Object.create(real.batch ?? {}, {
    send: { value: batchSend },
    create: { value: batchSend },
  });
  // Other SDK calls that can make Resend email people without going through
  // send/create (broadcast to an audience, fire an automation event, change
  // a scheduled email). Nothing in the Hub uses them; in a sandbox they are
  // refused outright rather than guarded, so a future caller fails loudly.
  const blocked = (what: string) => async () => {
    log(`blocked ${what}; not available outside production`);
    return {
      data: null,
      error: { name: "sandbox_blocked", message: `${what} is disabled outside production`, statusCode: 403 },
      headers: null,
    };
  };
  const broadcasts = Object.create(real.broadcasts ?? {}, {
    create: { value: blocked("broadcasts.create") },
    send: { value: blocked("broadcasts.send") },
  });
  const events = Object.create(real.events ?? {}, {
    send: { value: blocked("events.send") },
  });
  const emailsWithUpdate = Object.create(emails, {
    update: { value: blocked("emails.update") },
  });

  return Object.create(real, {
    emails: { value: emailsWithUpdate },
    batch: { value: batch },
    broadcasts: { value: broadcasts },
    events: { value: events },
  }) as Resend;
}
