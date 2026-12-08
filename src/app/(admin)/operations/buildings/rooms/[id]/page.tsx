import { notFound } from "next/navigation";
import { Masthead, MastheadAction, SectionBar } from "@/components/ffsa";
import { isClosed } from "@/lib/operations/areas";
import { toItem } from "@/lib/operations/change";
import { dayLabel, sastDate } from "@/lib/operations/dates";
import { WHY_WORDS, isCurrent, recipientsFor, type RoomPerson, type Why } from "@/lib/operations/room-people";
import { countSince, roomState, roomUseLabel, type Building, type Room } from "@/lib/operations/rooms";
import { getBuilding, getHospitalityLead, getRoom, listAllRoomPeople, listBuildings, listRoomItems, listRoomMessages, listRoomNotes, listRoomPhotos, listRooms } from "@/services/operations";
import { hubPeople, opsContext } from "../../../context";
import { NeedsFixingForm } from "../../buildings-forms";
import { ItemRows } from "../../item-rows";
import { InChargePicker, LivingHere, RoomMessageForm, type Living, type Target } from "../../people-forms";
import { AddNoteForm, PhotoGrid, PhotoUpload, type PhotoCard } from "../../notes-photos";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const time = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-ZA", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Johannesburg" });

type NoteRow = { id: string; body: string; author_name: string | null; created_at: string };
type PhotoRow = { id: string; item_id: string | null; caption: string | null; taken_by_user_id: string | null; taken_by_name: string | null; created_at: string; source: string };
type MessageRow = { id: string; body: string; sent_by_name: string | null; sent_at: string; recipients: { name: string; why: string; delivered: boolean }[] | null };

// A room or space on the base map: who lives there (Operations and
// Hospitality only), what's open there now, and everything that was ever
// finished there (finished work leaves the map, never this page). The
// operations team adds something that needs fixing; the team and
// Hospitality message everyone in the room.

