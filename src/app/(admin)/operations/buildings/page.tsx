import Link from "next/link";
import { Masthead, MastheadAction, NeedsYou, NeedsYouAction, KpiStrip, Kpi, SectionBar } from "@/components/ffsa";
import { type OpsItem } from "@/lib/operations/areas";
import { toItem } from "@/lib/operations/change";
import { guideHref } from "@/lib/operations/guide";
import { isQuiet } from "@/lib/operations/messages";
import { MAINT_LABEL, maintStatus, urgencyLabel } from "@/lib/operations/maintenance";
import { byRoom, roomState, type Building, type Room, type RoomState } from "@/lib/operations/rooms";
import { cn } from "@/lib/utils/cn";
import { getHospitalityLead, listBuildings, listOpenBaseItems, listRooms } from "@/services/operations";
import { AreaTabs } from "../area-tabs";
import { hubPeople, opsContext } from "../context";
import { LinkRoomsButton } from "./buildings-forms";
import { HospitalityLeadPicker, MastersheetImport } from "./people-forms";
import { ItemRows } from "./item-rows";

export const dynamic = "force-dynamic";

// Operations → Buildings & spaces: the base map. Every building and room,
// with what's still open in each. A room with nothing open stays plain;
// the colour is the most urgent thing open there. Finished work drops off
// the map and stays on the room's page (Gideon, 30 Nov).

type Show = "all" | "open" | "urgent";
const SHOWS: [Show, string][] = [
  ["all", "All rooms"],
  ["open", "Something open"],
  ["urgent", "Urgent"],
];

const TONE_BAR: Record<RoomState["tone"], string> = {
  clear: "bg-transparent",
  urgent: "bg-destructive",
  asap: "bg-amber",
  open: "bg-ink",
};

