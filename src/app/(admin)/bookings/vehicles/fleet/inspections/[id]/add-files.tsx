"use client";

// Add photos and documents to a saved inspection (Gideon, 1 Dec 2026): a receipt, a report
// or a photo that turned up later. Photos join the inspection's other photos; PDFs its
// documents. What's already there stays as it is.

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { fleetFetch, uploadFleetFile } from "../../_components/client-api";
import { UploadButton } from "../../[vehicleId]/inspect/point";

// The same types the upload route accepts (api/vehicles/fleet/files ALLOWED; Jack's review of #794).
export const INSPECTION_FILE_TYPES = "image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif,application/pdf";

export function AddInspectionFiles({ inspectionId }: { inspectionId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function add(files: File[]) {
    if (!files.length) return;
    setBusy(true);
    try {
      const ids: string[] = [];
      for (const f of files.slice(0, 10)) ids.push((await uploadFleetFile(f, { type: "inspection", id: inspectionId })).id);
      const r = await fleetFetch<{ message: string }>(`/api/vehicles/fleet/inspections/${inspectionId}/files`, { body: { files: ids } });
      toast.success(r.message);
      router.refresh();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <UploadButton label="Add photo or document" accept={INSPECTION_FILE_TYPES} multiple busy={busy} onFiles={add} />;
}
