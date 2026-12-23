import "server-only";

// OPS Building Access: the Olarm client (r8: live, replacing the mock).
//
// Olarm public API v4 (sources in the PR body: Olarm's own Python client
// OlarmTech/olarmflowclient-python and their Home Assistant integration
// OlarmTech/hacs-olarm):
//   GET  https://api.olarm.com/api/v4/devices/{deviceId}
//        → deviceState.areas[i] (area i+1's state string),
//          deviceProfile.areasLabels[i] (its name in the Olarm app)
//   POST https://api.olarm.com/api/v4/devices/{deviceId}/actions
//        { "actionCmd": "area-arm" | "area-stay" | "area-sleep" | "area-disarm",
//          "actionNum": <area, 1-based> }
//   Authorization: Bearer <OLARM_API_TOKEN>
//
// SERVER ONLY. The token is read from the environment inside this module,
// sent only in the Authorization header to api.olarm.com, never returned,
// logged, put in an error message or sent to the browser. Redirects are
// refused so the header can't follow one somewhere else.
//
// Configuration is env only (nothing on Vercel is set by this PR):
//   OLARM_API_TOKEN  the API token from the Olarm user portal
//   OLARM_DEVICE_ID  the device's id (GET /devices lists it)
//   OLARM_AREAS      which areas the Hub may control, 1-based, e.g. the FFSA
//                    base panel (OLARM_DEVICE_ID 3663ccf6-1b91-4e94-aaa5-31cadf0a95ff, all 4 areas):
//                    "1:Auditorium,2:Office,3:Prayer Room,4:Coffee Shop"
//                    — or just "1,2,3,4" to use the names from the Olarm
//                    app (deviceProfile.areasLabels)
// Missing or invalid → "Alarm not connected yet" and no call is ever made.
//
// Where it runs (an allow-list, r8): live only when VERCEL_ENV is exactly
// "production" AND all three are valid; the in-memory mock only where demo
// mode is allowed (a Vercel preview or local dev); everything else is off.

import { demoModeAllowed, isProductionEnv } from "./demo";
import { ALARM_AREAS } from "./config";
import type { AlarmAreaState, AlarmCommand, AlarmControl, AlarmState } from "./types";

type Env = NodeJS.ProcessEnv | Record<string, string | undefined>;
type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export const OLARM_API_BASE = "https://api.olarm.com/api/v4";
export const OLARM_ENV = { token: "OLARM_API_TOKEN", deviceId: "OLARM_DEVICE_ID", areas: "OLARM_AREAS" } as const;
export const OLARM_TIMEOUT_MS = 8000;
/** Olarm needs a moment to report the new state after an action. */
export const OLARM_READBACK_DELAY_MS = 4000;
/** Olarm panels have at most 8 areas / partitions. */
export const OLARM_MAX_AREAS = 8;

/** Olarm's action names (olarmflowclient send_device_area_*). */
export const OLARM_ACTION: Record<AlarmCommand, string> = {
  arm: "area-arm",
  stay: "area-stay",
  sleep: "area-sleep",
  disarm: "area-disarm",
};

/** What a command should leave the area showing. Exit/entry delay counts for arming. */
export const EXPECTED_AFTER: Record<AlarmCommand, readonly AlarmState[]> = {
  arm: ["armed", "pending"],
  stay: ["stay", "pending"],
  sleep: ["sleep", "pending"],
  disarm: ["disarmed", "notready"],
};

/** Olarm area state strings (hacs-olarm's state map) → ours. Anything else is "unknown". */
export function mapOlarmAreaState(raw: unknown): AlarmState {
  if (typeof raw !== "string") return "unknown";
  const s = raw.trim().toLowerCase();
  if (s === "arm") return "armed";
  if (s === "disarm") return "disarmed";
  if (s === "notready") return "notready";
  if (s === "stay" || /^stayarm[1-4]$/.test(s)) return "stay";
  if (s === "sleep") return "sleep";
  if (/^(partarm|customarm)[1-4]$/.test(s)) return "partial";
  if (s === "entrydelay" || s === "exitdelay" || s === "countdown") return "pending";
  if (s === "alarm" || s === "emergency" || s === "fire" || s === "medical") return "alarm";
  return "unknown";
}

// ── Configuration ───────────────────────────────────────────

export type AreaConfig = { num: number; label: string | null };

