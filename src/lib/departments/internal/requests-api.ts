import "server-only";

// Department Service Desk API handlers.
//
// Who can do what (migration 534 RLS is expected to mirror this: requester
// sees own, department members and leaders see the department queue):
//   - Queue viewers: detail viewers of the department (members, leaders,
//     Leadership Team, admins).
//   - Triage (status, assignee): department leaders and unscoped admins.
//   - Anyone signed in and active may file a request with a department,
//     like the other Services request forms, and see their own.
// Errors use the department JSON shape { error } with 400/401/403/404/500,
// and 503 when department_requests is not there yet.

import { NextResponse } from "next/server";
import { getAuthedUser } from "@/lib/api-auth";
import { accountIsActive } from "@/lib/auth/grant-scope";
import { createAuditLog } from "@/services/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { badRequest, notAuthenticated, notAuthorized, notFound, readJson, serverError } from "../http";
import { isOpened, openDepartment, resolveHome } from "./open";
import { isActiveMinistryMember, loadPeopleById } from "./repository";
import { personName } from "../names";
import type { DepartmentRequest, DepartmentRequestRow, MyRequestItem, RequestPerson } from "../requests-contract";
import {
  getDepartmentRequest,
  insertDepartmentRequest,
  listDepartmentRequests,
  listOwnDepartmentRequests,
  ministriesByIds,
  updateDepartmentRequest,
} from "./requests-store";
import { storeTechNeeds, hasTechNeeds, isUuid, parseCreateRequest, parseListQuery, parsePatchRequest, readTechNeeds } from "../requests-validate";
import { sendTechNeedsAlert, type TechNeedsAlertDeps } from "../tech-needs-alert";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export interface RequestsDeps {
  slack?: TechNeedsAlertDeps;
}

function unavailable() {
  return NextResponse.json({ error: "Requests aren't available yet. Please try again later." }, { status: 503 });
}

async function rpcTrue(client: Client, name: string, args: Record<string, unknown>): Promise<boolean> {
  try {
    const { data, error } = await client.rpc(name, args);
    return !error && data === true;
  } catch {
    return false;
  }
}

type Dept = { id: string; slug: string; name: string };

type DeskContext = {
  supabase: Client;
  admin: Client;
  userId: string;
  department: Dept;
  /** Sees the whole department queue (detail viewers). */
  seesQueue: boolean;
  /** Changes status and assignee: department leaders and unscoped admins. */
  canTriage: boolean;
  /** Active member of the department (includes leaders). */
  isMember: boolean;
};

async function openAsOutsider(
  slug: string
): Promise<{ response: NextResponse } | { supabase: Client; userId: string; department: Dept }> {
  const supabase = await createClient();
  const user = await getAuthedUser(supabase);
  if (!user) return { response: notAuthenticated() };
  if (!(await accountIsActive(supabase, user.id))) return { response: notAuthorized() };
  const found = await resolveHome(supabase, slug);
  if (found.error) return { response: serverError(found.error) };
  if (!found.data) return { response: notFound("Department not found") };
  return { supabase, userId: user.id, department: found.data };
}

/**
 * Detail viewers pass openDepartment("detail"). A signed-in person without
 * detail access also passes (budget-only, HULC-only or outside the
 * department) but only sees and files their own requests.
 */
async function openDesk(slug: string): Promise<{ response: NextResponse } | DeskContext> {
  const opened = await openDepartment(slug, "detail");
  let base: { supabase: Client; userId: string; department: Dept };
  let detail = false;
  let canEditRocks = false;
  if (isOpened(opened)) {
    base = opened;
    detail = true;
    canEditRocks = opened.access.canEditRocks;
  } else {
    if (opened.response.status !== 404) return opened;
    const any = await openDepartment(slug, "any");
    if (isOpened(any)) {
      base = any;
    } else {
      const outsider = await openAsOutsider(slug);
      if ("response" in outsider) return outsider;
      base = outsider;
    }
  }
  const [isMember, isLeader] = await Promise.all([
    rpcTrue(base.supabase, "dept_is_ministry_member", { p_ministry_id: base.department.id }),
    rpcTrue(base.supabase, "dept_is_ministry_leader", { p_ministry_id: base.department.id }),
  ]);
  return {
    supabase: base.supabase,
    userId: base.userId,
    department: { id: base.department.id, slug: base.department.slug, name: base.department.name },
    admin: createAdminClient(),
    isMember,
    seesQueue: detail,
    canTriage: detail && (canEditRocks || isLeader),
  };
}

