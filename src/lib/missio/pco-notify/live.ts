// ────────────────────────────────────────────────────────────
// Missio PCO → WhatsApp scheduling request — production wiring
// ────────────────────────────────────────────────────────────
// Server only. Real store, Graph config and PCO token. Every entry point
// still checks PCO_WA_NOTIFY_ENABLED (hard off) before reading anything.

import { createAdminClient } from "@/lib/supabase/admin";
import { pcoBasicAuth } from "../serve-join/pco-client";
import { loadPcoSundaysConfig } from "../serve-join/pco-services";
import { sendConfig } from "../whatsapp/config";
import { approvedTemplates } from "../whatsapp/server";
import { supabaseWhatsAppStore } from "../whatsapp/supabase-store";
import type { NotifyDeps } from "./deps";
import { PCO_WA_NOTIFY_ENABLED } from "./flags";
import { supabaseNotifyStore } from "./supabase-store";

export function liveNotifyDeps(): NotifyDeps {
  const admin = createAdminClient();
  const config = sendConfig();
  return {
    enabled: PCO_WA_NOTIFY_ENABLED,
    store: supabaseNotifyStore(admin),
    wa: supabaseWhatsAppStore(admin),
    config,
    loadTemplates: () => (config ? approvedTemplates(config) : Promise.resolve({ ok: false as const })),
    pcoAuth: pcoBasicAuth(),
  };
}

/** The Sunday service type from missio_pco_config (460), or null when it can't be read. */
export async function liveServiceTypeId(): Promise<string | null> {
  const loaded = await loadPcoSundaysConfig();
  return loaded?.serviceTypeId ?? null;
}
