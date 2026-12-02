import { formatSastTime } from "@/lib/missio/volunteers/team-feedback/time";
import type { RemindChannel, RemindErrorCode } from "./remind-client";
import type { WeekErrorCode } from "./week-client";
import { remindDisabled, type RemindState } from "./remind-state";

/** All Team feedback copy. Server text is never shown; every code maps here. */

export const TAB_LEDE = "Notes from this Sunday’s team leads, and earlier weeks.";
export const SIGNUPS_LEDE = "People who want to serve, and the teams you’re asking this season.";

export const WEEK_LOADING = "Loading this week’s feedback…";
export const WEEK_EMPTY_TITLE = "No teams for this Sunday yet";
export const WEEK_EMPTY_BODY = "When team leads are asked for this week’s note, their teams show up here.";
export const HISTORY_EMPTY_TITLE = "No past feedback yet";
export const HISTORY_EMPTY_BODY = "Earlier Sundays will be listed here, grouped by date and team.";
export const HISTORY_ERROR = "Past feedback didn’t load. Try again in a few minutes.";
export const HISTORY_NONE_FOR_TEAM = "No past feedback from this team yet.";
export const PENDING_NOTE = "No note yet for this Sunday.";
export const RETRY = "Try again";

export function weekErrorMessage(code: WeekErrorCode): string {
  switch (code) {
    case "unauthenticated":
      return "Sign in again to see team feedback.";
    case "forbidden":
      return "You don’t have access to team feedback.";
    case "not_enabled":
      return "Team feedback isn’t on yet.";
    case "not_deployed":
      return "This week’s team feedback isn’t available yet.";
    default:
      return "Team feedback didn’t load. Try again in a few minutes.";
  }
}

export function remindErrorMessage(code: RemindErrorCode, nextAllowedAt: string | null = null): string {
  switch (code) {
    case "unauthenticated":
      return "Sign in again to send reminders.";
    case "forbidden":
      return "You can’t send reminders for this team.";
    case "invalid_request":
      return "That reminder didn’t go. Refresh the page and try again.";
    case "not_enabled":
      return "Reminders aren’t on yet.";
    case "not_deployed":
      return "Reminders aren’t available yet.";
    case "no_lead":
      return "No team lead found for this team.";
    case "already_submitted":
      return "This team has already answered.";
    case "cooldown": {
      const at = formatSastTime(nextAllowedAt);
      return at ? `You can remind again at ${at}.` : "You can remind again later.";
    }
    case "channel_unavailable":
      return "Couldn’t reach this team’s lead.";
    default:
      return "The reminder didn’t send. Try again in a few minutes.";
  }
}

const CHANNEL_LABEL: Record<RemindChannel, string> = {
  email: "email",
  notification: "notification",
  whatsapp: "WhatsApp",
};

export function channelsLine(channels: RemindChannel[]): string | null {
  if (channels.length === 0) return null;
  return `Sent by ${channels.map((channel) => CHANNEL_LABEL[channel]).join(" · ")}`;
}

/** The quiet line under the button. Null when there is nothing to say. */
export function remindHint(state: RemindState, now: Date): string | null {
  switch (state.kind) {
    case "idle": {
      const at = formatSastTime(state.lastRemindedAt);
      return at ? `Last reminded at ${at}.` : null;
    }
    case "reminded": {
      const parts: string[] = [];
      const channels = channelsLine(state.channels);
      if (channels) parts.push(`${channels}.`);
      if (remindDisabled(state, now)) {
        const next = formatSastTime(state.nextAllowedAt);
        if (next) parts.push(`You can remind again at ${next}.`);
      }
      return parts.length ? parts.join(" ") : null;
    }
    case "cooldown":
      return remindErrorMessage("cooldown", state.nextAllowedAt);
    case "unavailable":
      return remindErrorMessage(state.code);
    case "error":
      return remindErrorMessage(state.code);
    default:
      return null;
  }
}
