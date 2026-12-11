import { NextResponse } from "next/server";
import { handle, jsonError, requireManager } from "@/lib/prayer-sets/http";
import { isUuid } from "@/lib/prayer-sets/validate";
import { availabilityCsv, listAvailability } from "@/services/prayer-sets-availability";
import { exportFilename } from "@/services/prayer-sets-export";

// GET /api/prayer-sets/rotations/[id]/availability[?format=csv] — managers:
// every eligible person's answer (or pending), as JSON or a CSV download.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) return jsonError(400, "Bad rotation id");
  const caller = await requireManager();
  if (caller instanceof NextResponse) return caller;
  const format = new URL(request.url).searchParams.get("format");
  return handle(async () => {
    const list = await listAvailability(caller.supabase, id);
    if (format === "csv") {
      return new NextResponse(availabilityCsv(list), {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${exportFilename(list.rotation.name, "csv").replace("-final.csv", "-availability.csv")}"`,
          "Cache-Control": "no-store",
        },
      });
    }
    return NextResponse.json(list);
  });
}
