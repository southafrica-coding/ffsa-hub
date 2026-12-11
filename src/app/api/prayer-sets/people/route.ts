import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { handle, jsonError, readJson, requireManager } from "@/lib/prayer-sets/http";
import { csvToImportRows, type ImportRow } from "@/lib/prayer-sets/import";
import { parsePersonFields } from "@/lib/prayer-sets/validate";
import { createPerson, importPeople, listPeople, positionIdSet } from "@/services/prayer-sets-people";

// GET /api/prayer-sets/people — the eligible list (managers only).
// { people: [...with evaluation_level, cleared_positions, carry_over_notes,
//   user_id, in_pco, eligible, current_team, seat_qualifications], positions }
export async function GET() {
  const caller = await requireManager();
  if (caller instanceof NextResponse) return caller;
  return handle(async () => NextResponse.json(await listPeople(caller.supabase)));
}

// POST /api/prayer-sets/people — add one person, or bulk-import the MASTER sheet.
//   one:    JSON { display_name, email?, user_id?, evaluation_level?, cleared_positions?, … }
//   bulk:   JSON { people: [ … ] }  |  JSON { csv: "<text>" }  |  body text/csv
export async function POST(request: Request) {
  const caller = await requireManager();
  if (caller instanceof NextResponse) return caller;

  const contentType = request.headers.get("content-type") ?? "";
  let bulk: ImportRow[] | null = null;
  let single: unknown = undefined;
  if (contentType.includes("text/csv") || contentType.includes("text/plain")) {
    const text = await request.text();
    if (text.length > 2_000_000) return jsonError(413, "CSV too large");
    bulk = csvToImportRows(text).rows;
  } else {
    const body = await readJson(request);
    if (body && typeof body === "object" && !Array.isArray(body)) {
      const b = body as Record<string, unknown>;
      if (typeof b.csv === "string") {
        if (b.csv.length > 2_000_000) return jsonError(413, "CSV too large");
        bulk = csvToImportRows(b.csv).rows;
      } else if (Array.isArray(b.people)) bulk = b.people as ImportRow[];
      else single = body;
    } else if (Array.isArray(body)) bulk = body as ImportRow[];
    else return jsonError(400, "Expected a JSON body or CSV");
  }

  return handle(async () => {
    if (bulk) {
      const result = await importPeople(caller.supabase, createAdminClient(), bulk, caller.userId);
      return NextResponse.json(result);
    }
    const parsed = parsePersonFields(single, await positionIdSet(caller.supabase), { requireName: true });
    if (!parsed.ok) return jsonError(400, parsed.error);
    const person = await createPerson(caller.supabase, parsed.value, caller.userId);
    return NextResponse.json({ person }, { status: 201 });
  });
}
