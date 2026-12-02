// ────────────────────────────────────────────────────────────
// In-memory billing database for unit tests (test-only)
// ────────────────────────────────────────────────────────────
// Enough of the Supabase query builder for the billing paths: select /
// update / insert with eq, neq, in, is, lt, lte, gte, or("a.is.null,a.lt.x"),
// order, limit, range, single, maybeSingle. Filters on "parent.child" read
// nested objects, so a schedule row can carry its plan (and the plan its user)
// the way an embedded select returns them. Column lists are ignored.
//
// The two student_billing_schedule triggers are enforced, so a test sees the
// same refusals the database would give:
//   173  needs_decision → generated/sent needs a decision_outcome
//   476  a charge on hold can't move into generated or sent
// No network, no real database: every row lives in this object.
// ────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;

const get = (row: Row, path: string) => path.split(".").reduce<unknown>((v, k) => (v == null ? v : (v as Row)[k]), row);

function scheduleTrigger(oldRow: Row, next: Row): string | null {
  if (oldRow.status === "needs_decision" && ["generated", "sent"].includes(next.status) && next.decision_outcome == null) {
    return "This charge is held for a decision.";
  }
  if (next.on_hold === true && ["generated", "sent"].includes(next.status) && next.status !== oldRow.status) {
    return "This charge is on hold. Lift the hold before invoicing or emailing it.";
  }
  return null;
}

export function createFakeBillingDb(seed: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = {};
  for (const [t, rows] of Object.entries(seed)) tables[t] = rows.map((r) => structuredClone(r));
  const writes: Array<{ table: string; op: "update" | "insert"; payload: unknown; count: number }> = [];
  let seq = 0;

  function builder(table: string) {
    let op: "select" | "update" | "insert" = "select";
    let payload: Row | Row[] | null = null;
    let single: "one" | "maybe" | null = null;
    const filters: Array<(r: Row) => boolean> = [];
    let order: { col: string; asc: boolean } | null = null;
    let limit: number | null = null;
    let from = 0;

    const orClause = (expr: string) => (r: Row) =>
      expr.split(",").some((part) => {
        const [col, oper, ...rest] = part.split(".");
        const val = rest.join(".");
        if (oper === "is" && val === "null") return get(r, col) == null;
        if (oper === "eq") return String(get(r, col)) === val;
        if (oper === "lt") return get(r, col) != null && String(get(r, col)) < val;
        throw new Error(`fake db: unsupported or() part ${part}`);
      });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const b: any = {
      select: () => b,
      update(p: Row) {
        op = "update";
        payload = p;
        return b;
      },
      insert(p: Row | Row[]) {
        op = "insert";
        payload = p;
        return b;
      },
      eq: (c: string, v: unknown) => (filters.push((r) => get(r, c) === v), b),
      neq: (c: string, v: unknown) => (filters.push((r) => get(r, c) !== v), b),
      in: (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(get(r, c))), b),
      is: (c: string, v: unknown) => (filters.push((r) => (v === null ? get(r, c) == null : get(r, c) === v)), b),
      lt: (c: string, v: string) => (filters.push((r) => String(get(r, c)) < v), b),
      lte: (c: string, v: string) => (filters.push((r) => String(get(r, c)) <= v), b),
      gte: (c: string, v: string) => (filters.push((r) => String(get(r, c)) >= v), b),
      or: (expr: string) => (filters.push(orClause(expr)), b),
      order: (col: string, o?: { ascending?: boolean }) => ((order = { col, asc: o?.ascending !== false }), b),
      limit: (n: number) => ((limit = n), b),
      range: (a: number, z: number) => ((from = a), (limit = z - a + 1), b),
      single: () => ((single = "one"), b),
      maybeSingle: () => ((single = "maybe"), b),
      then(resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) {
        try {
          return Promise.resolve(run()).then(resolve, reject);
        } catch (e) {
          return reject ? reject(e) : Promise.reject(e);
        }
      },
    };

    function run(): { data: unknown; error: { message: string } | null } {
      const rows = (tables[table] ??= []);
      if (op === "insert") {
        const list = (Array.isArray(payload) ? payload : [payload]) as Row[];
        const added = list.map((r) => ({ id: r.id ?? `${table}-${++seq}`, ...structuredClone(r) }));
        rows.push(...added);
        writes.push({ table, op: "insert", payload, count: added.length });
        return { data: single ? added[0] : added, error: null };
      }
      let hit = rows.filter((r) => filters.every((f) => f(r)));
      if (op === "update") {
        const next = hit.map((r) => ({ ...r, ...(payload as Row) }));
        if (table === "student_billing_schedule") {
          for (let i = 0; i < hit.length; i++) {
            const err = scheduleTrigger(hit[i], next[i]);
            if (err) return { data: null, error: { message: err } };
          }
        }
        hit.forEach((r, i) => Object.assign(r, next[i]));
        writes.push({ table, op: "update", payload, count: hit.length });
        return { data: hit.map((r) => structuredClone(r)), error: null };
      }
      if (order) {
        const { col, asc } = order;
        hit = [...hit].sort((x, y) => (String(get(x, col)) < String(get(y, col)) ? -1 : 1) * (asc ? 1 : -1));
      }
      hit = hit.slice(from, limit == null ? undefined : from + limit);
      const data = hit.map((r) => structuredClone(r));
      if (single === "one") return data.length === 1 ? { data: data[0], error: null } : { data: null, error: { message: "not exactly one row" } };
      if (single === "maybe") return { data: data[0] ?? null, error: null };
      return { data, error: null };
    }
    return b;
  }

  return {
    from: (t: string) => builder(t),
    tables,
    writes,
    rows: (t: string) => tables[t] ?? [],
  };
}

/**
 * The same fake, but `beforeUpdate` runs just before each update on `table`
 * is applied: a way to model another tab changing a row mid-request.
 */
export function withUpdateHook(
  db: ReturnType<typeof createFakeBillingDb>,
  table: string,
  beforeUpdate: (payload: Row) => void
) {
  const from = db.from.bind(db);
  return {
    ...db,
    from: (t: string) => {
      const b = from(t);
      if (t !== table) return b;
      const update = b.update;
      b.update = (p: Row) => {
        beforeUpdate(p);
        return update(p);
      };
      return b;
    },
  };
}
