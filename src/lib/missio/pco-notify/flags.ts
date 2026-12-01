/**
 * Missio PCO → WhatsApp scheduling-request flags. Hard-off. Jack has to OK
 * a separate change before this becomes true in production.
 *
 * PCO_WA_NOTIFY_ENABLED — send the Planning Center scheduling request as a
 * WhatsApp Utility template with Accept / Decline buttons, and write the
 * answer back to PCO. Needs migration 461 applied, Meta-approved templates,
 * the PCO email policy set, and a tested accept/decline writeback.
 * Scheduling requests only: there are no Thursday/Saturday reminders.
 *
 * Kept separate from serve-join/flags.ts on purpose (different feature).
 */
export const PCO_WA_NOTIFY_ENABLED = false as boolean;
