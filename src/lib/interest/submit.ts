// FFSA Hub — interest sign-up pages: the public submit flow.
//
// No email of any kind is sent or queued from here (Jack, 10 Dec 2026):
// sign-ups count straight away, no confirmation step.
//
// Consent rules (Lead, 10 Dec 2026; contract §6):
//   - Every sign-up gets the page's label, ticked or not.
//   - consent_events only when "Keep me updated" is ticked.
//   - A NEW contact from an unticked sign-up is created 'pending' (allowed
//     by contacts.marketing_status, migration 041), so v_campaign_audience
//     (which needs 'subscribed') can't email them via the page label.
//   - An existing contact's marketing_status is never changed, except an
//     interest-created 'pending' contact who later ticks → 'subscribed'.
//   - A topic opt-out is lifted only when they tick, and only for this topic.
//     A global opt-out is never lifted here, and suppressions never are.
//   - A globally unsubscribed contact who ticks gets THIS topic only through
//     contact_topic_optins (migration 511, design D); until 511 is applied
//     they stay excluded and the event records applied:false.
//   - The flow never calls enrollOnLabelAdded, so no workflow email starts.

import {
  INTEREST_HONEYPOT_FIELD,
  type InterestPage,
  type InterestPageState,
  type InterestSubmitResponse,
  type PublicInterestPageClosed,
} from "./contracts";
import { clean, parseSubmission } from "./validate";
import type { ConsentBlock, InterestContactOps, InterestStore, TopicConsentContext } from "./data";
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

/** Per IP and per address, as the #855 on-ramp does. */
export const INTEREST_SUBMIT_LIMITS = {
  ip: { limit: 20, windowSeconds: 10 * 60 },
  identity: { limit: 5, windowSeconds: 60 * 60 },
} as const;

/** Contract §3: NOT is_closed AND opens_at <= now (or null) AND closes_at > now (or null). */
export function pageState(page: Pick<InterestPage, "isClosed" | "opensAt" | "closesAt">, nowMs: number): InterestPageState {
  if (page.isClosed) return "closed";
  if (page.closesAt && Date.parse(page.closesAt) <= nowMs) return "closed";
  if (page.opensAt && Date.parse(page.opensAt) > nowMs) return "not_open_yet";
  return "open";
}

/** Contract §9.1: a closed page shows only its title and closed message. */
export function closedView(page: InterestPage): PublicInterestPageClosed {
  return { state: "closed", title: page.title, closedMessage: page.formDefinition.wording.closed_message };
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
    body: { ok: false, error: "rate_limited", message: "Too many sign-ups from here. Please try again a little later.", retryAfter },
  };
}

