import "server-only";
import { pcoBasicAuth } from "@/lib/missio/serve-join/pco-client";
import { loadPcoSundaysConfig, PcoServicesUnavailableError } from "@/lib/missio/serve-join/pco-services";
import { supabaseWhatsAppStore } from "@/lib/missio/whatsapp/supabase-store";
import { sendTransactional } from "@/lib/email/send-transactional";
import { createAdminClient } from "@/lib/supabase/admin";
import { teamKeyForFeedback } from "../team-key";
import { loadLastSundayRecipients, lookupLeadContacts, lookupLeadEmails } from "./recipients";
import type { FindLeadsResult, RemindDeps, RemindLead } from "./remind";
import { supabaseSundayFeedbackStore } from "./store";
import { liveSundayFeedbackSender } from "./whatsapp";

/**
 * The real effects behind the Remind button. Only build these after the open
 * link flag is on and the caller is checked (the route does both). Contacts
 * (names, emails, phones) are read live from Planning Center People for this
 * one request and are never stored or logged.
 */
export function liveRemindDeps(): RemindDeps {
  const admin = createAdminClient();
  const store = supabaseSundayFeedbackStore(admin);

  async function findLeads(serviceDate: string, team: Parameters<RemindDeps["findLeads"]>[1]): Promise<FindLeadsResult> {
    const auth = pcoBasicAuth(process.env);
    const config = auth ? await loadPcoSundaysConfig(admin) : null;
    if (!auth || !config) return { status: "unavailable" };
    try {
      const found = await loadLastSundayRecipients(serviceDate, config, auth);
      if (found.status === "no_plan") return { status: "no_plan" };
      // The team's lead(s): confirmed lead positions whose team resolves to this key.
      const leads = found.leads.filter(
        (lead) => teamKeyForFeedback({ hub_team_id: lead.hubTeamId, team_name: lead.teamName }) === team
      );
      if (leads.length === 0) return { status: "ok", leads: [] };
      const ids = leads.map((lead) => lead.pcoPersonId);
      const [contacts, emails] = await Promise.all([lookupLeadContacts(ids, auth), lookupLeadEmails(ids, auth)]);
      const out: RemindLead[] = [];
      for (const id of new Set(ids)) {
        const email = emails.get(id) ?? null;
        out.push({
          firstName: contacts.get(id)?.firstName ?? null,
          email,
          e164: contacts.get(id)?.e164 ?? null,
          hubUserId: email ? await activeHubUserId(email) : null,
        });
      }
      return { status: "ok", leads: out };
    } catch (error) {
      if (error instanceof PcoServicesUnavailableError) return { status: "unavailable" };
      throw error;
    }
  }

  async function activeHubUserId(email: string): Promise<string | null> {
    const { data } = await admin.from("users").select("id, is_active").ilike("email", email).limit(1).maybeSingle();
    const row = data as { id?: string; is_active?: boolean | null } | null;
    return row?.id && row.is_active !== false ? row.id : null;
  }

  return {
    store,
    findLeads,
    async sendEmail(to, message) {
      const res = await sendTransactional({
        to,
        subject: message.subject,
        html: message.html,
        text: message.text,
        category: "missio_sunday_feedback_reminder",
        fromName: "Missio",
        reason: "A pastor asked you to share how Sunday went for your team.",
      });
      return res.ok;
    },
    async notify(userId, message) {
      // Hub dashboard only: slack_channel 'none' means no Slack message.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (admin as any).from("notifications").insert({
        recipient_id: userId,
        tier: "tier1",
        event_type: "missio_sunday_feedback_reminder",
        title: message.title,
        body: "It takes about two minutes, and the pastors read every one.",
        url: message.link,
        slack_channel: "none",
      });
      return !error;
    },
    // Built always; remind.ts only uses it when MISSIO_SUNDAY_FEEDBACK_ENABLED is "true".
    sender: liveSundayFeedbackSender({ store: supabaseWhatsAppStore(admin) }),
  };
}
