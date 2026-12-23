/**
 * Local Auth + PostgREST stand-in for Playwright. Placeholder keys only.
 * Never talks to production Supabase.
 */
import http from "node:http";
import { URL } from "node:url";
import {
  CAMPAIGN_ID,
  CONNECT_TOKEN,
  DEPT,
  HOUSEHOLD_ID,
  IDENTITY_ID,
  L10_TEAM_ID,
  LABEL_ID,
  ROLE_ID,
  USER_ID,
} from "./ids.mjs";

const PORT = Number(process.env.E2E_SUPABASE_PORT || 54321);

function b64url(obj) {
  return Buffer.from(JSON.stringify(obj)).toString("base64url");
}

export function fakeJwt(sub = USER_ID) {
  const header = b64url({ alg: "HS256", typ: "JWT" });
  const payload = b64url({
    sub,
    role: "authenticated",
    aud: "authenticated",
    exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24,
    iat: Math.floor(Date.now() / 1000),
  });
  return `${header}.${payload}.e2e`;
}

const ACCESS_TOKEN = fakeJwt();

const USER = {
  id: USER_ID,
  aud: "authenticated",
  role: "authenticated",
  email: "qa.staff@example.test",
  email_confirmed_at: "2026-01-01T00:00:00Z",
  app_metadata: { provider: "email" },
  user_metadata: {},
  created_at: "2026-01-01T00:00:00Z",
};

const PROFILE = {
  id: USER_ID,
  first_name: "QA",
  last_name: "Staff",
  preferred_name: "QA",
  display_name: "QA Staff",
  email: "qa.staff@example.test",
  is_active: true,
  signup_type: null,
  gender: "female",
  marital_status: "single",
  date_of_birth: "1990-01-15",
  nationality: "South Africa",
  department: "prayer_and_worship",
  phone: "+27820000000",
  country: "South Africa",
  address_line_1: "1 Test Street",
  city: "Potchefstroom",
  province: "North West",
  postal_code: "2520",
  emergency_contact_name: "Test Contact",
  emergency_contact_phone: "+27820000001",
  emergency_contact_relationship: "friend",
  health_insurance_provider: "Discovery",
  health_insurance_policy_number: "POL-E2E-1",
  health_insurance_expiry_date: "2027-12-31",
  health_insurance_no_expiry: false,
  passport_country: "South Africa",
  passport_number: "E2E000001",
  passport_expiry_date: "2030-01-01",
  is_international: false,
  household_id: HOUSEHOLD_ID,
  pending_household_id: null,
  household_link_declined_at: null,
  color_scheme: "light",
  job_title: "QA",
};

function ministry(row, sort) {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: `${row.name} department`,
    purpose: `${row.name} serves the base.`,
    is_active: true,
    ministry_type: "main",
    sort_order: sort,
    cluster: row.slug === "hulk" ? "outward" : row.slug === "operations" ? "backbone" : "inward",
    parent_id: null,
  };
}

