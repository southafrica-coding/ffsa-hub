/** Copy that only the open link uses. Question wording comes from teams.ts, not from here. */

export const OPEN_LEDE =
  "A short note from you about how this Sunday went for your team. About two minutes. The pastors will read these every week.";

export const TEAM_PICKER_LABEL = "Which team are you on?";
export const TEAM_PICKER_PLACEHOLDER = "Choose your team";
export const NAME_LABEL = "Your name";
export const NAME_PLACEHOLDER = "First and last name";

export const OPEN_FIELD_ERROR = {
  team: "Choose your team.",
  name: "Please add your name.",
  nameLong: "Keep your name under 120 characters.",
  details: "Keep this under 2,000 characters.",
  empty: "Add a rating or a few words before sending.",
} as const;

export const OPEN_STATE_COPY = {
  invalid: { title: "This link isn’t valid.", body: "Ask your pastor for the link to this week’s note." },
  future: { title: "This link isn’t open yet.", body: "Ask your pastor for the link to this week’s note." },
  expired: { title: "This link has closed.", body: "Ask your pastor for this week’s link if you still need to send a note." },
} as const;

export function openMessageForCode(code: string): string {
  switch (code) {
    case "invalid_input":
      return "A few things to fix before sending.";
    case "payload_too_large":
      return "That’s too much to send at once. Shorten your answers and try again.";
    case "rate_limited":
      return "Too many tries. Wait a minute, then try again.";
    case "invalid_sunday":
    case "link_closed":
      return OPEN_STATE_COPY.expired.body;
    default:
      return "Please try again in a few minutes.";
  }
}
