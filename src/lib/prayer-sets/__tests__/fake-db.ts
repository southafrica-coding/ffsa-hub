// A small in-memory stand-in for the supabase-js query builder, for the
// prayer-set service and route tests. It supports exactly the calls the
// prayer-set services make (select/insert/update/upsert/delete with eq, in,
// is, not-is-null, order, limit, single/maybeSingle, rpc) and applies column
// projection, so a test can prove a column (carry_over_notes) is not returned.
// No network, no real database.

type Row = Record<string, unknown>;
type Filter = (r: Row) => boolean;
type Unique = { table: string; cols: string[]; where?: (r: Row) => boolean };

export type FakeDbOptions = {
  tables?: Record<string, Row[]>;
  rpc?: Record<string, (args?: unknown) => { data: unknown; error: unknown } | unknown>;
  uniques?: Unique[];
  defaults?: Record<string, Row>;
  /** Make one table/op fail: e.g. { "prayer_set_slots:insert": { code: "23514", message: "x" } } */
  failures?: Record<string, { code?: string; message: string }>;
  user?: { id: string } | null;
};

let seq = 0;
export function fakeId(): string {
  seq += 1;
  const hex = seq.toString(16).padStart(12, "0");
  return `00000000-0000-4000-8000-${hex}`;
}

function project(row: Row, cols: string | undefined): Row {
  if (!cols || cols.trim() === "*" || cols.includes("(")) return { ...row };
  const out: Row = {};
  for (const c of cols.split(",").map((s) => s.trim()).filter(Boolean)) out[c] = row[c] ?? null;
  return out;
}

export function createFakeDb(opts: FakeDbOptions = {}) {
  const tables: Record<string, Row[]> = {};
  for (const [k, v] of Object.entries(opts.tables ?? {})) tables[k] = v.map((r) => ({ ...r }));
  const calls: { table: string; op: string; payload?: unknown; filters: number }[] = [];
  const rpcCalls: string[] = [];

  function table(name: string): Row[] {
    if (!tables[name]) tables[name] = [];
    return tables[name];
  }

  function violates(name: string, row: Row, ignore?: Row): boolean {
    for (const u of opts.uniques ?? []) {
      if (u.table !== name) continue;
      if (u.where && !u.where(row)) continue;
      const clash = table(name).some(
        (r) => r !== ignore && (!u.where || u.where(r)) && u.cols.every((c) => r[c] === row[c] && row[c] !== null && row[c] !== undefined)
      );
      if (clash) return true;
    }
    return false;
  }

  function builder(name: string) {
    let op: "select" | "insert" | "update" | "upsert" | "delete" = "select";
    let payload: Row | Row[] | undefined;
    let upsertOpts: { onConflict?: string; ignoreDuplicates?: boolean } | undefined;
    let cols: string | undefined;
    let returning = false;
    const filters: Filter[] = [];
    let orderBy: { col: string; asc: boolean } | null = null;
    let limitN: number | null = null;
    let mode: "many" | "single" | "maybe" = "many";

    const api = {
      select(c?: string) {
        cols = c;
        if (op !== "select") returning = true;
        return api;
      },
      insert(p: Row | Row[]) {
        op = "insert";
        payload = p;
        return api;
      },
      update(p: Row) {
        op = "update";
        payload = p;
        return api;
      },
      upsert(p: Row | Row[], o?: { onConflict?: string; ignoreDuplicates?: boolean }) {
        op = "upsert";
        payload = p;
        upsertOpts = o;
        return api;
      },
      delete() {
        op = "delete";
        return api;
      },
      eq(c: string, v: unknown) {
        filters.push((r) => r[c] === v);
        return api;
      },
      neq(c: string, v: unknown) {
        filters.push((r) => r[c] !== v);
        return api;
      },
      in(c: string, vs: unknown[]) {
        filters.push((r) => vs.includes(r[c]));
        return api;
      },
      is(c: string, v: unknown) {
        filters.push((r) => (v === null ? r[c] === null || r[c] === undefined : r[c] === v));
        return api;
      },
      not(c: string, operator: string, v: unknown) {
        if (operator === "is" && v === null) filters.push((r) => r[c] !== null && r[c] !== undefined);
        return api;
      },
      gte(c: string, v: string) {
        filters.push((r) => String(r[c]) >= v);
        return api;
      },
      lte(c: string, v: string) {
        filters.push((r) => String(r[c]) <= v);
        return api;
      },
      ilike(c: string, v: string) {
        filters.push((r) => String(r[c] ?? "").toLowerCase() === v.toLowerCase());
        return api;
      },
      order(c: string, o?: { ascending?: boolean }) {
        orderBy = { col: c, asc: o?.ascending !== false };
        return api;
      },
      limit(n: number) {
        limitN = n;
        return api;
      },
      single() {
        mode = "single";
        return api;
      },
      maybeSingle() {
        mode = "maybe";
        return api;
      },
      then(resolve: (v: { data: unknown; error: unknown }) => unknown, reject?: (e: unknown) => unknown) {
        try {
          return Promise.resolve(run()).then(resolve, reject);
        } catch (e) {
          return reject ? reject(e) : Promise.reject(e);
        }
      },
    };

    function finish(rows: Row[]) {
      let out = rows;
      if (orderBy) {
        const { col, asc } = orderBy;
        out = [...out].sort((a, b) => (String(a[col]) < String(b[col]) ? -1 : String(a[col]) > String(b[col]) ? 1 : 0) * (asc ? 1 : -1));
      }
      if (limitN !== null) out = out.slice(0, limitN);
      const projected = out.map((r) => project(r, cols));
      if (mode === "single") {
        if (projected.length !== 1) return { data: null, error: { code: "PGRST116", message: "not exactly one row" } };
        return { data: projected[0], error: null };
      }
      if (mode === "maybe") return { data: projected[0] ?? null, error: null };
      return { data: projected, error: null };
    }

    function run() {
      calls.push({ table: name, op, payload, filters: filters.length });
      const fail = opts.failures?.[`${name}:${op}`];
      if (fail) return { data: null, error: fail };
      const rows = table(name);
      const match = (r: Row) => filters.every((f) => f(r));
      const now = new Date().toISOString();

      if (op === "select") return finish(rows.filter(match));

      if (op === "insert" || op === "upsert") {
        const list = Array.isArray(payload) ? payload : [payload as Row];
        const written: Row[] = [];
        const conflictCols = (upsertOpts?.onConflict ?? "").split(",").map((s) => s.trim()).filter(Boolean);
        for (const p of list) {
          if (op === "upsert" && conflictCols.length) {
            const existing = rows.find((r) => conflictCols.every((c) => r[c] === p[c]));
            if (existing) {
              if (upsertOpts?.ignoreDuplicates) continue;
              Object.assign(existing, p, { updated_at: now });
              written.push(existing);
              continue;
            }
          }
          const row: Row = { id: fakeId(), created_at: now, updated_at: now, ...(opts.defaults?.[name] ?? {}), ...p };
          if (violates(name, row)) return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
          rows.push(row);
          written.push(row);
        }
        if (!returning) return { data: null, error: null };
        return finish(written);
      }

      if (op === "update") {
        const hit = rows.filter(match);
        for (const r of hit) {
          const next = { ...r, ...(payload as Row) };
          if (violates(name, next, r)) return { data: null, error: { code: "23505", message: "duplicate key" } };
          Object.assign(r, payload as Row, { updated_at: now });
        }
        if (!returning) return { data: null, error: null };
        return finish(hit);
      }

      // delete
      const keep = rows.filter((r) => !match(r));
      const removed = rows.filter(match);
      tables[name] = keep;
      if (!returning) return { data: null, error: null };
      return finish(removed);
    }

    return api;
  }

  const db = {
    from: (name: string) => builder(name),
    rpc: async (fn: string, args?: unknown) => {
      rpcCalls.push(fn);
      const h = opts.rpc?.[fn];
      if (!h) return { data: null, error: { code: "PGRST202", message: `function ${fn} not found` } };
      const r = h(args);
      if (r && typeof r === "object" && "data" in (r as object)) return r as { data: unknown; error: unknown };
      return { data: r, error: null };
    },
    auth: {
      getUser: async () => ({ data: { user: opts.user ?? null }, error: null }),
    },
    tables,
    calls,
    rpcCalls,
  };
  return db;
}

