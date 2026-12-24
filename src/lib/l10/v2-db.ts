// Shared database helpers for the L10 v2 APIs. Every read and write uses the
// caller's session client (cookie or Bearer token), so RLS applies.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Client = any;
export type DbErr = { code?: string; message?: string; details?: string } | null | undefined;
export type DbResult<T> = { data: T; error: null } | { data: null; error: NonNullable<DbErr> };

/** PostgREST caps a response at its max-rows setting; page through in chunks of this size. */
const CHUNK = 1000;

/**
 * True when the error says the table is not there: 42P01 (Postgres undefined
 * table) or PGRST205 (PostgREST schema cache). Lets the API answer 503
 * l10_v2_schema_pending before migration 535 is applied, instead of a 500.
 */
export function isMissingTable(error: DbErr): boolean {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  return /could not find the table/i.test(error.message ?? "");
}

/** Every row of a query, read in chunks so a long history is never cut at max-rows. */
export async function fetchAll(build: () => Client): Promise<DbResult<Row[]>> {
  const out: Row[] = [];
  for (let from = 0; ; from += CHUNK) {
    const res = await build().range(from, from + CHUNK - 1);
    if (res.error) return { data: null, error: res.error };
    const rows = (res.data ?? []) as Row[];
    out.push(...rows);
    if (rows.length < CHUNK) return { data: out, error: null };
  }
}

type Row = Record<string, unknown>;

/** Rows of `table` whose `column` is in `ids`, in chunks of ids. */
export async function fetchIn(
  supabase: Client,
  table: string,
  columns: string,
  column: string,
  ids: readonly string[],
  narrow?: (q: Client) => Client
): Promise<DbResult<Row[]>> {
  const unique = [...new Set(ids)];
  const out: Row[] = [];
  for (let i = 0; i < unique.length; i += 200) {
    const slice = unique.slice(i, i + 200);
    const res = await fetchAll(() => {
      let q = supabase.from(table).select(columns).in(column, slice);
      if (narrow) q = narrow(q);
      return q;
    });
    if (res.error) return res;
    out.push(...res.data);
  }
  return { data: out, error: null };
}

export type Person = { id: string; first_name: string | null; last_name: string | null; preferred_name: string | null };

/** Names for ids, as far as users RLS shows them to the caller. */
export async function loadPeople(supabase: Client, ids: readonly (string | null | undefined)[]): Promise<Map<string, Person>> {
  const list = [...new Set(ids.filter((id): id is string => typeof id === "string"))];
  const map = new Map<string, Person>();
  if (!list.length) return map;
  const res = await supabase.from("users").select("id, first_name, last_name, preferred_name").in("id", list);
  for (const u of ((res.error ? [] : res.data) ?? []) as Person[]) map.set(u.id, u);
  return map;
}

export function personName(p: Person | null | undefined): string | null {
  if (!p) return null;
  const first = p.preferred_name || p.first_name || "";
  const name = `${first} ${p.last_name ?? ""}`.trim();
  return name || null;
}
