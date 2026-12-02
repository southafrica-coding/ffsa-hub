// CRM at capture (Jack, D2; Data contract section 3): name, WhatsApp and
// email ONLY, through upsertContactWithDedup, with NO label (a HULC label
// would be readable by every signed-in user and would hint at a faith
// response). Never responses, prayer, stage or a faith-implying activity.
// Adults only: minors get no contacts row (hulc_people_minor_no_crm).
//
// A CRM failure never loses the capture: it is logged by code and the
// person is captured without contact_id.

import { upsertContactWithDedup } from "@/services/contact-upsert";
import type { Client } from "./store";

export type HulcCrmSource = "hulc:connect" | "hulc:host_added";

export async function hulcCrmContactId(
  admin: Client,
  args: { firstName: string; lastName: string | null; whatsappE164: string; email: string | null; source: HulcCrmSource; actorUserId: string | null }
): Promise<string | null> {
  try {
    const upsert = await upsertContactWithDedup(admin, {
      contact: {
        first_name: args.firstName,
        last_name: args.lastName,
        phone: args.whatsappE164,
        email: args.email,
      } as never,
      labelId: null,
      addedVia: args.source,
      userId: args.actorUserId,
      source: args.source,
      reviewSource: { type: "form", id: null },
    });
    if (upsert.error || !upsert.data) {
      console.error("[hulc] crm upsert failed", (upsert.error as { code?: string } | null)?.code ?? "error");
      return null;
    }
    return upsert.data.action === "queued_for_review" ? null : upsert.data.contactId;
  } catch (error) {
    console.error("[hulc] crm upsert threw", error instanceof Error ? error.name : "error");
    return null;
  }
}
