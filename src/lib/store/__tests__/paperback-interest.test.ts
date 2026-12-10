import { describe, expect, it } from "vitest";
import {
  cleanPaperbackInput,
  formatSast,
  insertPaperbackInterest,
  isMissingTable,
  listPaperbackInterests,
  paperbackCsv,
  paperbackErrorCopy,
  paperbackOffer,
  type PaperbackRow,
} from "../paperback-interest";

const insertFake = (error: unknown) => ({ from: (t: string) => ({ insert: async (row: unknown) => ({ error, t, row }) }) });

describe("cleanPaperbackInput", () => {
  it("trims, lowercases the email and drops control characters from the source", () => {
    const r = cleanPaperbackInput({ name: "  Thandi \n Example ", email: " Thandi.Example@Example.COM ", src: " sunday\u0007-slides " });
    expect(r).toEqual({ ok: true, value: { name: "Thandi Example", email: "thandi.example@example.com", source: "sunday-slides" } });
  });
  it("asks for what's missing in plain words", () => {
    const r = cleanPaperbackInput({ name: " ", email: "nope" });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.fields.name).toBe("Please add your name.");
      expect(r.fields.email).toMatch(/check your email address/);
    }
  });
  it("limits length", () => {
    const r = cleanPaperbackInput({ name: "x".repeat(121), email: "a@example.com" });
    expect(!r.ok && r.fields.name).toMatch(/bit long/);
  });
});

describe("paperbackOffer", () => {
  it("is on for the Year-End Review only, with R50 as an indication", () => {
    expect(paperbackOffer("yearendreview2026")).toEqual({ expected: "February 2027", indicativeCents: 5000 });
    expect(paperbackOffer("other-book")).toBeNull();
  });
});

describe("insertPaperbackInterest", () => {
  const v = { name: "Thandi Example", email: "t@example.com", source: null };
  it("saves", async () => {
    expect(await insertPaperbackInterest(insertFake(null), "p1", v)).toEqual({ status: "saved" });
  });
  it("treats a repeat email as success, indistinguishable from a new one", async () => {
    expect(await insertPaperbackInterest(insertFake({ code: "23505", message: "duplicate key value" }), "p1", v)).toEqual({ status: "saved" });
  });
  it("says unavailable when the table isn't there (migration not applied)", async () => {
    expect(await insertPaperbackInterest(insertFake({ code: "42P01", message: 'relation "x" does not exist' }), "p1", v)).toEqual({ status: "error", kind: "unavailable" });
    expect(await insertPaperbackInterest(insertFake({ code: "PGRST205", message: "Could not find the table in the schema cache" }), "p1", v)).toEqual({ status: "error", kind: "unavailable" });
  });
  it("maps anything else to a generic server error with no server text", async () => {
    const out = await insertPaperbackInterest(insertFake({ code: "XX000", message: "secret internals" }), "p1", v);
    expect(out).toEqual({ status: "error", kind: "server" });
    expect(JSON.stringify(out)).not.toContain("secret");
  });
  it("never throws", async () => {
    const boom = { from: () => { throw new Error("boom"); } };
    expect(await insertPaperbackInterest(boom, "p1", v)).toEqual({ status: "error", kind: "server" });
  });
  it("writes the proposed columns", async () => {
    let seen: unknown;
    const c = { from: (t: string) => ({ insert: async (row: unknown) => { seen = { t, row }; return { error: null }; } }) };
    await insertPaperbackInterest(c, "p1", { name: "A", email: "a@example.com", source: "poster" });
    expect(seen).toEqual({ t: "store_paperback_interests", row: { product_id: "p1", name: "A", email: "a@example.com", source: "poster" } });
  });
});

describe("listPaperbackInterests", () => {
  const chain = (result: unknown) => ({ from: () => ({ select: () => ({ order: () => ({ range: async () => result }) }) }) });
  it("flattens the joined product title", async () => {
    const out = await listPaperbackInterests(chain({ data: [{ id: "1", name: "Sipho Example", email: "s@example.com", source: null, created_at: "2026-12-10T08:00:00Z", store_products: { title: "Year-End Review 2026" } }], error: null, count: 1 }));
    expect(out).toEqual({ ok: true, total: 1, rows: [{ id: "1", name: "Sipho Example", email: "s@example.com", source: null, created_at: "2026-12-10T08:00:00Z", product_title: "Year-End Review 2026" }] });
  });
  it("reports a missing table as unavailable and anything else as server", async () => {
    expect(await listPaperbackInterests(chain({ data: null, error: { code: "42P01" }, count: null }))).toEqual({ ok: false, kind: "unavailable" });
    expect(await listPaperbackInterests(chain({ data: null, error: { code: "42501", message: "permission denied" }, count: null }))).toEqual({ ok: false, kind: "server" });
  });
});

describe("csv and copy", () => {
  const rows: PaperbackRow[] = [
    { id: "1", name: "=HYPERLINK(1)", email: "a@example.com", source: null, created_at: "2026-12-03T08:00:00Z", product_title: "Year-End Review 2026" },
    { id: "2", name: 'Lerato "Lee" Sample', email: "l@example.com", source: "poster", created_at: "2026-12-04T08:00:00Z", product_title: "Year-End Review 2026" },
  ];
  it("quotes every cell and defuses formulas", () => {
    const [head, r1, r2] = paperbackCsv(rows).trim().split("\r\n");
    expect(head).toBe('"Name","Email","Product","Signed up (SAST)","Source"');
    expect(r1).toBe(`"'=HYPERLINK(1)","a@example.com","Year-End Review 2026","3 Dec 2026, 10:00 SAST",""`);
    expect(r2).toContain('"Lerato ""Lee"" Sample"');
  });
  it("formats SAST deterministically", () => {
    expect(formatSast("2026-12-03T08:00:00Z")).toBe("3 Dec 2026, 10:00 SAST");
  });
  it("detects a missing table by code or text", () => {
    expect(isMissingTable({ code: "42P01" })).toBe(true);
    expect(isMissingTable({ message: "Could not find the table 'public.x' in the schema cache" })).toBe(true);
    expect(isMissingTable({ code: "23505" })).toBe(false);
  });
  it("has calm copy for every kind", () => {
    for (const k of ["invalid", "rate_limited", "preview", "unavailable", "server"] as const) expect(paperbackErrorCopy(k).length).toBeGreaterThan(15);
    expect(paperbackErrorCopy("preview")).toBe("Sign-ups are turned off on this preview. Nothing was saved.");
  });
});
