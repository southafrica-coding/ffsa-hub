import { NextResponse } from "next/server";
import { accountIsActive } from "@/lib/auth/grant-scope";
import { MISSIO_SLUG, requireOrgRole } from "@/lib/missio/access";
import { isOpenLinkEnabled } from "@/lib/missio/sunday-feedback/open-link/flags";
import { SUNDAY_FEEDBACK_REMIND_ROLES, canRemindTeam } from "@/lib/missio/sunday-feedback/roles";
import { remindTeam } from "@/lib/missio/sunday-feedback/server/remind";
import { liveRemindDeps } from "@/lib/missio/sunday-feedback/server/remind-live";

// POST /api/missio/sunday-feedback/remind   body { serviceDate: "YYYY-MM-DD", team: "<team key>" }
//
// Sends the team's lead(s) the open-link URL for that Sunday by email and a Hub
// notification. Never WhatsApp: the reminder template promises a personal,
// one-time link, which is untrue for the shared URL (reported in `skipped`).
// One reminder per team per Sunday every 6 hours; every send is an audit row
// (migration 477).
//
// Who: active Missio pastors and org admins (the same pair as the read route).
// Does nothing unless MISSIO_SUNDAY_FEEDBACK_OPEN_LINK_ENABLED is exactly "true" (checked after sign-in; see below).
// Errors are { error: <code> } only:
//   401 unauthenticated · 403 forbidden · 400 invalid_request · 404 not_enabled
//   404 no_lead · 409 already_submitted · 429 cooldown (+ nextAllowedAt)
//   503 channel_unavailable · 500 server_error
// 200 { team, remindedAt, nextAllowedAt, channels, skipped }

export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "private, no-store" };
const json = (body: unknown, status: number) => NextResponse.json(body, { status, headers: noStore });

export async function POST(request: Request) {
  // The flag is checked after sign-in on purpose: the contract needs a 404 { error: "not_enabled" }
  // so the Hub UI can hide the button, but only an active pastor or admin ever
  // sees it. Anyone else gets the usual 401 / 403 whether the flag is on or off, so the disabled
  // route can't be fingerprinted from outside. Off sends, writes and reads nothing.
  const access = await requireOrgRole(MISSIO_SLUG, SUNDAY_FEEDBACK_REMIND_ROLES);
  if ("response" in access) {
    const status = access.response.status;
    return json({ error: status === 401 ? "unauthenticated" : status === 403 ? "forbidden" : "server_error" }, [401, 403].includes(status) ? status : 500);
  }
  if (!(await accountIsActive(access.supabase, access.user.id))) return json({ error: "forbidden" }, 403);
  if (!isOpenLinkEnabled()) return json({ error: "not_enabled" }, 404);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_request" }, 400);
  }
  const input = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};

  // The per-team seam (today: pastors and admins, any team). Runs before anything is built or sent.
  if (!canRemindTeam(access.roles, typeof input.team === "string" ? input.team : "")) return json({ error: "forbidden" }, 403);

  try {
    const result = await remindTeam(liveRemindDeps(), {
      serviceDate: input.serviceDate,
      team: input.team,
      actorId: access.user.id,
    });
    if (result.status === 200) return json(result.body, 200);
    const { status, ...rest } = result;
    return json(rest, status);
  } catch (error) {
    console.error("[missio-sunday-feedback] remind route failed", error instanceof Error ? error.name : "unknown");
    return json({ error: "server_error" }, 500);
  }
}
