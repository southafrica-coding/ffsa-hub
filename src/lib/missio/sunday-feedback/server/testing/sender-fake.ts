import type { SendOutcome, SundayFeedbackMessage, SundayFeedbackSender, SundayFeedbackTemplateKind } from "../whatsapp";

/** A fake WhatsApp sender. Records every send; never touches the network. */
export function senderFake(options: { ready?: boolean | "template_unavailable"; optedOut?: string[]; unknown?: string[] } = {}) {
  const sends: Array<{ kind: SundayFeedbackTemplateKind; to: string; message: SundayFeedbackMessage }> = [];
  const prepared: SundayFeedbackTemplateKind[] = [];
  let failTo = new Set<string>();
  const sender: SundayFeedbackSender = {
    async prepare(kind) {
      prepared.push(kind);
      if (options.ready === false) return { ok: false, reason: "not_configured" };
      if (options.ready === "template_unavailable") return { ok: false, reason: "template_unavailable" };
      return {
        ok: true,
        sender: {
          async send(to, message): Promise<SendOutcome> {
            if (failTo.has(to)) return { ok: false, reason: "graph_error", code: 131026 };
            sends.push({ kind, to, message });
            return { ok: true };
          },
        },
      };
    },
    async optOutState(_orgId, e164) {
      if (options.unknown?.includes(e164)) return "unknown";
      return options.optedOut?.includes(e164) ? "out" : "in";
    },
  };
  return {
    sender,
    sends,
    prepared,
    failFor(numbers: string[]) {
      failTo = new Set(numbers);
    },
  };
}