const TABLES = {
  users: [PROFILE],
  households: [{ id: HOUSEHOLD_ID, has_children: false }],
  household_members: [],
  user_roles: [
    {
      user_id: USER_ID,
      role_id: ROLE_ID,
      scope_type: null,
      scope_id: null,
      roles: { name: "super_admin" },
    },
  ],
  user_permissions: [
    {
      user_id: USER_ID,
      scope_type: null,
      scope_id: null,
      permissions: { module: "prayer-room", key: "prayer_room.evaluate" },
    },
    {
      user_id: USER_ID,
      scope_type: null,
      scope_id: null,
      permissions: { module: "prayer-room", key: "prayer_room.manage" },
    },
  ],
  role_permissions: [],
  staff_ministries: [
    ministry(DEPT.prayer, 1),
    ministry(DEPT.hulc, 2),
    ministry(DEPT.operations, 3),
    ministry(DEPT.leadership, 4),
    ministry(DEPT.finance, 5),
  ],
  staff_ministry_aliases: [],
  staff_ministry_members: [
    {
      staff_ministry_id: DEPT.prayer.id,
      user_id: USER_ID,
      member_role: "leader",
      is_point_leader: true,
      status: "active",
    },
    {
      staff_ministry_id: DEPT.hulc.id,
      user_id: USER_ID,
      member_role: "leader",
      is_point_leader: false,
      status: "active",
    },
  ],
  services: [
    { service_key: "prayer_room", label: "Prayer room", admin_href: "/prayer-room", created_at: "2026-01-01T00:00:00Z" },
    { service_key: "song_library", label: "Song Library", admin_href: "/song-library", created_at: "2026-01-01T00:00:00Z" },
    { service_key: "communications", label: "Communications", admin_href: "/communications", created_at: "2026-01-01T00:00:00Z" },
    { service_key: "contacts", label: "Contacts", admin_href: "/contacts", created_at: "2026-01-01T00:00:00Z" },
    { service_key: "spaces", label: "Spaces", admin_href: "/bookings/spaces", created_at: "2026-01-01T00:00:00Z" },
  ],
  service_owners: [
    {
      id: "s1",
      service_key: "prayer_room",
      staff_ministry_id: DEPT.prayer.id,
      capability: "own",
      member_role: "leader",
      any_point_leader: false,
      open_to_all: false,
      admin_href: "/prayer-room",
      created_at: "2026-01-01T00:00:00Z",
    },
    {
      id: "s2",
      service_key: "song_library",
      staff_ministry_id: DEPT.prayer.id,
      capability: "own",
      member_role: "leader",
      any_point_leader: false,
      open_to_all: false,
      admin_href: "/song-library",
      created_at: "2026-01-01T00:00:00Z",
    },
  ],
  rocks: [],
  department_budget_links: [],
  finance_projects: [],
  okr_cycles: [{ id: "cycle-2026", name: "2026", slug: "2026", is_current: true }],
  okr_objectives: [],
  okr_key_results: [],
  l10_teams: [
    {
      id: L10_TEAM_ID,
      department_id: DEPT.prayer.id,
      slug: "pw-l10",
      name: "P&W L10",
      is_active: true,
      meeting_weekday: 4,
      meeting_time: "09:00:00",
      meeting_timezone: "Africa/Johannesburg",
      facilitator_id: USER_ID,
      slack_channel_id: null,
      recap_source_team_id: null,
      sort_order: 1,
    },
  ],
  prayer_room_members: [{ user_id: USER_ID, status: "active", is_evaluator: true, is_coordinator: true }],
  prayer_room_qualifications: [{ user_id: USER_ID, seat_type_id: "seat-lead", state: "signed_off" }],
  campaigns: [
    {
      id: CAMPAIGN_ID,
      name: "December partners letter",
      subject: "A note from the base",
      preview_text: "Short update",
      status: "draft",
      scheduled_at: null,
      sent_at: null,
      created_at: "2026-12-01T00:00:00Z",
      sending_identity_id: IDENTITY_ID,
      body_source: { blocks: [{ id: "b1", type: "paragraph", text: "Hello friends," }] },
      campaign_labels: [{ labels: { id: LABEL_ID, slug: "partners", name: "Ministry Partner", color: null } }],
      sending_identities: {
        id: IDENTITY_ID,
        slug: "ffsa",
        display_name: "Fire & Fragrance SA",
        from_email: "hello@example.test",
        from_name: "FFSA",
        provider: "resend",
      },
    },
  ],
  campaign_labels: [{ campaign_id: CAMPAIGN_ID, label_id: LABEL_ID }],
  campaign_contacts: [],
  sending_identities: [
    {
      id: IDENTITY_ID,
      slug: "ffsa",
      display_name: "Fire & Fragrance SA",
      from_email: "hello@example.test",
      from_name: "FFSA",
      provider: "resend",
      is_active: true,
    },
  ],
  labels: [{ id: LABEL_ID, slug: "partners", name: "Ministry Partner", color: null, is_active: true, public_subscribe: false }],
  v_campaign_audience: [{ campaign_id: CAMPAIGN_ID, contact_id: "c1" }, { campaign_id: CAMPAIGN_ID, contact_id: "c2" }],
  contacts: [],
  consent_agreements: [],
  consent_records: [],
  hulc_roles: [],
  list_options: [],
};

const TRUE_RPCS = new Set([
  "is_admin",
  "has_equipment_access",
  "user_can_use_service",
  "can_moderate_evangelism",
  "dept_is_ministry_member",
  "dept_can_read_rock",
  "dept_can_read_budget",
  "dept_can_write_budget",
  "dept_can_write_rock",
  "leave_caller_is_admin",
  "song_library_can_manage",
  "pw_can_access_songwriting",
  "hulc_caller_has_role",
]);

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw) return resolve(null);
      try {
        resolve(JSON.parse(raw));
      } catch {
        resolve(raw);
      }
    });
  });
}

function send(res, status, body, headers = {}) {
  const payload = body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "*",
    "Access-Control-Allow-Methods": "GET,POST,PATCH,PUT,DELETE,HEAD,OPTIONS",
    ...headers,
  });
  res.end(payload);
}

function getPath(row, path) {
  return path.split(".").reduce((acc, key) => (acc == null ? acc : acc[key]), row);
}

