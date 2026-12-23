import "server-only";

// Department Home payload v2.
//
// Adds to the existing home, after the access-checked loader has decided
// what the viewer may see:
//   - rocks: the department's own rocks for this quarter plus the live L10
//     team rocks of the department's active L10 teams (public.rocks with
//     team_id set; 416 pins staff_ministry_id to the team's department).
//   - pendingCounts: open leave, department requests and L10 issues.
//   - viewerContext: home departments, job metadata, resolved capabilities.
//
// Every extra read is best effort. A missing table (for example
// department_requests before migration 522 is applied) or a failed read
// gives an empty list or a 0, and never turns the home into an error.

import { personName } from "../names";
import { currentQuarter } from "../quarter";
import {
  DEPARTMENT_REQUESTS_TABLE,
  OPEN_DEPARTMENT_REQUEST_STATUSES,
  type DepartmentPendingCounts,
} from "../requests-contract";
import { loadPeopleById } from "./repository";
import { loadViewerAccessContext } from "./access-context-load";
import type { ViewerAccessContext } from "../access-context-contract";
import type { DepartmentHome, Rock, RockStatus } from "../ui-contract";
import type { DepartmentHomeResult } from "../viewer";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export interface DepartmentHomeV2 extends DepartmentHome {
  /** Null when the viewer does not get department detail (budget-only or HULC-only). */
  pendingCounts: DepartmentPendingCounts | null;
  /**
   * The signed-in viewer's home departments, job metadata and resolved
   * service capabilities. Null when it could not be read.
   * Contract: ./access-context-contract.ts.
   */
  viewerContext: ViewerAccessContext | null;
}

export type DepartmentHomeV2Result =
  | { kind: "ok"; data: DepartmentHomeV2 }
  | Exclude<DepartmentHomeResult, { kind: "ok" }>;

type TeamRockRow = {
  id: string;
  team_id: string | null;
  title: string;
  owner_user_id: string | null;
  status: string;
  due_on: string | null;
  quarter: string;
};

const ROCK_STATUSES = new Set(["on_track", "off_track", "done"]);

function rockStatus(value: string): RockStatus {
  return ROCK_STATUSES.has(value) ? (value as RockStatus) : "on_track";
}

function rows(data: unknown): Record<string, unknown>[] {
  return Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
}

async function departmentIdForSlug(admin: Client, slug: string): Promise<string | null> {
  try {
    const { data, error } = await admin.from("staff_ministries").select("id").eq("slug", slug).maybeSingle();
    if (error || !data) return null;
    return typeof data.id === "string" ? data.id : null;
  } catch {
    return null;
  }
}

/** Active L10 team ids for a department. Empty when there is none or the read fails. */
export async function activeTeamIds(admin: Client, departmentId: string): Promise<string[]> {
  try {
    const { data, error } = await admin
      .from("l10_teams")
      .select("id, is_active")
      .eq("department_id", departmentId)
      .eq("is_active", true);
    if (error) return [];
    return rows(data).flatMap((row) => (typeof row.id === "string" ? [row.id] : []));
  } catch {
    return [];
  }
}

/** L10 team rocks for this quarter, as Rock rows. */
export async function loadL10Rocks(
  admin: Client,
  department: { id: string; slug: string },
  quarter: string
): Promise<Rock[]> {
  const teams = await activeTeamIds(admin, department.id);
  if (teams.length === 0) return [];
  try {
    const { data, error } = await admin
      .from("rocks")
      .select("id, team_id, title, owner_user_id, status, due_on, quarter")
      .eq("staff_ministry_id", department.id)
      .eq("quarter", quarter)
      .in("team_id", teams);
    if (error) return [];
    const teamSet = new Set(teams);
    const mine = (rows(data) as unknown as TeamRockRow[]).filter((rock) => rock.team_id != null && teamSet.has(rock.team_id));
    const people = await loadPeopleById(admin, mine.flatMap((rock) => (rock.owner_user_id ? [rock.owner_user_id] : [])));
    const names = people.error ? new Map<string, never>() : people.data;
    return mine
      .map((rock) => {
        const person = rock.owner_user_id ? names.get(rock.owner_user_id) : undefined;
        return {
          id: rock.id,
          departmentSlug: department.slug,
          title: rock.title,
          owner: person ? personName(person) : "",
          status: rockStatus(rock.status),
          dueOn: rock.due_on,
          quarter: rock.quarter,
        };
      })
      .sort((a, b) => a.title.localeCompare(b.title));
  } catch {
    return [];
  }
}

async function countRows(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<number> {
  try {
    const { data, error } = await query;
    if (error) return 0;
    return rows(data).length;
  } catch {
    return 0;
  }
}

export async function loadPendingCounts(admin: Client, departmentId: string): Promise<DepartmentPendingCounts> {
  const teams = await activeTeamIds(admin, departmentId);
  const [leave, requests, issues] = await Promise.all([
    countRows(admin.from("leave_requests").select("id").eq("department_id", departmentId).eq("status", "pending")),
    countRows(
      admin
        .from(DEPARTMENT_REQUESTS_TABLE)
        .select("id")
        .eq("department_id", departmentId)
        .in("status", [...OPEN_DEPARTMENT_REQUEST_STATUSES])
    ),
    teams.length === 0
      ? Promise.resolve(0)
      : countRows(admin.from("l10_issues").select("id").in("team_id", teams).in("status", ["identified", "discussed"])),
  ]);
  return { leave, requests, issues };
}

/** Merge department rocks with L10 team rocks, one row per rock id, by title. */
export function mergeRocks(departmentRocks: readonly Rock[], teamRocks: readonly Rock[]): Rock[] {
  const seen = new Set<string>();
  const out: Rock[] = [];
  for (const rock of [...departmentRocks, ...teamRocks]) {
    if (seen.has(rock.id)) continue;
    seen.add(rock.id);
    out.push(rock);
  }
  return out.sort((a, b) => a.title.localeCompare(b.title));
}

async function withCountsAndRocks(admin: Client, home: DepartmentHome): Promise<Omit<DepartmentHomeV2, "viewerContext">> {
  if (!home.access.canSeeDepartmentDetail || home.rocks === null) {
    return { ...home, pendingCounts: null };
  }
  const departmentId = await departmentIdForSlug(admin, home.department.slug);
  if (!departmentId) {
    return { ...home, pendingCounts: { leave: 0, requests: 0, issues: 0 } };
  }
  const [teamRocks, pendingCounts] = await Promise.all([
    loadL10Rocks(admin, { id: departmentId, slug: home.department.slug }, currentQuarter()),
    loadPendingCounts(admin, departmentId),
  ]);
  return { ...home, rocks: mergeRocks(home.rocks, teamRocks), pendingCounts };
}

/**
 * Adds the v2 fields to a home the viewer loader already returned.
 * Non-ok results pass through unchanged.
 */
export async function withHomeV2(
  admin: Client,
  result: DepartmentHomeResult,
  userClient?: Client
): Promise<DepartmentHomeV2Result> {
  if (result.kind !== "ok") return result;
  const [base, viewerContext] = await Promise.all([
    withCountsAndRocks(admin, result.data),
    userClient && result.data.access.canSeeDepartmentDetail
      ? loadViewerAccessContext(userClient)
      : Promise.resolve(null),
  ]);
  return { kind: "ok", data: { ...base, viewerContext } };
}
