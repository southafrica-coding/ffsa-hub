/** The public serve form pastors share. Always the production Hub URL. */
export const SERVE_JOIN_PUBLIC_URL = "https://www.ffsahub.com/serve/missio/join";

export const JOIN_TOKEN_TTL_MS = 14 * 24 * 60 * 60 * 1000;
export const JOIN_RATE_WINDOW_MS = 10 * 60 * 1000;
export const JOIN_RATE_MAX = 8;
export const JOIN_MIN_FILL_MS = 2_500;
export const JOIN_HONEYPOT_NAME = "company_website";
/** Placeholder the on-ramp copy uses; the engine replaces it with a real URL. */
export const JOIN_URL_PLACEHOLDER = "{{JOIN_URL}}";

/** Live Planning Center People API: abort a hung search, and cap calls per submit. */
export const PCO_FETCH_TIMEOUT_MS = 8_000;
export const PCO_SEARCH_CALL_CAP = 8;
