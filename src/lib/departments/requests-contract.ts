/**
 * Department Service Desk (migration 534, Hub Data, in parallel).
 *
 * Row and JSON types for public.department_requests. The table is not in
 * the generated database types yet, so these hand-written types are the
 * contract the API uses. Column names match the plan schema:
 * id, department_id, requester_id, kind, title, details, status
 * (triage | in_progress | done | declined), assignee_id, source_ref,
 * tech_needs_json, created_at, updated_at.
 *
 * API responses use camelCase, like the other department payloads.
 */

export const DEPARTMENT_REQUESTS_TABLE = "department_requests";

export const DEPARTMENT_REQUEST_STATUSES = ["triage", "in_progress", "done", "declined"] as const;
export type DepartmentRequestStatus = (typeof DEPARTMENT_REQUEST_STATUSES)[number];

/** Statuses that still need someone in the department to act. */
export const OPEN_DEPARTMENT_REQUEST_STATUSES = ["triage", "in_progress"] as const;

export const DEPARTMENT_REQUEST_KINDS = [
  "general",
  "space_booking",
  "vehicle",
  "gear_hire",
  "tech_production",
  "building",
  "other",
] as const;
export type DepartmentRequestKind = (typeof DEPARTMENT_REQUEST_KINDS)[number];

export const DEPARTMENT_REQUEST_COLUMNS =
  "id, department_id, requester_id, kind, title, details, status, assignee_id, source_ref, tech_needs_json, created_at, updated_at";

export interface DepartmentRequestRow {
  id: string;
  department_id: string;
  requester_id: string;
  kind: string;
  title: string;
  details: string | null;
  status: DepartmentRequestStatus;
  assignee_id: string | null;
  source_ref: string | null;
  tech_needs_json: unknown;
  created_at: string;
  updated_at: string;
}

/** Tech/Production needs attached to a request or booking. */
export interface TechNeeds {
  /** Short list of what is needed, e.g. "sound", "projection", "livestream". */
  items: string[];
  notes: string | null;
}

export interface RequestPerson {
  id: string;
  name: string;
}

export interface DepartmentRequest {
  id: string;
  department: { id: string; slug: string; name: string };
  kind: string;
  title: string;
  details: string | null;
  status: DepartmentRequestStatus;
  requester: RequestPerson;
  assignee: RequestPerson | null;
  sourceRef: string | null;
  techNeeds: TechNeeds | null;
  createdAt: string;
  updatedAt: string;
  /** The viewer may change status and assignee (department leader or admin). */
  canTriage: boolean;
  /** The viewer may change details and tech needs (triage rights, a department member, or the requester while it is in triage). */
  canEdit: boolean;
}

export interface DepartmentPendingCounts {
  /** Leave requests waiting for a decision in this department. */
  leave: number;
  /** Department requests still in triage or in progress. */
  requests: number;
  /** Open L10 issues across this department's active L10 teams. */
  issues: number;
}

export type MyRequestSource = "department_request" | "leave" | "space_booking";

export interface MyRequestItem {
  /** Unique across sources: "<source>:<id>". */
  key: string;
  source: MyRequestSource;
  id: string;
  title: string;
  /** The status as stored by the owning module. */
  status: string;
  /** Plain words for a status pill. */
  statusLabel: string;
  /** True while the request is waiting on someone. */
  open: boolean;
  department: { slug: string; name: string } | null;
  /** Alias of department.name for the #897 services portal (snake_case reader). */
  department_name: string | null;
  kind: string;
  createdAt: string | null;
  /** Alias of createdAt for the #897 services portal (snake_case reader). */
  created_at: string | null;
  updatedAt: string | null;
  href: string;
}
