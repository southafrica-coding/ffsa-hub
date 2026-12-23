// Read-only FFSA Prayer Room & Ministry Nights schedule from Planning Center Services.
// Service type ids: PCO_FFSA_PRAYER_ROOM_SERVICE_TYPE_ID / PCO_FFSA_MINISTRY_NIGHTS_SERVICE_TYPE_ID,
// otherwise matched by service type name (/prayer room/i, /ministry night/i).

import { buildPcoBasicAuth, PcoReadError, PcoReadOnlyClient, SlidingWindowLimiter } from "./client";
import type {
  PcoJsonApiResource,
  PcoPlanItem,
  PcoSchedulePlan,
  PcoScheduleResponse,
  PcoServiceKey,
  PcoServiceTypeSummary,
  PcoTeamAssignment,
} from "./types";

const CACHE_SUCCESS_TTL_MS = 5 * 60 * 1000;
const CACHE_FAILURE_TTL_MS = 60 * 1000;

const scheduleCache = new Map<string, { expiresAt: number; value: PcoScheduleResponse }>();
const sharedLimiter = new SlidingWindowLimiter();

export function clearPcoScheduleCache(): void {
  scheduleCache.clear();
}

const asStr = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const asNum = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function normalizeAssignmentStatus(raw: unknown): PcoTeamAssignment["status"] {
  const s = typeof raw === "string" ? raw.trim().toUpperCase() : "";
  if (s === "C" || s === "CONFIRMED") return "confirmed";
  if (s === "U" || s === "UNCONFIRMED") return "unconfirmed";
  if (s === "D" || s === "DECLINED") return "declined";
  return "unknown";
}

function normalizeItemType(raw: unknown): PcoPlanItem["itemType"] {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return s === "song" || s === "header" || s === "media" ? s : "item";
}

function normalizeServicePosition(raw: unknown): PcoPlanItem["servicePosition"] {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return s === "pre" || s === "post" ? s : "during";
}

function relationshipId(resource: PcoJsonApiResource, relName: string): string | null {
  const rel = resource.relationships?.[relName]?.data;
  if (!rel || Array.isArray(rel)) return null;
  return rel.id ? String(rel.id) : null;
}

const defaultName = (key: PcoServiceKey) => (key === "prayer_room" ? "Prayer Room" : "Ministry Nights");

async function resolveServiceTypes(
  client: PcoReadOnlyClient,
  requested: readonly PcoServiceKey[],
  env: Readonly<Record<string, string | undefined>>
): Promise<PcoServiceTypeSummary[]> {
  const envMap: Record<PcoServiceKey, string | undefined> = {
    prayer_room: env.PCO_FFSA_PRAYER_ROOM_SERVICE_TYPE_ID?.trim() || undefined,
    ministry_nights: env.PCO_FFSA_MINISTRY_NIGHTS_SERVICE_TYPE_ID?.trim() || undefined,
  };
  const resolved: PcoServiceTypeSummary[] = [];
  const missing = requested.filter((key) => {
    if (!envMap[key]) return true;
    resolved.push({ key, id: envMap[key]!, name: defaultName(key) });
    return false;
  });
  if (missing.length > 0) {
    const rows = (await client.getList("/service_types", { per_page: 100 })).data ?? [];
    for (const key of missing) {
      const matcher = key === "prayer_room" ? /prayer\s*room/i : /ministry\s*night/i;
      const match = rows.find((r) => matcher.test(String(r.attributes?.name ?? "")));
      if (match?.id) resolved.push({ key, id: String(match.id), name: asStr(match.attributes?.name) ?? defaultName(key) });
    }
  }
  return requested.map((k) => resolved.find((r) => r.key === k)).filter((r): r is PcoServiceTypeSummary => Boolean(r));
}

async function fetchPlanAssignments(client: PcoReadOnlyClient, serviceTypeId: string, planId: string): Promise<PcoTeamAssignment[]> {
  const res = await client.getList(
    `/service_types/${encodeURIComponent(serviceTypeId)}/plans/${encodeURIComponent(planId)}/team_members`,
    { include: "team", per_page: 100 }
  );
  const teamNameById = new Map<string, string>();
  for (const inc of res.included ?? []) {
    const name = asStr(inc.attributes?.name);
    if (inc.type === "Team" && inc.id && name) teamNameById.set(String(inc.id), name);
  }
  return (res.data ?? []).map((row) => {
    const teamId = relationshipId(row, "team");
    return {
      id: String(row.id),
      teamName: (teamId ? teamNameById.get(teamId) : null) ?? asStr(row.attributes?.team_name) ?? "Team",
      positionName: asStr(row.attributes?.team_position_name) ?? "Member",
      personName: asStr(row.attributes?.name) ?? "Unfilled",
      status: normalizeAssignmentStatus(row.attributes?.status),
    };
  });
}

