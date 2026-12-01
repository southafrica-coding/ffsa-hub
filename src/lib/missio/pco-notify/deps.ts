// ────────────────────────────────────────────────────────────
// Missio PCO → WhatsApp scheduling request — what the logic needs
// ────────────────────────────────────────────────────────────

import type { SendConfig } from "../whatsapp/config";
import type { FetchLike } from "../whatsapp/graph";
import type { TemplateView } from "../whatsapp/rules";
import type { WhatsAppStore } from "../whatsapp/store";
import type { BotStore } from "../whatsapp/bot/types";
import type { PcoServicesDeps } from "../serve-join/pco-services";
import type { NotifyStore } from "./types";

export type NotifyDeps = {
  /** PCO_WA_NOTIFY_ENABLED in production (hard off). Tests pass true with fakes. */
  enabled: boolean;
  store: NotifyStore;
  /** The Missio inbox (396), so pastors see what went out in the thread. */
  wa: Pick<WhatsAppStore, "missioOrgId" | "findThread" | "insertOutbound" | "bumpThread" | "acceptOutbound" | "failOutbound"> &
    Pick<BotStore, "getThread">;
  config: SendConfig | null;
  loadTemplates: () => Promise<{ ok: true; templates: TemplateView[] } | { ok: false }>;
  /** Basic header for the PCO token, or null when not configured. Never logged. */
  pcoAuth: string | null;
  pco?: PcoServicesDeps;
  /** Meta Graph fetch (tests only). */
  fetcher?: FetchLike;
  /** Wraps each Graph send, so notify shares the bot's send limiter. */
  runSend?: <T>(fn: () => Promise<T>) => Promise<T>;
  now?: () => Date;
};

export function nowOf(deps: NotifyDeps): Date {
  return deps.now ? deps.now() : new Date();
}
