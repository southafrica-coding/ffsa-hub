import type { Metadata } from "next";
import { formatServiceDate } from "@/lib/missio/sunday-feedback/dates";
import { OG_SIZE, publicSiteUrl } from "@/lib/og/defaults";
import { missioPublicOgCard } from "@/lib/og/missio-card";
import { missioShareMetadata } from "@/lib/og/missio-share";

export const SUNDAY_FEEDBACK_OPEN_TITLE = "Sunday feedback · Missio";
export const SUNDAY_FEEDBACK_OPEN_DESCRIPTION =
  "How did your team go on Sunday? Two minutes, all optional.";
export const SUNDAY_FEEDBACK_OPEN_OG_TITLE = "Sunday feedback";
export const SUNDAY_FEEDBACK_OPEN_OG_ALT = "Sunday feedback · Missio";

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Accept a real calendar YYYY-MM-DD that falls on a Sunday only. Invalid,
 *  non-Sunday, empty or non-string values fall back to the generic card and title. */
export function parseSundayParam(
  raw: string | string[] | null | undefined
): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) return null;
  const match = ISO_DATE.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day ||
    utc.getUTCDay() !== 0
  ) {
    return null;
  }
  return `${match[1]}-${match[2]}-${match[3]}`;
}

export function sundayFeedbackOpenLabel(
  raw: string | string[] | null | undefined
): string | null {
  const iso = parseSundayParam(raw);
  return iso ? formatServiceDate(iso) : null;
}

export function sundayFeedbackOpenImageUrl(sunday: string): string {
  const url = new URL("/missio/sunday-feedback/open/og", `${publicSiteUrl()}/`);
  url.searchParams.set("sunday", sunday);
  return url.href;
}

export function sundayFeedbackOpenShareMetadata(
  sunday?: string | string[] | null
): Metadata {
  const iso = parseSundayParam(sunday);
  const label = iso ? formatServiceDate(iso) : null;
  const meta = missioShareMetadata({
    title: SUNDAY_FEEDBACK_OPEN_TITLE,
    description: SUNDAY_FEEDBACK_OPEN_DESCRIPTION,
    ogTitle: label ?? SUNDAY_FEEDBACK_OPEN_OG_TITLE,
  });
  const images = iso
    ? [
        {
          url: sundayFeedbackOpenImageUrl(iso),
          width: OG_SIZE.width,
          height: OG_SIZE.height,
          alt: `${label} · Missio`,
        },
      ]
    : undefined;
  return {
    ...meta,
    openGraph: {
      ...meta.openGraph,
      type: "website",
      siteName: "Missio",
      ...(images ? { images } : {}),
    },
    twitter: {
      ...meta.twitter,
      ...(images ? { images } : {}),
    },
  };
}

/** Light-theme Missio typographic card. A valid sunday becomes
 *  "Sunday" / "29 November" with the description as the meta line;
 *  otherwise the title is "Sunday feedback". */
export function sundayFeedbackOpenCard(
  sunday?: string | string[] | null
) {
  const iso = parseSundayParam(sunday);
  const label = iso ? formatServiceDate(iso) : null;
  const space = label ? label.indexOf(" ") : -1;
  const title =
    label && space > 0
      ? [label.slice(0, space), label.slice(space + 1)]
      : ["Sunday", "feedback"];
  return missioPublicOgCard({
    title,
    meta: SUNDAY_FEEDBACK_OPEN_DESCRIPTION,
  });
}