async function fetchPlanItems(client: PcoReadOnlyClient, serviceTypeId: string, planId: string): Promise<PcoPlanItem[]> {
  const res = await client.getList(
    `/service_types/${encodeURIComponent(serviceTypeId)}/plans/${encodeURIComponent(planId)}/items`,
    { include: "key", per_page: 100 }
  );
  const keyNameById = new Map<string, string>();
  for (const inc of res.included ?? []) {
    const name = asStr(inc.attributes?.name) ?? asStr(inc.attributes?.starting_key);
    if (inc.type === "Key" && inc.id && name) keyNameById.set(String(inc.id), name);
  }
  return (res.data ?? []).map((row) => {
    const keyId = relationshipId(row, "key");
    return {
      id: String(row.id),
      title: asStr(row.attributes?.title) ?? "Untitled Item",
      itemType: normalizeItemType(row.attributes?.item_type),
      lengthSeconds: asNum(row.attributes?.length),
      keyName: (keyId ? keyNameById.get(keyId) : null) ?? asStr(row.attributes?.key_name),
      servicePosition: normalizeServicePosition(row.attributes?.service_position),
      description: asStr(row.attributes?.description),
    };
  });
}

export interface FetchFfsaPcoScheduleOptions {
  services?: readonly PcoServiceKey[];
  limitPerService?: number;
  includeTeam?: boolean;
  includeItems?: boolean;
  bypassCache?: boolean;
  env?: Readonly<Record<string, string | undefined>>;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export async function fetchFfsaPcoSchedule(options: FetchFfsaPcoScheduleOptions = {}): Promise<PcoScheduleResponse> {
  const nowFn = options.now ?? (() => Date.now());
  const fetchedAt = new Date(nowFn()).toISOString();
  const env = options.env ?? process.env;
  const services: readonly PcoServiceKey[] =
    options.services && options.services.length > 0 ? options.services : ["prayer_room", "ministry_nights"];
  const limitPerService = Math.min(Math.max(Math.trunc(options.limitPerService ?? 5), 1), 10);
  const includeTeam = options.includeTeam !== false;
  const includeItems = options.includeItems !== false;

  const authHeader = buildPcoBasicAuth(env);
  if (!authHeader) return { status: "not_configured", serviceTypes: [], plans: [], fetchedAt };

  const cacheKey = `${services.join(",")}|l=${limitPerService}|t=${includeTeam}|i=${includeItems}`;
  if (!options.bypassCache) {
    const cached = scheduleCache.get(cacheKey);
    if (cached && cached.expiresAt > nowFn()) return cached.value;
  }

  const client = new PcoReadOnlyClient({ authHeader, fetchImpl: options.fetchImpl, limiter: sharedLimiter });
  try {
    const serviceTypes = await resolveServiceTypes(client, services, env);
    const plans: PcoSchedulePlan[] = [];
    for (const st of serviceTypes) {
      const planRes = await client.getList(`/service_types/${encodeURIComponent(st.id)}/plans`, {
        filter: "future",
        order: "sort_date",
        per_page: limitPerService,
      });
      for (const row of (planRes.data ?? []).slice(0, limitPerService)) {
        const planId = String(row.id);
        const [assignments, items] = await Promise.all([
          includeTeam ? fetchPlanAssignments(client, st.id, planId) : Promise.resolve([]),
          includeItems ? fetchPlanItems(client, st.id, planId) : Promise.resolve([]),
        ]);
        plans.push({
          id: planId,
          serviceKey: st.key,
          serviceTypeId: st.id,
          serviceTypeName: st.name,
          title: asStr(row.attributes?.title),
          seriesTitle: asStr(row.attributes?.series_title),
          dates: asStr(row.attributes?.dates) ?? "",
          sortDate: asStr(row.attributes?.sort_date),
          updatedAt: asStr(row.attributes?.updated_at),
          assignments,
          items,
        });
      }
    }
    plans.sort((a, b) => (a.sortDate ?? "").localeCompare(b.sortDate ?? ""));
    const result: PcoScheduleResponse = { status: "ok", serviceTypes, plans, fetchedAt };
    scheduleCache.set(cacheKey, { expiresAt: nowFn() + CACHE_SUCCESS_TTL_MS, value: result });
    return result;
  } catch (err) {
    const message = err instanceof PcoReadError || err instanceof Error ? err.message : "Planning Center unavailable";
    console.error("[pco/ffsa-schedule] read failed", message);
    const result: PcoScheduleResponse = { status: "unavailable", serviceTypes: [], plans: [], fetchedAt, error: "Planning Center is unavailable right now" };
    scheduleCache.set(cacheKey, { expiresAt: nowFn() + CACHE_FAILURE_TTL_MS, value: result });
    return result;
  }
}
