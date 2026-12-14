// FFSA Hub — Mailing-list on-ramps (stream 0B).
//
// Easy ways to join a public list (QR code, share link, event check-in, a
// "keep me updated" tick on any public form), all double opt-in:
//
//   1. requestSubscription() validates, rate-limits, drops honeypot bots and
//      emails a confirmation link. It writes NOTHING to contacts.
//   2. confirmSubscription() runs when the link comes back. Only then is the
//      contact found or created, added to the label, and given its consent
//      evidence: contacts.consent_basis = 'consent', consent_source = the
//      on-ramp, consent_at = the confirm time (Hub Data 0C columns), plus
//      the consent_events rows (migration 187): opted_in at the request
//      time and confirmed at the confirm time.
//
// Stateless: the confirm token (src/lib/tokens/subscribe-confirm.ts) carries
// the request, because 0C has no pending/confirmed_at column.
//
// Every send goes through sendViaResend → getResend(), which is sandboxed
// outside production (src/lib/email/send-mode.ts).
//
// Dependencies are injectable so the unit tests run on mocks only — no
// database, no Resend.

import { createHash } from "node:crypto";
import {
  MAIN_LIST_SLUG,
  ONRAMP_HONEYPOT_FIELD,
  isOnrampSource,
  type ContactConsentFields,
  type OnrampConfirmResponse,
  type OnrampFieldError,
  type OnrampSource,
  type OnrampSubscribeError,
  type OnrampSubscribeResponse,
  type PublicFormOptInInput,
  type PublicFormOptInResult,
} from "@/lib/comms/contracts";
import {
  signSubscribeConfirmToken,
  verifySubscribeConfirmToken,
} from "@/lib/tokens/subscribe-confirm";
import { recordConsentEvent, type ConsentSource as EventSource } from "@/lib/consent/record";
import type { RateLimiter } from "@/lib/rate-limit";
import type { ResendSendInput, ResendSendResult } from "@/lib/email/resend-send";
import { escapeHtml } from "@/lib/email/placeholders";
import { FFSA_BRAND } from "@/lib/brand/ffsa";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export type OnrampDeps = {
  admin: () => Client;
  send: (input: ResendSendInput) => Promise<ResendSendResult>;
  limiter: () => RateLimiter;
  now?: () => number;
  appUrl?: string;
  log?: (msg: string) => void;
};

export type RequestContext = { ip: string | null; userAgent: string | null };

/** Per-IP and per-address limits. The per-address one stops mail-bombing. */
export const ONRAMP_LIMITS = {
  ip: { limit: 10, windowSeconds: 10 * 60 },
  email: { limit: 3, windowSeconds: 60 * 60 },
} as const;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function clean(v: unknown, max = 120): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

function appUrl(deps: OnrampDeps) {
  return (deps.appUrl || process.env.NEXT_PUBLIC_APP_URL || "https://www.ffsahub.com").replace(/\/+$/, "");
}

/**
 * consent_events.source (migration 187's vocabulary) for an on-ramp. 502
 * maps 187 → contacts.consent_source as web_form → form_opt_in and
 * event_signup → event_checkin; 187 has no QR or share-link mechanism, and
 * both are web forms, so they record as web_form.
 */
export function consentEventSourceFor(source: OnrampSource): EventSource {
  return source === "event_checkin" ? "event_signup" : "web_form";
}

/** The 0C columns for a confirmed on-ramp sign-up. */
export function consentFieldsFor(source: OnrampSource, confirmedAtMs: number): ContactConsentFields {
  return {
    consent_basis: "consent",
    consent_source: source,
    consent_at: new Date(confirmedAtMs).toISOString(),
  };
}

/**
 * Is this address one we must not subscribe or email? True for a hard
 * bounce / complaint on the suppression list (email_suppressions), a contact
 * marked bounced, or an unsubscribes row that came from a complaint or a
 * bounce threshold — those are not the person's own choice to undo.
 * An ordinary opt-out (footer, preferences page, staff) is NOT suppression:
 * a fresh double opt-in is exactly how someone comes back.
 */
export const PROTECTED_UNSUBSCRIBE_SOURCES = ["complaint", "bounce_threshold"] as const;

async function isSuppressed(
  admin: Client,
  email: string,
  contact?: { id: string; marketing_status?: string | null } | null
): Promise<boolean> {
  const { data: supp } = await admin
    .from("email_suppressions")
    .select("reason")
    .eq("email_normalized", email)
    .limit(1)
    .maybeSingle();
  if (supp) return true;
  const c =
    contact !== undefined
      ? contact
      : (
          await admin
            .from("contacts")
            .select("id, marketing_status")
            .eq("email_normalized", email)
            .limit(1)
            .maybeSingle()
        ).data;
  if (!c) return false;
  if (c.marketing_status === "bounced") return true;
  const { data: blocked } = await admin
    .from("unsubscribes")
    .select("id")
    .eq("contact_id", c.id)
    .in("source", [...PROTECTED_UNSUBSCRIBE_SOURCES])
    .limit(1)
    .maybeSingle();
  return !!blocked;
}