export default async function RoomPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, user, isTeam, isAdmin } = await opsContext({ teamOnly: true, hospitality: true });
  if (!UUID.test(id)) notFound();
  const [{ data: roomRow }, { data: itemRows }, { data: allRooms }, { data: allBuildings }, { data: peopleRows }, { data: msgRows }, { data: settings }, hub, { data: noteRows }] =
    await Promise.all([
      getRoom(supabase, id),
      listRoomItems(supabase, id),
      listRooms(supabase),
      listBuildings(supabase),
      listAllRoomPeople(supabase),
      listRoomMessages(supabase, id),
      getHospitalityLead(supabase),
      hubPeople(),
      listRoomNotes(supabase, id),
    ]);
  if (!roomRow) notFound();
  const room = roomRow as Room;
  const { data: bRow } = room.building_id ? await getBuilding(supabase, room.building_id) : { data: null };
  const building = bRow as Building | null;
  const today = sastDate();

  const items = ((itemRows ?? []) as Parameters<typeof toItem>[0][]).map(toItem);
  const { data: photoRows } = await listRoomPhotos(supabase, id, items.map((i) => i.id));
  const { open } = roomState(items);
  const closed = items.filter((i) => isClosed(i.status)).sort((a, b) => (b.closed_at ?? "").localeCompare(a.closed_at ?? ""));
  const now = new Date();
  const thisYear = countSince(items, new Date(`${today.slice(0, 4)}-01-01T00:00:00+02:00`).toISOString());

  // Who lives here, and who a message would go to.
  const slackOf = new Map(hub.map((p) => [p.id, p.slack]));
  const nameOf = new Map(hub.map((p) => [p.id, p.name]));
  const everyone = (peopleRows ?? []) as RoomPerson[];
  const here: Living[] = everyone
    .filter((p) => p.room_id === room.id)
    .map((p) => ({ id: p.id, name: p.name, role: p.role, from_on: p.from_on, to_on: p.to_on, source: p.source, slack: !!(p.user_id && slackOf.get(p.user_id)), current: isCurrent(p, today) }))
    .sort((a, b) => Number(b.current) - Number(a.current) || a.role.localeCompare(b.role) || a.name.localeCompare(b.name));
  const targets: Target[] = recipientsFor(room, (allRooms ?? []) as Room[], (allBuildings ?? []) as Building[], everyone, today).map((r) => ({
    name: r.name,
    why: r.why,
    slack: !!(r.userId && slackOf.get(r.userId)),
  }));
  const leadId = (settings as { hospitality_lead_user_id?: string | null } | null)?.hospitality_lead_user_id ?? null;
  const inChargeName = (room.in_charge_user_id && nameOf.get(room.in_charge_user_id)) || (leadId && nameOf.get(leadId)) || null;
  const messages = (msgRows ?? []) as MessageRow[];
  const notes = (noteRows ?? []) as NoteRow[];
  const itemTitle = new Map(items.map((i) => [i.id, i.title]));
  const photos: PhotoCard[] = ((photoRows ?? []) as PhotoRow[]).map((p) => ({
    id: p.id,
    caption: p.caption,
    by: p.taken_by_name,
    when: dayLabel(sastDate(p.created_at)),
    request: p.item_id ? { id: p.item_id, title: itemTitle.get(p.item_id) ?? "A request" } : null,
    mine: p.source === "upload" && p.taken_by_user_id === user.id,
  }));
  const isKitchen = room.kind === "kitchen";

  const facts: [string, string][] = [
    ["Building", building ? `${building.name}${building.colour ? ` · ${building.colour}` : ""}` : "Shared space"],
    ...(room.who_for || room.use ? [["For", [room.who_for, roomUseLabel(room.use)].filter(Boolean).join(" · ")] as [string, string]] : []),
    ...(room.beds !== null ? [["Beds", String(room.beds)] as [string, string]] : []),
    ...(room.kitchen || building?.kitchen ? [["Eats at", (room.kitchen ?? building?.kitchen)!] as [string, string]] : []),
    ["In charge", inChargeName ?? "Nobody set yet"],
    ["This year", thisYear === 1 ? "1 thing logged" : `${thisYear} things logged`],
  ];

  return (
    <div className="ffsa-screen">
      <Masthead
        context={`Operations · ${building?.name ?? "Shared spaces"}`}
        title={room.code}
        actions={
          <>
            <MastheadAction href={building ? `/operations/buildings?b=${encodeURIComponent(building.code)}` : "/operations/buildings?b=shared"}>Base map</MastheadAction>
            {isTeam && <MastheadAction href="/operations/buildings/report">Buildings report</MastheadAction>}
          </>
        }
      />

      <div className="grid md:grid-cols-[1fr_360px]">
        <dl className="grid grid-cols-[96px_minmax(0,1fr)] gap-x-4 gap-y-3 border-b border-rule px-5 py-5 text-[14px] md:border-b-0 md:border-r md:px-8">
          {facts.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="mono-label pt-0.5">{k}</dt>
              <dd className="min-w-0 text-ink">{v}</dd>
            </div>
          ))}
          {room.details && (
            <>
              <dt className="mono-label pt-0.5">Notes</dt>
              <dd className="min-w-0 whitespace-pre-wrap text-[color:var(--text-secondary)]">{room.details}</dd>
            </>
          )}
        </dl>
        <div className="grid content-start gap-4 border-b border-rule px-5 py-5 md:px-6">
          <RoomMessageForm roomId={room.id} roomCode={room.code} targets={targets} inCharge={inChargeName} />
          {isTeam && <NeedsFixingForm roomId={room.id} roomCode={room.code} />}
          <InChargePicker roomId={room.id} current={room.in_charge_user_id ?? null} fallback={(leadId && nameOf.get(leadId)) || null} people={hub} />
        </div>
      </div>

      <SectionBar title={isKitchen ? "Kitchen parents" : "Living here"} meta={`${here.filter((p) => p.current).length}`} />
      <LivingHere roomId={room.id} isKitchen={isKitchen} people={here} hub={hub} />

      <SectionBar title="Notes" meta={`${notes.length}`} />
      <div className="grid gap-4 md:grid-cols-[1fr_360px]">
        {notes.length === 0 ? (
          <p className="px-5 py-5 text-[14px] text-[color:var(--text-tertiary)] md:px-8">No notes yet.</p>
        ) : (
          <ul className="divide-y divide-rule">
            {notes.map((n) => (
              <li key={n.id} className="px-5 py-3 md:px-8">
                <div className="font-mono text-[10px] uppercase tracking-[0.12em] text-[color:var(--text-tertiary)]">
                  {dayLabel(sastDate(n.created_at))} · {time(n.created_at)} · {n.author_name ?? "Someone"}
                </div>
                <p className="mt-1 whitespace-pre-wrap text-[14px] text-ink">{n.body}</p>
              </li>
            ))}
          </ul>
        )}
        <div className="border-t border-rule px-5 py-4 md:border-l md:border-t-0 md:px-6">
          <AddNoteForm roomId={room.id} />
        </div>
      </div>

      <SectionBar title="Photos" meta={`${photos.length}`} />
      <PhotoGrid photos={photos} canRemoveAll={isAdmin} />
      <div className="border-b border-rule px-5 pb-5 md:px-8">
        <PhotoUpload roomId={room.id} />
      </div>

      {isTeam && (
        <>
          <SectionBar title="Open now" meta={`${open.length}`} />
          <ItemRows items={open} now={now} />

          <SectionBar title="Done" meta={`${closed.length}`} />
          <ItemRows items={closed} now={now} done />
        </>
      )}

      <SectionBar title="Messages sent" meta={`${messages.length}`} />
      {messages.length === 0 ? (
        <p className="px-5 py-5 text-[14px] text-[color:var(--text-tertiary)] md:px-8">No messages sent about this room yet.</p>
      ) : (
        <ul className="divide-y divide-rule">
          {messages.map((m) => {
            const rs = m.recipients ?? [];
            const backup = (r: { why: string }) => r.why === "host" || r.why === "in_charge";
            const main = rs.filter((r) => !backup(r));
            const missed = main.filter((r) => !r.delivered);
            const told = rs.filter((r) => backup(r) && r.delivered);
            return (
              <li key={m.id} className="px-5 py-3 md:px-8">
                <div className="font-mono text-[10px] uppercase tracking-[0.12em] text-[color:var(--text-tertiary)]">
                  {dayLabel(sastDate(m.sent_at))} · {time(m.sent_at)} · {m.sent_by_name ?? "Someone"}
                </div>
                <p className="mt-1 whitespace-pre-wrap border-l-2 border-yellow pl-3 text-[14px] text-ink">{m.body}</p>
                <p className="mt-1 text-[13px] text-[color:var(--text-secondary)]">
                  Reached {main.length - missed.length} of {main.length} on Slack.
                  {missed.length > 0 && ` Not reached: ${missed.map((r) => r.name).join(", ")}.`}
                  {told.length > 0 && ` Asked to pass it on: ${told.map((r) => `${r.name} (${WHY_WORDS[r.why as Why]})`).join(", ")}.`}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