/** "1:Main building,2:Offices" or "1,2". Null when empty or anything is off. */
export function parseOlarmAreas(raw: string | undefined | null): AreaConfig[] | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const out: AreaConfig[] = [];
  for (const part of raw.split(",")) {
    const m = /^\s*(\d{1,2})\s*(?::\s*(.*?)\s*)?$/.exec(part);
    if (!m) return null;
    const num = Number(m[1]);
    if (!Number.isInteger(num) || num < 1 || num > OLARM_MAX_AREAS || out.some((a) => a.num === num)) return null;
    const label = (m[2] ?? "").replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 60).trim();
    out.push({ num, label: label || null });
  }
  return out.length ? out : null;
}

type OlarmConfig = { token: string; deviceId: string; areas: AreaConfig[] };

function olarmConfig(env: Env): OlarmConfig | null {
  const token = (env[OLARM_ENV.token] ?? "").trim();
  const deviceId = (env[OLARM_ENV.deviceId] ?? "").trim();
  const areas = parseOlarmAreas(env[OLARM_ENV.areas]);
  if (token.length < 8 || token.length > 1024 || /\s/.test(token)) return null;
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(deviceId)) return null;
  if (!areas) return null;
  return { token, deviceId, areas };
}

/** Are all three Olarm env vars present and valid? (Never says which value.) */
export function olarmConfigured(env: Env = process.env): boolean {
  return olarmConfig(env) !== null;
}

/** What the alarm screen may do on this deployment. An allow-list. */
export function alarmControlFor(env: Env = process.env): AlarmControl {
  if (env.VERCEL_ENV === "production") return olarmConfigured(env) ? "live" : "off";
  if (isProductionEnv(env)) return "off";
  if (demoModeAllowed(env)) return "mock";
  return "off";
}

/** The areas the Hub may control here: OLARM_AREAS live, the demo areas in the mock, none when off. */
export function alarmAreasFor(env: Env = process.env): AreaConfig[] {
  const control = alarmControlFor(env);
  if (control === "live") return olarmConfig(env)!.areas;
  if (control === "mock") return ALARM_AREAS.map((a) => ({ num: a.num, label: a.label }));
  return [];
}

// ── Client ──────────────────────────────────────────────────

export type OlarmFailureKind = "auth" | "rate_limited" | "timeout" | "network" | "http" | "bad_response" | "bad_area";
export type OlarmFailure = { ok: false; kind: OlarmFailureKind; status: number | null };
export type OlarmAreaReading = { num: number; state: AlarmState; raw: string; label: string | null };
export type OlarmRead = { ok: true; status: number; areas: OlarmAreaReading[] } | OlarmFailure;
export type OlarmSend = { ok: true; status: number } | OlarmFailure;

export interface OlarmClient {
  readonly mock: boolean;
  /** One GET of the device: every area's state and name. */
  readState(): Promise<OlarmRead>;
  /** One POST: an action on one area (1-based). A 200 is NOT proof it happened: read the state back. */
  action(command: AlarmCommand, area: number): Promise<OlarmSend>;
}

