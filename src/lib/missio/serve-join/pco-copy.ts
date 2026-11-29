import type { ConfirmationPco } from "./types";
import type { PcoMatchResult } from "./match-pco";

/**
 * Public confirmation copy is generic on purpose: it must not reveal whether
 * an email or phone exists in Planning Center.
 */
export const PUBLIC_PCO_FOLLOW_UP =
  "A pastor will follow up about Planning Center for each person.";

export function confirmationPco(match: PcoMatchResult): ConfirmationPco {
  return {
    status: match.status,
    message: PUBLIC_PCO_FOLLOW_UP,
  };
}
