import "server-only";
// Operations — send a room message (migration 465). Only ever from a tap on
// "Send" on a room's page, after the Hospitality check in the route. Each
// person gets their own Slack message from the Hub; nobody is put in a
// group. People Slack can't reach are listed, and their visiting team's
// host and the Hospitality person in charge are told so they can pass it on.
//
// Slack ids are read with the service role (users' rows are "own row +
// admins") and never leave this file: the record keeps names and whether
// it arrived.

import { createAdminClient } from "@/lib/supabase/admin";
import { addRoomMessageRecipients, createRoomMessage, getHospitalityLead, listAllRoomPeople, listBuildings, listRooms, listTeamHosts, listUsersSlack } from "@/services/operations";
import { dm } from "./change";
import { backupMessageText, backupsFor, recipientsFor, roomMessageText, type Recipient, type RoomPerson } from "./room-people";
import type { Building, Room } from "./rooms";
import { sastDate } from "./dates";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export type SendResult =
  | { ok: true; sent: string[]; unreached: string[]; told: string[] }
  | { ok: false; status: number; error: string };

const asMessage = (text: string) => ({ text, blocks: [{ type: "section", text: { type: "mrkdwn", text } }] });

export async function sendRoomMessage(
  supabase: Client,
  input: { roomId: string; body: string; actor: { userId: string; name: string | null } }
): Promise<SendResult> {
  const body = input.body.trim();
  if (body.length < 1 || body.length > 3000) return { ok: false, status: 400, error: "Write a message (up to 3000 characters)" };

  const [{ data: roomRows }, { data: buildingRows }, { data: peopleRows, error: peopleErr }] = await Promise.all([
    listRooms(supabase),
    listBuildings(supabase),
    listAllRoomPeople(supabase),
  ]);
  if (peopleErr) return { ok: false, status: 500, error: peopleErr.message };
  const rooms = (roomRows ?? []) as Room[];
  const room = rooms.find((r) => r.id === input.roomId);
  if (!room) return { ok: false, status: 404, error: "That room isn't on the base map" };

  const recipients = recipientsFor(room, rooms, (buildingRows ?? []) as Building[], (peopleRows ?? []) as RoomPerson[], sastDate());
  if (recipients.length === 0) return { ok: false, status: 400, error: "Nobody is listed for this room yet" };

  const admin = createAdminClient();
  const { data: settings } = await getHospitalityLead(admin);
  const inChargeUserId: string | null = room.in_charge_user_id ?? (settings as { hospitality_lead_user_id?: string | null } | null)?.hospitality_lead_user_id ?? null;
  const teamIds = [...new Set(recipients.map((r) => r.teamId).filter(Boolean) as string[])];
  const { data: teams } = teamIds.length
    ? await listTeamHosts(admin, teamIds)
    : { data: [] };
  const hostIds = ((teams ?? []) as { id: string; host_user_id: string | null }[]).map((t) => t.host_user_id).filter(Boolean) as string[];

  const userIds = [...new Set([...recipients.map((r) => r.userId), inChargeUserId, ...hostIds].filter(Boolean) as string[])];
  const { data: users } = userIds.length
    ? await listUsersSlack(admin, userIds)
    : { data: [] };
  const byId = new Map(
    ((users ?? []) as { id: string; slack_user_id: string | null; display_name: string | null; is_active: boolean | null; person: { first_name?: string; last_name?: string } | null }[]).map((u) => [
      u.id,
      { slack: u.is_active === false ? null : u.slack_user_id, name: [u.person?.first_name, u.person?.last_name].filter(Boolean).join(" ") || u.display_name || "Someone" },
    ])
  );

  const text = roomMessageText(room.code, body, input.actor.name);
  const delivered = new Map<Recipient, boolean>();
  for (const r of recipients) {
    const slack = r.userId ? byId.get(r.userId)?.slack : null;
    delivered.set(r, slack ? await dm(slack, asMessage(text)) : false);
  }
  const unreached = recipients.filter((r) => !delivered.get(r));

  const hostOf = (teamId: string) => {
    const t = ((teams ?? []) as { id: string; host_user_id: string | null }[]).find((x) => x.id === teamId);
    return t?.host_user_id ? { userId: t.host_user_id, name: byId.get(t.host_user_id)?.name ?? "Host" } : null;
  };
  const backups = backupsFor(unreached, { inChargeUserId, inChargeName: inChargeUserId ? byId.get(inChargeUserId)?.name : null, hostOf });
  const backupText = backupMessageText(room.code, body, unreached.map((u) => u.name), input.actor.name);
  for (const b of backups) {
    const slack = b.userId ? byId.get(b.userId)?.slack : null;
    delivered.set(b, slack ? await dm(slack, asMessage(backupText)) : false);
  }

  // The record, as the person who sent it (RLS: Hospitality, sent_by = them).
  const { data: msg, error: msgErr } = await createRoomMessage(supabase, { room_id: room.id, sent_by: input.actor.userId, sent_by_name: input.actor.name, body });
  if (!msgErr && msg) {
    await addRoomMessageRecipients(
      supabase,
      [...recipients, ...backups].map((r) => ({ message_id: msg.id, user_id: r.userId, name: r.name, why: r.why, delivered: !!delivered.get(r) }))
    );
  } else if (msgErr) {
    console.error("[operations] room message record failed", msgErr.message);
  }

  return {
    ok: true,
    sent: recipients.filter((r) => delivered.get(r)).map((r) => r.name),
    unreached: unreached.map((r) => r.name),
    told: backups.filter((b) => delivered.get(b)).map((b) => b.name),
  };
}
