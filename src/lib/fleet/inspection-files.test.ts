// Adding photos and documents to a saved inspection (Gideon, 1 Dec 2026).

import { describe, expect, it } from "vitest";
import { addInspectionFiles } from "./inspection-files";

const id = (n: number) => String(n).padStart(32, "a");
const now = { docs: [{ id: id(1), name: "Report.pdf", type: "application/pdf" }], extra: [id(2)] };

describe("addInspectionFiles", () => {
  it("photos join the photos, PDFs the documents (marked with the day), and nothing already there changes", () => {
    const r = addInspectionFiles(now, [{ id: id(3), content_type: "image/jpeg", name: "x.jpg" }, { id: id(4), content_type: "application/pdf", name: "Invoice.pdf" }], "2026-12-01");
    expect(r).toEqual({
      added: 2,
      extra: [id(2), id(3)],
      docs: [now.docs[0], { id: id(4), name: "Invoice.pdf", type: "application/pdf", added: "2026-12-01" }],
    });
  });
  it("a file that's already there isn't added twice", () => {
    expect(addInspectionFiles(now, [{ id: id(2), content_type: "image/png" }], "2026-12-01")).toMatchObject({ added: 0, extra: [id(2)] });
  });
  it("refuses nothing, too many, or a bad id", () => {
    expect(addInspectionFiles(now, [], "2026-12-01")).toEqual({ error: "Choose a photo or a document." });
    expect(addInspectionFiles(now, Array.from({ length: 11 }, (_, i) => ({ id: id(10 + i), content_type: "image/png" })), "2026-12-01")).toMatchObject({ error: expect.stringMatching(/Up to 10/) });
    expect(addInspectionFiles(now, [{ id: "../x", content_type: "image/png" }], "2026-12-01")).toMatchObject({ error: expect.any(String) });
  });
});
