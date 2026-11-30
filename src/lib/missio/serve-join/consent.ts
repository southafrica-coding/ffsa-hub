/**
 * Versioned serve-join consent wording. Bump SERVE_JOIN_CONSENT_VERSION
 * whenever the required data-consent (or guardian) text changes, so stored
 * rows stay tied to the wording the person agreed to.
 */
export const SERVE_JOIN_CONSENT_VERSION = "serve-join-2026-11-29";

/** WhatsApp in-chat serve: implied by writing to this number (STOP is offered). */
export const SERVE_JOIN_WHATSAPP_CONSENT_VERSION = "serve-join-whatsapp-2026-11-30";

export const SERVE_JOIN_DATA_CONSENT_TEXT =
  "I agree Missio may keep these details, including my children’s, to arrange serving.";

export const SERVE_JOIN_GUARDIAN_CONSENT_TEXT =
  "I am the parent or guardian, and I agree Missio may keep this child’s details to arrange serving.";

export const SERVE_JOIN_WHATSAPP_OPT_IN_TEXT =
  "Missio may WhatsApp me about serving. I can reply STOP at any time.";

export const SERVE_JOIN_PHOTO_CONSENT_TEXT =
  "Photos may be taken at gatherings. I can ask not to be included. (optional)";

/** Short Missio notice for this form. Links through to the Hub privacy agreement. */
export const SERVE_JOIN_PRIVACY_HREF = "/serve/missio/privacy";

export const SERVE_JOIN_HUB_PRIVACY_HREF = "/legal/consent";
