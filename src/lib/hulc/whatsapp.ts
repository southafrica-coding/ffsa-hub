// wa.me link for the person screen. Built on the server from the number
// the caller may see ('full' access, logged as view_contact), so the client
// never assembles a link from a number it should not have.
//
// PLACEHOLDER WORDING: the opening message below is a draft, not approved
// copy. Replace it (and HULC_WHATSAPP_TEMPLATE_VERSION) once the HULC team
// signs off the first-message wording.

export const HULC_WHATSAPP_TEMPLATE_VERSION = "placeholder-2026-12";

/** PLACEHOLDER. {first} = the newcomer's first name, {me} = the sender's first name. */
export const HULC_WHATSAPP_PLACEHOLDER_TEXT =
  "Hi {first}, it's {me} from HULC. Great to meet you! [PLACEHOLDER: first-message wording to be approved]";

const E164 = /^\+[1-9][0-9]{6,14}$/;

export function hulcWhatsAppLink(whatsappE164: string | null | undefined, firstName: string, senderFirstName: string | null): string | null {
  if (!whatsappE164 || !E164.test(whatsappE164)) return null;
  const text = HULC_WHATSAPP_PLACEHOLDER_TEXT.replace("{first}", firstName.trim() || "there").replace(
    "{me}",
    (senderFirstName ?? "").trim() || "someone"
  );
  return `https://wa.me/${whatsappE164.slice(1)}?text=${encodeURIComponent(text)}`;
}
