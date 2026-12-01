import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadPcoSundaysConfig } from "@/lib/missio/serve-join/pco-services";
import { supabaseWhatsAppStore } from "@/lib/missio/whatsapp/supabase-store";
import type { RunDeps } from "./run";
import { supabaseSundayFeedbackStore } from "./store";
import type { SummaryLoadDeps } from "./summary-load";
import { liveSundayFeedbackSender } from "./whatsapp";

/**
 * Real dependencies for the cron routes and the pastors' summary: the
 * service-role client (472 is FORCE RLS), the Missio WhatsApp send path, and
 * the PCO Sundays config. Only build these after the flags say on.
 */
export function liveRunDeps(): RunDeps {
  const admin = createAdminClient();
  return {
    store: supabaseSundayFeedbackStore(admin),
    sender: liveSundayFeedbackSender({ store: supabaseWhatsAppStore(admin) }),
    loadConfig: () => loadPcoSundaysConfig(admin),
  };
}

export function liveSummaryDeps(): SummaryLoadDeps {
  const admin = createAdminClient();
  return { store: supabaseSundayFeedbackStore(admin), loadConfig: () => loadPcoSundaysConfig(admin) };
}
