// FFSA Hub — interest sign-up pages: the public submit flow.
//
// No email of any kind is sent or queued from here (Jack, 10 Dec 2026):
// sign-ups count straight away, no confirmation step.

import {
  INTEREST_HONEYPOT_FIELD,
  type InterestPage,
  type InterestPageState,
  type InterestSubmitResponse,
  type PublicInterestPage,
} from "./contracts";
import { clean, parseSubmission } from "./validate";
import type { InterestContactOps, InterestStore } from "./data";
import type { RateLimiter } from "@/lib/rate-limit";

export type SubmitDeps = {
  store: InterestStore;
  contacts: InterestContactOps;
  limiter: RateLimiter;
  now?: () => number;
  log?: (msg: string) => void;
};

export type SubmitContext = {
  ip: string | null;
  userAgent: string | null;
  /** The ?src= query value, if any. */
  src: string | null;
};

/** Same shape as the on-ramp limits on #855: per IP and per address. */
export const INTEREST_SUBMIT_LIMITS = {
  ip: { limit: 20, windowSeconds: 10 * 60 },
  email: { limit: 5, windowSeconds: 60 * 60 },
} as const;

/** open / not_open_yet / closed, from status and the page's dates. */
export function pageState(page: Pick<InterestPage, "status" | "opensAt" | "closesAt">, nowMs: number): InterestPageState {
  if (page.status === "closed") return "closed";
  if (page.closesAt && Date.parse(page.closesAt) <= nowMs) return "closed";
  if (page.opensAt && Date.parse(page.opensAt) > nowMs) return "not_open_yet";
  return "open";
}

export function toPublicPage(page: InterestPage, nowMs: number): PublicInterestPage {
  return {
    slug: page.slug,
    title: page.title,
    description: page.description,
    imageUrl: page.imageUrl,
    opensAt: page.opensAt,
    closesAt: page.closesAt,
    state: pageState(page, nowMs),
    formDefinition: page.formDefinition,
  };
}

export type SubmitResult = { status: number; body: InterestSubmitResponse };

const NOT_FOUND: SubmitResult = {
  status: 404,
  body: { ok: false, error: "not_found", message: "This sign-up page isn't available." },
};

async function limited(
  limiter: RateLimiter,
  key: string,
  opts: { limit: number; windowSeconds: number },
  nowMs: number
): Promise<SubmitResult | null> {
  let r;
  try {
    r = await limiter.hit(key, opts);
  } catch {
    return null; // fail open, like the shared limiter
  }
  if (r.allowed) return null;
  const retryAfter = Math.max(1, Math.ceil((r.resetAt.getTime() - nowMs) / 1000));
  return {
    status: 429,
    body: {
      ok: false,
      error: "rate_limited",
      message: "Too many sign-ups from here. Please try again a little later.",
      retryAfter,
    },
  };
}

/**
 * POST /api/public/interest/:slug. `body` is the parsed, untrusted JSON.
 */
