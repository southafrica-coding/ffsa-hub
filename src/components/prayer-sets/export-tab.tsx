"use client";

/**
 * Final: mark the rotation final, then hand it to Jaden's AI as Markdown, CSV
 * or JSON. The Hub stops here: it does not set up Planning Center and does
 * not send the schedule emails.
 */

import { useEffect, useState } from "react";
import { call, callText, errorText, type ApiError } from "./api";
import { fmtWhen } from "./format";
import { Btn, BtnLink, Notice, Panel, Toggle } from "./ui";
import type { Rotation } from "./types";

type Format = "md" | "csv" | "json";
const FORMATS: { value: Format; label: string; ext: string }[] = [
  { value: "md", label: "Markdown", ext: "md" },
  { value: "csv", label: "CSV", ext: "csv" },
  { value: "json", label: "JSON", ext: "json" },
];

export function ExportTab({ rotation, onChanged }: { rotation: Rotation; onChanged: () => void }) {
  const [format, setFormat] = useState<Format>("md");
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  const isFinal = rotation.status === "final" || rotation.status === "archived";
  // Hub Backend only exports a rotation whose status is exactly "final"
  // (409 otherwise), so archived and unfinished rotations never ask for it.
  const canExport = rotation.status === "final";
  const url = `/api/prayer-sets/rotations/${rotation.id}/export?format=${format}`;

  useEffect(() => {
    let live = true;
    setText(null);
    setCopied(null);
    setError(null);
    if (!canExport) return;
    void callText(url).then((r) => {
      if (!live) return;
      if (r.ok) {
        setText(r.data);
        setError(null);
      } else {
        setText("");
        setError(r.error);
      }
    });
    return () => {
      live = false;
    };
  }, [url, canExport]);

  async function finalize() {
    setBusy(true);
    const r = await call(`/api/prayer-sets/rotations/${rotation.id}`, { method: "PATCH", body: { status: "final" } });
    setBusy(false);
    setConfirming(false);
    if (!r.ok) return setFlash({ tone: "error", text: errorText(r.error, "this rotation") });
    setFlash({ tone: "ok", text: "Rotation is final. Copy or download it below for Jaden's AI." });
    onChanged();
  }

  async function copy() {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied("yes");
    } catch {
      setCopied("no");
    }
  }

  return (
    <div className="space-y-5">
      <div className="border border-ink bg-bone px-4 py-4">
        <p className="mono-label mb-1.5 text-ink">Handoff to Jaden&rsquo;s AI</p>
        <p className="text-[14px] leading-[1.55] text-ink">
          The Hub stops here. It doesn&rsquo;t set up Planning Center and it doesn&rsquo;t send the schedule emails.
          Give this export to Jaden&rsquo;s AI, which does both once Jaden says it&rsquo;s final.
        </p>
      </div>

      <Panel title="Finalize" meta={isFinal ? `FINAL ${rotation.finalized_at ? fmtWhen(rotation.finalized_at).toUpperCase() : ""}` : undefined}>
        <div className="space-y-3 px-4 py-4">
          {isFinal ? (
            <p className="text-[14px] text-ink">
              This rotation is final. To change it again, set its stage back to Building in the rotation settings.
            </p>
          ) : confirming ? (
            <>
              <p className="text-[14px] text-ink">
                Mark <strong>{rotation.name}</strong> as final? You can reopen it later from the rotation
                settings.
              </p>
              <div className="grid grid-cols-2 gap-2.5 md:flex">
                <Btn tone="quiet" onClick={() => setConfirming(false)}>
                  Not yet
                </Btn>
                <Btn onClick={finalize} disabled={busy}>
                  {busy ? "Saving…" : "Mark final"}
                </Btn>
              </div>
            </>
          ) : (
            <>
              <p className="text-[14px] text-[color:var(--text-secondary)]">
                When you and Lizaan have agreed the teams, mark the rotation final.
              </p>
              <Btn block onClick={() => setConfirming(true)}>
                Finalize rotation
              </Btn>
            </>
          )}
          {flash && <Notice tone={flash.tone}>{flash.text}</Notice>}
        </div>
      </Panel>

      <Panel title="Export">
        <div className="space-y-3.5 px-4 py-4">
          <div role="group" aria-label="Format" className="grid grid-cols-3 gap-1.5">
            {FORMATS.map((f) => (
              <Toggle key={f.value} on={format === f.value} onClick={() => setFormat(f.value)}>
                {f.label}
              </Toggle>
            ))}
          </div>
          {!isFinal && (
            <p className="text-[12.5px] text-[color:var(--text-tertiary)]">This is a draft until the rotation is final.</p>
          )}
          {rotation.status === "archived" && (
            <p className="text-[12.5px] text-[color:var(--text-tertiary)]">
              This rotation is archived. Set its stage back to Final in the rotation settings to export it.
            </p>
          )}
          {!canExport ? null : error ? (
            <Notice tone="error">{errorText(error, "the export")}</Notice>
          ) : (
            <pre className="max-h-[320px] min-h-[120px] overflow-y-auto whitespace-pre-wrap break-words border border-rule-strong bg-surface-2 p-3 font-mono text-[11.5px] leading-[1.55] text-ink">
              {text === null ? "Loading…" : text || "Nothing to export yet."}
            </pre>
          )}
          <div className="grid grid-cols-2 gap-2.5 md:flex md:justify-end">
            <Btn tone="outline" onClick={copy} disabled={!canExport || !text}>
              {copied === "yes" ? "Copied" : "Copy"}
            </Btn>
            {canExport ? (
              <BtnLink
                tone="solid"
                href={url}
                download={`${rotation.name}.${FORMATS.find((f) => f.value === format)!.ext}`}
              >
                Download
              </BtnLink>
            ) : (
              <Btn disabled>Download</Btn>
            )}
          </div>
          {copied === "no" && (
            <Notice tone="info">Couldn&rsquo;t copy automatically. Use Download, or select the text above and copy it.</Notice>
          )}
        </div>
      </Panel>
    </div>
  );
}
