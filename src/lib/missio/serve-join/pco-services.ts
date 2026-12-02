import "server-only";
import { pcoBasicAuth } from "./pco-client";
import { createAdminClient } from "@/lib/supabase/admin";
import { isPcoSundaysEnabled } from "./flags";

/**
 * Read-only Planning Center Services loader for the next Missio Sunday plan.
 *
 * Returns the next future plan for one service type, its teams, positions, and
 * needed/filled counts. GET only: this module never writes to Planning Center.
 * It never returns person names, ids or notes, only counts per position. The
 * leader-only roster (names, contacts, blockouts) lives in ./pco-roster.ts.
 *
 * Fails safe: with PCO_SUNDAYS_ENABLED off, PCO_APP_ID / PCO_SECRET missing, or
 * Planning Center down or rate-limited, it returns a non-"ok" status with no
 * plan and no teams, so callers keep their existing empty state.
 */

export const PCO_SERVICES = "https://api.planningcenteronline.com/services/v2";
export const PCO_PEOPLE = "https://api.planningcenteronline.com/people/v2";

/** Missio Sunday Service in Planning Center Services. */
export const MISSIO_SUNDAY_SERVICE_TYPE_ID = "1846441";

export const PCO_SERVICES_FETCH_TIMEOUT_MS = 8_000;
/** Successful plan reads are reused for this long. */
export const PCO_SUNDAY_CACHE_TTL_MS = 5 * 60 * 1000;
/** A failed read is remembered this long so a busy page can't hammer PCO. */
export const PCO_SUNDAY_FAILURE_TTL_MS = 60 * 1000;
/** PCO allows 100 requests per 20 seconds per token; keep headroom. */
export const PCO_RATE_WINDOW_MS = 20_000;
export const PCO_RATE_MAX = 80;
/** Longest we'll wait on a 429 Retry-After or a full local window. */
export const PCO_MAX_WAIT_MS = 5_000;
const PCO_MAX_PAGES = 5;

export type PcoSundayTeamConfig = {
  /** Hub serve-team slug (serve-teams.ts), or null for a PCO-only team. */
  hubTeamId: string | null;
  /** Matched case- and space-insensitively; a trailing "(...)" on the PCO name is ignored. */
  pcoTeamName: string;
  /** Optional pinned PCO team id; wins over the name when set. */
  pcoTeamId: string | null;
  /** Whether the team may be shown on public surfaces. */
  isPublic: boolean;
};

export type PcoSundaysConfig = {
  serviceTypeId: string;
  teams: readonly PcoSundayTeamConfig[];
};

/**
 * Code default until Hub Data's config table lands. Hub form teams map to PCO
 * team names; Worship Team and Service Leaders are PCO-only and not public.
 */
export const DEFAULT_PCO_SUNDAYS_CONFIG: PcoSundaysConfig = {
  serviceTypeId: MISSIO_SUNDAY_SERVICE_TYPE_ID,
  teams: [
    { hubTeamId: "tech-team", pcoTeamName: "Audio/Visual", pcoTeamId: null, isPublic: true },
    { hubTeamId: "setup-and-set-down", pcoTeamName: "Setup/Teardown Team", pcoTeamId: null, isPublic: true },
    { hubTeamId: "welcoming", pcoTeamName: "Ushers", pcoTeamId: null, isPublic: true },
    // PCO calls this team "Kids Ministry" (live read, 30 Nov 2026).
    { hubTeamId: "kids-church", pcoTeamName: "Kids Ministry", pcoTeamId: null, isPublic: true },
    { hubTeamId: "intercession", pcoTeamName: "Intercession", pcoTeamId: null, isPublic: true },
    { hubTeamId: "hospitality", pcoTeamName: "Hospitality", pcoTeamId: null, isPublic: true },
    { hubTeamId: null, pcoTeamName: "Worship Team", pcoTeamId: null, isPublic: false },
    { hubTeamId: null, pcoTeamName: "Service Leaders", pcoTeamId: null, isPublic: false },
  ],
};

