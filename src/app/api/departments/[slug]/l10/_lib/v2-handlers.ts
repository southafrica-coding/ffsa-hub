// L10 v2 API handlers, one per route. Route files under
// app/api/departments/[slug]/l10 only unwrap params and call these.
//
//   GET    /l10/teams/:teamId/scorecard/history                  13-week rolling scorecard (?weeks=1..26, ?end=, ?all=1)
//   GET    /l10/teams/:teamId/rocks/milestones                   this quarter's team rocks with milestones + progress (?quarter=)
//   GET    /l10/teams/:teamId/rocks/:rockId/milestones           one rock's milestones + progress
//   POST   /l10/teams/:teamId/rocks/:rockId/milestones           create { title, due_on?, done?, sort_order? }
//   PATCH  /l10/teams/:teamId/rocks/:rockId/milestones/:id       edit { title?, due_on?, done?, sort_order? }
//   DELETE /l10/teams/:teamId/rocks/:rockId/milestones/:id       delete
//   GET    /l10/teams/:teamId/meetings/:meetingId/cascading-messages   messages recorded in a meeting
//   POST   /l10/teams/:teamId/meetings/:meetingId/cascading-messages   record { target_department_id, message } or { messages: [...] }
//   DELETE /l10/teams/:teamId/meetings/:meetingId/cascading-messages/:id
//   GET    /l10/cascading-messages                               messages sent to this department (?limit=, ?team_id=, ?base_wide=0)
//   GET    /l10/teams/:teamId/meetings/history                   concluded meetings with stats (?limit=, ?cursor= | ?offset=)
//
// Access is the existing L10 rule (openL10Team): team members and overseers
// read and write; anyone else gets 404. Same status codes as the L10 API,
// plus 503 l10_v2_schema_pending while the L10 v2 tables (migration 535) are missing.
// Auth is the department routes' session: cookie or Authorization: Bearer.

import "server-only";

import { NextResponse } from "next/server";
import { createAuditLog } from "@/services/audit";
import { readJson } from "@/lib/departments/http";
import { currentQuarter } from "@/lib/departments/quarter";
import { isUuid } from "@/lib/departments/validate";
import { isOpened, isTeamContext, openL10Department, openL10Team, type L10TeamContext } from "./open";
import { badRequest, coded, dbError, notAuthorized, notFound } from "@/lib/l10/http";
import {
  createMessages,
  decorateMessages,
  deleteMessage,
  existingDepartmentIds,
  listIncomingMessages,
  listMeetingMessages,
  loadTeamMeeting,
} from "@/lib/l10/cascading";
import { loadMeetingHistory } from "@/lib/l10/meeting-history";
import {
  createMilestone,
  deleteMilestone,
  listMilestones,
  listTeamRockMilestones,
  loadTeamRock,
  updateMilestone,
} from "@/lib/l10/milestones";
import type { TeamRock } from "@/lib/l10/milestones";
import type { MeetingRef } from "@/lib/l10/cascading";
import { loadScorecardHistory } from "@/lib/l10/scorecard-history";
import { milestoneProgress } from "@/lib/l10/v2-calc";
import { isMissingTable } from "@/lib/l10/v2-db";
import { L10_V2_SCHEMA_PENDING, L10_V2_TABLES } from "@/lib/l10/v2-types";
import {
  parseCascadingCreate,
  parseHistoryQuery,
  parseIncomingQuery,
  parseMilestoneCreate,
  parseMilestonePatch,
  parseScorecardQuery,
} from "@/lib/l10/v2-validate";

function fail(error: { code?: string; message?: string } | null | undefined) {
  if (isMissingTable(error)) {
    return coded(503, "This L10 feature is not available yet", L10_V2_SCHEMA_PENDING);
  }
  return dbError(error);
}

async function audit(ctx: L10TeamContext, action: string, resourceType: string, resourceId: string, changes?: Record<string, unknown>) {
  await createAuditLog(ctx.supabase, { action, resource_type: resourceType, resource_id: resourceId, changes: changes ?? null }).catch(
    (error: unknown) => console.error(error)
  );
}

// ── Scorecard history ──────────────────────────────────────

export async function getScorecardHistory(request: Request, slug: string, teamId: string) {
  const ctx = await openL10Team(slug, teamId);
  if (!isTeamContext(ctx)) return ctx.response;
  const parsed = parseScorecardQuery(new URL(request.url).searchParams);
  if (!parsed.ok) return badRequest(parsed.error);
  const loaded = await loadScorecardHistory(ctx.supabase, teamId, parsed.value);
  if (loaded.error) return dbError(loaded.error);
  const weeks = loaded.data.weeks;
  return NextResponse.json({
    team: { id: ctx.team.id, slug: ctx.team.slug, name: ctx.team.name },
    access: ctx.access,
    weeks_count: weeks.length,
    weeks,
    current_week: weeks[weeks.length - 1],
    measurables: loaded.data.measurables,
  });
}

// ── Rock milestones ────────────────────────────────────────