function matchFilter(row, key, raw) {
  if (key === "select" || key === "order" || key === "limit" || key === "offset" || key === "or" || key === "and") {
    return true;
  }
  const value = decodeURIComponent(raw);
  const cell = getPath(row, key);
  if (value.startsWith("eq.")) return String(cell) === value.slice(3);
  if (value.startsWith("neq.")) return String(cell) !== value.slice(4);
  if (value === "is.null") return cell == null;
  if (value === "is.true") return cell === true;
  if (value === "is.false") return cell === false;
  if (value.startsWith("in.(") && value.endsWith(")")) {
    const items = value
      .slice(4, -1)
      .split(",")
      .map((s) => s.replace(/^"|"$/g, ""));
    return items.includes(String(cell));
  }
  if (value.startsWith("cs.")) return true;
  return true;
}

function applyQuery(rows, searchParams) {
  let out = rows.slice();
  for (const [key, raw] of searchParams.entries()) {
    out = out.filter((row) => matchFilter(row, key, raw));
  }
  const order = searchParams.get("order");
  if (order) {
    const [col, dir] = order.split(".");
    out.sort((a, b) => {
      const av = getPath(a, col);
      const bv = getPath(b, col);
      if (av === bv) return 0;
      const cmp = av > bv ? 1 : -1;
      return dir === "desc" ? -cmp : cmp;
    });
  }
  const offset = Number(searchParams.get("offset") || 0);
  const limit = searchParams.get("limit");
  if (offset) out = out.slice(offset);
  if (limit) out = out.slice(0, Number(limit));
  return out;
}

function wantsObject(req) {
  const accept = String(req.headers.accept || "");
  return accept.includes("application/vnd.pgrst.object+json");
}

function handleRest(req, res, url) {
  const parts = url.pathname.replace(/^\/rest\/v1\/?/, "").split("/").filter(Boolean);
  if (parts[0] === "rpc") {
    const fn = parts[1];
    if (fn === "ensure_household") return send(res, 200, HOUSEHOLD_ID);
    if (fn === "legal_any_access") return send(res, 200, false);
    if (TRUE_RPCS.has(fn) || fn) return send(res, 200, true);
    return send(res, 200, true);
  }

  const table = parts[0];
  const rows = TABLES[table] ?? [];
  const filtered = applyQuery(rows, url.searchParams);
  const prefer = String(req.headers.prefer || "");
  const countExact = prefer.includes("count=exact");
  const headers = {};
  if (countExact) {
    headers["Content-Range"] = filtered.length ? `0-${filtered.length - 1}/${filtered.length}` : `*/0`;
  }

  if (req.method === "HEAD") {
    res.writeHead(200, { ...headers, "Content-Type": "application/json" });
    return res.end();
  }

  if (req.method !== "GET") {
    return send(res, 200, filtered[0] ?? {}, headers);
  }

  if (wantsObject(req)) {
    if (filtered.length === 1) return send(res, 200, filtered[0], headers);
    if (filtered.length === 0) {
      return send(res, 406, { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" }, headers);
    }
    return send(res, 406, { code: "PGRST116", message: "multiple rows" }, headers);
  }
  return send(res, 200, filtered, headers);
}

function handleAuth(req, res, url) {
  if (url.pathname === "/auth/v1/health" || url.pathname === "/auth/v1/settings") {
    return send(res, 200, { ok: true });
  }
  if (url.pathname === "/auth/v1/user") {
    const auth = String(req.headers.authorization || "");
    if (!auth.toLowerCase().startsWith("bearer ")) {
      return send(res, 401, { message: "No session" });
    }
    return send(res, 200, USER);
  }
  if (url.pathname === "/auth/v1/token") {
    return send(res, 200, {
      access_token: ACCESS_TOKEN,
      refresh_token: "e2e-refresh",
      expires_in: 86400,
      expires_at: Math.floor(Date.now() / 1000) + 86400,
      token_type: "bearer",
      user: USER,
    });
  }
  if (url.pathname === "/auth/v1/logout") return send(res, 204, "");
  return send(res, 200, {});
}

export function startMockSupabase(port = PORT) {
  const server = http.createServer(async (req, res) => {
    if (req.method === "OPTIONS") return send(res, 204, "");
    const url = new URL(req.url || "/", `http://127.0.0.1:${port}`);
    if (url.pathname.startsWith("/auth/v1")) return handleAuth(req, res, url);
    if (url.pathname.startsWith("/rest/v1")) {
      if (req.method !== "GET" && req.method !== "HEAD") await readBody(req);
      return handleRest(req, res, url);
    }
    if (url.pathname === "/health") return send(res, 200, { ok: true, token: CONNECT_TOKEN });
    return send(res, 404, { message: `no mock for ${url.pathname}` });
  });

  return new Promise((resolve, reject) => {
    server.listen(port, "127.0.0.1", () => resolve({ server, port, accessToken: ACCESS_TOKEN, user: USER }));
    server.on("error", reject);
  });
}

const isDirect = process.argv[1] && process.argv[1].endsWith("mock-supabase.mjs");
if (isDirect) {
  startMockSupabase().then(() => {
    console.log(`mock supabase on http://127.0.0.1:${PORT}`);
  });
}
