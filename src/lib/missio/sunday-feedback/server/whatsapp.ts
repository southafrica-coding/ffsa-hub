import "server-only";
import { sendConfig, type SendConfig } from "@/lib/missio/whatsapp/config";
import { sendWhatsApp, type FetchLike } from "@/lib/missio/whatsapp/graph";
import { templateComponents, templateValuesProblem, type TemplateView } from "@/lib/missio/whatsapp/rules";
import { approvedTemplates } from "@/lib/missio/whatsapp/server";
import type { WhatsAppStore } from "@/lib/missio/whatsapp/store";

/**
 * WhatsApp delivery for Sunday feedback. Uses the Missio bot's own send path
 * (whatsapp/config sendConfig, whatsapp/graph sendWhatsApp, the approved
 * template list from whatsapp/server) with two NEW utility templates that
 * Jack submits to Meta himself (/workspace/missio-sunday-feedback/wa-template.md).
 * Until Meta approves them, prepare() returns "template_unavailable" and
 * nothing is sent.
 *
 * Unlike the inbox composer (send.ts sendFromHub) this does NOT create a
 * thread or message row: those rows store the phone number, and the spec
 * says lead phone numbers are never stored. It only READS the thread for the
 * number to honour a STOP: anyone opted out is never messaged.
 */

export const SUNDAY_FEEDBACK_TEMPLATES = {
  send: { name: "missio_sunday_feedback_v1", language: "en" },
  remind: { name: "missio_sunday_feedback_reminder_v1", language: "en" },
} as const;

export type SundayFeedbackTemplateKind = keyof typeof SUNDAY_FEEDBACK_TEMPLATES;

/** Body variables, positional: {{1}} first name, {{2}} team, {{3}} date, {{4}} link. */
export type SundayFeedbackMessage = { firstName: string; teamName: string; dateLabel: string; link: string };

export function templateValues(message: SundayFeedbackMessage): Record<string, string> {
  const one = (value: string) => value.replace(/[\n\t]+/g, " ").replace(/ {2,}/g, " ").trim().slice(0, 60) || "-";
  return {
    "body:1": one(message.firstName),
    "body:2": one(message.teamName),
    "body:3": one(message.dateLabel),
    "body:4": message.link,
  };
}

export type SendOutcome = { ok: true } | { ok: false; reason: "invalid_values" | "graph_error"; code: number | null };

export type PreparedSender = {
  send(to: string, message: SundayFeedbackMessage): Promise<SendOutcome>;
};

export type SundayFeedbackSender = {
  /** Checks settings and that the template is approved. No message is sent. */
  prepare(
    kind: SundayFeedbackTemplateKind
  ): Promise<{ ok: true; sender: PreparedSender } | { ok: false; reason: "not_configured" | "template_unavailable" }>;
  /** "out" after a STOP; "unknown" when the check failed (callers don't send). */
  optOutState(orgId: string, e164: string): Promise<"in" | "out" | "unknown">;
};

export type LiveSenderDeps = {
  store: Pick<WhatsAppStore, "findThread">;
  config?: SendConfig | null;
  loadTemplates?: (config: SendConfig) => Promise<{ ok: true; templates: TemplateView[] } | { ok: false }>;
  fetcher?: FetchLike;
};

export function liveSundayFeedbackSender(deps: LiveSenderDeps): SundayFeedbackSender {
  const config = deps.config === undefined ? sendConfig() : deps.config;
  const loadTemplates = deps.loadTemplates ?? ((c: SendConfig) => approvedTemplates(c));
  return {
    async prepare(kind) {
      if (!config) return { ok: false, reason: "not_configured" };
      const wanted = SUNDAY_FEEDBACK_TEMPLATES[kind];
      const loaded = await loadTemplates(config);
      if (!loaded.ok) return { ok: false, reason: "template_unavailable" };
      const view = loaded.templates.find((t) => t.name === wanted.name && t.language === wanted.language);
      if (!view || view.blockedReason || view.category.toUpperCase() !== "UTILITY") {
        return { ok: false, reason: "template_unavailable" };
      }
      return {
        ok: true,
        sender: {
          async send(to, message) {
            const values = templateValues(message);
            if (templateValuesProblem(view, values)) return { ok: false, reason: "invalid_values", code: null };
            const result = await sendWhatsApp(
              config,
              { kind: "template", to, name: view.name, language: view.language, components: templateComponents(view, values) },
              deps.fetcher
            );
            // Meta's numeric code only: titles can echo the request.
            return result.ok ? { ok: true } : { ok: false, reason: "graph_error", code: result.error.code };
          },
        },
      };
    },
    async optOutState(orgId, e164) {
      try {
        const thread = await deps.store.findThread(orgId, e164);
        return thread?.opted_out_at ? "out" : "in";
      } catch {
        console.error("[missio-sunday-feedback] opt-out check failed; not sending");
        return "unknown";
      }
    },
  };
}