export async function listTeamRocksWithMilestones(request: Request, slug: string, teamId: string) {
  const ctx = await openL10Team(slug, teamId);
  if (!isTeamContext(ctx)) return ctx.response;
  const q = new URL(request.url).searchParams.get("quarter");
  if (q && q !== "all" && !/^\d{4}-Q[1-4]$/.test(q)) return badRequest("quarter must look like 2026-Q4, or all");
  const quarter = q === "all" ? null : q || currentQuarter();
  const rows = await listTeamRockMilestones(ctx.supabase, teamId, quarter);
  if (rows.error) return fail(rows.error);
  return NextResponse.json({ quarter, rocks: rows.data, access: ctx.access });
}

async function openRock(
  slug: string,
  teamId: string,
  rockId: string
): Promise<{ response: NextResponse } | { ctx: L10TeamContext; rock: TeamRock }> {
  if (!isUuid(rockId)) return { response: notFound("Rock not found") };
  const ctx = await openL10Team(slug, teamId);
  if (!isTeamContext(ctx)) return { response: ctx.response };
  const rock = await loadTeamRock(ctx.supabase, teamId, rockId);
  if (rock.error) return { response: dbError(rock.error) };
  if (!rock.data) return { response: notFound("Rock not found") };
  return { ctx, rock: rock.data };
}

export async function listRockMilestones(slug: string, teamId: string, rockId: string) {
  const opened = await openRock(slug, teamId, rockId);
  if ("response" in opened) return opened.response;
  const ms = await listMilestones(opened.ctx.supabase, rockId);
  if (ms.error) return fail(ms.error);
  return NextResponse.json({ rock: opened.rock, milestones: ms.data, progress: milestoneProgress(ms.data), access: opened.ctx.access });
}

export async function createRockMilestone(request: Request, slug: string, teamId: string, rockId: string) {
  const opened = await openRock(slug, teamId, rockId);
  if ("response" in opened) return opened.response;
  const { ctx } = opened;
  if (!ctx.access.canEdit) return notAuthorized();
  const body = await readJson(request);
  if (!body.ok) return badRequest("Invalid JSON body");
  const parsed = parseMilestoneCreate(body.value);
  if (!parsed.ok) return badRequest(parsed.error);
  const created = await createMilestone(ctx.supabase, rockId, parsed.value, ctx.userId);
  if (created.error) return fail(created.error);
  await audit(ctx, "l10_rock_milestone.create", "l10_rock_milestone", created.data.id, { after: parsed.value });
  const ms = await listMilestones(ctx.supabase, rockId);
  if (ms.error) return fail(ms.error);
  return NextResponse.json({ success: true, milestone: created.data, progress: milestoneProgress(ms.data) });
}

export async function updateRockMilestone(request: Request, slug: string, teamId: string, rockId: string, milestoneId: string) {
  if (!isUuid(milestoneId)) return notFound("Milestone not found");
  const opened = await openRock(slug, teamId, rockId);
  if ("response" in opened) return opened.response;
  const { ctx } = opened;
  if (!ctx.access.canEdit) return notAuthorized();
  const body = await readJson(request);
  if (!body.ok) return badRequest("Invalid JSON body");
  const parsed = parseMilestonePatch(body.value);
  if (!parsed.ok) return badRequest(parsed.error);
  const updated = await updateMilestone(ctx.supabase, rockId, milestoneId, parsed.value);
  if (updated.error) return fail(updated.error);
  if (!updated.data) return notFound("Milestone not found");
  await audit(ctx, "l10_rock_milestone.update", "l10_rock_milestone", milestoneId, { after: parsed.value });
  const ms = await listMilestones(ctx.supabase, rockId);
  if (ms.error) return fail(ms.error);
  return NextResponse.json({ success: true, milestone: updated.data, progress: milestoneProgress(ms.data) });
}

export async function deleteRockMilestone(slug: string, teamId: string, rockId: string, milestoneId: string) {
  if (!isUuid(milestoneId)) return notFound("Milestone not found");
  const opened = await openRock(slug, teamId, rockId);
  if ("response" in opened) return opened.response;
  const { ctx } = opened;
  if (!ctx.access.canEdit) return notAuthorized();
  const deleted = await deleteMilestone(ctx.supabase, rockId, milestoneId);
  if (deleted.error) return fail(deleted.error);
  if (!deleted.data) return notFound("Milestone not found");
  await audit(ctx, "l10_rock_milestone.delete", "l10_rock_milestone", milestoneId);
  const ms = await listMilestones(ctx.supabase, rockId);
  if (ms.error) return fail(ms.error);
  return NextResponse.json({ success: true, progress: milestoneProgress(ms.data) });
}

// ── Cascading messages ─────────────────────────────────────

