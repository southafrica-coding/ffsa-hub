export const OPENING_SOON_FORM_MESSAGE = "This form is opening soon. Please check back shortly.";
export const OPENING_SOON_BOARD_MESSAGE = "Sign-ups are opening soon. Please check back shortly.";

/**
 * PostgREST / Postgres errors when the serve-join tables have not been applied yet.
 * Used so the public form and leader board can show “opening soon” instead of a 503.
 */
export function isMissingServeJoinTable(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const code = String(error.code ?? "");
  const message = error.message ?? "";
  if (code === "42P01" || code === "PGRST205") {
    return !message || /missio_serve_|schema cache|does not exist|could not find the table/i.test(message);
  }
  return /missio_serve_/.test(message) && /does not exist|schema cache|could not find the table/i.test(message);
}

/** PostgREST / Postgres when migration 427 has not been applied yet. */
export function isMissingServedBeforeColumn(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const code = String(error.code ?? "");
  const message = error.message ?? "";
  if (!/served_before/i.test(message)) return false;
  if (code === "42703" || code === "PGRST204") return true;
  return /schema cache|does not exist/i.test(message);
}

/** PostgREST / Postgres when migration 428 has not been applied yet. */
export function isMissingServeFormConfigTable(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const code = String(error.code ?? "");
  const message = error.message ?? "";
  if (code === "42P01" || code === "PGRST205") {
    return /missio_serve_form_config/i.test(message) || !message;
  }
  return /missio_serve_form_config/i.test(message) && /does not exist|schema cache|could not find the table/i.test(message);
}

const WHATSAPP_SERVE_COLUMNS = /thread_id|session_id|contact_id|submitter_email|in_house_church|time_ids|team_other/;

/** PostgREST / Postgres when migration 429 has not been applied yet. */
export function isMissingWhatsAppServeColumns(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const code = String(error.code ?? "");
  const message = error.message ?? "";
  if (!WHATSAPP_SERVE_COLUMNS.test(message)) return false;
  if (code === "42703" || code === "PGRST204") return true;
  if (code === "23502" && /submitter_email|in_house_church|session_id|thread_id/.test(message)) return true;
  return /schema cache|does not exist/.test(message);
}
