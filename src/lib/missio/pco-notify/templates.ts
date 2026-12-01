// ────────────────────────────────────────────────────────────
// Missio PCO → WhatsApp scheduling request — wording
// ────────────────────────────────────────────────────────────
// Pure. Jack (30 Nov 2026 22:10 SAST, via Lead): ONLY the request template
// with Accept / Decline. No Thursday / Saturday reminder templates.
//
// The template is DEFINED here so Jack can submit it in Meta. Nothing in
// the Hub creates or submits templates; the request is only sent once
// listApprovedTemplates sees it APPROVED and PCO_WA_NOTIFY_ENABLED is on.
// Everything else is a session message: it only goes after the volunteer
// taps, which opens the 24-hour window.

import { templateValue } from "../whatsapp/bot/templates";

export const REQUEST_TEMPLATE = {
  name: "missio_schedule_request",
  category: "UTILITY",
  language: "en",
  body: "Hi {{1}}, you've been asked to serve at Missio on {{2}} as {{3}} ({{4}}). Can you make it?",
  variables: ["first name", "date and time", "position", "team"],
  examples: ["Thandi", "Sunday 6 Dec, 9:30am", "Usher", "Ushers"],
  /** Quick-reply buttons: a tap comes back as type=button with context.id = the request's wamid. */
  quickReplies: ["Accept", "Decline"],
} as const;

/** How long a Decline waits for a typed reason before it goes to PCO without one. */
export const DECLINE_REASON_WAIT_MS = 15 * 60 * 1000;

export const MAX_REASON_LENGTH = 1000;

const TZ = "Africa/Johannesburg";

/** "Sunday 6 Dec, 9:30am" in Johannesburg time. "Sunday" alone if the time is missing. */
export function serviceDateLabel(iso: string | null): string {
  const at = iso ? new Date(iso) : null;
  if (!at || Number.isNaN(at.getTime())) return "Sunday";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ,
    weekday: "long",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const ampm = get("dayPeriod").toLowerCase().replace(/\./g, "").replace(/\s/g, "");
  return `${get("weekday")} ${get("day")} ${get("month")}, ${get("hour")}:${get("minute")}${ampm}`;
}

/** The {{1}}–{{4}} values, never empty or multi-line. */
export function requestValues(input: {
  firstName: string | null;
  planStartsAt: string | null;
  positionName: string | null;
  teamName: string | null;
}): Record<string, string> {
  return {
    "body:1": templateValue(input.firstName, "there"),
    "body:2": templateValue(serviceDateLabel(input.planStartsAt), "Sunday"),
    "body:3": templateValue(input.positionName, "a volunteer"),
    "body:4": templateValue(input.teamName, "Missio"),
  };
}

/** Which button they tapped, from the button text WhatsApp echoes back. */
export function tappedAnswer(text: string | null): "accept" | "decline" | null {
  const t = (text ?? "").trim().toLowerCase();
  if (t === "accept") return "accept";
  if (t === "decline") return "decline";
  return null;
}

/** A typed "skip" (any case, optional punctuation) means: decline without a reason. */
export function isSkip(text: string | null): boolean {
  return /^\s*skip[.!]*\s*$/i.test(text ?? "");
}

export const COPY = {
  confirmed: (planStartsAt: string | null, positionName: string | null) =>
    `Thanks, you're confirmed for Missio on ${serviceDateLabel(planStartsAt)}${positionName ? ` as ${templateValue(positionName, "a volunteer")}` : ""}. See you there.`,
  reasonPrompt:
    "Thanks for letting us know. If you like, reply with a short reason in the next 15 minutes so we can plan, or reply SKIP.",
  // Lead / Review, 30 Nov 2026: team leaders can't read these tables, so
  // don't say "We've told your team leader".
  declined: "Thanks, we've let the Missio team know.",
  writebackError:
    "Sorry, we couldn't update the schedule just now. Please try again, or open your plan in Planning Center.",
  alreadyRecorded: (status: "C" | "D") =>
    status === "C"
      ? "Thanks, we already have you down as confirmed for this one."
      : "Thanks, we already have you down as unable to make this one.",
  /** An Accept that arrived while their previous answer was still being saved; the retry pass posts it. */
  answerInFlight:
    "Thanks, we're still saving your previous answer. We'll update it in a few minutes. If it hasn't changed by then, open your plan in Planning Center.",
  /** A Decline that arrived while their previous answer was still being saved; declines aren't retried. */
  answerAgain:
    "Thanks, we're still saving your previous answer, so we couldn't take this one. If you need to change it, please open your plan in Planning Center.",
  /** A leader changed the assignment in Planning Center while we waited for the reason. */
  leaderUpdated: "Thanks. This one was just updated in Planning Center, so please check your plan there.",
  /** A reply on an assignment PCO no longer has (soft-removed). */
  noLongerOnPlan: "Thanks. You're no longer on the plan for this one, so there's nothing to answer.",
} as const;
