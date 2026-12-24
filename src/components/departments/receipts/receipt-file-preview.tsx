"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { receiptFileKind, type ReceiptFileFetcher, type ReceiptFileUrlResponse } from "@/lib/finance/base-receipts-client";
import { BTN, Notice } from "./receipts-ui-shared";

type PreviewState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ready"; file: ReceiptFileUrlResponse }
  | { kind: "error"; message: string; retryLabel: string };

export interface ReceiptFilePreviewProps {
  /** Loads a fresh 60-second signed URL (finance or department file-url endpoint). */
  fetchFile: ReceiptFileFetcher;
  /** False when the receipt has no stored file: shows the "no file" state without calling the API. */
  hasFile?: boolean;
  /** Load automatically on mount instead of waiting for "View receipt". */
  autoLoad?: boolean;
  /** Test/preview hook: start in a given state. */
  initialState?: PreviewState;
  label?: string;
}

const LINK =
  "inline-flex min-h-[44px] min-w-[44px] items-center justify-center border border-ink bg-white px-4 py-2 text-sm font-semibold text-ink underline-offset-2 hover:bg-bone/40";

export default function ReceiptFilePreview({
  fetchFile,
  hasFile = true,
  autoLoad = false,
  initialState,
  label = "Receipt file",
}: ReceiptFilePreviewProps) {
  const [state, setState] = useState<PreviewState>(initialState ?? (autoLoad && hasFile ? { kind: "loading" } : { kind: "idle" }));
  const [zoomed, setZoomed] = useState(false);
  const expiryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = () => {
    if (expiryTimer.current) clearTimeout(expiryTimer.current);
    expiryTimer.current = null;
  };

  const load = useCallback(async () => {
    setState({ kind: "loading" });
    setZoomed(false);
    const res = await fetchFile();
    clearTimer();
    if (!res.ok) {
      setState({ kind: "error", message: res.message, retryLabel: "Try again" });
      return;
    }
    setState({ kind: "ready", file: res.data });
    const seconds = Number.isFinite(res.data.expiresInSeconds) && res.data.expiresInSeconds > 0 ? res.data.expiresInSeconds : 60;
    expiryTimer.current = setTimeout(() => {
      setState({
        kind: "error",
        message: "This preview link has expired. Refresh it to see the receipt again.",
        retryLabel: "Refresh preview",
      });
    }, seconds * 1000);
  }, [fetchFile]);

  useEffect(() => {
    if (initialState === undefined && autoLoad && hasFile) void load();
    return clearTimer;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!hasFile) {
    return (
      <div className="border border-dashed border-ink/30 bg-bone/10 px-4 py-5 text-center text-sm text-ink/70" data-testid="receipt-preview-nofile">
        No receipt file is attached to this receipt.
      </div>
    );
  }

  if (state.kind === "idle") {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={BTN} onClick={() => void load()} aria-expanded={false}>
          View receipt
        </button>
      </div>
    );
  }

  if (state.kind === "loading") {
    return (
      <div className="flex min-h-[120px] items-center justify-center border border-ink/15 bg-bone/10 px-4 py-6 text-sm text-ink/70" role="status">
        Loading receipt…
      </div>
    );
  }

  if (state.kind === "error") {
    return (
      <div className="flex flex-col gap-2" data-testid="receipt-preview-error">
        <Notice tone="warn">{state.message}</Notice>
        <div>
          <button type="button" className={BTN} onClick={() => void load()}>
            {state.retryLabel}
          </button>
        </div>
      </div>
    );
  }

  const file = state.file;
  const kind = receiptFileKind(file.mimeType, file.fileName);
  const onMediaError = () => {
    clearTimer();
    setState({
      kind: "error",
      message: "The receipt couldn't be loaded. The preview link may have expired.",
      retryLabel: "Refresh preview",
    });
  };

  return (
    <figure className="m-0 flex min-w-0 flex-col gap-2" aria-label={label}>
      {kind === "pdf" ? (
        <iframe
          src={file.url}
          title={file.fileName || "Receipt PDF"}
          className="h-[420px] w-full max-w-full border border-ink/20 bg-white md:h-[560px]"
        />
      ) : kind === "image" ? (
        <button
          type="button"
          onClick={() => setZoomed((z) => !z)}
          aria-pressed={zoomed}
          aria-label={zoomed ? "Zoom out of receipt" : "Zoom in on receipt"}
          className={`block min-h-[44px] w-full min-w-0 border border-ink/20 bg-bone/10 p-1 ${zoomed ? "overflow-auto" : ""}`}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={file.url}
            alt={file.fileName ? `Receipt ${file.fileName}` : "Receipt"}
            onError={onMediaError}
            className={`mx-auto block h-auto ${zoomed ? "max-w-none w-[200%]" : "max-h-[520px] max-w-full object-contain"}`}
          />
        </button>
      ) : (
        <div className="border border-ink/15 bg-bone/10 px-4 py-5 text-center text-sm text-ink/70">
          This file can&apos;t be shown here. Open it in a new tab instead.
        </div>
      )}
      <figcaption className="flex min-w-0 flex-wrap items-center gap-2">
        <a href={file.url} target="_blank" rel="noopener noreferrer" className={LINK}>
          {kind === "pdf" ? "Open PDF" : "Open in new tab"}
        </a>
        {kind === "image" ? (
          <button type="button" className={BTN} onClick={() => setZoomed((z) => !z)}>
            {zoomed ? "Zoom out" : "Zoom in"}
          </button>
        ) : null}
        <button type="button" className={BTN} onClick={() => void load()}>
          Refresh preview
        </button>
        <span className="min-w-0 break-all text-xs text-ink/55">{file.fileName}</span>
      </figcaption>
    </figure>
  );
}
