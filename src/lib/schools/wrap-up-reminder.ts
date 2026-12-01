import {
  feButton,
  feEsc,
  feHeading,
  feParagraph,
  ffsaEmailDocument,
} from "@/lib/email/ffsa-chrome";
import {
  formatEndedOn,
  needsWrapUp,
  schoolEndDate,
} from "@/lib/schools/wrap-up";

export type ReminderKind = "due" | "follow_up";

export type DueSchool = {
  programId: string;
  programName: string;
  endDate: string;
  arrivedCount: number;
};

/** Calendar days after the first DM before a follow-up may go out. */
export const FOLLOW_UP_AFTER_DAYS = 3;

export function addCalendarDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.slice(0, 10).split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

/**
 * Which Slack DM, if any, a leader should get today.
 *
 * The first (`due`) notice goes out the day wrap-up becomes available
 * (the day after the school's end date). A single follow-up is eligible
 * FOLLOW_UP_AFTER_DAYS after that first notice was sent — never on the
 * same day, even if the first ping is late. Once either notice has been
 * recorded for this person, it is not sent again.
 */
export function noticeKind(input: {
  today: string;
  endDate: string | null;
  wrappedUpAt: string | null;
  arrivedCount: number;
  dueSentAt: string | null;
  followUpSentAt: string | null;
}): ReminderKind | null {
  if (
    !needsWrapUp({
      endDate: input.endDate,
      wrappedUpAt: input.wrappedUpAt,
      arrivedCount: input.arrivedCount,
      today: input.today,
    })
  ) {
    return null;
  }
  if (input.followUpSentAt) return null;
  if (!input.dueSentAt) return "due";
  const dueDay = input.dueSentAt.slice(0, 10);
  if (input.today >= addCalendarDays(dueDay, FOLLOW_UP_AFTER_DAYS)) {
    return "follow_up";
  }
  return null;
}

export function findDueSchools(input: {
  today: string;
  programs: Array<{
    id: string;
    name: string;
    wrapped_up_at: string | null;
    courses: Array<{ end_date: string | null; status?: string | null }>;
    arrivedCount: number;
  }>;
}): DueSchool[] {
  const due: DueSchool[] = [];
  for (const p of input.programs) {
    const endDate = schoolEndDate(p.courses);
    if (
      needsWrapUp({
        endDate,
        wrappedUpAt: p.wrapped_up_at,
        arrivedCount: p.arrivedCount,
        today: input.today,
      })
    ) {
      due.push({
        programId: p.id,
        programName: p.name,
        endDate: endDate!,
        arrivedCount: p.arrivedCount,
      });
    }
  }
  return due;
}

export function reminderSubject(programName: string, kind: ReminderKind = "due"): string {
  return kind === "follow_up" ? `Reminder: wrap up ${programName}` : `Wrap up ${programName}`;
}

function endedOn(endDate: string): string {
  return `${formatEndedOn(endDate)} ${endDate.slice(0, 4)}`;
}

function arrivedLine(n: number, mode: "first" | "follow"): string {
  if (mode === "follow") {
    return n === 1
      ? "1 student who arrived still needs an outcome recorded."
      : `${n} students who arrived still need an outcome recorded.`;
  }
  return n === 1
    ? "1 student who arrived still doesn’t have an outcome recorded, so they don’t show as graduated."
    : `${n} students who arrived still don’t have an outcome recorded, so none of them show as graduated.`;
}

export function reminderText(
  input: DueSchool & { wrapUpUrl: string; kind?: ReminderKind }
): string {
  const kind = input.kind ?? "due";
  const date = endedOn(input.endDate);
  if (kind === "follow_up") {
    return [
      `Reminder: ${input.programName} still hasn’t been wrapped up. ${arrivedLine(input.arrivedCount, "follow")}`,
      "",
      "Open the school, check the list — everyone is pre-selected as Graduated — and confirm. Change anyone who left early or didn’t graduate before you confirm.",
      "",
      input.wrapUpUrl,
    ].join("\n");
  }
  return [
    `${input.programName} ended on ${date}. ${arrivedLine(input.arrivedCount, "first")}`,
    "",
    "Open the school, check the list — everyone is pre-selected as Graduated — and confirm. Change anyone who left early or didn’t graduate before you confirm.",
    "",
    input.wrapUpUrl,
  ].join("\n");
}

export function reminderHtml(
  input: DueSchool & { wrapUpUrl: string; kind?: ReminderKind }
): string {
  const kind = input.kind ?? "due";
  const date = endedOn(input.endDate);
  const heading = kind === "follow_up" ? `Reminder: wrap up ${input.programName}` : `Wrap up ${input.programName}`;
  const lead =
    kind === "follow_up"
      ? `Reminder: ${feEsc(input.programName)} still hasn’t been wrapped up. ${feEsc(arrivedLine(input.arrivedCount, "follow"))}`
      : `${feEsc(input.programName)} ended on ${feEsc(date)}. ${feEsc(arrivedLine(input.arrivedCount, "first"))}`;
  const body =
    feHeading(heading) +
    feParagraph(lead) +
    feParagraph(
      "Open the school, check the list — everyone is pre-selected as Graduated — and confirm. Change anyone who left early or didn’t graduate before you confirm."
    ) +
    feButton(input.wrapUpUrl, "Wrap up this school");
  return ffsaEmailDocument({
    title: reminderSubject(input.programName, kind),
    bodyHtml: body,
    previewText:
      kind === "follow_up"
        ? `${input.programName} still needs outcomes recorded.`
        : `${input.programName} ended ${formatEndedOn(input.endDate)}. Record who graduated.`,
  });
}

export function reminderSlackText(
  input: DueSchool & { wrapUpUrl: string; kind?: ReminderKind }
): string {
  return reminderText(input);
}

/** Block Kit for the existing Slack postMessage path, with a wrap-up button. */
export function reminderSlackBlocks(
  input: DueSchool & { wrapUpUrl: string; kind?: ReminderKind }
): unknown[] {
  const kind = input.kind ?? "due";
  const date = endedOn(input.endDate);
  const lead =
    kind === "follow_up"
      ? `*Reminder:* ${input.programName} still hasn’t been wrapped up. ${arrivedLine(input.arrivedCount, "follow")}`
      : `*${input.programName}* ended on ${date}. ${arrivedLine(input.arrivedCount, "first")}`;
  return [
    { type: "section", text: { type: "mrkdwn", text: lead } },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: "Open the school, check the list — everyone is pre-selected as Graduated — and confirm. Change anyone who left early or didn’t graduate before you confirm.",
      },
    },
    {
      type: "actions",
      elements: [
        {
          type: "button",
          text: { type: "plain_text", text: "Wrap up this school", emoji: true },
          url: input.wrapUpUrl,
        },
      ],
    },
  ];
}

export function wrapUpUrl(programId: string, appUrl = process.env.NEXT_PUBLIC_APP_URL): string {
  const base = (appUrl || "https://www.ffsahub.com").replace(/\/+$/, "");
  return `${base}/schools/${programId}?wrapup=1`;
}
