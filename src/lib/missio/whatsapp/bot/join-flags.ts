/**
 * Missio WhatsApp join talk-through flag.
 *
 * On only when MISSIO_WA_JOIN_ENABLED is the exact string "true". Unset,
 * "TRUE", " true", "1", and any other value are off. Read at request time
 * through isMissioWaJoinEnabled() — never a module-level const — so the
 * runtime env is what counts, and Next cannot bake a build-time boolean
 * into the server bundle the way `export const X = process.env.X === "true"`
 * would. The env object is passed in so the access is not a static
 * process.env.MISSIO_WA_JOIN_ENABLED member that webpack would replace.
 *
 * When on, “I’m new here”, “Find a house church” and the keywords JOIN /
 * HOUSE CHURCH / NEW start the join talk-through (join-flow.ts) and write
 * a connect card row (source whatsapp) on consent. When off, the menu
 * behaves exactly as before.
 */
type Env = Record<string, string | undefined>;

export function isMissioWaJoinEnabled(env: Env = process.env): boolean {
  return env.MISSIO_WA_JOIN_ENABLED === "true";
}
