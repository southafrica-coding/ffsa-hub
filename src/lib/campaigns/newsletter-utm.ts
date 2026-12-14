// UTM tags on Hub links in a campaign email, added when the email is sent
// (including a test send). Resend open and click tracking stay off: nothing
// here sets a tracking flag or inserts a pixel. Visits are counted from the
// landing page's query string.

const HUB_HOSTS = new Set(["www.ffsahub.com", "ffsahub.com", "ffsa-hub.vercel.app"]);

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

function codePointChar(code: number, fallback: string): string {
  if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) return fallback;
  return String.fromCodePoint(code);
}

/**
 * One pass. Numeric references such as &#38; and &#x26; are ampersands, so
 * the "#" inside the entity is not a fragment marker. The replacement is not
 * scanned again.
 */
function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|quot|lt|gt|nbsp);/gi, (entity) => {
    const body = entity.slice(1, -1).toLowerCase();
    if (body === "amp") return "&";
    if (body === "quot") return '"';
    if (body === "lt") return "<";
    if (body === "gt") return ">";
    if (body === "nbsp") return " ";
    if (body.startsWith("#x")) return codePointChar(parseInt(body.slice(2), 16), entity);
    if (body.startsWith("#")) return codePointChar(parseInt(body.slice(1), 10), entity);
    return entity;
  });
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
 * The href attribute on an opening tag, and not data-href or the letters
 * href= sitting inside another attribute's value.
 */
function readHrefAttribute(
  attrs: string
): { start: number; end: number; quote: string; value: string } | null {
  let i = 0;
  while (i < attrs.length) {
    while (i < attrs.length && /\s/.test(attrs[i])) i++;
    if (i >= attrs.length) return null;
    const nameStart = i;
    while (
      i < attrs.length &&
      attrs[i] !== "=" &&
      !/\s/.test(attrs[i]) &&
      attrs[i] !== "/" &&
      attrs[i] !== ">"
    ) {
      i++;
    }
    const name = attrs.slice(nameStart, i);
    while (i < attrs.length && /\s/.test(attrs[i])) i++;
    if (i >= attrs.length || attrs[i] !== "=") {
      // A "/" or other mark that isn't a name would otherwise stall the scan.
      if (i === nameStart) i++;
      continue;
    }
    i++;
    while (i < attrs.length && /\s/.test(attrs[i])) i++;
    if (i >= attrs.length) return null;
    const quote = attrs[i] === '"' || attrs[i] === "'" ? attrs[i] : "";
    let valueEnd: number;
    let value: string;
    if (quote) {
      i++;
      const valueStart = i;
      while (i < attrs.length && attrs[i] !== quote) i++;
      valueEnd = i;
      value = attrs.slice(valueStart, valueEnd);
      if (i < attrs.length) i++;
    } else {
      const valueStart = i;
      while (i < attrs.length && !/\s/.test(attrs[i]) && attrs[i] !== ">") i++;
      valueEnd = i;
      value = attrs.slice(valueStart, valueEnd);
    }
    if (name.toLowerCase() === "href") {
      return {
        start: nameStart,
        end: quote ? valueEnd + 1 : valueEnd,
        quote: quote || '"',
        value,
      };
    }
  }
  return null;
}

/** Hold HTML comments so an `<a href>` inside one is not a link. */
function withoutComments(html: string): { masked: string; restore: (s: string) => string } {
  const held: string[] = [];
  const masked = html.replace(/<!--[\s\S]*?-->/g, (comment) => {
    const token = `\uE000${held.length}\uE001`;
    held.push(comment);
    return token;
  });
  return {
    masked,
    restore: (s) => s.replace(/\uE000(\d+)\uE001/g, (_m, n) => held[Number(n)] ?? ""),
  };
}

/**
 * Add utm_source=newsletter, utm_medium=email and utm_campaign to every
 * real `<a href>` that points at the Hub. External links, mailto, tel,
 * unsubscribe and manage-preferences links, and one-off token links are
 * unchanged. data-href, an href= buried in another attribute, and anchors
 * inside HTML comments are not links.
 *
 * `appUrl` defaults to NEXT_PUBLIC_APP_URL. Its host is treated as a Hub host
 * alongside www.ffsahub.com, ffsahub.com and ffsa-hub.vercel.app.
 */
export function tagNewsletterLinks(
  html: string,
  campaign: NewsletterCampaign,
  appUrl: string | null | undefined = process.env.NEXT_PUBLIC_APP_URL
): string {
  if (!html) return html;
  const { masked, restore } = withoutComments(html);
  if (!masked.includes("<a") && !masked.includes("<A")) return restore(masked);
  const hosts = hostsFor(appUrl);
  const slug = newsletterCampaignSlug(campaign.name, campaign.id);
  const tagged = masked.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (full, attrs: string, inner: string) => {
    if (COMPLIANCE_LABELS.has(visibleLabel(inner))) return full;
    const href = readHrefAttribute(attrs);
    if (!href) return full;
    const next = tagHref(decodeEntities(href.value).trim(), hosts, slug);
    if (next == null) return full;
    const replacement = `href=${href.quote}${escapeAttr(next)}${href.quote}`;
    const newAttrs = attrs.slice(0, href.start) + replacement + attrs.slice(href.end);
    return `<a${newAttrs}>${inner}</a>`;
  });
  return restore(tagged);
}

const TRAILING_PUNCT = /[),.;:!?]+$/;

/**
 * Same rules as tagNewsletterLinks, for the plain-text part. mailto and tel
 * are not http(s) URLs, so they stay. A trailing . or ) is not part of the URL.
 */
export function tagNewsletterText(
  text: string,
  campaign: NewsletterCampaign,
  appUrl: string | null | undefined = process.env.NEXT_PUBLIC_APP_URL
): string {
  if (!text || !/https?:\/\//i.test(text)) return text;
  const hosts = hostsFor(appUrl);
  const slug = newsletterCampaignSlug(campaign.name, campaign.id);
  return text.replace(/https?:\/\/[^\s<>"']+/gi, (raw) => {
    const tail = raw.match(TRAILING_PUNCT)?.[0] ?? "";
    const url = tail ? raw.slice(0, -tail.length) : raw;
    if (!url) return raw;
    const next = tagHref(decodeEntities(url).trim(), hosts, slug);
    if (next == null) return raw;
    return next + tail;
  });
}
