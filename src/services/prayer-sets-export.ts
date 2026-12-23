// Prayer Set Scheduling — AI handoff export (final rotations only).

import { ServiceError, throwIfDbError, type Db } from "@/lib/prayer-sets/errors";
import {
  buildExportCsv,
  buildExportJson,
  buildExportMarkdown,
  type ExportInput,
  type ExportPerson,
} from "@/lib/prayer-sets/export";
import { listSlots } from "./prayer-sets-grid";
import { listPositions } from "./prayer-sets-people";
import { getRotation, listDates } from "./prayer-sets-rotations";

export const EXPORT_FORMATS = ["md", "csv", "json"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export async function loadExportInput(db: Db, rotationId: string, now = new Date()): Promise<ExportInput> {
  const rotation = await getRotation(db, rotationId);
  if (rotation.status !== "final") {
    throw new ServiceError(409, `Only a final rotation can be exported (this one is ${rotation.status})`);
  }
  const [dates, positions, slots] = await Promise.all([listDates(db, rotationId), listPositions(db), listSlots(db, rotationId)]);
  const ids = [...new Set(slots.map((s) => s.person_id).filter((p): p is string => !!p))];
  const people = new Map<string, ExportPerson>();
  if (ids.length) {
    const { data, error } = await db
      .from("prayer_set_people")
      .select("id, display_name, email, pco_person_id")
      .in("id", ids);
    throwIfDbError(error, "Could not load the people on the rotation");
    for (const p of (data ?? []) as ExportPerson[]) people.set(p.id, p);
  }
  return {
    rotation: {
      id: rotation.id,
      name: rotation.name,
      start_date: rotation.start_date,
      end_date: rotation.end_date,
      week1_colour: rotation.week1_colour,
      status: rotation.status,
      finalized_at: rotation.finalized_at,
    },
    dates,
    positions,
    slots,
    people,
    generatedAt: now.toISOString(),
  };
}

export function renderExport(input: ExportInput, format: ExportFormat): { body: string; contentType: string; ext: string } {
  switch (format) {
    case "csv":
      return { body: buildExportCsv(input), contentType: "text/csv; charset=utf-8", ext: "csv" };
    case "json":
      return { body: JSON.stringify(buildExportJson(input), null, 2), contentType: "application/json; charset=utf-8", ext: "json" };
    default:
      return { body: buildExportMarkdown(input), contentType: "text/markdown; charset=utf-8", ext: "md" };
  }
}

export function exportFilename(name: string, ext: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "rotation";
  return `prayer-set-${slug}-final.${ext}`;
}
