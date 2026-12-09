/**
 * The open (shareable) Sunday feedback link: /missio/sunday-feedback/open?sunday=YYYY-MM-DD
 * and POST /api/missio/sunday-feedback/open.
 *
 * On only when MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED is the exact string
 * "true". Unset, "TRUE", " true", "1" and any other value are off. It is
 * independent of MISSIO_SUNDAY_FEEDBACK_ENABLED, PCO_SUNDAYS_ENABLED and the
 * WhatsApp flags: turning one on or off never changes the other.
 *
 * Read at request time (never a module-level const), with the env object
 * passed in so the access is not a static process.env.X member that webpack
 * would replace at build time (same pattern as #805 / #818). No NEXT_PUBLIC_
 * name; client components never read it, server pages pass booleans down.
 */
export type OpenLinkEnv = Record<string, string | undefined>;

export function isOpenLinkEnabled(env: OpenLinkEnv = process.env): boolean {
  return env.MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED === "true";
}