export async function submitInterest(
  slugRaw: string,
  body: Record<string, unknown>,
  ctx: SubmitContext,
  deps: SubmitDeps
): Promise<SubmitResult> {
  const nowMs = deps.now?.() ?? Date.now();
  const log = deps.log ?? console.warn;

  // Honeypot: look exactly like a success, do nothing.
  if (clean(body[INTEREST_HONEYPOT_FIELD], 500)) {
    return {
      status: 201,
      body: { ok: true, status: "signed_up", signedUpAt: new Date(nowMs).toISOString(), keepMeUpdated: false },
    };
  }

  const ipHit = await limited(deps.limiter, `interest:ip:${ctx.ip ?? "unknown"}`, INTEREST_SUBMIT_LIMITS.ip, nowMs);
  if (ipHit) return ipHit;

  const slug = clean(slugRaw, 80).toLowerCase();
  if (!slug) return NOT_FOUND;
  const page = await deps.store.getPageBySlug(slug);
  if (!page || page.status === "draft") return NOT_FOUND;

  const state = pageState(page, nowMs);
  if (state === "closed") {
    return {
      status: 410,
      body: {
        ok: false,
        error: "closed",
        message: page.formDefinition.wording?.closedMessage || "Sign-ups for this page have closed.",
      },
    };
  }
  if (state === "not_open_yet") {
    return { status: 409, body: { ok: false, error: "not_open_yet", message: "Sign-ups haven't opened yet." } };
  }

  const parsed = parseSubmission(body, page.formDefinition, ctx.src);
  if (!parsed.ok) {
    return {
      status: 400,
      body: { ok: false, error: "invalid", message: "Please check the highlighted fields.", fieldErrors: parsed.fieldErrors },
    };
  }
  const s = parsed.value;

  const emailHit = await limited(deps.limiter, `interest:email:${s.email}`, INTEREST_SUBMIT_LIMITS.email, nowMs);
  if (emailHit) return emailHit;

  const nowIso = new Date(nowMs).toISOString();
  const consentCtx = page.labelId
    ? { labelId: page.labelId, pageSlug: page.slug, evidence: { ip: ctx.ip, userAgent: ctx.userAgent } }
    : null;

  /** Tick → topic consent. Returns true when consent was recorded. */
  async function applyTick(contactId: string | null): Promise<boolean> {
    if (!contactId || !consentCtx) return false;
    if (await deps.contacts.isSuppressed(contactId, s.email)) {
      log("[interest] keep-me-updated not applied: address suppressed");
      return false;
    }
    await deps.contacts.resubscribeTopicOnly(contactId, consentCtx);
    await deps.contacts.recordTopicOptIn(contactId, consentCtx);
    return true;
  }

  try {
    // Same email again → the first sign-up stands.
    const existing = await deps.store.findSignup(page.id, s.email);
    if (existing) return await alreadySignedUp(existing);

    const contact = await deps.contacts.upsertContact({
      firstName: s.firstName,
      lastName: s.lastName,
      email: s.email,
      phone: s.phone,
      // A brand-new contact who didn't tick is not mailable ('pending'),
      // so the page label can't put them in a campaign audience.
      newMarketingStatus: s.keepMeUpdated ? "subscribed" : "pending",
      source: `interest:${page.slug}`,
    });

    // Consent (and lifting a topic opt-out) BEFORE the label goes on.
    const consented = s.keepMeUpdated ? await applyTick(contact.contactId) : false;
    if (contact.contactId && page.labelId) {
      await deps.contacts.addLabel(contact.contactId, page.labelId, `interest:${page.slug}`);
    }

    const inserted = await deps.store.insertSignup({
      pageId: page.id,
      contactId: contact.contactId,
      name: s.name,
      email: s.email,
      phone: s.phone,
      answers: s.answers,
      keepMeUpdated: s.keepMeUpdated,
      consentAt: consented ? nowIso : null,
      sourceTag: s.sourceTag,
      ip: ctx.ip,
      userAgent: ctx.userAgent,
    });
    if (!inserted.ok) {
      if (inserted.reason === "conflict") {
        // Lost a race with a simultaneous submit of the same address.
        const first = await deps.store.findSignup(page.id, s.email);
        if (first) return await alreadySignedUp(first, true);
      }
      log(`[interest] sign-up insert failed (${page.slug}): ${inserted.reason} ${"message" in inserted ? inserted.message ?? "" : ""}`);
      return unavailable();
    }
    return {
      status: 201,
      body: { ok: true, status: "signed_up", signedUpAt: inserted.value.createdAt, keepMeUpdated: s.keepMeUpdated },
    };
  } catch (err) {
    log(`[interest] submit failed (${page.slug}): ${err instanceof Error ? err.message : String(err)}`);
    return unavailable();
  }

  async function alreadySignedUp(
    first: { id: string; createdAt: string; keepMeUpdated: boolean; contactId: string | null },
    tickAlreadyHandled = false
  ): Promise<SubmitResult> {
    let keep = first.keepMeUpdated;
    // They didn't tick the first time and do now: honour the newer wish.
    // (Never the other way: an untick here is not an unsubscribe.)
    if (s.keepMeUpdated && !keep && !tickAlreadyHandled && first.contactId) {
      if (await applyTick(first.contactId)) {
        if (page!.labelId) await deps.contacts.addLabel(first.contactId, page!.labelId, `interest:${page!.slug}`);
        await deps.store.setSignupConsent(first.id, nowIso, first.contactId);
        keep = true;
      }
    }
    return { status: 200, body: { ok: true, status: "already_signed_up", signedUpAt: first.createdAt, keepMeUpdated: keep } };
  }
}

function unavailable(): SubmitResult {
  return {
    status: 500,
    body: { ok: false, error: "unavailable", message: "We couldn't save your sign-up. Please try again." },
  };
}