// --- config rows (Hub Data: missio_pco_config + missio_pco_team_map) ---------

export type MissioPcoConfigRow = { service_type_id?: string | null };
export type MissioPcoTeamMapRow = {
  hub_team_id?: string | null;
  pco_team_name?: string | null;
  pco_team_id?: string | null;
  is_public?: boolean | null;
  sort?: number | null;
};

/**
 * Rows to config. No config row keeps the default service type. Team rows
 * replace the default map (an empty table means "no teams mapped"); rows
 * without a PCO team name are dropped. Missing is_public reads as false.
 */
export function pcoSundaysConfigFromRows(
  configRow: MissioPcoConfigRow | null | undefined,
  teamRows: readonly MissioPcoTeamMapRow[]
): PcoSundaysConfig {
  const serviceTypeId = configRow?.service_type_id?.trim() || DEFAULT_PCO_SUNDAYS_CONFIG.serviceTypeId;
  const teams = teamRows
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => Boolean(row.pco_team_name?.trim()))
    .sort((a, b) => (a.row.sort ?? 0) - (b.row.sort ?? 0) || a.index - b.index)
    .map(({ row }) => ({
      hubTeamId: row.hub_team_id?.trim() || null,
      pcoTeamName: row.pco_team_name!.trim(),
      pcoTeamId: row.pco_team_id?.trim() || null,
      isPublic: row.is_public === true,
    }));
  return { serviceTypeId, teams };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ConfigClient = any;

/** Postgres / PostgREST codes for "table not there" (migration 460 unapplied). */
const MISSING_TABLE_CODES = new Set(["42P01", "PGRST205"]);
const missingTable = (error: unknown) =>
  MISSING_TABLE_CODES.has(String((error as { code?: unknown } | null)?.code ?? ""));

/**
 * Read the PCO Sundays config with the service role. Uses the code default
 * only while the tables don't exist yet (migration unapplied). Any other read
 * error returns null (callers report "unavailable"), so a failed read can never
 * re-expose a team an admin hid. Empty tables mean "no teams mapped".
 */
export async function loadPcoSundaysConfig(db?: ConfigClient): Promise<PcoSundaysConfig | null> {
  try {
    const client: ConfigClient = db ?? createAdminClient();
    const [config, teams] = await Promise.all([
      client.from("missio_pco_config").select("service_type_id").limit(1).maybeSingle(),
      client
        .from("missio_pco_team_map")
        .select("hub_team_id, pco_team_name, pco_team_id, is_public, sort")
        .order("sort", { ascending: true }),
    ]);
    const errors = [config.error, teams.error].filter(Boolean);
    if (errors.length > 0) {
      if (errors.every(missingTable)) return DEFAULT_PCO_SUNDAYS_CONFIG;
      console.error("[missio-pco-services] config read failed");
      return null;
    }
    return pcoSundaysConfigFromRows(config.data, teams.data ?? []);
  } catch {
    console.error("[missio-pco-services] config read failed");
    return null;
  }
}

export type PcoSundayPositionCounts = {
  name: string;
  /** Scheduled and accepted (PCO status C). */
  confirmed: number;
  /** Scheduled, not yet answered (PCO status U). */
  pending: number;
  /** Scheduled and declined (PCO status D). Not counted as filled. */
  declined: number;
  /** Open slots PCO still lists as needed for this plan. */
  stillNeeded: number;
  /** confirmed + pending + stillNeeded: the slots this plan wants filled. */
  slots: number;
};

export type PcoSundayTeam = {
  pcoTeamId: string;
  name: string;
  hubTeamId: string | null;
  isPublic: boolean;
  /** Public serve-form key (the Invite ?team= value); null for private or unmapped teams. */
  publicKey: PcoPublicTeamKey | null;
  positions: PcoSundayPositionCounts[];
  confirmed: number;
  pending: number;
  declined: number;
  stillNeeded: number;
  /** confirmed + pending + stillNeeded: the slots this plan wants filled. */
  slots: number;
};

