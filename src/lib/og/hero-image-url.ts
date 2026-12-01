/** Defensive reader for `events.hero_image_url`.
 *
 *  This column is not on the generated `events` row type on main (and
 *  may not exist in the database yet). Callers must only write the
 *  returned URL into `og:image` / `twitter:image` metadata — never
 *  fetch it server-side, including inside opengraph-image.tsx.
 */

export function lowercaseUrlScheme(url: string): string {
  return url.replace(/^[A-Za-z][A-Za-z0-9+.-]*:/, (scheme) => scheme.toLowerCase());
}

export function readHeroImageUrl(event: unknown): string | null {
  if (!event || typeof event !== "object") return null;
  const raw = (event as Record<string, unknown>).hero_image_url;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const lowered = lowercaseUrlScheme(trimmed);
  let parsed: URL;
  try {
    parsed = new URL(lowered);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  return lowered;
}

/** Metadata image list for a hero URL. Width/height are the card size
 *  so crawlers don't have to fetch the file to know the aspect ratio. */
export function heroOgImages(url: string, alt: string) {
  return [
    {
      url,
      width: 1200,
      height: 630,
      alt,
    },
  ] as const;
}
