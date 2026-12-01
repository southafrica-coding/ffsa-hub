// ────────────────────────────────────────────────────────────
// Missio WhatsApp join talk-through — every word it sends
// ────────────────────────────────────────────────────────────
// Client-safe and pure. Copied from
// /workspace/missio-join-form/whatsapp-join-script.md (1 Dec 2026). Same
// questions, same order as the /connect/missio form; phone is not asked.
// Voice: plain, kind, unhurried. No slogans, no emoji.
//
// Never names, suggests or confirms a house church.

export const JOIN_CONSENT_VERSION = "missio-connect-2026-12";
export const JOIN_CONSENT_URL = "https://www.ffsahub.com/legal/consent";

// 1. Name
export const JOIN_NAME_QUESTION = "What’s your name?\n\nFirst name and surname if you can.";
export const JOIN_NAME_MENU = `Welcome. ${JOIN_NAME_QUESTION}`;
export const JOIN_NAME_KEYWORD = `Welcome to Missio — thanks for responding during the service. ${JOIN_NAME_QUESTION}`;

// 2. Email (optional)
export const JOIN_EMAIL_QUESTION = "What’s your email, if you have one?\n\nReply SKIP if you’d rather not say.";
export function joinEmailAsk(firstName: string | null): string {
  return `Thanks${firstName ? `, ${firstName}` : ""}. ${JOIN_EMAIL_QUESTION}`;
}

// 3. Visit type
export const JOIN_VISIT_QUESTION = "Is this your…";
export const JOIN_VISIT: ReadonlyArray<{ id: "first_time" | "been_a_while" | "regular"; title: string }> = [
  { id: "first_time", title: "First time at Missio" },
  { id: "been_a_while", title: "First time in a while" },
  { id: "regular", title: "I come regularly" },
];

// 4. Area
export const JOIN_AREA_QUESTION =
  "Which area do you live in?\n\nA suburb or part of town is perfect. If you’re not in Potchefstroom, just say the city.";

// 5. House church
export const JOIN_HOUSE_QUESTION = "Would you like to join a house church?\n\nA small group that meets in a home during the week.";
export const JOIN_HOUSE_YES = "Yes, please";
export const JOIN_HOUSE_NO = "Not right now";

// 6. Know anyone (optional)
export const JOIN_KNOWS_QUESTION = "Do you know anyone at Missio or in a house church?";
export const JOIN_KNOWS_WHO_QUESTION = "Who?\n\nName, and their house church if you know it.";

// 7. A bit about you
export const JOIN_ABOUT_YOU = "A bit about you.";
export const JOIN_AGE_QUESTION = "Age";
export const JOIN_AGE: ReadonlyArray<{ id: "under_18" | "18_24" | "25_34" | "35_44" | "45_54" | "55_64" | "65_plus"; title: string }> = [
  { id: "under_18", title: "Under 18" },
  { id: "18_24", title: "18–24" },
  { id: "25_34", title: "25–34" },
  { id: "35_44", title: "35–44" },
  { id: "45_54", title: "45–54" },
  { id: "55_64", title: "55–64" },
  { id: "65_plus", title: "65+" },
];
export const JOIN_LIFE_QUESTION = "Which best describes you?";
export const JOIN_LIFE: ReadonlyArray<{ id: "high_school" | "university" | "working" | "retired" | "other"; title: string }> = [
  { id: "high_school", title: "High School Student" },
  { id: "university", title: "University Student" },
  { id: "working", title: "Working Adult" },
  { id: "retired", title: "Retired" },
  { id: "other", title: "Other" },
];
export const JOIN_HEARD_QUESTION = "How did you hear about us?";
export const JOIN_HEARD: ReadonlyArray<{ id: "friend_family" | "social" | "google" | "walked_past" | "other"; title: string }> = [
  { id: "friend_family", title: "Friend or Family" },
  { id: "social", title: "Social Media" },
  { id: "google", title: "Google search" },
  { id: "walked_past", title: "Walked past" },
  { id: "other", title: "Other" },
];
export const JOIN_OTHER_QUESTION = "Please tell us.";
export const JOIN_BAPTIZED_QUESTION = "Have you been baptised?";
export const JOIN_BAPTISM_INTEREST_QUESTION = "Would you like to be baptised?";

// 8. Prayer (optional)
export const JOIN_PRAYER_QUESTION =
  "Anything we can pray about?\n\nOnly our pastors will read this. Reply SKIP if you’d rather not say.";

// 9. Consent
export const JOIN_CONSENT_QUESTION =
  "By continuing, you’re happy for Missio to keep these details to care for you, to help you join a house church if you asked, and to WhatsApp you. Only our pastors and leaders see them, and you can ask us to remove them anytime. " +
  `How we look after your details: ${JOIN_CONSENT_URL}\n\n` +
  "You can reply STOP at any time if you don’t want WhatsApp messages from Missio.\n\n" +
  "Are you happy for us to keep these details?";
export const JOIN_AGREE = "I agree";
/**
 * Consent No. Accurate to what happens: no connect card or follow-up is
 * written and the bot clears the answers it was holding; the chat itself
 * stays in the Hub inbox like any message to this number (the welcome
 * already says pastors can see this chat).
 */
export const JOIN_DECLINED =
  "That’s all right. We haven’t added your answers to our records, and we’ve cleared them from this sign-up. Our pastors can still see this chat, as with any message to this number. If you change your mind, type menu.";

// Close — always a pastor; never a house name.
export function joinClose(firstName: string | null, wantsHouseChurch: boolean): string {
  const thanks = `Thank you${firstName ? `, ${firstName}` : ""}.`;
  return wantsHouseChurch
    ? `${thanks} A pastor will be in touch this week, and we’ll help you find a house church near you. If you need anything else, reply here or type menu.`
    : `${thanks} A pastor will be in touch this week. We’re glad you’re here. If you need anything else, reply here or type menu.`;
}

// Retries: the same step once more, gently.
export const JOIN_RETRY_CHOICE = "Sorry — please choose one of the options.";
export const JOIN_RETRY_TEXT = "Sorry — I didn’t catch that.";

/** Pastor-facing status line keys (session flow "menu", step "join_*"). */
export const JOIN_STATUS_LINE: Record<string, string> = {
  "menu:join_name": "Bot is asking for their name (join)",
  "menu:join_email": "Bot is asking for their email (join)",
  "menu:join_visit": "Bot is asking if this is their first time",
  "menu:join_area": "Bot is asking which area they live in",
  "menu:join_house": "Bot is asking if they’d like a house church",
  "menu:join_knows": "Bot is asking if they know anyone",
  "menu:join_knows_who": "Bot is asking who they know",
  "menu:join_age": "Bot is asking their age",
  "menu:join_life": "Bot is asking their life stage",
  "menu:join_life_other": "Bot is asking their life stage",
  "menu:join_heard": "Bot is asking how they heard about Missio",
  "menu:join_heard_other": "Bot is asking how they heard about Missio",
  "menu:join_baptized": "Bot is asking about baptism",
  "menu:join_baptism_interest": "Bot is asking about baptism",
  "menu:join_prayer": "Bot is asking for an optional prayer request",
  "menu:join_consent": "Bot is asking them to agree to keep details",
};
