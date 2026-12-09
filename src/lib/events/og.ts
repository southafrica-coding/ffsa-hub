// Shared helpers for the public event link-preview (Open Graph) card.
// Used by both the event page's generateMetadata (title/description) and the
// dynamic opengraph-image route (the rendered share card).

export type OgBrand = "ff" | "the_send" | "ffsa_camps" | "preachers" | "wild_ones" | "missio";

// Palette per brand, mirroring each storefront's masthead so a shared link
// feels like the event it points at. `bg` is the card background, `text` the
// title colour, `accent` the meta/label colour, `label` the brand eyebrow.
export const OG_BRAND: Record<
  OgBrand,
  { bg: string; text: string; accent: string; label: string }
> = {
  ff: { bg: "#000000", text: "#FFFFFF", accent: "#FFB801", label: "FIRE & FRAGRANCE" },
  preachers: { bg: "#1B2A33", text: "#EDE6D3", accent: "#EDE6D3", label: "PREACHERS" },
  ffsa_camps: { bg: "#2F65E8", text: "#F2E8CC", accent: "#FFFFFF", label: "FFSA CAMPS" },
  the_send: { bg: "#1C314C", text: "#F7F1E8", accent: "#FACF50", label: "THE SEND" },
  missio: { bg: "#1D2520", text: "#1C1B17", accent: "#5B574D", label: "MISSIŌ" },
  wild_ones: { bg: "#141210", text: "#FFFFFF", accent: "#F26B21", label: "WILD ONES" },
};

// Mirrors resolveEventBrand() in the event page's routing, kept local so the
// card can pick a palette without importing the route module.
export function ogBrandFromEvent(event: {
  brand?: string | null;
  public_slug?: string | null;
  title?: string | null;
}): OgBrand {
  if (event.brand === "the_send") return "the_send";
  if (event.brand === "ffsa_camps") return "ffsa_camps";
  if (event.brand === "preachers") return "preachers";
  if (event.brand === "wild_ones") return "wild_ones";
  if (event.brand === "missio") return "missio";
  if (event.brand) return "ff";
  const slug = (event.public_slug ?? "").toLowerCase();
  const title = (event.title ?? "").toLowerCase();
  if (slug.includes("the-send") || title.includes("the send")) return "the_send";
  if (slug.includes("ffsa-camps") || slug.includes("camps") || title.includes("camps"))
    return "ffsa_camps";
  if (slug.includes("preachers") || title.includes("preachers")) return "preachers";
  if (slug.includes("wild-ones") || slug.includes("wild ones") || title.includes("wild ones"))
    return "wild_ones";
  if (slug.includes("missio") || slug.includes("misso") || title.includes("missio")) return "missio";
  return "ff";
}

function parts(date: string) {
  const dt = new Date(`${date}T00:00:00`);
  return {
    day: dt.getDate(),
    mon: dt.toLocaleString("en-GB", { month: "short" }),
    year: dt.getFullYear(),
  };
}

// "5 Jul 2026", "5–7 Jul 2026", "28 Jul – 2 Aug 2026", or across years.
export function formatEventDateRange(
  start?: string | null,
  end?: string | null
): string {
  if (!start) return "";
  const s = parts(start);
  if (!end || end === start) return `${s.day} ${s.mon} ${s.year}`;
  const e = parts(end);
  if (s.year === e.year && s.mon === e.mon)
    return `${s.day}–${e.day} ${s.mon} ${s.year}`;
  if (s.year === e.year)
    return `${s.day} ${s.mon} – ${e.day} ${e.mon} ${s.year}`;
  return `${s.day} ${s.mon} ${s.year} – ${e.day} ${e.mon} ${e.year}`;
}


/** Poster line breaks for typographic event cards. Short titles of up
 *  to four words (e.g. "Missio Students camp") sit one word per line,
 *  matching the approved Missio camp mockup. Longer titles pack into
 *  lines of roughly 18 characters, at most four lines. */
export function wrapPosterTitle(title: string, maxLines = 4): string[] {
  const words = title.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return ["Event"];
  if (words.length <= 3 && words.every((w) => w.length <= 18)) return words;
  if (
    words.length === 4 &&
    words.every((w) => w.length <= 18)
  ) {
    const first = `${words[0]} ${words[1]}`;
    const second = `${words[2]} ${words[3]}`;
    if (first.length <= 22 && second.length <= 22) return [first, second];
  }
  const lines: string[] = [];
  let current = "";
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const next = current ? `${current} ${word}` : word;
    if (current && next.length > 18) {
      lines.push(current);
      if (lines.length === maxLines - 1) {
        lines.push(words.slice(i).join(" "));
        return lines;
      }
      current = word;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/** Date · location line used on typographic cards. */
export function formatEventOgMeta(
  start?: string | null,
  end?: string | null,
  location?: string | null
): string {
  const place = (location ?? "").trim();
  const clipped = place.length > 60 ? `${place.slice(0, 59)}…` : place;
  return [formatEventDateRange(start, end), clipped].filter(Boolean).join("  ·  ");
}

export const MISSIO_OG_SLOGAN = "Sent on mission";