function isDesk(value: { response: NextResponse } | DeskContext): value is DeskContext {
  return !("response" in value);
}

async function peopleFor(admin: Client, ids: (string | null)[]): Promise<Map<string, RequestPerson>> {
  const list = ids.filter((id): id is string => !!id);
  const map = new Map<string, RequestPerson>();
  if (list.length === 0) return map;
  const people = await loadPeopleById(admin, list);
  if (people.error) return map;
  for (const id of new Set(list)) {
    const person = people.data.get(id);
    map.set(id, { id, name: person ? personName(person) : "Someone" });
  }
  return map;
}

function shape(
  row: DepartmentRequestRow,
  ctx: Pick<DeskContext, "userId" | "canTriage" | "isMember">,
  department: Dept,
  people: Map<string, RequestPerson>
): DepartmentRequest {
  const mine = row.requester_id === ctx.userId;
  return {
    id: row.id,
    department: { id: department.id, slug: department.slug, name: department.name },
    kind: row.kind,
    title: row.title,
    details: row.details,
    status: row.status,
    requester: people.get(row.requester_id) ?? { id: row.requester_id, name: "Someone" },
    assignee: row.assignee_id ? (people.get(row.assignee_id) ?? { id: row.assignee_id, name: "Someone" }) : null,
    sourceRef: row.source_ref,
    techNeeds: readTechNeeds(row.tech_needs_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    canTriage: ctx.canTriage,
    canEdit: ctx.canTriage || ctx.isMember || (mine && row.status === "triage"),
  };
}

async function shapeMany(rows: DepartmentRequestRow[], ctx: DeskContext): Promise<DepartmentRequest[]> {
  const people = await peopleFor(ctx.admin, rows.flatMap((row) => [row.requester_id, row.assignee_id]));
  return rows.map((row) => shape(row, ctx, ctx.department, people));
}

async function audit(ctx: { supabase: Client }, action: string, id: string, changes: Record<string, unknown>) {
  try {
    await createAuditLog(ctx.supabase, { action, resource_type: "department_request", resource_id: id, changes });
  } catch (error) {
    console.error(error);
  }
}

async function alertIfTech(ctx: DeskContext, row: DepartmentRequestRow, deps: RequestsDeps): Promise<void> {
  if (!hasTechNeeds(row.tech_needs_json)) return;
  try {
    const people = await peopleFor(ctx.admin, [row.requester_id]);
    await sendTechNeedsAlert(
      {
        source: "department_request",
        id: row.id,
        title: row.title,
        departmentName: ctx.department.name,
        requesterName: people.get(row.requester_id)?.name ?? null,
        sourceRef: row.source_ref,
        techNeeds: readTechNeeds(row.tech_needs_json),
        path: `/departments/${ctx.department.slug}`,
      },
      { admin: ctx.admin, ...(deps.slack ?? {}) }
    );
  } catch (error) {
    console.error("[departments] tech needs Slack alert failed", error);
  }
}

// ── GET /api/departments/[slug]/requests ───────────────────

export async function listRequests(request: Request, slug: string): Promise<NextResponse> {
  const ctx = await openDesk(slug);
  if (!isDesk(ctx)) return ctx.response;
  const query = parseListQuery(new URL(request.url).searchParams);
  if (!query.ok) return badRequest(query.error);
  const ownOnly = !ctx.seesQueue || query.value.scope === "mine";
  const page = { limit: query.value.limit, offset: query.value.offset };
  const listed = await listDepartmentRequests(ctx.admin, ctx.department.id, {
    status: query.value.status,
    kind: query.value.kind,
    assigneeId: query.value.assigneeId,
    requesterId: ownOnly ? ctx.userId : undefined,
    ...page,
  });
  const head = {
    department: { slug: ctx.department.slug, name: ctx.department.name },
    scope: ownOnly ? "mine" : "department",
    canTriage: ctx.canTriage,
  };
  if (!listed.ok) {
    if (listed.missing) return NextResponse.json({ ...head, requests: [], page: { ...page, total: 0 }, available: false });
    return serverError(listed.error);
  }
  return NextResponse.json({
    ...head,
    requests: await shapeMany(listed.data.rows, ctx),
    page: { ...page, total: listed.data.total },
    available: true,
  });
}

// ── POST /api/departments/[slug]/requests ──────────────────

export async function createRequest(request: Request, slug: string, deps: RequestsDeps = {}): Promise<NextResponse> {
  const ctx = await openDesk(slug);
  if (!isDesk(ctx)) return ctx.response;
  const body = await readJson(request);
  if (!body.ok) return badRequest("Invalid JSON body");
  const parsed = parseCreateRequest(body.value);
  if (!parsed.ok) return badRequest(parsed.error);
  const created = await insertDepartmentRequest(ctx.admin, {
    department_id: ctx.department.id,
    requester_id: ctx.userId,
    kind: parsed.value.kind,
    title: parsed.value.title,
    details: parsed.value.details,
    source_ref: parsed.value.sourceRef,
    tech_needs_json: storeTechNeeds(parsed.value.techNeeds),
  });
  if (!created.ok) return created.missing ? unavailable() : serverError(created.error);
  await audit(ctx, "department_request.create", created.data.id, { after: parsed.value });
  await alertIfTech(ctx, created.data, deps);
  const [shaped] = await shapeMany([created.data], ctx);
  return NextResponse.json({ request: shaped }, { status: 201 });
}

// ── PATCH /api/departments/[slug]/requests/[id] ────────────

export async function patchRequest(
  request: Request,
  slug: string,
  id: string,
  deps: RequestsDeps = {}
): Promise<NextResponse> {
  const ctx = await openDesk(slug);
  if (!isDesk(ctx)) return ctx.response;
  if (!isUuid(id)) return notFound("Request not found");
  const body = await readJson(request);
  if (!body.ok) return badRequest("Invalid JSON body");
  const parsed = parsePatchRequest(body.value);
  if (!parsed.ok) return badRequest(parsed.error);

  const found = await getDepartmentRequest(ctx.admin, ctx.department.id, id);
  if (!found.ok) return found.missing ? unavailable() : serverError(found.error);
  const row = found.data;
  if (!row) return notFound("Request not found");
  const mine = row.requester_id === ctx.userId;
  if (!ctx.seesQueue && !mine) return notFound("Request not found");

  const wantsTriage = "status" in parsed.value || "assigneeId" in parsed.value;
  if (wantsTriage && !ctx.canTriage) return notAuthorized();
  const wantsEdit = "details" in parsed.value || "techNeeds" in parsed.value;
  if (wantsEdit && !ctx.canTriage && !ctx.isMember && !(mine && row.status === "triage")) return notAuthorized();

  if (parsed.value.assigneeId) {
    const member = await isActiveMinistryMember(ctx.admin, ctx.department.id, parsed.value.assigneeId);
    if (member.error) return serverError(member.error);
    if (!member.data) return badRequest("assigneeId must be an active member of this department");
  }

  const patch: Partial<Pick<DepartmentRequestRow, "status" | "assignee_id" | "details" | "tech_needs_json">> = {};
  if (parsed.value.status !== undefined) patch.status = parsed.value.status;
  if ("assigneeId" in parsed.value) patch.assignee_id = parsed.value.assigneeId ?? null;
  if ("details" in parsed.value) patch.details = parsed.value.details ?? null;
  if ("techNeeds" in parsed.value) patch.tech_needs_json = storeTechNeeds(parsed.value.techNeeds ?? null);
  // Taking a triage item on moves it forward unless a status was sent.
  if (parsed.value.assigneeId && parsed.value.status === undefined && row.status === "triage") patch.status = "in_progress";

  const updated = await updateDepartmentRequest(ctx.admin, ctx.department.id, id, patch);
  if (!updated.ok) return updated.missing ? unavailable() : serverError(updated.error);
  if (!updated.data) return notFound("Request not found");
  await audit(ctx, "department_request.update", id, {
    before: { status: row.status, assignee_id: row.assignee_id },
    after: patch,
  });

  if ("techNeeds" in parsed.value && !hasTechNeeds(row.tech_needs_json) && hasTechNeeds(updated.data.tech_needs_json)) {
    await alertIfTech(ctx, updated.data, deps);
  }
  const [shaped] = await shapeMany([updated.data], ctx);
  return NextResponse.json({ request: shaped });
}

// ── GET /api/services/my-requests ──────────────────────────

const LEAVE_LABEL: Record<string, string> = {
  pending: "Waiting for approval",
  approved: "Approved",
  declined: "Declined",
  cancelled: "Cancelled",
};
const BOOKING_LABEL: Record<string, string> = {
  pending: "Waiting for approval",
  approved: "Approved",
  denied: "Declined",
  cancelled: "Cancelled",
};
const DESK_LABEL: Record<string, string> = {
  triage: "Received",
  in_progress: "In progress",
  done: "Done",
  declined: "Declined",
};

type Row = Record<string, unknown>;

async function ownRows(
  run: () => PromiseLike<{ data: unknown; error: unknown }>
): Promise<{ rows: Row[]; failed: boolean }> {
  try {
    const { data, error } = await run();
    if (error) return { rows: [], failed: true };
    return { rows: Array.isArray(data) ? (data as Row[]) : [], failed: false };
  } catch {
    return { rows: [], failed: true };
  }
}

export async function myRequests(): Promise<NextResponse> {
  const supabase: Client = await createClient();
  const user = await getAuthedUser(supabase);
  if (!user) return notAuthenticated();
  if (!(await accountIsActive(supabase, user.id))) return notAuthorized();
  const admin = createAdminClient();
  const unavailableSources: string[] = [];

  const desk = await listOwnDepartmentRequests(admin, user.id, 200);
  const deskRows = desk.ok ? desk.data : [];
  if (!desk.ok) unavailableSources.push("department_request");

  // Own rows through the user client, so each module's RLS still applies.
  const leave = await ownRows(() =>
    supabase
      .from("leave_requests")
      .select("id, department_id, status, start_date, end_date, created_at, updated_at")
      .eq("requester_id", user.id)
      .order("created_at", { ascending: false })
      .limit(200)
  );
  if (leave.failed) unavailableSources.push("leave");

  const bookings = await ownRows(() =>
    supabase
      .from("venue_bookings")
      .select("id, title, status, booking_date, created_at, updated_at")
      .eq("requested_by", user.id)
      .order("created_at", { ascending: false })
      .limit(200)
  );
  if (bookings.failed) unavailableSources.push("space_booking");

  const departments = await ministriesByIds(admin, [
    ...deskRows.map((row) => row.department_id),
    ...leave.rows.flatMap((row) => (typeof row.department_id === "string" ? [row.department_id] : [])),
  ]);
  const dept = (id: unknown) => {
    const row = typeof id === "string" ? departments.get(id) : undefined;
    return row ? { slug: row.slug, name: row.name } : null;
  };
  const str = (v: unknown) => (typeof v === "string" ? v : null);

  const items: MyRequestItem[] = [
    ...deskRows.map((row): MyRequestItem => {
      const d = dept(row.department_id);
      return {
        key: `department_request:${row.id}`,
        source: "department_request",
        id: row.id,
        title: row.title,
        status: row.status,
        statusLabel: DESK_LABEL[row.status] ?? row.status,
        open: row.status === "triage" || row.status === "in_progress",
        department: d,
        department_name: d?.name ?? null,
        kind: row.kind,
        createdAt: row.created_at,
        created_at: row.created_at,
        updatedAt: row.updated_at,
        href: d ? `/departments/${d.slug}` : "/services",
      };
    }),
    ...leave.rows.map((row): MyRequestItem => {
      const d = dept(row.department_id);
      const status = String(row.status ?? "pending");
      const start = String(row.start_date ?? "");
      const end = row.end_date && row.end_date !== row.start_date ? ` to ${String(row.end_date)}` : "";
      return {
        key: `leave:${String(row.id)}`,
        source: "leave",
        id: String(row.id),
        title: `Leave, ${start}${end}`,
        status,
        statusLabel: LEAVE_LABEL[status] ?? status,
        open: status === "pending",
        department: d,
        department_name: d?.name ?? null,
        kind: "leave",
        createdAt: str(row.created_at),
        created_at: str(row.created_at),
        updatedAt: str(row.updated_at),
        href: d ? `/departments/${d.slug}/people-manager` : "/services",
      };
    }),
    ...bookings.rows.map((row): MyRequestItem => {
      const status = String(row.status ?? "pending");
      return {
        key: `space_booking:${String(row.id)}`,
        source: "space_booking",
        id: String(row.id),
        title: String(row.title ?? "Space booking"),
        status,
        statusLabel: BOOKING_LABEL[status] ?? status,
        open: status === "pending",
        department: null,
        department_name: null,
        kind: "space_booking",
        createdAt: str(row.created_at),
        created_at: str(row.created_at),
        updatedAt: str(row.updated_at),
        href: "/bookings",
      };
    }),
  ];
  items.sort((a, b) => (b.updatedAt ?? b.createdAt ?? "").localeCompare(a.updatedAt ?? a.createdAt ?? ""));
  return NextResponse.json({
    requests: items,
    counts: { total: items.length, open: items.filter((item) => item.open).length },
    unavailableSources,
  });
}
