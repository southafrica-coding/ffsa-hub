import "server-only";

// Slack alert when a department request or a Space/Event booking asks for
// Tech/Production help.
//
// Channel: DEPARTMENT_TECH_NEEDS_SLACK_CHANNEL_ID when set, otherwise the
// Slack channel saved on the active "production" L10 team (Prayer &
// Worship's Production team). With neither, or without SLACK_BOT_TOKEN,
// the alert is skipped. Every failure is caught and logged: the alert
// never changes the result of the write that triggered it.

import { postMessage } from "@/lib/slack/client";
import { botToken } from "@/lib/slack/bots";
import type { TechNeeds } from "./requests-contract";
import { readTechNeeds } from "./requests-validate";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export const TECH_NEEDS_CHANNEL_ENV = "DEPARTMENT_TECH_NEEDS_SLACK_CHANNEL_ID";
export const PRODUCTION_TEAM_SLUG = "production";

export type TechNeedsAlertResult =
  | { outcome: "sent"; channel: string }
  | { outcome: "skipped"; reason: "no_tech_needs" | "no_channel" | "no_token" }
  | { outcome: "failed"; error: string };

export interface TechNeedsAlertInput {
  source: "department_request" | "space_booking";
  id: string;
  title: string;
  departmentName?: string | null;
  requesterName?: string | null;
  /** Space/Event booking: venue and date, already formatted. */
  when?: string | null;
  where?: string | null;
  sourceRef?: string | null;
  techNeeds: TechNeeds | null;
  /** Path on the Hub, e.g. /departments/operations. */
  path?: string | null;
}

type Post = (args: { channel: string; text: string; unfurl_links?: boolean }) => Promise<unknown>;

export interface TechNeedsAlertDeps {
  admin?: Client;
  env?: NodeJS.ProcessEnv;
  post?: Post;
  log?: (message: string, detail?: unknown) => void;
}

/** Slack mrkdwn treats &, < and > as control characters. */
export function escapeSlack(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function appUrl(env: NodeJS.ProcessEnv): string | null {
  const raw = env.NEXT_PUBLIC_APP_URL || env.NEXT_PUBLIC_SITE_URL || "";
  return raw ? raw.replace(/\/+$/, "") : null;
}

export function buildTechNeedsMessage(input: TechNeedsAlertInput, env: NodeJS.ProcessEnv = process.env): string {
  const needs = input.techNeeds;
  const what = input.source === "space_booking" ? "A space booking" : "A department request";
  const lines = [`*${what} needs Tech/Production help*`, `*${escapeSlack(input.title)}*`];
  if (input.departmentName) lines.push(`Department: ${escapeSlack(input.departmentName)}`);
  if (input.requesterName) lines.push(`Requested by: ${escapeSlack(input.requesterName)}`);
  if (input.where) lines.push(`Where: ${escapeSlack(input.where)}`);
  if (input.when) lines.push(`When: ${escapeSlack(input.when)}`);
  if (needs && needs.items.length > 0) lines.push(`Needs: ${needs.items.map(escapeSlack).join(", ")}`);
  if (needs?.notes) lines.push(`Notes: ${escapeSlack(needs.notes)}`);
  if (input.sourceRef) lines.push(`Reference: ${escapeSlack(input.sourceRef)}`);
  const base = appUrl(env);
  if (base && input.path && /^https?:\/\//.test(base)) lines.push(`<${base}${input.path}|Open in the Hub>`);
  return lines.join("\n");
}

export async function resolveTechNeedsChannel(admin: Client | undefined, env: NodeJS.ProcessEnv): Promise<string | null> {
  const fromEnv = (env[TECH_NEEDS_CHANNEL_ENV] ?? "").trim();
  if (fromEnv) return fromEnv;
  if (!admin) return null;
  try {
    const { data, error } = await admin
      .from("l10_teams")
      .select("slack_channel_id, is_active")
      .eq("slug", PRODUCTION_TEAM_SLUG)
      .eq("is_active", true)
      .limit(5);
    if (error || !Array.isArray(data)) return null;
    const found = (data as { slack_channel_id: string | null }[]).find(
      (row) => typeof row.slack_channel_id === "string" && row.slack_channel_id.trim() !== ""
    );
    return found?.slack_channel_id?.trim() ?? null;
  } catch {
    return null;
  }
}

/** Never throws. */
export async function sendTechNeedsAlert(
  input: TechNeedsAlertInput,
  deps: TechNeedsAlertDeps = {}
): Promise<TechNeedsAlertResult> {
  const env = deps.env ?? process.env;
  const log = deps.log ?? console.error;
  try {
    if (!input.techNeeds) return { outcome: "skipped", reason: "no_tech_needs" };
    if (!deps.post && !botToken("hub")) return { outcome: "skipped", reason: "no_token" };
    const channel = await resolveTechNeedsChannel(deps.admin, env);
    if (!channel) return { outcome: "skipped", reason: "no_channel" };
    const post: Post = deps.post ?? ((args) => postMessage(args));
    const result = await post({ channel, text: buildTechNeedsMessage(input, env), unfurl_links: false });
    if (result && typeof result === "object" && (result as { ok?: boolean }).ok === false) {
      const error = String((result as { error?: unknown }).error ?? "slack_error");
      log("[departments] tech needs Slack alert failed", error);
      return { outcome: "failed", error };
    }
    return { outcome: "sent", channel };
  } catch (error) {
    log("[departments] tech needs Slack alert failed", error);
    return { outcome: "failed", error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Hook for a Space/Event booking write. Call it after the booking is saved,
 * with the booking's tech needs. It never throws and never rejects, so a
 * Slack problem cannot fail the booking.
 */
export async function notifyBookingTechNeeds(
  booking: {
    id: string;
    title: string;
    techNeeds: unknown;
    requesterName?: string | null;
    venueName?: string | null;
    when?: string | null;
  },
  deps: TechNeedsAlertDeps = {}
): Promise<TechNeedsAlertResult> {
  try {
    return await sendTechNeedsAlert(
      {
        source: "space_booking",
        id: booking.id,
        title: booking.title,
        requesterName: booking.requesterName ?? null,
        where: booking.venueName ?? null,
        when: booking.when ?? null,
        techNeeds: readTechNeeds(booking.techNeeds),
        path: "/bookings",
      },
      deps
    );
  } catch (error) {
    (deps.log ?? console.error)("[departments] tech needs Slack alert failed", error);
    return { outcome: "failed", error: error instanceof Error ? error.message : String(error) };
  }
}