/** Safe words for the log (never the token, never Olarm's raw body). */
export function olarmFailureDetail(f: OlarmFailure): string {
  const code = f.status ? ` (HTTP ${f.status})` : "";
  switch (f.kind) {
    case "auth":
      return `Olarm refused the API token${code}`;
    case "rate_limited":
      return `Olarm rate-limited the Hub${code}`;
    case "timeout":
      return `No answer from Olarm within ${OLARM_TIMEOUT_MS / 1000} s`;
    case "network":
      return "Couldn't reach Olarm";
    case "bad_response":
      return `Olarm answered with something unexpected${code}`;
    case "bad_area":
      return "Area outside 1–8";
    default:
      return `Olarm error${code}`;
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** The real client. `fetchImpl` is for tests (never the real API in tests). */
export function createOlarmClient(
  cfg: { token: string; deviceId: string },
  deps: { fetch?: FetchLike; timeoutMs?: number } = {}
): OlarmClient {
  const doFetch: FetchLike = deps.fetch ?? ((input, init) => fetch(input, init));
  const timeoutMs = deps.timeoutMs ?? OLARM_TIMEOUT_MS;
  const devicePath = `${OLARM_API_BASE}/devices/${encodeURIComponent(cfg.deviceId)}`;

  async function call(method: "GET" | "POST", url: string, body?: unknown): Promise<{ ok: true; status: number; json: unknown } | OlarmFailure> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await doFetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${cfg.token}`,
          Accept: "application/json",
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: ctrl.signal,
        redirect: "error",
        cache: "no-store",
      });
      if (res.status === 401 || res.status === 403) return { ok: false, kind: "auth", status: res.status };
      if (res.status === 429) return { ok: false, kind: "rate_limited", status: res.status };
      if (!res.ok) return { ok: false, kind: "http", status: res.status };
      const text = await res.text();
      let json: unknown = null;
      if (text) {
        try {
          json = JSON.parse(text);
        } catch {
          json = null;
        }
      }
      return { ok: true, status: res.status, json };
    } catch (e) {
      const aborted = ctrl.signal.aborted || (e instanceof Error && e.name === "AbortError");
      return { ok: false, kind: aborted ? "timeout" : "network", status: null };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    mock: false,
    async readState() {
      const r = await call("GET", devicePath);
      if (!r.ok) return r;
      const root = isRecord(r.json) && isRecord(r.json.data) ? r.json.data : r.json;
      const states = isRecord(root) && isRecord(root.deviceState) ? root.deviceState.areas : undefined;
      if (!Array.isArray(states)) return { ok: false, kind: "bad_response", status: r.status };
      const labels = isRecord(root) && isRecord(root.deviceProfile) && Array.isArray(root.deviceProfile.areasLabels) ? root.deviceProfile.areasLabels : [];
      return {
        ok: true,
        status: r.status,
        areas: states.slice(0, OLARM_MAX_AREAS).map((raw, i) => ({
          num: i + 1,
          state: mapOlarmAreaState(raw),
          raw: typeof raw === "string" ? raw.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 30) || "?" : "?",
          label: typeof labels[i] === "string" && labels[i].trim() ? String(labels[i]).trim().slice(0, 60) : null,
        })),
      };
    },
    async action(command, area) {
      if (!Number.isInteger(area) || area < 1 || area > OLARM_MAX_AREAS) return { ok: false, kind: "bad_area", status: null };
      const r = await call("POST", `${devicePath}/actions`, { actionCmd: OLARM_ACTION[command], actionNum: area });
      return r.ok ? { ok: true, status: r.status } : r;
    },
  };
}

const MOCK_AFTER: Record<AlarmCommand, AlarmState> = { arm: "armed", disarm: "disarmed", stay: "stay", sleep: "sleep" };
const MOCK_RAW: Record<AlarmState, string> = {
  armed: "arm", disarmed: "disarm", notready: "notready", stay: "stay", sleep: "sleep", partial: "partarm1", pending: "countdown", alarm: "alarm", unknown: "unknown",
};

/** In-memory alarm for the demo preview and tests. Never touches the network. */
export function createMockOlarmClient(initial: Record<number, AlarmState> = {}, areaCount = ALARM_AREAS.length): OlarmClient {
  const states = new Map<number, AlarmState>(Object.entries(initial).map(([k, v]) => [Number(k), v]));
  return {
    mock: true,
    async readState() {
      const n = Math.max(areaCount, ...states.keys(), 0);
      return {
        ok: true,
        status: 200,
        areas: Array.from({ length: n }, (_, i) => {
          const state = states.get(i + 1) ?? "unknown";
          return { num: i + 1, state, raw: MOCK_RAW[state], label: null };
        }),
      };
    },
    async action(command, area) {
      if (!Number.isInteger(area) || area < 1 || area > OLARM_MAX_AREAS) return { ok: false, kind: "bad_area", status: null };
      states.set(area, MOCK_AFTER[command]);
      return { ok: true, status: 200 };
    },
  };
}

/** Live client, the demo mock, or null (not connected: no call is made). */
export function getOlarmClient(
  initial?: Record<number, AlarmAreaState["state"]>,
  env: Env = process.env,
  deps: { fetch?: FetchLike } = {}
): OlarmClient | null {
  const control = alarmControlFor(env);
  if (control === "live") {
    const cfg = olarmConfig(env)!;
    return createOlarmClient({ token: cfg.token, deviceId: cfg.deviceId }, deps);
  }
  if (control === "mock") return createMockOlarmClient(initial);
  return null;
}
