import { NextResponse } from "next/server";
import { handle, jsonError, requireManager } from "@/lib/prayer-sets/http";
import { isUuid } from "@/lib/prayer-sets/validate";
import { EXPORT_FORMATS, exportFilename, loadExportInput, renderExport, type ExportFormat } from "@/services/prayer-sets-export";

// GET /api/prayer-sets/rotations/[id]/export?format=md|csv|json — managers.
// Only for a FINAL rotation (409 otherwise). This is the AI handoff file: the
// Hub itself does not touch Planning Center or send schedule emails.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) return jsonError(400, "Bad rotation id");
  const format = (new URL(request.url).searchParams.get("format") ?? "md") as ExportFormat;
  if (!(EXPORT_FORMATS as readonly string[]).includes(format)) return jsonError(400, "format must be md, csv or json");
  const caller = await requireManager();
  if (caller instanceof NextResponse) return caller;
  return handle(async () => {
    const input = await loadExportInput(caller.supabase, id);
    const out = renderExport(input, format);
    return new NextResponse(out.body, {
      status: 200,
      headers: {
        "Content-Type": out.contentType,
        "Content-Disposition": `attachment; filename="${exportFilename(input.rotation.name, out.ext)}"`,
        "Cache-Control": "no-store",
      },
    });
  });
}