export type FakeDb = ReturnType<typeof createFakeDb>;

/** The 8 positions seeded by migration 516. */
export const SEED_POSITIONS = [
  { id: "worship_leader", label: "Worship Leader", seat_type_id: "worship_leader", is_optional: false, sort_order: 10 },
  { id: "vocals", label: "Vocals", seat_type_id: "vocals", is_optional: false, sort_order: 20 },
  { id: "acoustic", label: "Acoustic Guitar", seat_type_id: "acoustic", is_optional: false, sort_order: 30 },
  { id: "keys", label: "Keys", seat_type_id: "keys", is_optional: false, sort_order: 40 },
  { id: "bass_guitar", label: "Bass Guitar", seat_type_id: "bass_guitar", is_optional: true, sort_order: 50 },
  { id: "cajon", label: "Cajon", seat_type_id: "cajon", is_optional: false, sort_order: 60 },
  { id: "md", label: "MD", seat_type_id: "md", is_optional: false, sort_order: 70 },
  { id: "violin", label: "Violin", seat_type_id: "strings", is_optional: true, sort_order: 80 },
];

export const AVAILABILITY_DEFAULTS = {
  can_serve: true,
  current_team: null,
  available_days: [],
  positions: [],
  away_note: null,
  away_ranges: [],
  frequency: null,
  occasional_mondays: false,
  commitment_accepted: false,
  concerns: null,
  source: "hub",
  submitted_at: null,
  entered_by: null,
  reminder_sent_at: {},
};

export const PERSON_DEFAULTS = {
  user_id: null,
  email: null,
  pco_person_id: null,
  in_pco: false,
  eligible: true,
  evaluation_level: null,
  cleared_positions: [],
  current_team: null,
  carry_over_notes: null,
  added_by: null,
};

/** Uniques from 516–518 that the tests exercise. */
export const SCHEMA_UNIQUES: Unique[] = [
  { table: "prayer_set_people", cols: ["user_id"] },
  { table: "prayer_set_availability", cols: ["rotation_id", "person_id"] },
  { table: "prayer_set_rotation_dates", cols: ["rotation_id", "set_date"] },
  { table: "prayer_set_sub_requests", cols: ["slot_id"], where: (r) => r.status === "open" },
];

export function schemaDb(opts: FakeDbOptions = {}) {
  return createFakeDb({
    uniques: SCHEMA_UNIQUES,
    defaults: {
      prayer_set_people: PERSON_DEFAULTS,
      prayer_set_availability: AVAILABILITY_DEFAULTS,
      prayer_set_rotations: { status: "draft", gate_enabled: false, reminder_days_before: [3, 1], finalized_at: null, finalized_by: null, form_opens_at: null, form_closes_at: null },
      prayer_set_slots: { person_id: null, is_open: false, slot_index: 1 },
      prayer_set_sub_requests: { status: "open", claimed_by_person_id: null, resolved_by: null, reason: null },
    },
    ...opts,
    tables: { prayer_set_positions: SEED_POSITIONS, ...(opts.tables ?? {}) },
  });
}
