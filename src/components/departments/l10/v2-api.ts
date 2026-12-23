// Browser client for the L10 v2 route handlers (PR #901, hub-backend/l10-v2-api).
// Server error strings are never surfaced directly; failures map to FailureKind
// and known machine-readable codes (including 503 l10_v2_schema_pending).

import type { ApiFailure, ApiResult, FailureKind } from "./api";
import {
  L10_V2_SCHEMA_PENDING,
  type CascadingMessageCreateInput,
  type CascadingMessageCreateResponse,
  type DepartmentCascadingMessagesResponse,
  type MeetingCascadingMessagesResponse,
  type MeetingHistoryResponse,
  type MilestoneDeleteResponse,
  type MilestoneMutationResponse,
  type MilestonePatchInput,
  type NewMilestoneInput,
  type ScorecardHistoryResponse,
  type SingleRockMilestonesResponse,
  type TeamRockMilestonesResponse,
} from "./v2-types";

export const V2_CODE_COPY: Record<string, string> = {
  [L10_V2_SCHEMA_PENDING]: "This feature isn't turned on yet in this environment. Everything else on your L10 works as usual.",
};

export function isSchemaPending(result: { ok: false; code: string | null }): boolean {
  return result.code === L10_V2_SCHEMA_PENDING;
}

export function l10V2Paths(slug: string) {
  const base = `/api/departments/${encodeURIComponent(slug)}/l10`;
  const team = (teamId: string) => `${base}/teams/${encodeURIComponent(teamId)}`;
  const measurableValue = (teamId: string, id: string) =>
    `${team(teamId)}/measurable_values/${encodeURIComponent(id)}`;
  return {
    scorecardHistory: (teamId: string, opts?: { weeks?: number; end?: string; all?: boolean }) => {
      const qs = new URLSearchParams();
      if (opts?.weeks != null) qs.set("weeks", String(opts.weeks));
      if (opts?.end) qs.set("end", opts.end);
      if (opts?.all) qs.set("all", "1");
      const tail = qs.toString();
      return `${team(teamId)}/scorecard/history${tail ? `?${tail}` : ""}`;
    },
    teamRockMilestones: (teamId: string, quarter?: string) => {
      const qs = quarter ? `?quarter=${encodeURIComponent(quarter)}` : "";
      return `${team(teamId)}/rocks/milestones${qs}`;
    },
    rockMilestones: (teamId: string, rockId: string) =>
      `${team(teamId)}/rocks/${encodeURIComponent(rockId)}/milestones`,
    rockMilestone: (teamId: string, rockId: string, milestoneId: string) =>
      `${team(teamId)}/rocks/${encodeURIComponent(rockId)}/milestones/${encodeURIComponent(milestoneId)}`,
    meetingCascadingMessages: (teamId: string, meetingId: string) =>
      `${team(teamId)}/meetings/${encodeURIComponent(meetingId)}/cascading-messages`,
    meetingCascadingMessage: (teamId: string, meetingId: string, messageId: string) =>
      `${team(teamId)}/meetings/${encodeURIComponent(meetingId)}/cascading-messages/${encodeURIComponent(messageId)}`,
    departmentCascadingMessages: (opts?: { limit?: number; teamId?: string; baseWide?: boolean }) => {
      const qs = new URLSearchParams();
      if (opts?.limit != null) qs.set("limit", String(opts.limit));
      if (opts?.teamId) qs.set("team_id", opts.teamId);
      if (opts?.baseWide === false) qs.set("base_wide", "0");
      const tail = qs.toString();
      return `${base}/cascading-messages${tail ? `?${tail}` : ""}`;
    },
    measurableValue,
    meetingHistory: (teamId: string, opts?: { limit?: number; cursor?: string; offset?: number }) => {
      const qs = new URLSearchParams();
      if (opts?.limit != null) qs.set("limit", String(opts.limit));
      if (opts?.cursor) qs.set("cursor", opts.cursor);
      else if (opts?.offset != null) qs.set("offset", String(opts.offset));
      const tail = qs.toString();
      return `${team(teamId)}/meetings/history${tail ? `?${tail}` : ""}`;
    },
  };
}

function kindForStatus(status: number): FailureKind {
  if (status === 401) return "unauthenticated";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 409) return "conflict";
  if (status === 400 || status === 422) return "invalid";
  return "error";
}

function readCode(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const code = (body as { code?: unknown }).code;
  return typeof code === "string" && code.length > 0 ? code : null;
}

