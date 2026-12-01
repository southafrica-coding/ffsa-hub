/** User-facing copy. Server error text is never shown; map by code. */

export const FORM_TITLE = "How did it go?";

export const OVERALL_LABEL = "Overall, how did this Sunday go?";
export const OVERALL_ENDS = { low: "Tough", high: "Great" } as const;

export const WENT_WELL_LABEL = "What went well?";
export const WENT_WELL_PLACEHOLDER = "A moment, a person, or something that just worked.";

export const IMPROVE_LABEL = "What should we improve for next week?";
export const IMPROVE_PLACEHOLDER = "One or two things we’d do differently.";

export const ISSUES_LABEL = "Any issues or incidents we should know about?";
export const ISSUES_HELP = "Equipment, people, safeguarding, or anything that needs a follow-up.";
export const ISSUES_PLACEHOLDER = "Leave blank if nothing to flag.";

export const CELEBRATE_LABEL = "Anyone to celebrate or follow up?";
export const CELEBRATE_HELP = "A name is enough. Add a short note if it helps.";
export const PERSON_NAME_PLACEHOLDER = "Name";
export const PERSON_NOTE_PLACEHOLDER = "Celebrate, or something to follow up";

export const SEND_LABEL = "Send this week’s note";
export const UPDATE_LABEL = "Update this week’s note";
export const OPTIONAL = "Optional";

export const THANKS_TITLE = "Thank you.";
export const THANKS_CLOSE = "You can close this page.";

export const USED_BANNER = "You’ve already sent this week’s note. You can update it.";

export const STATE_COPY = {
  invalid: {
    title: "This link isn’t valid.",
    body: "Ask your pastor for a new one if you still need to send this week’s note.",
  },
  expired: {
    title: "This link has expired.",
    body: "Ask your pastor for a new one if you still need to send this week’s note.",
  },
  unavailable: {
    title: "This form isn’t available right now.",
    body: "Please try again in a few minutes.",
  },
  preview: {
    title: "This form isn’t taking replies right now.",
    body: "Please try again later.",
  },
} as const;

export const FIELD_ERROR = {
  rating: "Choose a score.",
  wentWell: "Please tell us.",
  improve: "Please tell us.",
  issues: "Keep this under 2,000 characters.",
  personName: "Keep this under 200 characters.",
  personNote: "Keep this under 2,000 characters.",
  teamAnswers: "Check this field and try again.",
  /** Name + note are saved together in one 2,000-character field. */
  celebrate: "Keep the name and note together under 2,000 characters.",
  teamAnswersTooLarge: "The team answers are too long. Shorten them and try again.",
} as const;

export type PublicErrorCode =
  | "invalid_token"
  | "expired"
  | "cancelled"
  | "flag_off"
  | "preview_writes_disabled"
  | "invalid_input"
  | "unavailable"
  | "payload_too_large"
  | "rate_limited";

export function messageForCode(code: PublicErrorCode | string): string {
  switch (code) {
    case "invalid_token":
    case "cancelled":
      return STATE_COPY.invalid.body;
    case "expired":
      return STATE_COPY.expired.body;
    case "preview_writes_disabled":
      return STATE_COPY.preview.body;
    case "flag_off":
    case "unavailable":
      return STATE_COPY.unavailable.body;
    case "invalid_input":
      return "A few things to fix before sending.";
    case "payload_too_large":
      return "That’s too much to send at once. Shorten your answers and try again.";
    case "rate_limited":
      return "Too many tries. Wait a minute, then try again.";
    default:
      return STATE_COPY.unavailable.body;
  }
}

export function formLede(teamLabel: string): string {
  return `A short note from you as this week’s ${teamLabel} lead. About two minutes. The pastors will read these every week.`;
}

export function thanksBody(teamThanks: string): string {
  return `We’ve got this week’s note from ${teamThanks}. The pastors will read it.`;
}
