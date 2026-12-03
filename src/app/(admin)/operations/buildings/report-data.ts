import "server-only";
import { toItem } from "@/lib/operations/change";
import { sastDate } from "@/lib/operations/dates";
import { isMonth } from "@/lib/operations/maintenance";
import { buildingsReport, isDate, monthRange, rangeBounds, type Building, type Range, type Room } from "@/lib/operations/rooms";
import { listBaseItemsForReport, listBuildings, listRooms } from "@/services/operations";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export type ReportParams = { month?: string; from?: string; to?: string; b?: string };

/** The range asked for: a month (default this month) or from–to, never past today. */
export function reportRange(p: ReportParams): { range: Range; month: string | null } {
  const today = sastDate();
  if (isDate(p.from) && isDate(p.to) && p.from <= p.to) {
    return { range: { from: p.from, to: p.to > today ? today : p.to }, month: null };
  }
  const thisMonth = today.slice(0, 7);
  const month = isMonth(p.month) && p.month <= thisMonth ? p.month : thisMonth;
  return { range: monthRange(month), month };
}

export async function loadBuildingsReport(supabase: Client, p: ReportParams) {
  const { range, month } = reportRange(p);
  const { start, end } = rangeBounds(range);
  const [{ data: bRows }, { data: rRows }, { data: iRows }] = await Promise.all([
    listBuildings(supabase),
    listRooms(supabase),
    listBaseItemsForReport(supabase, start, end),
  ]);
  const buildings = (bRows ?? []) as Building[];
  const rooms = (rRows ?? []) as Room[];
  const items = ((iRows ?? []) as Parameters<typeof toItem>[0][]).map(toItem);
  const building = p.b ? buildings.find((b) => b.id === p.b || b.code.toLowerCase() === p.b!.toLowerCase()) ?? null : null;
  const report = buildingsReport(items, rooms, buildings, range, { buildingId: building?.id ?? null });
  return { report, month, buildings, rooms, building };
}

/** The same report's query string, for links between the screen and print versions. */
export function reportQuery(month: string | null, range: Range, buildingCode: string | null): string {
  const q = new URLSearchParams();
  if (month) q.set("month", month);
  else {
    q.set("from", range.from);
    q.set("to", range.to);
  }
  if (buildingCode) q.set("b", buildingCode);
  return q.toString();
}
