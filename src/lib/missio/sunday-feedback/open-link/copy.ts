/** Copy that only the open link uses. Question wording comes from teams.ts, not from here. */

export const OPEN_LEDE =
  "How did this Sunday go for your team? It takes about two minutes, and the pastors read every one.";

export const TEAM_PICKER_LABEL = "Which team are you on?";
export const TEAM_PICKER_PLACEHOLDER = "Choose your team";
export const NAME_LABEL = "Your name";
export const NAME_PLACEHOLDER = "First and last name";

export const TEAM_PICKER_HINT = "Pick your team to see its two questions.";
export const SENDING_LABEL = "Sending…";
/** The details question, split into a short label and a lighter hint (teams.ts keeps the one-sentence wording for the pastors' views). */
export const OPEN_DETAILS_LABEL = "Anything the pastors should know?";
export const OPEN_DETAILS_HINT = "Wins, issues, people to follow up with.";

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
