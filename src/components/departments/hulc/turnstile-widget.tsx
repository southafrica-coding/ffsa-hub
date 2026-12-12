"use client";

/**
 * Cloudflare Turnstile for the public connect card, and nowhere else.
 *
 * The script is loaded through a TurnstileLoader so tests and the screenshot harness can hand
 * in a fake `turnstile` (render / reset / remove) with no network. The real loader
 * (loadTurnstileScript) adds Cloudflare's script once, in explicit-render mode, and only when
 * the card's form is on screen with a site key. The site key is read on the server page and
 * passed down; client code never reads env.
 *
 * Each send needs a FRESH token: the parent bumps `resetSignal` after every send (success,
 * failure or retry), which resets the widget and clears the token. An expired or failed check
 * clears it too.
 */
import { useEffect, useRef, useState } from "react";
import { HULC_TURNSTILE_ACTION } from "@/lib/hulc/contract";
import { CONNECT } from "./copy";
import type { HulcUiCode } from "./errors";
import { FieldError } from "./parts";
import styles from "./hulc.module.css";

export const TURNSTILE_SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

export interface TurnstileRenderOptions {
  sitekey: string;
  /** Always HULC_TURNSTILE_ACTION ("hulc-connect"). */
  action: string;
  callback: (token: string) => void;
  "expired-callback": () => void;
  "error-callback": () => void;
  "timeout-callback"?: () => void;
  theme?: "light" | "dark" | "auto";
  size?: "normal" | "flexible" | "compact";
}

/** The part of window.turnstile the card uses. */
export interface TurnstileApi {
  render(container: HTMLElement, options: TurnstileRenderOptions): string | null | undefined;
  reset(widgetId?: string): void;
  remove(widgetId?: string): void;
}

export type TurnstileLoader = () => Promise<TurnstileApi>;

type TurnstileWindow = { turnstile?: TurnstileApi };

let loading: Promise<TurnstileApi> | null = null;

/**
 * Adds Cloudflare's script (once per page) and resolves to window.turnstile. Rejects if the
 * script can't load; a later call tries again.
 */
export function loadTurnstileScript(
  doc: Document = document,
  win: TurnstileWindow = window as unknown as TurnstileWindow
): Promise<TurnstileApi> {
  if (win.turnstile) return Promise.resolve(win.turnstile);
  if (loading) return loading;
  loading = new Promise<TurnstileApi>((resolve, reject) => {
    const script = doc.createElement("script");
    script.src = TURNSTILE_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => (win.turnstile ? resolve(win.turnstile) : reject(new Error("turnstile missing")));
    script.onerror = () => reject(new Error("turnstile failed to load"));
    doc.head.appendChild(script);
  }).catch((error: unknown) => {
    loading = null;
    throw error;
  });
  return loading;
}

export interface TurnstileWidgetProps {
  /** The element id, for the error summary's link. */
  id: string;
  siteKey: string;
  /** A fresh token, or null when it expired, failed or was reset. */
  onToken: (token: string | null) => void;
  /** Bump to reset the widget (and clear the token). */
  resetSignal?: number;
  /** Our own copy next to the widget (e.g. turnstile_retry). */
  errorCode?: HulcUiCode;
  /** Injected in tests and the harness. Defaults to Cloudflare's script. */
  loader?: TurnstileLoader;
}

export function TurnstileWidget({ id, siteKey, onToken, resetSignal = 0, errorCode, loader = loadTurnstileScript }: TurnstileWidgetProps) {
  const container = useRef<HTMLDivElement | null>(null);
  const api = useRef<TurnstileApi | null>(null);
  const widgetId = useRef<string | null>(null);
  const latestOnToken = useRef(onToken);
  latestOnToken.current = onToken;
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoadFailed(false);
    loader()
      .then((turnstile) => {
        if (cancelled || !container.current) return;
        api.current = turnstile;
        const rendered = turnstile.render(container.current, {
          sitekey: siteKey,
          // The server refuses a token made for any other action.
          action: HULC_TURNSTILE_ACTION,
          theme: "light",
          size: "flexible",
          callback: (token) => latestOnToken.current(token || null),
          "expired-callback": () => latestOnToken.current(null),
          "error-callback": () => latestOnToken.current(null),
          "timeout-callback": () => latestOnToken.current(null),
        });
        widgetId.current = rendered ?? null;
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });
    return () => {
      cancelled = true;
      const turnstile = api.current;
      const rendered = widgetId.current;
      api.current = null;
      widgetId.current = null;
      if (turnstile) {
        try {
          turnstile.remove(rendered ?? undefined);
        } catch {
          // Already gone.
        }
      }
    };
  }, [siteKey, loader]);

  const firstReset = useRef(true);
  useEffect(() => {
    if (firstReset.current) {
      firstReset.current = false;
      return;
    }
    latestOnToken.current(null);
    try {
      api.current?.reset(widgetId.current ?? undefined);
    } catch {
      // A widget that can't reset is re-rendered on the next mount.
    }
  }, [resetSignal]);

  return (
    <div id={id} className={styles.field} data-testid="turnstile-field">
      <span className={styles.label}>{CONNECT.check}</span>
      <div ref={container} data-testid="turnstile" />
      <FieldError id={`${id}-error`} code={loadFailed ? "turnstile_unavailable" : errorCode} />
    </div>
  );
}