export type PcoSundayPlan = {
  id: string;
  title: string | null;
  seriesTitle: string | null;
  /** PCO's human date label, e.g. "December 6, 2026". */
  dates: string | null;
  /** ISO timestamp of the first service time. */
  sortDate: string | null;
  /** Service, rehearsal and other times on the plan, earliest first (ISO UTC). */
  serviceTimes: PcoServiceTime[];
};

export type PcoServiceTime = {
  kind: "service" | "rehearsal" | "other";
  name: string | null;
  startsAt: string;
  endsAt: string | null;
};

export type PcoSundayStatus =
  | "ok"
  | "disabled"
  | "not_configured"
  | "no_upcoming_plan"
  | "unavailable";

export type PcoSundayResult = {
  status: PcoSundayStatus;
  serviceTypeId: string;
  plan: PcoSundayPlan | null;
  teams: PcoSundayTeam[];
  /** Hub form teams in the config with no matching PCO team (e.g. not created in PCO yet). */
  unmatchedHubTeamIds: string[];
  /** ISO time the data was read from PCO; null when nothing was read. */
  fetchedAt: string | null;
};

export class PcoServicesUnavailableError extends Error {
  constructor(public readonly status?: number) {
    super(status ? `Planning Center Services unavailable (${status})` : "Planning Center Services unavailable");
    this.name = "PcoServicesUnavailableError";
  }
}

// --- JSON:API shapes (only the fields we read) -----------------------------

export type Ref = { type?: string; id?: string } | null | undefined;
export type Resource = {
  type?: string;
  id?: string;
  attributes?: Record<string, unknown>;
  relationships?: Record<string, { data?: Ref | Ref[] } | undefined>;
};
export type ListBody = { data?: Resource[]; included?: Resource[]; links?: { next?: string | null } };

export type PcoServicesRaw = {
  plans: ListBody;
  teams: ListBody;
  teamMembers: ListBody;
  neededPositions: ListBody;
};

// --- pure mapping ------------------------------------------------------------

/**
 * Must match migration 460's SQL normaliser:
 * lower(btrim(regexp_replace(regexp_replace(name, '\s*\([^)]*\)\s*$', ''), '\s+', ' ', 'g'))).
 * Postgres (ICU) \s is JS \s without U+FEFF and with U+0085, so FEFF stays an
 * ordinary character here too. Same order as the SQL: strip the trailing
 * paren, collapse whitespace, then trim spaces.
 */
const PG_SPACE = "(?:[^\\S\\uFEFF]|\\u0085)";
const TRAILING_PAREN = new RegExp(`${PG_SPACE}*\\([^)]*\\)${PG_SPACE}*$`);
const SPACE_RUN = new RegExp(`${PG_SPACE}+`, "g");

export function normalizePcoTeamName(value: string): string {
  return value.replace(TRAILING_PAREN, "").replace(SPACE_RUN, " ").replace(/^ +| +$/g, "").toLowerCase();
}

/** Public serve-form keys, by Hub serve-team slug. */
export type PcoPublicTeamKey = "tech" | "hospitality" | "intercession" | "ushers" | "kids-church" | "setup";
const PUBLIC_KEY_BY_HUB_TEAM: Readonly<Record<string, PcoPublicTeamKey>> = {
  "tech-team": "tech",
  hospitality: "hospitality",
  intercession: "intercession",
  welcoming: "ushers",
  "kids-church": "kids-church",
  "setup-and-set-down": "setup",
};

/** The Invite ?team= key for a team, or null when it isn't public or has no form team. */
export function pcoPublicTeamKey(hubTeamId: string | null, isPublic: boolean): PcoPublicTeamKey | null {
  if (!isPublic || !hubTeamId) return null;
  return PUBLIC_KEY_BY_HUB_TEAM[hubTeamId] ?? null;
}

