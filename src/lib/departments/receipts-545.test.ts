import { describe, expect, it } from "vitest";
import { csvCell, isMissingSchemaError, toCsv, addDays } from "./receipts-545";
import { departmentReceiptPath, safeBaseName, sniffReceiptFile } from "./receipt-files";
import { parseReceiptExtras, parseSplits } from "@/app/api/departments/[slug]/receipts/_extras";

describe("CSV export escaping", () => {
  it("neutralises formula injection and quotes per RFC 4180", () => {
    expect(csvCell("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(csvCell("+1")).toBe("'+1");
    expect(csvCell("@cmd")).toBe("'@cmd");
    expect(csvCell("-2")).toBe("'-2");
    expect(csvCell('Shop, "Main"')).toBe('"Shop, ""Main"""');
    expect(csvCell(null)).toBe("");
  });
  it("builds CRLF rows", () => {
    expect(toCsv(["a", "b"], [["x", 1]])).toBe("a,b\r\nx,1\r\n");
  });
});

describe("schema fallback detection", () => {
  it("treats missing tables, columns, functions and buckets as not set up", () => {
    for (const code of ["42P01", "42703", "42883", "PGRST202", "PGRST204", "PGRST205"]) expect(isMissingSchemaError({ code })).toBe(true);
    expect(isMissingSchemaError({ message: "Bucket not found" })).toBe(true);
    expect(isMissingSchemaError({ code: "23505" })).toBe(false);
  });
});

describe("receipt file checks", () => {
  it("accepts JPEG/PNG/WebP/HEIC/PDF by magic bytes and rejects GIF and text", () => {
    expect(sniffReceiptFile(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffReceiptFile(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe("image/png");
    expect(sniffReceiptFile(Buffer.from("%PDF-1.7"))).toBe("application/pdf");
    expect(sniffReceiptFile(Buffer.from("RIFF0000WEBP"))).toBe("image/webp");
    expect(sniffReceiptFile(Buffer.from("0000ftypheic0000"))).toBe("image/heic");
    expect(sniffReceiptFile(Buffer.from("GIF89a"))).toBeNull();
    expect(sniffReceiptFile(Buffer.from("hello world"))).toBeNull();
  });
  it("builds 545 storage paths <department_id>/<uid>/<file>", () => {
    const p = departmentReceiptPath("dept-1", "user-1", "../../Evil Name.PNG", "image/png");
    expect(p.startsWith("dept-1/user-1/")).toBe(true);
    expect(p.endsWith("-Evil-Name.png")).toBe(true);
    expect(p.includes("..")).toBe(false);
    expect(safeBaseName("")).toBe("receipt");
  });
  it("adds days across month ends", () => {
    expect(addDays("2026-12-31", 2)).toBe("2027-01-02");
    expect(addDays("2026-03-01", -2)).toBe("2026-02-27");
  });
});

describe("545 receipt extras parsing", () => {
  const D = "11111111-1111-4111-8111-111111111111";
  it("accepts optional 545 fields", () => {
    const r = parseReceiptExtras({ budgetLineId: null, paymentMethod: "personal_reimbursement", purchaseKind: "Fuel" }, 1000, D);
    expect(r.ok && r.data).toMatchObject({ budgetLineId: null, paymentMethod: "personal_reimbursement", purchaseKind: "Fuel" });
  });
  it("rejects card on non-card payments and bad enums", () => {
    expect(parseReceiptExtras({ paymentMethod: "cash", paymentCardId: D }, 1000, D).ok).toBe(false);
    expect(parseReceiptExtras({ paymentMethod: "bitcoin" }, 1000, D).ok).toBe(false);
    expect(parseReceiptExtras({ fileSha256: "XYZ" }, 1000, D).ok).toBe(false);
  });
  it("requires splits to add up to the receipt amount", () => {
    expect(parseSplits([{ amountCents: 600 }, { amountCents: 400 }], 1000, D).ok).toBe(true);
    expect(parseSplits([{ amountCents: 600 }, { amountCents: 300 }], 1000, D).ok).toBe(false);
    expect(parseSplits([], 1000, D).ok).toBe(true);
  });
});

import { hubReceiptPathOwned, isSafeReceiptPath, slackReceiptPath, slackReceiptPathForDepartment, slackReceiptPathOwned } from "./receipt-files";

describe("545 v2 storage_path ownership", () => {
  const D = "AAAAAAAA-1111-4111-8111-111111111111";
  const U = "BBBBBBBB-2222-4222-8222-222222222222";
  it("accepts own hub prefixes and rejects others", () => {
    expect(hubReceiptPathOwned(`${D}/${U}/a.jpg`, D, U)).toBe(true);
    expect(hubReceiptPathOwned(`${U.toLowerCase()}/a.jpg`, D, U)).toBe(true);
    expect(hubReceiptPathOwned(`${D}/other/a.jpg`, D, U)).toBe(false);
    expect(hubReceiptPathOwned("receipts/pw/a.jpg", D, U)).toBe(false);
    expect(hubReceiptPathOwned(`${U}/../x/a.jpg`, D, U)).toBe(false);
    expect(isSafeReceiptPath("a//b.jpg")).toBe(false);
  });
  it("builds Slack paths under slack/<department_id>/ and re-homes them", () => {
    const p = slackReceiptPath(D, "F123", "slip.pdf", "application/pdf");
    expect(p.startsWith(`slack/${D.toLowerCase()}/F123-`)).toBe(true);
    expect(slackReceiptPathOwned(p, D)).toBe(true);
    const moved = slackReceiptPathForDepartment(p, U);
    expect(slackReceiptPathOwned(moved, U)).toBe(true);
    expect(slackReceiptPathOwned(moved, D)).toBe(false);
  });
});

describe("CSV export: formula after leading whitespace (PR #910 S3)", () => {
  it("prefixes an apostrophe when whitespace or control chars precede a formula character", () => {
    expect(csvCell(" =1+1")).toBe("' =1+1");
    expect(csvCell("\t+cmd")).toBe("'\t+cmd");
    expect(csvCell("\n=1+1")).toBe('"\'\n=1+1"');
    expect(csvCell("\r\n@SUM(A1)")).toBe('"\'\r\n@SUM(A1)"');
    expect(csvCell("  -2+3")).toBe("'  -2+3");
    expect(csvCell(" |pipe")).toBe("' |pipe");
    expect(csvCell(" \u0000=1")).toBe("' \u0000=1");
  });
  it("leaves ordinary text with leading spaces alone", () => {
    expect(csvCell(" Woolworths")).toBe(" Woolworths");
    expect(csvCell("123")).toBe("123");
  });
});

describe("needs_info placeholder rules (PR #910 M1)", () => {
  it("flags unedited failed-OCR placeholders but allows confirmed or OCR-read values", async () => {
    const { unconfirmedPlaceholderFields } = await import("./receipts-545");
    expect(unconfirmedPlaceholderFields({ merchant: "Unknown vendor", amount_cents: 1, ocr_status: "failed", ocr_extracted_json: null })).toEqual(["merchant", "amountCents"]);
    expect(unconfirmedPlaceholderFields({ merchant: "Engen", amount_cents: 1, ocr_status: "skipped", ocr_extracted_json: null })).toEqual(["amountCents"]);
    expect(unconfirmedPlaceholderFields({ merchant: "Engen", amount_cents: 1, ocr_status: "skipped", ocr_extracted_json: { _detailsConfirmed: true } })).toEqual([]);
    expect(unconfirmedPlaceholderFields({ merchant: "Engen", amount_cents: 1, ocr_status: "done", ocr_extracted_json: {} })).toEqual([]);
    expect(unconfirmedPlaceholderFields({ merchant: "Unknown vendor", amount_cents: 500, ocr_status: "done", ocr_extracted_json: { _detailsConfirmed: true } })).toEqual(["merchant"]);
  });
});