async function readFailure(res: Response): Promise<ApiFailure> {
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    // Non-JSON error body
  }
  return {
    ok: false,
    kind: kindForStatus(res.status),
    fieldErrors: {},
    code: readCode(body),
    meetingId: null,
  };
}

export function createL10V2Api(slug: string, fetcher: typeof fetch = fetch) {
  const paths = l10V2Paths(slug);

  async function request<T>(url: string, init?: RequestInit): Promise<ApiResult<T>> {
    try {
      const res = await fetcher(url, {
        credentials: "same-origin",
        ...init,
        headers: {
          ...(init?.body ? { "Content-Type": "application/json" } : {}),
          ...(init?.headers ?? {}),
        },
      });
      if (!res.ok) return readFailure(res);
      const data = (await res.json()) as T;
      return { ok: true, data };
    } catch {
      return { ok: false, kind: "error", fieldErrors: {}, code: null, meetingId: null };
    }
  }

  return {
    paths,

    getScorecardHistory(teamId: string, opts?: { weeks?: number; end?: string; all?: boolean }) {
      return request<ScorecardHistoryResponse>(paths.scorecardHistory(teamId, opts));
    },

    getTeamRocksWithMilestones(teamId: string, quarter?: string) {
      return request<TeamRockMilestonesResponse>(paths.teamRockMilestones(teamId, quarter));
    },

    getRockMilestones(teamId: string, rockId: string) {
      return request<SingleRockMilestonesResponse>(paths.rockMilestones(teamId, rockId));
    },

    createRockMilestone(teamId: string, rockId: string, input: NewMilestoneInput) {
      const payload: NewMilestoneInput = {
        title: input.title.trim(),
        ...(input.due_on !== undefined ? { due_on: input.due_on } : {}),
        ...(input.done !== undefined ? { done: input.done } : {}),
        ...(input.sort_order !== undefined ? { sort_order: input.sort_order } : {}),
      };
      return request<MilestoneMutationResponse>(paths.rockMilestones(teamId, rockId), {
        method: "POST",
        body: JSON.stringify(payload),
      });
    },

    updateRockMilestone(teamId: string, rockId: string, milestoneId: string, patch: MilestonePatchInput) {
      const payload: MilestonePatchInput = {
        ...(patch.title !== undefined ? { title: patch.title.trim() } : {}),
        ...(patch.due_on !== undefined ? { due_on: patch.due_on } : {}),
        ...(patch.done !== undefined ? { done: patch.done } : {}),
        ...(patch.sort_order !== undefined ? { sort_order: patch.sort_order } : {}),
      };
      return request<MilestoneMutationResponse>(paths.rockMilestone(teamId, rockId, milestoneId), {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
    },

    deleteRockMilestone(teamId: string, rockId: string, milestoneId: string) {
      return request<MilestoneDeleteResponse>(paths.rockMilestone(teamId, rockId, milestoneId), {
        method: "DELETE",
      });
    },

    listMeetingCascadingMessages(teamId: string, meetingId: string) {
      return request<MeetingCascadingMessagesResponse>(paths.meetingCascadingMessages(teamId, meetingId));
    },

    createMeetingCascadingMessages(
      teamId: string,
      meetingId: string,
      input: CascadingMessageCreateInput | { messages: CascadingMessageCreateInput[] }
    ) {
      return request<CascadingMessageCreateResponse>(paths.meetingCascadingMessages(teamId, meetingId), {
        method: "POST",
        body: JSON.stringify(input),
      });
    },

    deleteMeetingCascadingMessage(teamId: string, meetingId: string, messageId: string) {
      return request<{ success: true }>(paths.meetingCascadingMessage(teamId, meetingId, messageId), {
        method: "DELETE",
      });
    },

    listDepartmentCascadingMessages(opts?: { limit?: number; teamId?: string; baseWide?: boolean }) {
      return request<DepartmentCascadingMessagesResponse>(paths.departmentCascadingMessages(opts));
    },

    /** PATCH .../measurable_values/:id — corrects a week that already has a row (POST would 409 on UNIQUE). */
    updateMeasurableValue(teamId: string, valueId: string, patch: { value: number | null; note?: string | null }) {
      const payload: { value: number | null; note?: string | null } = { value: patch.value };
      if (patch.note !== undefined) payload.note = patch.note;
      return request<{ success: true; measurable_value: unknown }>(paths.measurableValue(teamId, valueId), {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
    },

    getMeetingHistory(teamId: string, opts?: { limit?: number; cursor?: string; offset?: number }) {
      return request<MeetingHistoryResponse>(paths.meetingHistory(teamId, opts));
    },
  };
}

export type L10V2Api = ReturnType<typeof createL10V2Api>;