async function openMeeting(
  slug: string,
  teamId: string,
  meetingId: string
): Promise<{ response: NextResponse } | { ctx: L10TeamContext; meeting: MeetingRef }> {
  if (!isUuid(meetingId)) return { response: notFound("Meeting not found") };
  const ctx = await openL10Team(slug, teamId);
  if (!isTeamContext(ctx)) return { response: ctx.response };
  const meeting = await loadTeamMeeting(ctx.supabase, teamId, meetingId);
  if (meeting.error) return { response: dbError(meeting.error) };
  if (!meeting.data) return { response: notFound("Meeting not found") };
  return { ctx, meeting: meeting.data };
}

export async function listMeetingCascadingMessages(slug: string, teamId: string, meetingId: string) {
  const opened = await openMeeting(slug, teamId, meetingId);
  if ("response" in opened) return opened.response;
  const rows = await listMeetingMessages(opened.ctx.supabase, meetingId, teamId);
  if (rows.error) return fail(rows.error);
  return NextResponse.json({
    meeting: opened.meeting,
    cascading_messages: rows.data,
    access: opened.ctx.access,
  });
}

/** Record messages during a running meeting or after it ended (Conclude can be retried). */
export async function createMeetingCascadingMessages(request: Request, slug: string, teamId: string, meetingId: string) {
  const opened = await openMeeting(slug, teamId, meetingId);
  if ("response" in opened) return opened.response;
  const { ctx } = opened;
  if (!ctx.access.canEdit) return notAuthorized();
  const body = await readJson(request);
  if (!body.ok) return badRequest("Invalid JSON body");
  const parsed = parseCascadingCreate(body.value);
  if (!parsed.ok) return badRequest(parsed.error);
  const targets = parsed.value.map((m) => m.target_department_id).filter((d): d is string => d !== null);
  if (targets.length) {
    const found = await existingDepartmentIds(ctx.supabase, targets);
    if (found.error) return dbError(found.error);
    if (targets.some((d) => !found.data.has(d))) return badRequest("target_department_id is not a department");
  }
  const created = await createMessages(ctx.supabase, meetingId, teamId, ctx.userId, parsed.value);
  if (created.error) return fail(created.error);
  for (const row of created.data) {
    await audit(ctx, "l10_cascading_message.create", "l10_cascading_message", row.id, {
      meeting_id: meetingId,
      target_department_id: row.target_department_id,
    });
  }
  const view = await decorateMessages(ctx.supabase, created.data);
  if (view.error) return fail(view.error);
  return NextResponse.json({ success: true, cascading_messages: view.data });
}

/**
 * 535 lets the author delete their own message, or a team manager / overseer
 * delete any. RLS filters a refused delete to zero rows, so check first and
 * answer 403 rather than 404.
 */
export async function deleteMeetingCascadingMessage(slug: string, teamId: string, meetingId: string, messageId: string) {
  if (!isUuid(messageId)) return notFound("Cascading message not found");
  const opened = await openMeeting(slug, teamId, meetingId);
  if ("response" in opened) return opened.response;
  const { ctx } = opened;
  if (!ctx.access.canEdit) return notAuthorized();
  const found = await ctx.supabase
    .from(L10_V2_TABLES.cascading_messages)
    .select("id, created_by")
    .eq("id", messageId)
    .eq("meeting_id", meetingId)
    .eq("from_team_id", teamId)
    .maybeSingle();
  if (found.error) return fail(found.error);
  if (!found.data) return notFound("Cascading message not found");
  if (!ctx.access.canManage && found.data.created_by !== ctx.userId) return notAuthorized();
  const deleted = await deleteMessage(ctx.supabase, meetingId, teamId, messageId);
  if (deleted.error) return fail(deleted.error);
  if (!deleted.data) return notFound("Cascading message not found");
  await audit(ctx, "l10_cascading_message.delete", "l10_cascading_message", messageId);
  return NextResponse.json({ success: true });
}

/** Messages other teams sent to this department (and base-wide ones), newest first. */
export async function listDepartmentCascadingMessages(request: Request, slug: string) {
  const opened = await openL10Department(slug);
  if (!isOpened(opened)) return opened.response;
  const parsed = parseIncomingQuery(new URL(request.url).searchParams);
  if (!parsed.ok) return badRequest(parsed.error);
  const rows = await listIncomingMessages(opened.supabase, opened.department.id, parsed.value);
  if (rows.error) return fail(rows.error);
  return NextResponse.json({
    department: { id: opened.department.id, slug: opened.department.slug },
    cascading_messages: rows.data,
  });
}

// ── Meeting history ────────────────────────────────────────

export async function getMeetingHistory(request: Request, slug: string, teamId: string) {
  const ctx = await openL10Team(slug, teamId);
  if (!isTeamContext(ctx)) return ctx.response;
  const parsed = parseHistoryQuery(new URL(request.url).searchParams);
  if (!parsed.ok) return badRequest(parsed.error);
  const page = await loadMeetingHistory(ctx.supabase, teamId, parsed.value);
  if (!page.ok) return "badCursor" in page ? badRequest("cursor is not valid") : dbError(page.error);
  return NextResponse.json({
    team: { id: ctx.team.id, slug: ctx.team.slug, name: ctx.team.name },
    access: ctx.access,
    ...page.value,
  });
}
