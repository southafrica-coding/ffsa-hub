/**
 * The shareable Sunday feedback link (#835's /missio/sunday-feedback/open page).
 * Client-safe date rules that mirror Backend's checkOpenSunday: the link is for
 * the most recent Sunday on or before today in SAST, it opens at that Sunday
 * 00:00 SAST and it closes the following Saturday 23:59:59 SAST.
 */
import { formatServiceDate, lastSundayOnOrBefore } from "@/lib/missio/sunday-feedback/dates";

export const OPEN_LINK_PATH = "/missio/sunday-feedback/open";

/** SAST is UTC+2 all year (no daylight saving). */
const SAST_OFFSET_HOURS = 2;

/** The Sunday the open link is for right now (YYYY-MM-DD). On a Sunday, today. */
export function currentOpenSunday(now: Date = new Date()): string {
  return lastSundayOnOrBefore(now);
}

/** Saturday 23:59:59 SAST after the Sunday, the moment the link stops taking notes. */
export function openLinkClosesAt(sunday: string): Date {
  const [y, m, d] = sunday.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + 6, 23 - SAST_OFFSET_HOURS, 59, 59));
}

export function openLinkUrl(siteUrl: string, sunday: string): string {
  return `${siteUrl.replace(/\/+$/, "")}${OPEN_LINK_PATH}?sunday=${sunday}`;
}

export function openLinkMessage(sunday: string): string {
  return `How did ${formatServiceDate(sunday)} go for your team? Leave a quick note here:`;
}

export function whatsappShareUrl(message: string, link: string): string {
  return `https://wa.me/?text=${encodeURIComponent(`${message} ${link}`)}`;
}

/** "Saturday 5 December at 23:59 SAST". */
export function formatClosesAt(closesAt: Date): string {
  const day = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Johannesburg",
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(closesAt);
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Johannesburg",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(closesAt);
  return `${day.replace(",", "")} at ${time} SAST`;
}

export type OpenLinkView = {
  sunday: string;
  sundayLabel: string;
  url: string;
  message: string;
  whatsappUrl: string;
  closesAt: string;
  closesLabel: string;
};

export function openLinkView(siteUrl: string, now: Date = new Date()): OpenLinkView {
  const sunday = currentOpenSunday(now);
  const url = openLinkUrl(siteUrl, sunday);
  const message = openLinkMessage(sunday);
  const closes = openLinkClosesAt(sunday);
  return {
    sunday,
    sundayLabel: formatServiceDate(sunday),
    url,
    message,
    whatsappUrl: whatsappShareUrl(message, url),
    closesAt: closes.toISOString(),
    closesLabel: formatClosesAt(closes),
  };
}
