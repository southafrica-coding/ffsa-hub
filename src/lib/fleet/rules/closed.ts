// When FFSA is closed (Gideon, 1 Dec 2026): South African public holidays and the holiday
// break (lib/vehicles/closures.ts). Only data loaded from the Hub carries `F.closed`; without
// it (the reference app, the parity test) every weekday is open, exactly as before.

import { closedReason, closureOn, isOpenDay, nextOpenDay } from "@/lib/vehicles/closures";
import { isoWeekday } from "./format";
import type { FleetData, ISODate } from "./types";

/** A working day: Mon–Fri, and (with F.closed) not a public holiday or in the break. */
export const isOpen = (F: FleetData, d: ISODate): boolean => (F.closed ? isOpenDay(d, F.closed.closures) : isoWeekday(d) <= 5);

/** "Public holiday" or the break's name, on a closed weekday; null otherwise. */
export const closedOn = (F: FleetData, d: ISODate): string | null => (F.closed ? closedReason(d, F.closed.closures) : null);

/** The break this day is in, if any. */
export const breakOn = (F: FleetData, d: ISODate) => (F.closed ? closureOn(d, F.closed.closures) : null);

/** The first working day on or after d. */
export const nextOpen = (F: FleetData, d: ISODate): ISODate => (F.closed ? nextOpenDay(d, F.closed.closures) : d);
