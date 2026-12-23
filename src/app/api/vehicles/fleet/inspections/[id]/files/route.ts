import { NextResponse } from "next/server";
import { bad, fleetAuth, isUuid, readJson } from "@/lib/fleet/api";
import { inspectionFromRow } from "@/lib/fleet/inspection";
import { MAX_ADD, addInspectionFiles, type UploadedFile } from "@/lib/fleet/inspection-files";
import { todayInSA } from "@/lib/fleet/rules";
import { isFleetFileType } from "@/lib/fleet/file-types";
import { getFleetFile, getFleetInspection, updateFleetInspectionFiles } from "@/services/fleet";

// POST /api/vehicles/fleet/inspections/[id]/files — add photos and documents to a saved
// inspection (Gideon, 1 Dec 2026). Body: { files: [fileId, …] }, ids from
// /api/vehicles/fleet/files, uploaded for this inspection (owner inspection / its id: any
// other Fleet file is refused, Jack's review of #794). Only its docs and extra lists change; the results,
// and anything already attached, stay as they were. Fleet managers only.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await fleetAuth("manage");
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!isUuid(id)) return bad("Unknown inspection");
  const b = await readJson<{ files?: unknown }>(request);
  const ids = Array.isArray(b?.files) ? b!.files.filter((x): x is string => typeof x === "string").slice(0, MAX_ADD + 1) : [];

  const { data: row, error: getErr } = await getFleetInspection(auth.supabase, id);
  if (getErr) return saveFailed("read_inspection", getErr);
  if (!row) return bad("Unknown inspection", 404);

  const files: UploadedFile[] = [];
  for (const fid of ids) {
    const { data: f } = await getFleetFile(auth.supabase, fid);
    // Only files uploaded for this inspection (Jack's review of #794), not any Fleet file id.
    if (!f || f.owner_type !== "inspection" || f.owner_id !== id) return bad("That file couldn’t be found. Upload it again.");
    // Checked again here, not only at upload (Jack, after #794): photos and PDFs only.
    if (!isFleetFileType(f.content_type)) return bad("Photos (JPG, PNG, WEBP, HEIC) and PDFs only", 415);
    files.push({ id: f.id, content_type: f.content_type || "", name: f.name });
  }
  const ins = inspectionFromRow(row);
  const r = addInspectionFiles({ docs: ins.docs, extra: ins.extra }, files, todayInSA());
  if ("error" in r) return bad(r.error);
  if (!r.added) return NextResponse.json({ success: true, message: "Those files are already on this inspection." });

  const { data, error } = await updateFleetInspectionFiles(auth.supabase, id, { docs: r.docs, extra: r.extra });
  if (error) return saveFailed("update_inspection", error);
  if (!data) return bad("Unknown inspection", 404);
  return NextResponse.json({ success: true, message: r.added === 1 ? "Added to the inspection." : `${r.added} files added to the inspection.` });
}

// The detail goes to the server log, not the page (Jack's review of #723).
function saveFailed(step: string, e: { message?: string }) {
  console.error(`[fleet] Adding files to an inspection failed at ${step}:`, e?.message);
  return NextResponse.json({ error: "Couldn’t add the files. Nothing was changed: try again." }, { status: 500 });
}
