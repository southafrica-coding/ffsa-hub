// UTM tags on Hub links in a campaign email, added when the email is sent
// (including a test send). Resend open and click tracking stay off: nothing
// here sets a tracking flag or inserts a pixel. Visits are counted from the
// landing page's query string.

const HUB_HOSTS = new Set(["www.ffsahub.com", "ffsahub.com"]);

/** Query keys that mark a one-off or signed link. Never rewritten. */
const TOKEN_KEYS = new Set(["t", "token", "token_hash", "sig", "signature"]);

const COMPLIANCE_SEGMENTS = new Set([
  "preferences",
  "unsubscribe",
  "manage-preferences",
  "manage_preferences",
]);

const COMPLIANCE_LABELS = new Set([
  "unsubscribe",
  "manage email preferences",
  "manage preferences",
]);

export type NewsletterCampaign = {
  id: string;
  name?: string | null;
};

/** Slug of the campaign name, or the id when the name has nothing to slug. */
export function newsletterCampaignSlug(
  name: string | null | undefined,
  id: string
): string {
  const slug = (name ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
  return slug || id.trim() || "campaign";
}

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&#x0*27;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");
}

function escapeAttr(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function hostsFor(appUrl: string | null | undefined): Set<string> {
  const hosts = new Set(HUB_HOSTS);
  const raw = appUrl?.trim();
  if (!raw) return hosts;
  try {
    hosts.add(new URL(raw).hostname.toLowerCase());
  } catch {
    // A bad NEXT_PUBLIC_APP_URL must not drop the real Hub hosts.
  }
  return hosts;
}

function queryParamNames(query: string): Set<string> {
  const names = new Set<string>();
  if (!query) return names;
  for (const part of query.split("&")) {
    if (!part) continue;
    const eq = part.indexOf("=");
    const raw = eq === -1 ? part : part.slice(0, eq);
    try {
      names.add(decodeURIComponent(raw.replace(/\+/g, " ")).toLowerCase());
    } catch {
      names.add(raw.toLowerCase());
    }
  }
  return names;
}

function isCompliancePath(pathname: string): boolean {
  return pathname
    .toLowerCase()
    .split("/")
    .filter(Boolean)
    .some((segment) => COMPLIANCE_SEGMENTS.has(segment));
}

function visibleLabel(inner: string): string {
  return decodeEntities(inner.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Return the rewritten URL, or null when this href must be left as written.
 * Existing query text and the fragment are kept. utm_* values already on the
 * link are not replaced; missing ones are appended.
 */
function tagHref(decoded: string, hosts: Set<string>, slug: string): string | null {
  let url: URL;
  try {
    url = new URL(decoded);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!hosts.has(url.hostname.toLowerCase())) return null;
  if (isCompliancePath(url.pathname)) return null;
  const path = url.pathname.toLowerCase().replace(/\/+$/, "") || "/";
  if (path === "/store/pdf") return null;

  const hashAt = decoded.indexOf("#");
  const beforeHash = hashAt === -1 ? decoded : decoded.slice(0, hashAt);
  const hash = hashAt === -1 ? "" : decoded.slice(hashAt);
  const queryAt = beforeHash.indexOf("?");
  const base = queryAt === -1 ? beforeHash : beforeHash.slice(0, queryAt);
  const query = queryAt === -1 ? "" : beforeHash.slice(queryAt + 1);
  const names = queryParamNames(query);
  for (const key of TOKEN_KEYS) {
    if (names.has(key)) return null;
  }

  const add: string[] = [];
  if (!names.has("utm_source")) add.push("utm_source=newsletter");
  if (!names.has("utm_medium")) add.push("utm_medium=email");
  if (!names.has("utm_campaign")) add.push(`utm_campaign=${encodeURIComponent(slug)}`);
  if (add.length === 0) return null;

  const nextQuery = query ? `${query}&${add.join("&")}` : add.join("&");
  return `${base}?${nextQuery}${hash}`;
}

/**
 * Add utm_source=newsletter, utm_medium=email and utm_campaign to every
 * `<a href>` that points at the Hub. External links, mailto, tel, unsubscribe
 * and manage-preferences links, and one-off token links are unchanged.
 *
 * `appUrl` defaults to NEXT_PUBLIC_APP_URL. Its host is treated as a Hub host
 * alongside www.ffsahub.com and ffsahub.com.
 */
export function tagNewsletterLinks(
  html: string,
  campaign: NewsletterCampaign,
  appUrl: string | null | undefined = process.env.NEXT_PUBLIC_APP_URL
): string {
  if (!html || (!html.includes("<a") && !html.includes("<A"))) return html;
  const hosts = hostsFor(appUrl);
  const slug = newsletterCampaignSlug(campaign.name, campaign.id);
  return html.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (full, attrs: string, inner: string) => {
    if (COMPLIANCE_LABELS.has(visibleLabel(inner))) return full;
    const hrefMatch = attrs.match(/\bhref\s*=\s*(["'])([\s\S]*?)\1/i);
    if (!hrefMatch) return full;
    const tagged = tagHref(decodeEntities(hrefMatch[2]).trim(), hosts, slug);
    if (tagged == null) return full;
    const quote = hrefMatch[1];
    const replacement = `href=${quote}${escapeAttr(tagged)}${quote}`;
    const at = attrs.indexOf(hrefMatch[0]);
    if (at < 0) return full;
    const newAttrs =
      attrs.slice(0, at) + replacement + attrs.slice(at + hrefMatch[0].length);
    return `<a${newAttrs}>${inner}</a>`;
  });
}