type RequestResult = {
  status: 202 | 400 | 404 | 429 | 500;
  body: OnrampSubscribeResponse;
};

function invalid(message: string, field: OnrampFieldError): RequestResult {
  return { status: 400, body: { ok: false, error: "invalid", message, field } };
}

/**
 * Step 1: validate and send the confirmation email. `body` is the parsed,
 * untrusted request body (OnrampSubscribeRequest when well-formed).
 */
export async function requestSubscription(
  body: Record<string, unknown>,
  ctx: RequestContext,
  deps: OnrampDeps
): Promise<RequestResult> {
  // Honeypot: answer exactly like a real sign-up, do nothing.
  if (clean(body[ONRAMP_HONEYPOT_FIELD], 500)) {
    return { status: 202, body: { ok: true, status: "pending_confirmation", label: null } };
  }

  const slug = clean(body.slug, 80);
  const email = clean(body.email, 254).toLowerCase();
  const firstName = clean(body.firstName, 80);
  const lastName = clean(body.lastName, 80);
  const sourceRef = clean(body.sourceRef, 120) || null;

  if (!slug) return invalid("Missing list.", "slug");
  if (!isOnrampSource(body.source)) return invalid("Unknown sign-up source.", "source");
  if (body.consent !== true) {
    return invalid("Please tick the box to say you'd like to hear from us.", "consent");
  }
  if (!firstName) return invalid("Please enter your first name.", "firstName");
  if (!EMAIL_RE.test(email)) return invalid("Please enter a valid email address.", "email");
  const source = body.source;

  const limiter = deps.limiter();
  for (const [key, opts] of [
    [`onramp:ip:${ctx.ip ?? "unknown"}`, ONRAMP_LIMITS.ip],
    [`onramp:email:${email}`, ONRAMP_LIMITS.email],
  ] as const) {
    let r;
    try {
      r = await limiter.hit(key, opts);
    } catch {
      continue; // fail open, like the shared limiter itself
    }
    if (!r.allowed) {
      const retryAfter = Math.max(1, Math.ceil((r.resetAt.getTime() - (deps.now?.() ?? Date.now())) / 1000));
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
  }

  const { data: label } = await deps
    .admin()
    .from("labels")
    .select("id, name, slug")
    .eq("slug", slug)
    .eq("public_subscribe", true)
    .eq("is_active", true)
    .maybeSingle();
  if (!label) {
    return {
      status: 404,
      body: { ok: false, error: "list_unavailable", message: "This sign-up link is no longer available." },
    };
  }

  // A suppressed address gets the same answer as anyone else (so the API
  // never says who is on a list or why) but no email is sent.
  if (await isSuppressed(deps.admin(), email)) {
    (deps.log ?? console.info)("[onramp] confirmation email skipped: address suppressed");
    return { status: 202, body: { ok: true, status: "pending_confirmation", label: label.name } };
  }

  const nowMs = deps.now?.() ?? Date.now();
  const token = signSubscribeConfirmToken({
    email,
    firstName,
    lastName,
    slug: label.slug,
    source,
    sourceRef,
    requestedAt: Math.floor(nowMs / 1000),
    ip: ctx.ip,
    userAgent: ctx.userAgent,
  });
  const confirmUrl = `${appUrl(deps)}/api/public/onramp/confirm?token=${encodeURIComponent(token)}`;
  const mail = confirmationEmail({ firstName, labelName: label.name, confirmUrl });

  const sent = await deps.send({
    fromEmail: (process.env.RESEND_FROM_EMAIL || "noreply@ffsahub.com").trim(),
    fromName: FFSA_BRAND.legalName,
    to: email,
    subject: mail.subject,
    html: mail.html,
    text: mail.text,
    category: "onramp_confirm",
  });
  if (sent.error) {
    (deps.log ?? console.warn)(`[onramp] confirmation email failed (${source}): ${sent.error}`);
    return {
      status: 500,
      body: { ok: false, error: "unavailable", message: "We couldn't send the confirmation email. Please try again." },
    };
  }

  return { status: 202, body: { ok: true, status: "pending_confirmation", label: label.name } };
}

export function confirmationEmail(args: { firstName: string; labelName: string; confirmUrl: string }) {
  const org = FFSA_BRAND.legalName;
  const address = FFSA_BRAND.contact.address;
  const subject = `Please confirm: ${args.labelName} emails from ${org}`;
  const url = escapeHtml(args.confirmUrl);
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#111;max-width:520px;">
<p>Hi ${escapeHtml(args.firstName)},</p>
<p>Someone (we hope you) asked to receive <strong>${escapeHtml(args.labelName)}</strong> emails from ${escapeHtml(org)}. Please confirm by pressing the button below.</p>
<p><a href="${url}" style="display:inline-block;background:#111;color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none;font-weight:bold;">Yes, keep me updated</a></p>
<p style="font-size:13px;color:#555;">This link works for 7 days. If you didn't ask for this, ignore this email and you won't be added to anything.</p>
<p style="font-size:12px;color:#777;">${escapeHtml(org)} &middot; ${escapeHtml(address)}<br/>You're receiving this one email because your address was entered on our sign-up form.</p>
</div>`;
  const text = `Hi ${args.firstName},

Someone (we hope you) asked to receive ${args.labelName} emails from ${org}. Please confirm here:

${args.confirmUrl}

This link works for 7 days. If you didn't ask for this, ignore this email and you won't be added to anything.

${org} · ${address}
You're receiving this one email because your address was entered on our sign-up form.`;
  return { subject, html, text };
}

/** A short, non-reversible reference to one confirm token, for idempotency. */
function tokenRef(token: string) {
  return createHash("sha256").update(token).digest("hex").slice(0, 24);
}

/**
 * Step 2: the link came back. Verify it, then write the subscription and
 * its consent evidence. Idempotent: a second confirm of the same token
 * finds its own confirmed event and changes nothing.
 */
export async function confirmSubscription(
  token: string,
  deps: Pick<OnrampDeps, "admin" | "now" | "log">
): Promise<OnrampConfirmResponse> {
  const nowMs = deps.now?.() ?? Date.now();
  const v = verifySubscribeConfirmToken(token, Math.floor(nowMs / 1000));
  if (!v.valid) {
    return v.reason === "expired"
      ? { ok: false, status: "expired", message: "This confirmation link has expired. Please sign up again." }
      : { ok: false, status: "invalid", message: "This confirmation link isn't valid." };
  }
  const c = v.claims;
  const admin = deps.admin();
  const fail = (): OnrampConfirmResponse => ({
    ok: false,
    status: "error",
    message: "We couldn't confirm your subscription. Please try the link again.",
  });

  const { data: label } = await admin
    .from("labels")
    .select("id, name, slug")
    .eq("slug", c.slug)
    .eq("public_subscribe", true)
    .eq("is_active", true)
    .maybeSingle();
  if (!label) {
    return { ok: false, status: "list_unavailable", message: "This list is no longer open for sign-ups." };
  }

  const ref = `onramp confirm ${tokenRef(token)}`;
  const confirmed = (): OnrampConfirmResponse => ({
    ok: true,
    status: "confirmed",
    label: label.name,
    slug: label.slug,
  });

  // Existing contact wins — never create a duplicate for someone we know.
  const { data: existing } = await admin
    .from("contacts")
    .select("id, first_name, last_name, marketing_status")
    .eq("email_normalized", c.email)
    .limit(1)
    .maybeSingle();

  // Suppressed (hard bounce, complaint, bounce threshold): change nothing —
  // not the contact's status, not its opt-outs, not the consent log. The
  // person sees the same "confirmed" as anyone, so nothing is revealed.
  if (await isSuppressed(admin, c.email, existing ?? null)) {
    (deps.log ?? console.info)("[onramp] confirm ignored: address suppressed");
    return confirmed();
  }

  let contactId: string;
  if (existing) {
    contactId = existing.id;
    const { data: already } = await admin
      .from("consent_events")
      .select("id")
      .eq("contact_id", contactId)
      .eq("kind", "confirmed")
      .eq("label_id", label.id)
      .eq("evidence->>note", ref)
      .limit(1)
      .maybeSingle();
    if (already) return confirmed();

    const patch: Record<string, unknown> = {};
    if (!existing.first_name && c.firstName) patch.first_name = c.firstName;
    if (!existing.last_name && c.lastName) patch.last_name = c.lastName;
    // They just confirmed they want email, so an earlier ordinary opt-out
    // ('unsubscribed_all') or a 'pending' status no longer reflects their
    // wishes. 'bounced' never reaches here (suppressed above).
    if (existing.marketing_status !== "subscribed") patch.marketing_status = "subscribed";
    if (Object.keys(patch).length > 0) {
      const { error } = await admin.from("contacts").update(patch).eq("id", contactId);
      if (error) return fail();
    }
  } else {
    const { data: created, error } = await admin
      .from("contacts")
      .insert({
        first_name: c.firstName,
        last_name: c.lastName,
        email: c.email,
        source: "public_subscribe",
        marketing_status: "subscribed",
      })
      .select("id")
      .single();

    // contacts has no unique index on email_normalized, so two confirms for
    // the same address at once (a link scanner and the person) can both
    // insert. Settle it deterministically: every racer re-reads the rows for
    // this address, they all agree on the oldest (created_at, then id) as
    // the one to keep, and only a loser deletes its own row. A just-created
    // row has nothing attached yet, so deleting it is safe.
    const { data: rows } = await admin
      .from("contacts")
      .select("id, created_at")
      .eq("email_normalized", c.email)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true });
    const all = (rows ?? []) as { id: string }[];
    const keeper = all[0]?.id ?? created?.id;
    if (!keeper) return fail();
    if (created && created.id !== keeper) {
      await admin.from("contacts").delete().eq("id", created.id);
    }
    if (error && !created && all.length === 0) return fail();
    contactId = keeper;
    // Only the request that actually created the surviving row logs
    // "contact_created".
    if (created && created.id === keeper) {
      await admin.from("activity_events").insert({
        contact_id: contactId,
        event_type: "contact_created",
        payload: { source: "public_subscribe", onramp: c.source, label: label.name },
      });
    }
  }

  // Clear opt-outs BEFORE adding the label: an unsubscribes row (global or
  // for this label) would otherwise have the 046 trigger remove it again.
  // Complaint / bounce-threshold rows are never deleted here (a suppressed
  // contact already returned above; this guards the label-scoped case too).
  await admin
    .from("unsubscribes")
    .delete()
    .eq("contact_id", contactId)
    .not("source", "in", `(${PROTECTED_UNSUBSCRIBE_SOURCES.join(",")})`)
    .or(`label_id.eq.${label.id},label_id.is.null`);

  const { error: labelErr } = await admin
    .from("contact_labels")
    .upsert(
      { contact_id: contactId, label_id: label.id, added_via: `onramp:${c.source}:${label.slug}` },
      { onConflict: "contact_id,label_id", ignoreDuplicates: true }
    );
  if (labelErr) return fail();

  await admin.from("activity_events").insert({
    contact_id: contactId,
    event_type: "label_added",
    related_label_id: label.id,
    payload: { source: "public_subscribe", onramp: c.source },
  });

  // Hub Data 0C columns. Written separately and best-effort so this keeps
  // working on a database where 0C is not applied yet (PostgREST would
  // refuse the unknown columns); consent_events below is the record either way.
  const fields = consentFieldsFor(c.source, nowMs);
  const { error: consentErr } = await admin.from("contacts").update(fields).eq("id", contactId);
  if (consentErr) {
    (deps.log ?? console.warn)(
      `[onramp] contacts.consent_* not written (is Hub Data 0C applied?): ${consentErr.message ?? consentErr}`
    );
  }

  const eventSource = consentEventSourceFor(c.source);
  const evidence = {
    ip: c.ip,
    userAgent: c.userAgent,
    formId: c.sourceRef,
  };
  await recordConsentEvent(admin, {
    contactId,
    kind: "opted_in",
    source: eventSource,
    labelId: label.id,
    at: new Date(c.requestedAt * 1000).toISOString(),
    evidence: { ...evidence, note: `On-ramp ${c.source}: ${label.name}` },
  });
  await recordConsentEvent(admin, {
    contactId,
    kind: "confirmed",
    source: eventSource,
    labelId: label.id,
    at: fields.consent_at,
    evidence: { ...evidence, note: ref },
  });

  return confirmed();
}

/**
 * For existing public forms: call after the form's own save, passing whether
 * the person ticked "keep me updated". Never throws and never blocks the
 * form — a failed opt-in is reported, not raised.
 */
export async function optInFromPublicForm(
  input: PublicFormOptInInput,
  ctx: RequestContext,
  deps: OnrampDeps
): Promise<PublicFormOptInResult> {
  if (input.keepMeUpdated !== true) return { status: "skipped" };
  try {
    const r = await requestSubscription(
      {
        slug: input.slug ?? MAIN_LIST_SLUG,
        email: input.email,
        firstName: input.firstName,
        lastName: input.lastName,
        source: input.source ?? "form_opt_in",
        sourceRef: input.sourceRef,
        consent: true,
      },
      ctx,
      deps
    );
    return r.body.ok
      ? { status: "pending_confirmation" }
      : { status: "failed", error: (r.body as OnrampSubscribeError).error };
  } catch {
    return { status: "failed", error: "unavailable" };
  }
}
