import type { ConfirmationPco } from "./types";
import type { PcoMatchResult } from "./match-pco";

export function confirmationPco(match: PcoMatchResult): ConfirmationPco {
  if (match.status === "matched") {
    return {
      status: match.status,
      message: "Planning Center account found — we’ll attach this to their profile.",
    };
  }
  if (match.status === "ambiguous") {
    return {
      status: match.status,
      message: "More than one Planning Center profile could match — a pastor will review this.",
    };
  }
  if (match.status === "skipped") {
    return {
      status: match.status,
      message: "Planning Center lookup is off for now. A pastor will follow up.",
    };
  }
  if (match.reason === "child_no_contact") {
    return {
      status: "not_found",
      message: "No Planning Center account found. We’ll send the sign-up link to you.",
    };
  }
  return {
    status: "not_found",
    message: "No Planning Center account found yet. When invites are switched on, we’ll WhatsApp a sign-up link.",
  };
}
