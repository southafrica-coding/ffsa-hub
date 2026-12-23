// A tiny chainable stand-in for the Supabase admin client, for unit tests.
// Every call is recorded; `respond` decides what each awaited query returns.
// Never talks to a database.

export type FakeOp = { method: string; args: unknown[] };
export type FakeQuery = { table: string; ops: FakeOp[] };
export type FakeResult = { data?: unknown; error?: unknown };

export function fakeAdmin(respond: (q: FakeQuery) => FakeResult = () => ({ data: null, error: null })) {
  const queries: FakeQuery[] = [];
  const client = {
    queries,
    from(table: string) {
      const q: FakeQuery = { table, ops: [] };
      queries.push(q);
      const builder: Record<string, unknown> = {};
      const chain = (method: string) =>
        (...args: unknown[]) => {
          q.ops.push({ method, args });
          return builder;
        };
      for (const m of [
        "select", "insert", "update", "upsert", "delete", "eq", "is", "or",
        "limit", "order", "range", "in", "not", "maybeSingle", "single",
      ]) builder[m] = chain(m);
      builder.then = (resolve: (v: FakeResult) => unknown, reject?: (e: unknown) => unknown) => {
        try {
          const r = respond(q);
          return Promise.resolve({ data: r.data ?? null, error: r.error ?? null }).then(resolve, reject);
        } catch (e) {
          return Promise.reject(e).then(resolve, reject);
        }
      };
      return builder;
    },
  };
  return client;
}

export const opOf = (q: FakeQuery, method: string) => q.ops.find((o) => o.method === method);
export const hasOp = (q: FakeQuery, method: string) => q.ops.some((o) => o.method === method);