/** POST /api/public/interest/:slug. `body` is the parsed, untrusted JSON. */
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
    return { status: 201, body: { ok: true, status: "signed_up", signedUpAt: new Date(nowMs).toISOString(), keepUpdated: false } };
  }

  const ipHit = await limited(deps.limiter, `interest:ip:${ctx.ip ?? "unknown"}`, INTEREST_SUBMIT_LIMITS.ip, nowMs);
  if (ipHit) return ipHit;

  const slug = clean(slugRaw, 80).toLowerCase();
  if (!slug) return NOT_FOUND;
  const page = await deps.store.getPageBySlug(slug);
  if (!page) return NOT_FOUND;
  const state = pageState(page, nowMs);
  if (state === "not_open_yet") return NOT_FOUND;
  if (state === "closed") {
    return { status: 410, body: { ok: false, error: "closed", message: page.formDefinition.wording.closed_message } };
  }

  const parsed = parseSubmission(body, page.formDefinition, ctx.src);
  if (!parsed.ok) {
    return {
      status: 400,
      body: { ok: false, error: "invalid", message: "Please check the highlighted fields.", fieldErrors: parsed.fieldErrors },
    };
  }
  const s = parsed.value;

  const identity = s.email ?? `phone:${s.phone?.replace(/\D/g, "")}`;
  const idHit = await limited(deps.limiter, `interest:id:${identity}`, INTEREST_SUBMIT_LIMITS.identity, nowMs);
  if (idHit) return idHit;

  const consentText = s.keepUpdated ? page.formDefinition.wording.consent_label.slice(0, 500) : null;
  const consentCtx: TopicConsentContext = {
    labelId: page.labelId,
    pageSlug: page.slug,
    consentText,
    source: s.source,
    evidence: { ip: ctx.ip, userAgent: ctx.userAgent },
  };

  /**
   * The tick, part 1 — BEFORE the label goes on. Returns why a tick can't
   * take full effect, if so:
   *   suppressed         nothing applied, no consent event, no opt-out lifted
   *   global_unsubscribe handled in part 2 (design D: topic-only allow row)
   *   null               lift THIS topic's own opt-out, promote an
   *                      interest-created 'pending' contact
   */
  async function prepareTick(contactId: string): Promise<ConsentBlock> {
    const block = await deps.contacts.consentBlock(contactId, s.email);
    if (block === null) {
      await deps.contacts.liftTopicOptOut(contactId, consentCtx);
      await deps.contacts.promoteInterestPending(contactId);
    }
    return block;
  }

  /**
   * The tick, part 2 — AFTER the label is on and the sign-up is saved, so a
   * globally unsubscribed contact follows contract §10 step 4 in order:
   * label, sign-up, opted_in event, contact_topic_optins.
   */
  async function finishTick(contactId: string, block: ConsentBlock) {
    if (block === "suppressed") {
      log("[interest] keep-updated not applied: address suppressed");
      return;
    }
    if (block === null) {
      await deps.contacts.recordTopicOptIn(contactId, consentCtx, { applied: true });
      return;
    }
    // Globally unsubscribed: this topic only, via contact_topic_optins (511).
    const r = await deps.contacts.grantTopicOnly(contactId, consentCtx);
    if (r === "granted") return;
    // 511 not applied yet, or not eligible: stay excluded, say so.
    if (r === "unavailable") log("[interest] contact_topic_optins missing (is 511 applied?): staying excluded");
    await deps.contacts.recordTopicOptIn(contactId, consentCtx, {
      applied: false,
      reason: r === "unavailable" ? "topic_optins_unavailable" : "global_unsubscribe",
    });
  }

  try {
    const { contactId } = await deps.contacts.upsertContact({
      firstName: s.firstName,
      lastName: s.lastName,
      email: s.email,
      phone: s.phone,
      newMarketingStatus: s.keepUpdated ? "subscribed" : "pending",
      source: `interest:${page.slug}`,
    });

    // Same person again → the first sign-up stands.
    const existing = await deps.store.findSignup(page.id, contactId);
    if (existing) return await alreadySignedUp(existing);

    // Every sign-up gets the label; a ticked one lifts its topic opt-out first.
    const block = s.keepUpdated ? await prepareTick(contactId) : null;
    await deps.contacts.addLabel(contactId, page.labelId, page.slug);

    const inserted = await deps.store.insertSignup({
      pageId: page.id,
      contactId,
      answers: s.answers,
      keepUpdated: s.keepUpdated,
      consentText,
      source: s.source,
    });
    if (!inserted.ok) {
      if (inserted.reason === "conflict") {
        // Lost a race with a simultaneous submit by the same person.
        const first = await deps.store.findSignup(page.id, contactId);
        if (first) return await alreadySignedUp(first, true);
      }
      log(`[interest] sign-up insert failed (${page.slug}): ${inserted.reason} ${inserted.message ?? ""}`);
      return unavailable();
    }
    if (s.keepUpdated) await finishTick(contactId, block);
    return { status: 201, body: { ok: true, status: "signed_up", signedUpAt: inserted.value.createdAt, keepUpdated: s.keepUpdated } };
  } catch (err) {
    log(`[interest] submit failed (${page.slug}): ${err instanceof Error ? err.message : String(err)}`);
    return unavailable();
  }

  async function alreadySignedUp(
    first: { id: string; createdAt: string; keepUpdated: boolean; contactId: string },
    tickHandled = false
  ): Promise<SubmitResult> {
    let keep = first.keepUpdated;
    // Unticked the first time, ticked now: honour the newer wish (contract
    // §6: keep_updated = existing OR new). An untick is never a withdrawal.
    if (s.keepUpdated && !keep) {
      if (!tickHandled) {
        const block = await prepareTick(first.contactId);
        await deps.contacts.addLabel(first.contactId, page!.labelId, page!.slug);
        await deps.store.markKeepUpdated(first.id, consentText, s.source);
        await finishTick(first.contactId, block);
      } else {
        await deps.store.markKeepUpdated(first.id, consentText, s.source);
      }
      keep = true;
    }
    return { status: 200, body: { ok: true, status: "already_signed_up", signedUpAt: first.createdAt, keepUpdated: keep } };
  }
}

function unavailable(): SubmitResult {
  return { status: 500, body: { ok: false, error: "unavailable", message: "We couldn't save your sign-up. Please try again." } };
}
