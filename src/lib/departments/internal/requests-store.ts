import "server-only";

// Reads and writes for public.department_requests (migration 522).
// Service-role client, after the route has checked the caller. The table is
// not in the generated types yet, so rows are cast to DepartmentRequestRow.

import { dbError, relationMissing, type DbError } from "./repository";
import {
  DEPARTMENT_REQUESTS_TABLE,
  DEPARTMENT_REQUEST_COLUMNS,
  type DepartmentRequestRow,
  type DepartmentRequestStatus,
} from "../requests-contract";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export type StoreResult<T> =
  | { ok: true; data: T }
  | { ok: false; missing: boolean; error: DbError };

function fail<T>(error: unknown): StoreResult<T> {
  const e = dbError(error) ?? { message: "Request failed" };
  return { ok: false, missing: relationMissing(e), error: e };
}

export interface ListFilter {
  status?: DepartmentRequestStatus;
  kind?: string;
  assigneeId?: string;
  /** Only rows this person asked for. */
  requesterId?: string;
  limit: number;
  offset: number;
}

export async function listDepartmentRequests(
  admin: Client,
  departmentId: string,
  filter: ListFilter
): Promise<StoreResult<{ rows: DepartmentRequestRow[]; total: number }>> {
  let q = admin
    .from(DEPARTMENT_REQUESTS_TABLE)
    .select(DEPARTMENT_REQUEST_COLUMNS, { count: "exact" })
    .eq("department_id", departmentId);
  if (filter.status) q = q.eq("status", filter.status);
  if (filter.kind) q = q.eq("kind", filter.kind);
  if (filter.assigneeId) q = q.eq("assignee_id", filter.assigneeId);
  if (filter.requesterId) q = q.eq("requester_id", filter.requesterId);
  const { data, error, count } = await q
    .order("created_at", { ascending: false })
    .range(filter.offset, filter.offset + filter.limit - 1);
  if (error) return fail(error);
  const list = Array.isArray(data) ? (data as DepartmentRequestRow[]) : [];
  return { ok: true, data: { rows: list, total: typeof count === "number" ? count : list.length } };
}

export async function getDepartmentRequest(
  admin: Client,
  departmentId: string,
  id: string
): Promise<StoreResult<DepartmentRequestRow | null>> {
  const { data, error } = await admin
    .from(DEPARTMENT_REQUESTS_TABLE)
    .select(DEPARTMENT_REQUEST_COLUMNS)
    .eq("department_id", departmentId)
    .eq("id", id)
    .maybeSingle();
  if (error) return fail(error);
  return { ok: true, data: (data as DepartmentRequestRow | null) ?? null };
}

export async function insertDepartmentRequest(
  admin: Client,
  row: {
    department_id: string;
    requester_id: string;
    kind: string;
    title: string;
    details: string | null;
    source_ref: string | null;
    tech_needs_json: unknown;
  }
): Promise<StoreResult<DepartmentRequestRow>> {
  const { data, error } = await admin
    .from(DEPARTMENT_REQUESTS_TABLE)
    .insert({ ...row, status: "triage" })
    .select(DEPARTMENT_REQUEST_COLUMNS)
    .maybeSingle();
  if (error) return fail(error);
  if (!data) return fail({ message: "Request was not created" });
  return { ok: true, data: data as DepartmentRequestRow };
}

export async function updateDepartmentRequest(
  admin: Client,
  departmentId: string,
  id: string,
  patch: Partial<Pick<DepartmentRequestRow, "status" | "assignee_id" | "details" | "tech_needs_json">>
): Promise<StoreResult<DepartmentRequestRow | null>> {
  const { data, error } = await admin
    .from(DEPARTMENT_REQUESTS_TABLE)
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("department_id", departmentId)
    .eq("id", id)
    .select(DEPARTMENT_REQUEST_COLUMNS)
    .maybeSingle();
  if (error) return fail(error);
  return { ok: true, data: (data as DepartmentRequestRow | null) ?? null };
}

export async function listOwnDepartmentRequests(
  admin: Client,
  requesterId: string,
  limit: number
): Promise<StoreResult<DepartmentRequestRow[]>> {
  const { data, error } = await admin
    .from(DEPARTMENT_REQUESTS_TABLE)
    .select(DEPARTMENT_REQUEST_COLUMNS)
    .eq("requester_id", requesterId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return fail(error);
  return { ok: true, data: Array.isArray(data) ? (data as DepartmentRequestRow[]) : [] };
}

export async function ministriesByIds(
  admin: Client,
  ids: readonly string[]
): Promise<Map<string, { id: string; slug: string; name: string }>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  try {
    const { data, error } = await admin.from("staff_ministries").select("id, slug, name").in("id", unique);
    if (error) return new Map();
    return new Map(
      (Array.isArray(data) ? (data as { id: string; slug: string; name: string }[]) : []).map((row) => [row.id, row])
    );
  } catch {
    return new Map();
  }
}
