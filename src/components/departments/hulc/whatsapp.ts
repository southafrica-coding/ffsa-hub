/** WhatsApp links and display formatting for HULC numbers (stored as +27 and nine digits). */

/** Digits only, without "+". Null for anything that isn't a plausible E.164 number. */
function e164Digits(e164: string | null | undefined): string | null {
  if (!e164) return null;
  const trimmed = e164.trim();
  if (!/^\+?[\d\s]+$/.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 15 || digits.startsWith("0")) return null;
  return digits;
}

/** https://wa.me/<digits>, with ?text= when a message is given. Null when the number isn't usable. */
export function waLink(e164: string | null | undefined, text?: string | null): string | null {
  const digits = e164Digits(e164);
  if (!digits) return null;
  const base = `https://wa.me/${digits}`;
  const message = text?.trim();
  return message ? `${base}?text=${encodeURIComponent(message)}` : base;
}

/** "+27 82 555 0100" for a South African number; other numbers come back as given. */
export function formatPhone(e164: string | null | undefined): string {
  if (!e164) return "";
  const digits = e164.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("27")) {
    const local = digits.slice(2);
    return `+27 ${local.slice(0, 2)} ${local.slice(2, 5)} ${local.slice(5)}`;
  }
  return e164;
}
