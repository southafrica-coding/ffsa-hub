import { publicSiteUrl } from "@/lib/og/defaults";

/** The public, shopper-facing Store. Not the staff side at /store/admin. */
export const STORE_PUBLIC_PATH = "/store";

/**
 * True only on the public store's front page. Prefix matching would also
 * light up on /store/admin, which has its own entry ("Store admin").
 */
export function isStoreEntryActive(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return pathname.replace(/\/+$/, "") === STORE_PUBLIC_PATH;
}

/**
 * Absolute public URL to share. Always the canonical site origin, never the
 * origin of the tab the staff member happens to be on (a preview or
 * localhost link is useless to the person receiving it).
 */
export function storeShareUrl(): string {
  return `${publicSiteUrl()}${STORE_PUBLIC_PATH}`;
}

export type CopyOutcome = "copied" | "manual";

/**
 * Copy text for the person to paste elsewhere. Tries the async clipboard,
 * then the legacy execCommand route (older in-app browsers, non-secure
 * contexts). "manual" means neither worked and the caller should show the
 * link for them to select.
 */
export async function copyText(
  text: string,
  clipboard?: Pick<Clipboard, "writeText"> | null
): Promise<CopyOutcome> {
  const target =
    clipboard === undefined
      ? typeof navigator !== "undefined"
        ? navigator.clipboard
        : null
      : clipboard;
  try {
    if (!target?.writeText) throw new Error("no clipboard");
    await target.writeText(text);
    return "copied";
  } catch {
    return legacyCopy(text) ? "copied" : "manual";
  }
}

function legacyCopy(text: string): boolean {
  if (typeof document === "undefined" || typeof document.execCommand !== "function") return false;
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  field.setAttribute("aria-hidden", "true");
  // 16px stops iOS zooming in on focus; off-screen keeps it out of layout.
  field.style.cssText = "position:fixed;top:0;left:-9999px;opacity:0;font-size:16px";
  document.body.appendChild(field);
  try {
    field.focus();
    field.select();
    field.setSelectionRange(0, text.length);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    field.remove();
  }
}
