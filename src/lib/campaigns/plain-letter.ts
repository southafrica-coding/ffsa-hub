// Personal-letter rendering for a campaign whose design.layout is "plain".
// One column, system fonts, no banner, no card, no buttons. At most one image.
// Links stay as underlined text. The compliance footer (when the sender
// passes one) is appended unchanged.

import sanitizeHtml from "sanitize-html";
import { mergeBrand, type BrandKitRow, type EffectiveBrand } from "@/services/brand";
import type { CampaignBlock, CampaignBody } from "@/lib/campaigns/blocks";

export const PLAIN_LETTER_FONT =
  "Georgia, 'Iowan Old Style', 'Palatino Linotype', Palatino, 'Times New Roman', Times, serif";

const QUIET_FONT =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";

const INK = "#1a1a1a";
const QUIET = "#5c5c5c";
const LINK =
  "color:#1a1a1a;text-decoration:underline;text-underline-offset:2px;";

export type PlainLetterOpts = {
  previewText?: string;
  footerHtml?: string;
  brand?: EffectiveBrand | BrandKitRow | null;
  testNotice?: string;
};

export function isPlainLetter(body: { design?: { layout?: string } | null }): boolean {
  return body.design?.layout === "plain";
}

/** The starter used to ship these words. Sending them would sign the letter as a placeholder. */
const SIGNATURE_PLACEHOLDER_NAME = "your name";
const SIGNATURE_PLACEHOLDER_ROLE = "your role";

export function plainSignatureSendError(design?: {
  layout?: string;
  signature?: { name?: string; role?: string };
} | null): string | null {
  if (design?.layout !== "plain") return null;
  const name = design.signature?.name?.trim().toLowerCase() ?? "";
  const role = design.signature?.role?.trim().toLowerCase() ?? "";
  if (name === SIGNATURE_PLACEHOLDER_NAME || role === SIGNATURE_PLACEHOLDER_ROLE) {
    return "Replace “Your name” and “Your role” in the signature before sending, or leave both blank.";
  }
  return null;
}

