// Adding photos and documents to an inspection after it's saved (Gideon, 1 Dec 2026). Pure:
// the route checks access and reads the rows, this works out the new lists. Photos join
// the inspection's other photos; PDFs join its documents, marked with the day they were
// added. Nothing already there is changed or removed (all history is kept).

import type { DocFile } from "./inspection";

export const MAX_ADD = 10;
const FILE_ID = /^[0-9a-f]{32}$/;

export interface UploadedFile {
  id: string;
  content_type: string;
  name?: string | null;
}

export function addInspectionFiles(
  current: { docs?: DocFile[] | null; extra?: string[] | null },
  files: UploadedFile[],
  today: string
): { docs: DocFile[]; extra: string[]; added: number } | { error: string } {
  if (!files.length) return { error: "Choose a photo or a document." };
  if (files.length > MAX_ADD) return { error: `Up to ${MAX_ADD} files at a time.` };
  const docs = [...(current.docs || [])];
  const extra = [...(current.extra || [])];
  const have = new Set([...docs.map((d) => d.id), ...extra]);
  let added = 0;
  for (const f of files) {
    if (!FILE_ID.test(f.id)) return { error: "That file couldn’t be found. Upload it again." };
    if (have.has(f.id)) continue;
    have.add(f.id);
    added++;
    if (f.content_type.startsWith("image/")) extra.push(f.id);
    else docs.push({ id: f.id, name: (f.name || "Document").slice(0, 200), type: f.content_type, added: today });
  }
  return { docs, extra, added };
}
