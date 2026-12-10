"use client";

import { useEffect, useId, useState } from "react";
import QRCode from "qrcode";
import { QRCodeSVG } from "qrcode.react";
import { Check, Copy, Download } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { isAbsoluteHttpUrl, shareQrPngDataUrl } from "@/components/share/share-qr-png";
import { cleanTagInput, interestPageUrl, normalizeSource } from "@/lib/interest/validation";
import { ActionButton, FieldHint, FieldLabel } from "./ui";

/** Ready-made ?src= tags so the sign-ups list can say where people came from. */
export const SOURCE_PRESETS = [
  { tag: "", label: "No tag" },
  { tag: "whatsapp", label: "WhatsApp" },
  { tag: "instagram", label: "Instagram" },
  { tag: "facebook", label: "Facebook" },
  { tag: "email", label: "Email" },
  { tag: "sunday-slides", label: "Sunday slides" },
  { tag: "poster", label: "Poster" },
] as const;

/** `<slug>[-<src>]-qr.<ext>` */
export function qrFilename(slug: string, src: string | null, ext: "png" | "svg"): string {
  const base = [slug, src].filter(Boolean).join("-").replace(/[^a-z0-9-]+/gi, "-").toLowerCase();
  return `${base || "interest"}-qr.${ext}`;
}

/**
 * Share step: QR code (PNG and SVG download), copyable link and a source tag.
 * Picking a tag updates the QR and the link together, so both always match.
 */
export function SharePanel({ slug, title, origin: originProp, initialSrc = "" }: { slug: string; title: string; origin?: string; initialSrc?: string }) {
  const uid = useId();
  const [origin, setOrigin] = useState(originProp ?? "");
  const [src, setSrc] = useState<string>(initialSrc);
  const [custom, setCustom] = useState("");
  const [copied, setCopied] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (!originProp && typeof window !== "undefined") setOrigin(window.location.origin);
  }, [originProp]);

  const tag = normalizeSource(src);
  const url = origin ? interestPageUrl(origin, slug, tag) : "";
  const scannable = isAbsoluteHttpUrl(url);
  const isPreset = SOURCE_PRESETS.some((p) => p.tag === src);

  function save(href: string, filename: string) {
    const a = document.createElement("a");
    a.href = href;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function downloadPng() {
    setNote(null);
    try {
      save(await shareQrPngDataUrl(url), qrFilename(slug, tag, "png"));
    } catch {
      setNote("Couldn't build the QR image. Try again.");
    }
  }

  async function downloadSvg() {
    setNote(null);
    try {
      const svg = await QRCode.toString(url, { type: "svg", margin: 4, errorCorrectionLevel: "M", color: { dark: "#000000", light: "#FFFFFF" } });
      const href = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
      save(href, qrFilename(slug, tag, "svg"));
      window.setTimeout(() => URL.revokeObjectURL(href), 1000);
    } catch {
      setNote("Couldn't build the QR image. Try again.");
    }
  }

  async function copy() {
    setNote(null);
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setNote("Couldn't copy. Press and hold the link above to copy it.");
    }
  }

  const waHref = `https://wa.me/?text=${encodeURIComponent(`${title}\n${url}`)}`;

  return (
    <div data-share-panel="" className="grid gap-5 p-4 md:grid-cols-[auto_minmax(0,1fr)] md:gap-8 md:p-5">
      <div className="flex flex-col items-start gap-3">
        {scannable ? (
          <div data-qr-plate="" style={{ background: "#FFFFFF", padding: 12, lineHeight: 0, colorScheme: "light", width: 204, maxWidth: "100%", border: "1px solid var(--rule-strong)" }}>
            <QRCodeSVG value={url} size={180} level="M" marginSize={4} bgColor="#FFFFFF" fgColor="#000000" title={`QR code for ${title}`} style={{ display: "block", width: "100%", height: "auto" }} />
          </div>
        ) : (
          <div className="flex h-[204px] w-[204px] items-center border border-rule-strong bg-bone px-3 text-center text-xs text-[color:var(--text-tertiary)]">The QR code appears once the link is ready.</div>
        )}
        <div className="grid w-full grid-cols-2 gap-2" style={{ maxWidth: 204 }}>
          <ActionButton tone="outline" onClick={downloadPng} disabled={!scannable} aria-label="Download QR code as PNG">
            <Download className="h-3.5 w-3.5" aria-hidden /> PNG
          </ActionButton>
          <ActionButton tone="outline" onClick={downloadSvg} disabled={!scannable} aria-label="Download QR code as SVG">
            <Download className="h-3.5 w-3.5" aria-hidden /> SVG
          </ActionButton>
        </div>
      </div>

      <div className="min-w-0 space-y-4">
        <fieldset className="min-w-0">
          <legend className="mono-label mb-2 block">Source tag</legend>
          <div className="flex flex-wrap gap-1.5">
            {SOURCE_PRESETS.map((p) => {
              const on = src === p.tag;
              return (
                <button
                  key={p.tag || "none"}
                  type="button"
                  aria-pressed={on}
                  onClick={() => { setSrc(p.tag); setCustom(""); }}
                  className={cn("inline-flex min-h-11 items-center border px-3 font-mono text-[10px] font-bold uppercase tracking-[0.1em]", on ? "border-ink bg-ink text-white" : "border-rule-strong bg-white text-ink hover:border-ink")}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
          <div className="mt-3">
            <FieldLabel htmlFor={`${uid}-custom`} optional>Your own tag</FieldLabel>
            <input
              id={`${uid}-custom`}
              value={isPreset ? custom : src}
              onChange={(e) => { const v = cleanTagInput(e.target.value); setCustom(v); setSrc(v); }}
              placeholder="e.g. youth-night-flyer"
              className="min-h-11 w-full"
              maxLength={40}
              aria-describedby={`${uid}-custom-hint`}
            />
            <FieldHint id={`${uid}-custom-hint`}>Lowercase letters, numbers and dashes. The sign-ups list shows the tag each person came from.</FieldHint>
          </div>
        </fieldset>

        <div className="min-w-0">
          <FieldLabel htmlFor={`${uid}-link`}>Link</FieldLabel>
          <input id={`${uid}-link`} readOnly value={url} onFocus={(e) => e.currentTarget.select()} className="min-h-11 w-full font-mono !text-[12.5px]" />
          <div className="mt-2 grid grid-cols-2 gap-2">
            <ActionButton onClick={copy} disabled={!scannable}>
              {copied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
              {copied ? "Copied" : "Copy link"}
            </ActionButton>
            <a
              href={scannable ? waHref : undefined}
              target="_blank"
              rel="noopener noreferrer"
              aria-disabled={!scannable}
              className="inline-flex min-h-11 items-center justify-center border border-ink bg-white px-3 text-center font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink no-underline hover:bg-bone"
            >
              Share to WhatsApp
            </a>
          </div>
          <p aria-live="polite" className="mt-2 min-h-[1em] text-[12.5px] text-[color:var(--text-secondary)]">
            {note ?? (copied ? "Link copied. Paste it into WhatsApp, Instagram or an email." : "")}
          </p>
        </div>
      </div>
    </div>
  );
}
