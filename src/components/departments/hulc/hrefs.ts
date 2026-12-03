/** Links between the HULC Follow-up pages. */
import { HULC_FOLLOW_UP_HREF } from "@/lib/hulc/contract";

export function nightHref(nightId: string): string {
  return `${HULC_FOLLOW_UP_HREF}/nights/${encodeURIComponent(nightId)}`;
}

export function personHref(personId: string): string {
  return `${HULC_FOLLOW_UP_HREF}/people/${encodeURIComponent(personId)}`;
}

export function teamHref(campusId?: string | null): string {
  return `${HULC_FOLLOW_UP_HREF}/team${campusId ? `?campusId=${encodeURIComponent(campusId)}` : ""}`;
}