export default async function BaseMapPage({ searchParams }: { searchParams: Promise<{ show?: string; b?: string }> }) {
  const sp = await searchParams;
  const show: Show = sp.show === "open" || sp.show === "urgent" ? sp.show : "all";
  // Hospitality (465) opens the map too, for room pages and messages; requests stay the team's (RLS).
  const { supabase, isTeam, isAdmin } = await opsContext({ teamOnly: true, hospitality: true });

  const [{ data: bRows }, { data: rRows }, { data: iRows }, { data: settings }, hub] = await Promise.all([
    listBuildings(supabase),
    listRooms(supabase),
    listOpenBaseItems(supabase),
    getHospitalityLead(supabase),
    isAdmin ? hubPeople() : Promise.resolve([]),
  ]);
  const leadId = (settings as { hospitality_lead_user_id?: string | null } | null)?.hospitality_lead_user_id ?? null;
  const buildings = (bRows ?? []) as Building[];
  const rooms = (rRows ?? []) as Room[];
  const open = ((iRows ?? []) as Parameters<typeof toItem>[0][]).map(toItem);
  const now = new Date();

  const known = new Set(rooms.map((r) => r.id));
  const perRoom = byRoom(open.filter((i) => i.room_id && known.has(i.room_id)));
  const elsewhere = open.filter((i) => !i.room_id || !known.has(i.room_id));
  const stateOf = (r: Room) => roomState(perRoom.get(r.id) ?? []);

  const urgent = open.filter((i) => i.urgency === "urgent");
  const quiet = open.filter((i) => isQuiet(i, now));
  const roomsWithOpen = rooms.filter((r) => (perRoom.get(r.id) ?? []).length > 0);

  const building = sp.b ? buildings.find((b) => b.code.toLowerCase() === sp.b!.toLowerCase()) ?? null : null;
  const sharedOnly = sp.b === "shared";
  const keep = (r: Room) => {
    const s = stateOf(r);
    if (show === "open" && s.tone === "clear") return false;
    if (show === "urgent" && s.tone !== "urgent") return false;
    return true;
  };
  const groups = [
    ...buildings.map((b) => ({ key: b.id, title: b.name, building: b as Building | null, rooms: rooms.filter((r) => r.building_id === b.id) })),
    { key: "shared", title: "Shared spaces", building: null, rooms: rooms.filter((r) => !r.building_id || !buildings.some((b) => b.id === r.building_id)) },
  ]
    .filter((g) => (sharedOnly ? g.key === "shared" : building ? g.key === building.id : true))
    .map((g) => ({ ...g, shown: g.rooms.filter(keep) }))
    .filter((g) => g.rooms.length > 0);

  const href = (p: { show?: Show; b?: string | null }) => {
    const q = new URLSearchParams();
    const s = p.show ?? show;
    const b = p.b === undefined ? sp.b : p.b;
    if (s !== "all") q.set("show", s);
    if (b) q.set("b", b);
    const qs = q.toString();
    return `/operations/buildings${qs ? `?${qs}` : ""}`;
  };

  return (
    <div className="ffsa-screen">
      <Masthead
        context="Operations"
        title="Buildings & spaces"
        actions={
          <>
            {isTeam && <MastheadAction href="/operations/buildings/report">Buildings report</MastheadAction>}
            {isTeam && <MastheadAction href="/operations/week">This week</MastheadAction>}
            <MastheadAction href={guideHref("buildings")}>Guide</MastheadAction>
          </>
        }
      />
      <AreaTabs current="buildings" />

      {urgent.length > 0 && (
        <NeedsYou action={<NeedsYouAction href={href({ show: "urgent", b: null })}>Show them</NeedsYouAction>}>
          {urgent.length === 1 ? "1 urgent request is open" : `${urgent.length} urgent requests are open`}
        </NeedsYou>
      )}

      <KpiStrip>
        <Kpi label="Open on base" value={String(open.length)} lead tick={urgent.length === 0} />
        <Kpi label="Urgent" value={String(urgent.length)} />
        <Kpi label="Rooms with something open" value={String(roomsWithOpen.length)} foot={`Of ${rooms.length}`} />
        <Kpi label="No update for a week" value={String(quiet.length)} />
      </KpiStrip>

      {/* Filters: links, so a view can be shared and the back button works. */}
      <div className="grid gap-2 border-b border-rule px-5 py-4 md:px-8">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show">
          {SHOWS.map(([k, words]) => (
            <FilterLink key={k} href={href({ show: k })} on={show === k}>{words}</FilterLink>
          ))}
        </div>
        {buildings.length > 0 && (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Building">
            <FilterLink href={href({ b: null })} on={!sp.b}>Every building</FilterLink>
            {buildings.map((b) => (
              <FilterLink key={b.id} href={href({ b: b.code })} on={building?.id === b.id}>{b.code}</FilterLink>
            ))}
            <FilterLink href={href({ b: "shared" })} on={sharedOnly}>Shared</FilterLink>
          </div>
        )}
      </div>

      {rooms.length === 0 ? (
        <p className="px-5 py-8 text-[14px] text-[color:var(--text-tertiary)] md:px-8">
          The base map has no rooms yet. They come in once from the Housing Mastersheet.
        </p>
      ) : (
        groups.map((g) => (
          <section key={g.key} aria-label={g.title}>
            <BuildingBar
              title={g.title}
              building={g.building}
              meta={`${g.rooms.filter((r) => stateOf(r).tone !== "clear").length} with something open · ${g.rooms.length} ${g.rooms.length === 1 ? "room" : "rooms"}`}
            />
            {g.shown.length === 0 ? (
              <p className="px-5 py-4 text-[14px] text-[color:var(--text-tertiary)] md:px-8">Nothing to show here.</p>
            ) : (
              <ul className="grid grid-cols-2 border-l border-rule sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
                {g.shown.map((r) => (
                  <RoomTile key={r.id} room={r} state={stateOf(r)} />
                ))}
              </ul>
            )}
          </section>
        ))
      )}

      {isTeam && !building && show === "all" && (
        <section aria-label="Somewhere else">
          <SectionBar title="Somewhere else" meta={`${elsewhere.length}`} />
          <div className="flex flex-col gap-2 border-b border-rule px-5 py-3 text-[13px] text-[color:var(--text-secondary)] md:flex-row md:items-center md:justify-between md:px-8">
            <p>Open requests with no room. Older ones can be matched from what people typed; pick the rest on the request&apos;s page.</p>
            {elsewhere.length > 0 && rooms.length > 0 && <LinkRoomsButton />}
          </div>
          <ItemRows items={elsewhere} now={now} />
        </section>
      )}

      <section aria-label="Who lives where">
        <SectionBar title="Who lives where" />
        <div className="grid gap-4 border-b border-rule px-5 py-4 md:px-8">
          <p className="text-[13px] text-[color:var(--text-secondary)]">
            Each room&apos;s page lists who lives there and can message them on Slack. While the Housing Mastersheet is still used, update the Hub from it here; where they disagree, the Mastersheet wins.
          </p>
          <MastersheetImport />
          {isAdmin && <HospitalityLeadPicker current={leadId} people={hub} />}
        </div>
      </section>
    </div>
  );
}