const exactTeamName = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Match live PCO teams to config entries. Each config entry is claimed by at
 * most one PCO team: a pinned pcoTeamId first, then an exact name match, then a
 * name match ignoring a trailing "(...)", in PCO's team order. So "Ushers (Team 1)"
 * and "Ushers (Leaders only)" can't both inherit the Ushers mapping: only the
 * first gets it and the other stays unmapped and private.
 */
export function matchPcoTeamConfigs(
  rows: readonly Resource[],
  config: PcoSundaysConfig
): Map<string, PcoSundayTeamConfig> {
  const out = new Map<string, PcoSundayTeamConfig>();
  const claimed = new Set<PcoSundayTeamConfig>();
  const live = rows.filter((row) => row.id).map((row) => ({ id: String(row.id), name: str(row.attributes?.name) ?? "" }));
  const claim = (id: string, entry: PcoSundayTeamConfig | undefined) => {
    if (!entry || out.has(id) || claimed.has(entry)) return;
    out.set(id, entry);
    claimed.add(entry);
  };
  for (const team of live) claim(team.id, config.teams.find((e) => e.pcoTeamId && e.pcoTeamId === team.id));
  const free = (e: PcoSundayTeamConfig) => !e.pcoTeamId && !claimed.has(e);
  for (const team of live) {
    if (out.has(team.id) || !team.name) continue;
    claim(team.id, config.teams.find((e) => free(e) && exactTeamName(e.pcoTeamName) === exactTeamName(team.name)));
  }
  for (const team of live) {
    if (out.has(team.id) || !team.name) continue;
    const key = normalizePcoTeamName(team.name);
    claim(team.id, config.teams.find((e) => free(e) && normalizePcoTeamName(e.pcoTeamName) === key));
  }
  return out;
}

export function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function relId(resource: Resource, key: string): string | null {
  const data = resource.relationships?.[key]?.data;
  if (!data || Array.isArray(data)) return null;
  return data.id ? String(data.id) : null;
}

export function relIds(resource: Resource, key: string): string[] {
  const data = resource.relationships?.[key]?.data;
  if (!Array.isArray(data)) return [];
  return data.map((ref) => (ref?.id ? String(ref.id) : "")).filter(Boolean);
}

function emptyResult(status: PcoSundayStatus, serviceTypeId: string, fetchedAt: string | null = null): PcoSundayResult {
  return { status, serviceTypeId, plan: null, teams: [], unmatchedHubTeamIds: [], fetchedAt };
}

function serviceTimeKind(value: unknown): PcoServiceTime["kind"] {
  return value === "service" || value === "rehearsal" ? value : "other";
}

/** One PCO Plan row (plus its included PlanTime rows) as a Hub plan. No people. */
export function planFromResource(planRow: Resource, included: readonly Resource[]): PcoSundayPlan {
  const attrs = planRow.attributes ?? {};
  const timeIds = new Set(relIds(planRow, "plan_times"));
  const serviceTimes = included
    .filter((row) => row.type === "PlanTime" && row.id && timeIds.has(String(row.id)))
    .map((row): PcoServiceTime | null => {
      const startsAt = str(row.attributes?.starts_at);
      if (!startsAt) return null;
      return {
        kind: serviceTimeKind(row.attributes?.time_type),
        name: str(row.attributes?.name),
        startsAt,
        endsAt: str(row.attributes?.ends_at),
      };
    })
    .filter((time): time is PcoServiceTime => time !== null)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  return {
    id: String(planRow.id),
    title: str(attrs.title),
    seriesTitle: str(attrs.series_title),
    dates: str(attrs.dates),
    sortDate: str(attrs.sort_date),
    serviceTimes,
  };
}

