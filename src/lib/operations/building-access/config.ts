// OPS Building Access: the defaults Jack can change.
//
// Everything here is a starting point from the Building Access & Lockup
// Procedures draft (7 Dec 2026). The PR body lists each one so Jack can
// change it before anything goes live. Nothing here is a secret.

/**
 * Cap for a NEW (non-predetermined) group: 3. Admins edit it per group, and an
 * empty cap means exempt. Every starting group below is predetermined, so all
 * seven start exempt (cap null in migration 486).
 */
export const DEFAULT_GROUP_CAP = 3;

/**
 * The five access admins. Config only: the Hub checks the
 * operations.access.admin permission (migration 486), which Jack grants.
 * These names are shown on the screen so everyone knows who decides.
 */
export const ACCESS_ADMIN_NAMES = ["Michelle Strydom", "H E Steyn", "Maché van Zyl", "Jack Kilman", "Davis Crouch"] as const;

/** The main OPS contact, who also enrols faces at the side door. */
export const MAIN_OPS_CONTACT = "H E Steyn";
/** The face enrollers (operations.access.face_enrol, granted by an admin after apply). Each may enrol their own face. */
export const FACE_ENROLLER_NAMES = ["H E Steyn", "Gideon Botha"] as const;
export const FACE_ENROLLER_NAME = "H E Steyn or Gideon Botha";

/**
 * r10: Slack member ids for the face-enrol / removal ping (Jack, 9 Dec 2026).
 * Config only: slack.ts still folds the DM into the channel post, and
 * nothing is sent until OPS_ACCESS_SLACK_CHANNEL is set on production.
 * Gideon's id isn't known yet.
 */
export const FACE_ENROLLER_SLACK_IDS: Readonly<Partial<Record<(typeof FACE_ENROLLER_NAMES)[number], string>>> = {
  "H E Steyn": "U08EAU53ZNH",
};

/**
 * r6: who signs off lockup walkthroughs (operations.access.walkthrough_signoff,
 * granted by an admin after apply; not seeded). They may sign off anyone,
 * themselves included. Nobody else can, admins included.
 */
export const WALKTHROUGH_SIGNOFF_NAMES = ["H E Steyn", "Gideon Botha", "Jack Kilman"] as const;
export const WALKTHROUGH_SIGNOFF_NAME = "H E Steyn, Gideon Botha or Jack Kilman";

/**
 * People an admin adds to a core group by default, after apply. Config and
 * documentation only: nothing is seeded, and nobody nominates themselves.
 * Gideon is also a face enroller.
 */
export const DEFAULT_CORE_MEMBERS: Readonly<Record<string, readonly string[]>> = { OPS: ["Gideon Botha"] };

/** Core groups: only access admins add people (auto-approved), no cap, same onboarding. */
export const CORE_GROUP_NAMES = ["OPS", "Prayer & Worship (whole team)", "LT", "Tosca"] as const;

/** Sponsored groups at the start (all cap-exempt). Ministry leaders sponsor their own people; school leaders can also ask for themselves. */
export const SPONSORED_GROUP_NAMES = ["Missio Men", "Missio Women", "Schools (seasonal)"] as const;

/** Staff hours (in and out through Toro). Out of hours, only list people may open the building. */
export const STAFF_HOURS = "06:30–17:00 Mon–Fri";

/**
 * Slack channel for request cards, removals and failed-lockup notices.
 * The real channel id comes from OPS_ACCESS_SLACK_CHANNEL (not set yet).
 * This name is the default for the screen only; nothing posts to it until that env var is set on production.
 */
export const SLACK_CHANNEL_ENV = "OPS_ACCESS_SLACK_CHANNEL";
export const SLACK_CHANNEL_PLACEHOLDER = "#ffsa-building-access";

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

/**
 * Demo / mock-only alarm areas. The live Hub never uses these: on production
 * the areas come from OLARM_AREAS (see olarm.ts). r10: named like the real
 * base panel (Olarm device 3663ccf6-…, OLARM_AREAS
 * "1:Auditorium,2:Office,3:Prayer Room,4:Coffee Shop" — set by Jack on
 * Vercel production, never here).
 */
export const ALARM_AREAS: readonly { num: number; label: string }[] = [
  { num: 1, label: "Auditorium" },
  { num: 2, label: "Office" },
  { num: 3, label: "Prayer Room" },
  { num: 4, label: "Coffee Shop" },
];
