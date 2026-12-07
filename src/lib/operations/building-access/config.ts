// OPS Building Access: the defaults Jack can change.
//
// Everything here is a starting point from the Building Access & Lockup
// Procedures draft (7 Dec 2026). The PR body lists each one so Jack can
// change it before anything goes live. Nothing here is a secret.

/** Cap per sponsored group. Admins can change it per group (Missio Men, Missio Women and schools may go higher). */
export const DEFAULT_GROUP_CAP = 3;

/**
 * The five access admins. Config only: the Hub checks the
 * operations.access.admin permission (migration 486), which Jack grants.
 * These names are shown on the screen so everyone knows who decides.
 */
export const ACCESS_ADMIN_NAMES = ["Michelle Strydom", "H E Steyn", "Maché van Zyl", "Jack Kilman", "Davis Crouch"] as const;

/** The main OPS contact, who also enrols faces at the side door. */
export const MAIN_OPS_CONTACT = "H E Steyn";
export const FACE_ENROLLER_NAME = "H E Steyn";

/** Core groups: auto-approved, no cap, same onboarding. */
export const CORE_GROUP_NAMES = ["OPS", "Prayer & Worship (whole team)", "LT", "Tosca"] as const;

/** Sponsored groups at the start. Ministry leaders sponsor their own people, schools included. */
export const SPONSORED_GROUP_NAMES = ["Missio Men", "Missio Women", "Schools (seasonal)"] as const;

/** Staff hours (in and out through Toro). Out of hours, only list people may open the building. */
export const STAFF_HOURS = "06:30–17:00 Mon–Fri";

/**
 * Slack channel for request cards, removals and failed-lockup notices.
 * The real channel id comes from OPS_ACCESS_SLACK_CHANNEL (not set yet).
 * This name is a placeholder for the screen only; nothing posts to it.
 */
export const SLACK_CHANNEL_ENV = "OPS_ACCESS_SLACK_CHANNEL";
export const SLACK_CHANNEL_PLACEHOLDER = "#ops-building-access (placeholder)";

/** The conditions each person signs. Wording is a placeholder until Jack and H E sign off doc section 11. */
export const CONDITIONS_VERSION = "draft-2026-12-07";
export const CONDITIONS_TITLE = "FFSA Building Access Conditions";
export const CONDITIONS: readonly string[] = [
  "I will only open the building outside staff hours (" + STAFF_HOURS + ") for the reason I was given access for.",
  "I will not share my access, my alarm rights or the door with anyone who is not on the list, unless I stay with them.",
  "I will follow the lockup checklist every time I am the last one out.",
  "I will tell OPS straight away if something is damaged, left open, or the alarm misbehaves.",
  "I understand a failed lockup, the end of my season, or leaving my group removes my access.",
  "[Placeholder] Final wording comes from section 11 of the procedures doc.",
];

/** Lockup checklist. Placeholder items until OPS confirms section 10. */
export const LOCKUP_CHECKLIST_VERSION = "placeholder-v0";
export const LOCKUP_CHECKLIST: readonly string[] = [
  "[Placeholder] Every room checked and empty",
  "[Placeholder] Windows closed",
  "[Placeholder] Lights and aircons off",
  "[Placeholder] Kitchen and urns off",
  "[Placeholder] Side door pulled shut",
  "[Placeholder] Alarm armed and showing armed",
];

/** Olarm areas. Placeholder until Jack says which device and area numbers (areas start at 1). */
export const ALARM_AREAS: readonly { num: number; label: string }[] = [
  { num: 1, label: "Main building (placeholder)" },
];