/** Image and image-text blocks, including ones still waiting for a file. */
export function plainImageCount(blocks: CampaignBlock[]): number {
  let n = 0;
  const walk = (list: CampaignBlock[]) => {
    for (const block of list) {
      if (block.type === "image" || block.type === "image-text") n += 1;
      else if (block.type === "section") {
        for (const col of block.columns) walk(col.blocks);
      }
    }
  };
  walk(blocks);
  return n;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function safeHref(u: string): string {
  const t = (u || "").trim();
  if (/^https?:\/\//i.test(t)) return t;
  if (/^mailto:/i.test(t)) return t;
  return "#";
}

function brandOf(opts: PlainLetterOpts): EffectiveBrand {
  return opts.brand &&
    "primary_color" in opts.brand &&
    typeof opts.brand.primary_color === "string"
    ? (opts.brand as EffectiveBrand)
    : mergeBrand((opts.brand as BrandKitRow) ?? null);
}

function rich(input: string): string {
  const value = (input ?? "").toString();
  if (!value) return "";
  const html = !/<[a-z][\s\S]*>/i.test(value)
    ? escapeHtml(value).replace(/\n/g, "<br/>")
    : sanitizeHtml(value, {
        allowedTags: ["p", "br", "strong", "b", "em", "i", "u", "s", "a"],
        allowedAttributes: { a: ["href"] },
        allowedSchemes: ["http", "https", "mailto"],
      });
  return html.replace(
    /<a\b([^>]*)>/gi,
    (_m, attrs: string) => `<a${attrs} style="${LINK}">`
  );
}

function para(inner: string, extra = ""): string {
  return `<p style="margin:0 0 16px;font-family:${PLAIN_LETTER_FONT};font-size:17px;line-height:1.65;color:${INK};${extra}">${inner}</p>`;
}

function textLink(label: string, url: string): string {
  const href = safeHref(url);
  if (!label.trim() || href === "#") return "";
  return para(`<a href="${escapeHtml(href)}" style="${LINK}">${escapeHtml(label)}</a>`);
}

function htmlToPlain(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p\s*>/gi, "\n\n")
    .replace(/<a[^>]*href="([^"]+)"[^>]*>([^<]*)<\/a>/gi, "$2 ($1)")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

type Built = { html: string[]; text: string[]; imageUsed: boolean };

function pushText(built: Built, html: string, plain: string) {
  if (html) built.html.push(html);
  if (plain) built.text.push(plain, "");
}

function renderBlocks(blocks: CampaignBlock[], built: Built) {
  for (const block of blocks) {
    switch (block.type) {
      case "eyebrow":
      case "heading": {
        const line = [block.type === "heading" ? block.eyebrow : "", block.text]
          .filter(Boolean)
          .join(" ");
        if (!line.trim()) break;
        pushText(
          built,
          para(escapeHtml(line), "font-size:20px;line-height:1.35;font-weight:700;"),
          line.trim()
        );
        break;
      }
      case "text": {
        const html = rich(block.text);
        const plain = htmlToPlain(block.text);
        if (html) pushText(built, para(html), plain);
        break;
      }
      case "button":
        pushText(built, textLink(block.text, block.url), plainLink(block.text, block.url));
        break;
      case "cta":
        if (block.heading.trim()) pushText(built, para(escapeHtml(block.heading)), block.heading.trim());
        if (block.text.trim()) pushText(built, para(rich(block.text)), htmlToPlain(block.text));
        pushText(
          built,
          textLink(block.buttonText, block.buttonUrl),
          plainLink(block.buttonText, block.buttonUrl)
        );
        break;
      case "image":
        takeImage(built, block.url, block.alt, block.caption);
        break;
      case "image-text":
        if (block.heading?.trim()) {
          pushText(built, para(escapeHtml(block.heading)), block.heading.trim());
        }
        if (block.text.trim()) pushText(built, para(rich(block.text)), htmlToPlain(block.text));
        takeImage(built, block.url, block.alt, undefined);
        break;
      case "quote": {
        const quote = block.text.trim();
        if (quote) {
          pushText(
            built,
            para(`“${escapeHtml(quote)}”`, "font-style:italic;"),
            `“${quote}”`
          );
        }
        if (block.attribution?.trim()) {
          pushText(
            built,
            para(escapeHtml(block.attribution.trim()), `color:${QUIET};font-size:15px;`),
            `— ${block.attribution.trim()}`
          );
        }
        break;
      }
      case "divider":
        pushText(built, para("—", `color:${QUIET};`), "—");
        break;
      case "spacer":
        break;
      case "columns":
        for (const cell of block.cells) {
          if (cell.heading?.trim()) {
            pushText(built, para(escapeHtml(cell.heading)), cell.heading.trim());
          }
          if (cell.text.trim()) pushText(built, para(rich(cell.text)), htmlToPlain(cell.text));
        }
        break;
      case "social": {
        const links = (block.links ?? []).filter((s) => /^https?:\/\//i.test(s.url));
        if (links.length === 0) break;
        const html = links
          .map(
            (s) =>
              `<a href="${escapeHtml(safeHref(s.url))}" style="${LINK}">${escapeHtml(s.platform)}</a>`
          )
          .join(" · ");
        const plain = links.map((s) => `${s.platform} (${s.url})`).join(", ");
        pushText(built, para(html), plain);
        break;
      }
      case "section":
        for (const col of block.columns) renderBlocks(col.blocks, built);
        break;
      default:
        break;
    }
  }
}

function plainLink(label: string, url: string): string {
  const href = safeHref(url);
  if (!label.trim() || href === "#") return "";
  return `${label.trim()} (${href})`;
}

function takeImage(built: Built, url: string, alt: string, caption?: string) {
  const src = (url || "").trim();
  if (!src || built.imageUsed) return;
  if (!/^https?:\/\//i.test(src) && !src.startsWith("data:image/")) return;
  built.imageUsed = true;
  const altText = escapeHtml(alt || "");
  built.html.push(
    `<img src="${escapeHtml(src)}" alt="${altText}" width="520" style="display:block;width:100%;max-width:100%;height:auto;border:0;margin:0 0 8px;"/>`
  );
  if (caption?.trim()) {
    built.html.push(
      para(escapeHtml(caption.trim()), `color:${QUIET};font-size:14px;`)
    );
  }
  const note = caption?.trim() || alt.trim();
  built.text.push(note ? `[Image — ${note}]` : "[Image]", "");
}

function signatureBlock(body: CampaignBody, built: Built) {
  const name = body.design?.signature?.name?.trim() ?? "";
  const role = body.design?.signature?.role?.trim() ?? "";
  if (!name && !role) return;
  const roleHtml = role
    ? `<br/><span style="color:${QUIET};">${escapeHtml(role)}</span>`
    : "";
  built.html.push(
    `<p style="margin:28px 0 0;font-family:${PLAIN_LETTER_FONT};font-size:17px;line-height:1.5;color:${INK};">${escapeHtml(name)}${roleHtml}</p>`
  );
  if (name) built.text.push(name);
  if (role) built.text.push(role);
  built.text.push("");
}

export function renderPlainLetterHtml(body: CampaignBody, opts: PlainLetterOpts = {}): string {
  const brand = brandOf(opts);
  const built: Built = { html: [], text: [], imageUsed: false };
  if (opts.testNotice?.trim()) {
    built.html.push(
      para(
        escapeHtml(`Preview — ${opts.testNotice.trim()}`),
        `font-family:${QUIET_FONT};font-size:13px;color:${QUIET};`
      )
    );
  }
  renderBlocks(body.blocks ?? [], built);
  signatureBlock(body, built);

  if (brand.org_name || brand.org_address) {
    built.html.push(
      `<p style="margin:24px 0 0;font-family:${QUIET_FONT};font-size:12px;line-height:1.5;color:#8a8a8a;">${escapeHtml(brand.org_name)}${
        brand.org_address
          ? `<br/>${escapeHtml(brand.org_address).replace(/\n/g, "<br/>")}`
          : ""
      }</p>`
    );
  }

  const preview = opts.previewText
    ? `<div style="display:none;max-height:0;overflow:hidden;font-size:1px;line-height:1px;color:transparent;">${escapeHtml(opts.previewText)}</div>`
    : "";

  return `<!DOCTYPE html>
<html><head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${escapeHtml(brand.org_name)}</title>
</head>
<body style="margin:0;padding:0;background:#ffffff;">
${preview}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;">
<tr><td style="padding:28px 20px 36px;font-family:${PLAIN_LETTER_FONT};font-size:17px;line-height:1.65;color:${INK};">
${built.html.join("\n")}
</td></tr>
</table>
${opts.footerHtml ?? ""}
</td></tr>
</table>
</body></html>`;
}

export function renderPlainLetterText(body: CampaignBody, opts: PlainLetterOpts = {}): string {
  const brand = brandOf(opts);
  const built: Built = { html: [], text: [], imageUsed: false };
  const lines: string[] = [];
  if (opts.testNotice?.trim()) {
    lines.push(`[PREVIEW — ${opts.testNotice.trim()}]`, "");
  }
  renderBlocks(body.blocks ?? [], built);
  signatureBlock(body, built);
  lines.push(...built.text);
  lines.push("—");
  lines.push(brand.org_name);
  if (brand.org_address) lines.push(brand.org_address);
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
