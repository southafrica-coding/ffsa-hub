// Test-only in-memory PostgREST stand-in for the Wave 1 department tests.
// Supports the filters, ordering, range, count and writes those tests use.

import { randomUUID } from "node:crypto";

export type Row = Record<string, unknown>;
type Filter = { op: string; args: unknown[] };

export type DeskDb = {
  tables: Record<string, Row[]>;
  /** Tables that answer "relation does not exist". */
  missing: Set<string>;
  client: (userId: string | null) => unknown;
  rpc: Record<string, (args: Record<string, unknown>, userId: string | null) => unknown>;
  log: { table: string; action: string; payload?: unknown }[];
};

function val(row: Row, col: string): unknown {
  return row[col] ?? null;
}

function matches(row: Row, filters: Filter[]): boolean {
  for (const f of filters) {
    const [col, v, v2] = f.args as [string, unknown, unknown];
    if (typeof col !== "string") continue;
    const x = val(row, col);
    if (f.op === "eq" && x !== v) return false;
    if (f.op === "neq" && x === v) return false;
    if (f.op === "is" && x !== v) return false;
    if (f.op === "in" && !(v as unknown[]).includes(x)) return false;
    if (f.op === "not" && v === "is" && x === v2) return false;
  }
  return true;
}

export function createDeskDb(seed: Record<string, Row[]> = {}): DeskDb {
  const tables: Record<string, Row[]> = {};
  for (const [t, rows] of Object.entries(seed)) tables[t] = rows.map((r) => ({ ...r }));
  const db: DeskDb = { tables, missing: new Set(), client: () => null, rpc: {}, log: [] };
  const rowsOf = (t: string) => (tables[t] ??= []);

  db.client = (uid) => {
    function builder(table: string) {
      const q = {
        action: "select",
        payload: undefined as unknown,
        filters: [] as Filter[],
        single: false,
        returning: false,
        count: false,
      };
      const exec = (): { data: unknown; error: unknown; count: number | null } => {
        db.log.push({ table, action: q.action, payload: q.payload });
        if (db.missing.has(table)) {
          return {
            data: null,
            error: { code: "PGRST205", message: `Could not find the table 'public.${table}' in the schema cache` },
            count: null,
          };
        }
        const all = rowsOf(table);
        let result: Row[] | null = null;
        let count: number | null = null;
        if (q.action === "select") {
          let out = all.filter((r) => matches(r, q.filters));
          count = q.count ? out.length : null;
          const orders = q.filters.filter((f) => f.op === "order");
          for (const f of [...orders].reverse()) {
            const [col, opts] = f.args as [string, { ascending?: boolean } | undefined];
            const dir = opts?.ascending === false ? -1 : 1;
            out = [...out].sort((a, b) => {
              const x = a[col] as string;
              const y = b[col] as string;
              return x === y ? 0 : x < y ? -dir : dir;
            });
          }
          const range = q.filters.find((f) => f.op === "range");
          if (range) out = out.slice(range.args[0] as number, (range.args[1] as number) + 1);
          const limit = q.filters.find((f) => f.op === "limit");
          if (limit) out = out.slice(0, limit.args[0] as number);
          result = out.map((r) => ({ ...r }));
        } else if (q.action === "insert") {
          const list = (Array.isArray(q.payload) ? q.payload : [q.payload]) as Row[];
          const now = new Date().toISOString();
          const made = list.map((p) => ({ id: randomUUID(), created_at: now, updated_at: now, assignee_id: null, ...p }));
          all.push(...made);
          result = q.returning ? made.map((r) => ({ ...r })) : null;
        } else if (q.action === "update") {
          const hit = all.filter((r) => matches(r, q.filters));
          for (const r of hit) Object.assign(r, q.payload as Row);
          result = q.returning ? hit.map((r) => ({ ...r })) : null;
        }
        if (q.single) return { data: result?.[0] ?? null, error: null, count };
        return { data: result, error: null, count };
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {
        select(_cols?: string, opts?: { count?: string }) {
          if (q.action !== "select") q.returning = true;
          if (opts?.count) q.count = true;
          return b;
        },
        single() {
          q.single = true;
          return b;
        },
        maybeSingle() {
          q.single = true;
          return b;
        },
        then(ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) {
          return Promise.resolve().then(exec).then(ok, bad);
        },
      };
      for (const op of ["insert", "update"]) {
        b[op] = (payload?: unknown) => {
          q.action = op;
          q.payload = payload;
          return b;
        };
      }
      for (const op of ["eq", "neq", "is", "not", "in", "order", "limit", "range"]) {
        b[op] = (...args: unknown[]) => {
          q.filters.push({ op, args });
          return b;
        };
      }
      return b;
    }
    return {
      from: (t: string) => builder(t),
      rpc: async (name: string, args: Record<string, unknown> = {}) => {
        const fn = db.rpc[name];
        if (!fn) return { data: null, error: { message: `unexpected rpc ${name}` } };
        return { data: fn(args, uid), error: null };
      },
      auth: { getUser: async () => ({ data: { user: uid ? { id: uid } : null }, error: null }) },
    };
  };
  return db;
}
