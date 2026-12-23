// Input validation for the Department Service Desk API. Pure functions.

import {
  DEPARTMENT_REQUEST_STATUSES,
  type DepartmentRequestStatus,
  type TechNeeds,
} from "./requests-contract";

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KIND_RE = /^[a-z0-9_]{1,40}$/;

export const TITLE_MAX = 200;
export const DETAILS_MAX = 5000;
export const SOURCE_REF_MAX = 200;
export const TECH_ITEM_MAX = 60;
export const TECH_ITEMS_MAX = 20;
export const TECH_NOTES_MAX = 2000;
export const LIST_LIMIT_DEFAULT = 50;
export const LIST_LIMIT_MAX = 100;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

export function isRequestStatus(value: unknown): value is DepartmentRequestStatus {
  return typeof value === "string" && (DEPARTMENT_REQUEST_STATUSES as readonly string[]).includes(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/**
 * Tech needs: null/false/[]/{} mean none. Accepts true, a non-empty string,
 * an array of strings, or { items?: string[], notes?: string, needed?: boolean }.
 * Returns null when there is nothing to act on.
 */
export function parseTechNeeds(value: unknown): Parsed<TechNeeds | null> {
  if (value == null || value === false) return { ok: true, value: null };
  if (value === true) return { ok: true, value: { items: [], notes: null } };
  if (typeof value === "string") {
    const notes = value.trim();
    if (!notes) return { ok: true, value: null };
    if (notes.length > TECH_NOTES_MAX) return { ok: false, error: `techNeeds notes must be ${TECH_NOTES_MAX} characters or fewer` };
    return { ok: true, value: { items: [], notes } };
  }
  let rawItems: unknown;
  let rawNotes: unknown;
  if (Array.isArray(value)) {
    rawItems = value;
  } else if (isRecord(value)) {
    if (value.needed === false) return { ok: true, value: null };
    rawItems = value.items ?? [];
    rawNotes = value.notes ?? null;
  } else {
    return { ok: false, error: "techNeeds must be true, text, a list, or an object" };
  }
  if (!Array.isArray(rawItems)) return { ok: false, error: "techNeeds.items must be a list" };
  if (rawItems.length > TECH_ITEMS_MAX) return { ok: false, error: `techNeeds can list up to ${TECH_ITEMS_MAX} items` };
  const items: string[] = [];
  for (const item of rawItems) {
    if (typeof item !== "string") return { ok: false, error: "techNeeds items must be text" };
    const clean = item.trim();
    if (!clean) continue;
    if (clean.length > TECH_ITEM_MAX) return { ok: false, error: `Each techNeeds item must be ${TECH_ITEM_MAX} characters or fewer` };
    if (!items.includes(clean)) items.push(clean);
  }
  let notes: string | null = null;
  if (rawNotes != null) {
    if (typeof rawNotes !== "string") return { ok: false, error: "techNeeds.notes must be text" };
    notes = rawNotes.trim() || null;
    if (notes && notes.length > TECH_NOTES_MAX) return { ok: false, error: `techNeeds notes must be ${TECH_NOTES_MAX} characters or fewer` };
  }
  if (items.length === 0 && !notes && !(isRecord(value) && value.needed === true)) return { ok: true, value: null };
  return { ok: true, value: { items, notes } };
}

/** Stored tech_needs_json back to TechNeeds, tolerating older shapes. */
export function readTechNeeds(value: unknown): TechNeeds | null {
  const parsed = parseTechNeeds(value);
  return parsed.ok ? parsed.value : null;
}

export function hasTechNeeds(value: unknown): boolean {
  return readTechNeeds(value) !== null;
}

export interface CreateRequestInput {
  kind: string;
  title: string;
  details: string | null;
  sourceRef: string | null;
  techNeeds: TechNeeds | null;
}

function optionalText(value: unknown, field: string, max: number): Parsed<string | null> {
  if (value == null) return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false, error: `${field} must be text` };
  const clean = value.trim();
  if (clean.length > max) return { ok: false, error: `${field} must be ${max} characters or fewer` };
  return { ok: true, value: clean || null };
}

export function parseCreateRequest(body: unknown): Parsed<CreateRequestInput> {
  if (!isRecord(body)) return { ok: false, error: "Body must be a JSON object" };
  const kind = body.kind ?? "general";
  if (typeof kind !== "string" || !KIND_RE.test(kind)) {
    return { ok: false, error: "kind must be lowercase letters, numbers or underscores" };
  }
  if (typeof body.title !== "string" || body.title.trim() === "") return { ok: false, error: "title is required" };
  const title = body.title.trim();
  if (title.length > TITLE_MAX) return { ok: false, error: `title must be ${TITLE_MAX} characters or fewer` };
  const details = optionalText(body.details, "details", DETAILS_MAX);
  if (!details.ok) return details;
  const sourceRef = optionalText(body.sourceRef, "sourceRef", SOURCE_REF_MAX);
  if (!sourceRef.ok) return sourceRef;
  const tech = parseTechNeeds(body.techNeeds);
  if (!tech.ok) return tech;
  return { ok: true, value: { kind, title, details: details.value, sourceRef: sourceRef.value, techNeeds: tech.value } };
}

export interface PatchRequestInput {
  status?: DepartmentRequestStatus;
  assigneeId?: string | null;
  details?: string | null;
  techNeeds?: TechNeeds | null;
}

export function parsePatchRequest(body: unknown): Parsed<PatchRequestInput> {
  if (!isRecord(body)) return { ok: false, error: "Body must be a JSON object" };
  const out: PatchRequestInput = {};
  if ("status" in body) {
    if (!isRequestStatus(body.status)) {
      return { ok: false, error: `status must be one of ${DEPARTMENT_REQUEST_STATUSES.join(", ")}` };
    }
    out.status = body.status;
  }
  if ("assigneeId" in body) {
    if (body.assigneeId !== null && !isUuid(body.assigneeId)) return { ok: false, error: "assigneeId must be a user id or null" };
    out.assigneeId = body.assigneeId as string | null;
  }
  if ("details" in body) {
    const details = optionalText(body.details, "details", DETAILS_MAX);
    if (!details.ok) return details;
    out.details = details.value;
  }
  if ("techNeeds" in body) {
    const tech = parseTechNeeds(body.techNeeds);
    if (!tech.ok) return tech;
    out.techNeeds = tech.value;
  }
  if (Object.keys(out).length === 0) return { ok: false, error: "Send at least one of status, assigneeId, details, techNeeds" };
  return { ok: true, value: out };
}

export interface ListQuery {
  status?: DepartmentRequestStatus;
  kind?: string;
  assigneeId?: string;
  /** "mine": only the viewer's own requests. */
  scope?: "mine";
  limit: number;
  offset: number;
}

export function parseListQuery(params: URLSearchParams): Parsed<ListQuery> {
  const out: ListQuery = { limit: LIST_LIMIT_DEFAULT, offset: 0 };
  const status = params.get("status");
  if (status) {
    if (!isRequestStatus(status)) return { ok: false, error: `status must be one of ${DEPARTMENT_REQUEST_STATUSES.join(", ")}` };
    out.status = status;
  }
  const kind = params.get("kind");
  if (kind) {
    if (!KIND_RE.test(kind)) return { ok: false, error: "kind must be lowercase letters, numbers or underscores" };
    out.kind = kind;
  }
  const assignee = params.get("assigneeId");
  if (assignee) {
    if (!isUuid(assignee)) return { ok: false, error: "assigneeId must be a user id" };
    out.assigneeId = assignee;
  }
  const scope = params.get("scope");
  if (scope) {
    if (scope !== "mine") return { ok: false, error: "scope must be mine" };
    out.scope = "mine";
  }
  const limit = params.get("limit");
  if (limit) {
    const n = Number(limit);
    if (!Number.isInteger(n) || n < 1 || n > LIST_LIMIT_MAX) {
      return { ok: false, error: `limit must be a whole number from 1 to ${LIST_LIMIT_MAX}` };
    }
    out.limit = n;
  }
  const offset = params.get("offset");
  if (offset) {
    const n = Number(offset);
    if (!Number.isInteger(n) || n < 0 || n > 100000) return { ok: false, error: "offset must be a whole number, 0 or more" };
    out.offset = n;
  }
  return { ok: true, value: out };
}

/**
 * Shape stored in tech_needs_json. `techNeeds: true` (needed, no items or
 * notes yet) parses to { items: [], notes: null }, which would read back as
 * "no needs", so the stored object carries needed: true.
 */
export function storeTechNeeds(needs: TechNeeds | null): Record<string, unknown> {
  // department_requests.tech_needs_json is jsonb NOT NULL DEFAULT '{}'
  // (migration 534), so "no tech needs" is stored as {} rather than SQL NULL.
  return needs ? { items: needs.items, notes: needs.notes, needed: true } : {};
}