function FilterLink({ href, on, children }: { href: string; on: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={on ? "page" : undefined}
      className={cn(
        "inline-flex min-h-11 items-center border px-3 font-mono text-[10px] font-bold uppercase tracking-[0.12em]",
        on ? "border-ink bg-ink text-white" : "border-rule-strong text-ink hover:border-ink"
      )}
    >
      {children}
    </Link>
  );
}

function BuildingBar({ title, building, meta }: { title: string; building: Building | null; meta: string }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-ink px-5 py-2.5 text-white md:px-8">
      <span className="font-display text-[22px] font-black uppercase leading-none">{title}</span>
      {building?.colour && (
        <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.14em]">
          <i className="inline-block h-3 w-3 border border-white/50" style={{ background: building.colour_hex ?? undefined }} aria-hidden />
          {building.colour}
        </span>
      )}
      <span className="ml-auto font-mono text-[10px] uppercase tracking-[0.1em] text-white/75">{meta}</span>
    </div>
  );
}

function RoomTile({ room, state }: { room: Room; state: RoomState }) {
  const first = state.open[0];
  return (
    <li className="relative min-w-0 border-b border-r border-rule">
      <span className={cn("absolute inset-y-0 left-0 w-1", TONE_BAR[state.tone])} aria-hidden />
      <Link href={`/operations/buildings/rooms/${room.id}`} className="flex min-h-[112px] flex-col gap-1.5 py-3 pl-4 pr-3 hover:bg-bone">
        <span className="flex items-baseline justify-between gap-2">
          {/* Spaces have long names ("Container Kitchen"): smaller, and they wrap. */}
          <span className={cn("min-w-0 font-display font-black uppercase", room.code.length > 8 ? "break-words text-[17px] leading-tight" : "truncate text-[26px] leading-none")}>
            {room.code}
          </span>
          {state.open.length > 0 && (
            <span className={cn("numeral shrink-0 text-[24px] leading-none", state.tone === "urgent" ? "text-destructive" : state.tone === "asap" ? "text-amber" : "text-ink")}>
              {state.open.length}
            </span>
          )}
        </span>
        {room.who_for && <span className="truncate text-[12px] text-[color:var(--text-tertiary)]">{room.who_for}</span>}
        {first ? (
          <span className="mt-auto grid gap-0.5">
            <span className="line-clamp-2 text-[13px] font-semibold leading-snug text-ink">{first.title}</span>
            <span className="font-mono text-[9px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-tertiary)]">
              {[urgencyLabel(first.urgency), statusWord(first)].filter(Boolean).join(" · ")}
              {state.open.length > 1 && ` · +${state.open.length - 1}`}
            </span>
          </span>
        ) : (
          <span className="mt-auto font-mono text-[9px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-muted)]">Nothing open</span>
        )}
      </Link>
    </li>
  );
}

const statusWord = (i: OpsItem) => {
  const s = i.area === "maintenance" ? maintStatus(i.status) : null;
  return s ? MAINT_LABEL[s] : null;
};