/** Turn raw PCO responses into the Hub's plan summary. No network, no names. */
export function buildSundayPlan(
  raw: PcoServicesRaw,
  config: PcoSundaysConfig,
  fetchedAt: string
): PcoSundayResult {
  const planRow = (raw.plans.data ?? []).find((row) => row.id);
  if (!planRow) return emptyResult("no_upcoming_plan", config.serviceTypeId, fetchedAt);

  const plan = planFromResource(planRow, raw.plans.included ?? []);

  const positionNames = new Map<string, string>();
  for (const row of raw.teams.included ?? []) {
    if (row.type === "TeamPosition" && row.id) {
      const name = str(row.attributes?.name);
      if (name) positionNames.set(String(row.id), name);
    }
  }

  type Work = { team: PcoSundayTeam; byPosition: Map<string, PcoSundayPositionCounts>; order: number };
  const work = new Map<string, Work>();
  const configOrder = new Map<PcoSundayTeamConfig, number>();
  config.teams.forEach((entry, index) => configOrder.set(entry, index));

  const liveTeams = (raw.teams.data ?? []).filter((row) => row.id && !row.attributes?.archived_at && !row.attributes?.deleted_at);
  const matches = matchPcoTeamConfigs(liveTeams, config);

  const position = (entry: Work, name: string): PcoSundayPositionCounts => {
    const key = name.toLowerCase();
    let counts = entry.byPosition.get(key);
    if (!counts) {
      counts = { name, confirmed: 0, pending: 0, declined: 0, stillNeeded: 0, slots: 0 };
      entry.byPosition.set(key, counts);
    }
    return counts;
  };

  for (const row of liveTeams) {
    const name = str(row.attributes?.name) ?? "Team";
    const matched = matches.get(String(row.id)) ?? null;
    const entry: Work = {
      team: {
        pcoTeamId: String(row.id),
        name,
        hubTeamId: matched?.hubTeamId ?? null,
        // Unconfigured PCO teams stay private until someone maps them.
        isPublic: matched?.isPublic ?? false,
        publicKey: pcoPublicTeamKey(matched?.hubTeamId ?? null, matched?.isPublic ?? false),
        positions: [],
        confirmed: 0,
        pending: 0,
        declined: 0,
        stillNeeded: 0,
        slots: 0,
      },
      byPosition: new Map(),
      order: matched ? configOrder.get(matched)! : Number.MAX_SAFE_INTEGER,
    };
    for (const positionId of relIds(row, "team_positions")) {
      const positionName = positionNames.get(positionId);
      if (positionName) position(entry, positionName);
    }
    work.set(entry.team.pcoTeamId, entry);
  }

  for (const row of raw.teamMembers.data ?? []) {
    const entry = work.get(relId(row, "team") ?? "");
    if (!entry) continue;
    const counts = position(entry, str(row.attributes?.team_position_name) ?? "Unassigned");
    const status = String(row.attributes?.status ?? "").toUpperCase();
    if (status === "C") counts.confirmed += 1;
    else if (status === "D") counts.declined += 1;
    else counts.pending += 1;
  }

  for (const row of raw.neededPositions.data ?? []) {
    const entry = work.get(relId(row, "team") ?? "");
    if (!entry) continue;
    const quantity = Number(row.attributes?.quantity ?? 0);
    if (!Number.isFinite(quantity) || quantity <= 0) continue;
    position(entry, str(row.attributes?.team_position_name) ?? "Unassigned").stillNeeded += Math.floor(quantity);
  }

  const teams = [...work.values()]
    .sort((a, b) => a.order - b.order || a.team.name.localeCompare(b.team.name))
    .map(({ team, byPosition }) => {
      team.positions = [...byPosition.values()];
      for (const counts of team.positions) {
        counts.slots = counts.confirmed + counts.pending + counts.stillNeeded;
        team.confirmed += counts.confirmed;
        team.pending += counts.pending;
        team.declined += counts.declined;
        team.stillNeeded += counts.stillNeeded;
      }
      team.slots = team.confirmed + team.pending + team.stillNeeded;
      return team;
    });

  const matchedHub = new Set(teams.map((team) => team.hubTeamId).filter(Boolean));
  const unmatchedHubTeamIds = config.teams
    .map((entry) => entry.hubTeamId)
    .filter((id): id is string => Boolean(id) && !matchedHub.has(id));

  return { status: "ok", serviceTypeId: config.serviceTypeId, plan, teams, unmatchedHubTeamIds, fetchedAt };
}

// --- rate limit + fetch ------------------------------------------------------

export type Clock = { now: () => number; sleep: (ms: number) => Promise<void> };

export const realClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/** Sliding-window limiter, per process, under PCO's 100 requests / 20 s. */
export class PcoRateLimiter {
  private stamps: number[] = [];
  constructor(
    private readonly clock: Clock = realClock,
    private readonly max = PCO_RATE_MAX,
    private readonly windowMs = PCO_RATE_WINDOW_MS
  ) {}

  async take(): Promise<void> {
    const now = this.clock.now();
    this.stamps = this.stamps.filter((t) => now - t < this.windowMs);
    if (this.stamps.length >= this.max) {
      const wait = this.windowMs - (now - this.stamps[0]);
      if (wait > PCO_MAX_WAIT_MS) throw new PcoServicesUnavailableError(429);
      await this.clock.sleep(wait);
      return this.take();
    }
    this.stamps.push(now);
  }
}

export type PcoServicesDeps = {
  fetchImpl?: typeof fetch;
  clock?: Clock;
  limiter?: PcoRateLimiter;
};

function retryAfterMs(response: Response): number | null {
  const header = response.headers.get("retry-after");
  if (!header) return null;
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : null;
}

export async function pcoGet(url: string, auth: string, deps: Required<PcoServicesDeps>): Promise<ListBody> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await deps.limiter.take();
    let response: Response;
    try {
      response = await deps.fetchImpl(url, {
        method: "GET",
        headers: { Authorization: auth, Accept: "application/vnd.api+json" },
        cache: "no-store",
        signal: AbortSignal.timeout(PCO_SERVICES_FETCH_TIMEOUT_MS),
      });
    } catch (error) {
      console.error("[missio-pco-services] request failed", error instanceof Error ? error.name : "network");
      throw new PcoServicesUnavailableError();
    }
    if (response.status === 429 && attempt === 0) {
      const wait = retryAfterMs(response) ?? PCO_RATE_WINDOW_MS;
      if (wait <= PCO_MAX_WAIT_MS) {
        await deps.clock.sleep(wait);
        continue;
      }
    }
    if (!response.ok) {
      console.error(`[missio-pco-services] request failed (${response.status})`);
      throw new PcoServicesUnavailableError(response.status);
    }
    return (await response.json()) as ListBody;
  }
  throw new PcoServicesUnavailableError(429);
}

/** GET a list, following links.next up to a few pages. Only PCO URLs under `origin` are followed. */
export async function pcoGetAll(
  url: string,
  auth: string,
  deps: Required<PcoServicesDeps>,
  origin: string = PCO_SERVICES
): Promise<ListBody> {
  const data: Resource[] = [];
  const included: Resource[] = [];
  let next: string | null = url;
  for (let page = 0; next && page < PCO_MAX_PAGES; page += 1) {
    if (!next.startsWith(`${origin}/`)) break;
    const body = await pcoGet(next, auth, deps);
    data.push(...(body.data ?? []));
    included.push(...(body.included ?? []));
    next = body.links?.next ?? null;
  }
  return { data, included };
}

/** The four GETs behind one plan summary (one more per extra page). */
export async function fetchSundayRaw(
  serviceTypeId: string,
  auth: string,
  deps: PcoServicesDeps = {}
): Promise<PcoServicesRaw> {
  const full: Required<PcoServicesDeps> = {
    fetchImpl: deps.fetchImpl ?? fetch,
    clock: deps.clock ?? realClock,
    limiter: deps.limiter ?? sharedLimiter,
  };
  const st = `${PCO_SERVICES}/service_types/${encodeURIComponent(serviceTypeId)}`;
  const plans = await pcoGet(`${st}/plans?filter=future&order=sort_date&per_page=1&include=plan_times`, auth, full);
  const planId = plans.data?.find((row) => row.id)?.id;
  if (!planId) return { plans, teams: {}, teamMembers: {}, neededPositions: {} };
  const plan = `${st}/plans/${encodeURIComponent(String(planId))}`;
  const [teams, teamMembers, neededPositions] = await Promise.all([
    pcoGetAll(`${st}/teams?include=team_positions&per_page=100`, auth, full),
    pcoGetAll(`${plan}/team_members?per_page=100`, auth, full),
    pcoGetAll(`${plan}/needed_positions?per_page=100`, auth, full),
  ]);
  return { plans, teams, teamMembers, neededPositions };
}

// --- cached loader -------------------------------------------------------------

/** One limiter per process for every PCO read (plan summary and rosters). */
export const sharedLimiter = new PcoRateLimiter();
const cache = new Map<string, { expires: number; result: PcoSundayResult }>();
const inflight = new Map<string, Promise<PcoSundayResult>>();

/** Test hook. */
export function resetPcoSundayCache(): void {
  cache.clear();
  inflight.clear();
}

export type LoadSundayOptions = PcoServicesDeps & {
  config?: PcoSundaysConfig;
  /** Override isPcoSundaysEnabled(options.env). Tests only. */
  enabled?: boolean;
  env?: Readonly<Record<string, string | undefined>>;
  /** Client for the config read when no config is passed. Defaults to the service role. */
  configDb?: ConfigClient;
};

/**
 * Next Missio Sunday plan with team/position counts. Uses options.config, or
 * the missio_pco_* tables, or the code default, in that order. Never throws: every
 * failure becomes a non-"ok" status with an empty plan.
 */
export async function loadMissioSundayPlan(options: LoadSundayOptions = {}): Promise<PcoSundayResult> {
  const enabled = options.enabled ?? isPcoSundaysEnabled(options.env);
  if (!enabled) return emptyResult("disabled", (options.config ?? DEFAULT_PCO_SUNDAYS_CONFIG).serviceTypeId);

  const auth = pcoBasicAuth(options.env ?? process.env);
  if (!auth) {
    console.error("[missio-pco-services] PCO_SUNDAYS_ENABLED is on but PCO_APP_ID or PCO_SECRET is missing");
    return emptyResult("not_configured", (options.config ?? DEFAULT_PCO_SUNDAYS_CONFIG).serviceTypeId);
  }
  // Without an explicit config, read Hub Data's tables (code default only while
  // they don't exist; any other read failure is "unavailable", never the default).
  const config = options.config ?? (await loadPcoSundaysConfig(options.configDb));
  if (!config) return emptyResult("unavailable", DEFAULT_PCO_SUNDAYS_CONFIG.serviceTypeId);

  const clock = options.clock ?? realClock;
  const key = `${config.serviceTypeId}:${JSON.stringify(config.teams)}`;
  const hit = cache.get(key);
  // Callers get their own copy: cached and shared in-flight results are never handed out by reference.
  if (hit && hit.expires > clock.now()) return structuredClone(hit.result);
  const pending = inflight.get(key);
  if (pending) return structuredClone(await pending);

  const run = (async () => {
    try {
      const raw = await fetchSundayRaw(config.serviceTypeId, auth, { ...options, clock });
      const result = buildSundayPlan(raw, config, new Date(clock.now()).toISOString());
      cache.set(key, { expires: clock.now() + PCO_SUNDAY_CACHE_TTL_MS, result });
      return result;
    } catch (error) {
      if (!(error instanceof PcoServicesUnavailableError)) {
        console.error("[missio-pco-services] unexpected error", error instanceof Error ? error.name : "unknown");
      }
      const result = emptyResult("unavailable", config.serviceTypeId);
      cache.set(key, { expires: clock.now() + PCO_SUNDAY_FAILURE_TTL_MS, result });
      return result;
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, run);
  return structuredClone(await run);
}
