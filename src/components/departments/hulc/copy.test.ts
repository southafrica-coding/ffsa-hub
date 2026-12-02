import { describe, expect, it } from "vitest";
import * as COPY from "./copy";
import { HULC_AGREEMENT_VERSION, HULC_COUNT_KINDS, HULC_ERROR_CODES, HULC_GAP_REASONS, HULC_RESPONSES } from "@/lib/hulc/contract";
import { hulcErrorMessage, HULC_CLIENT_CODES } from "./errors";

/** Every string in a copy object, calling functions with sample arguments. */
function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (typeof value === "function") {
    const out = (value as (...args: unknown[]) => unknown)("gave_life", 2, "Example");
    return typeof out === "string" ? [out] : [];
  }
  if (value && typeof value === "object") return Object.values(value).flatMap(strings);
  return [];
}

describe("copy", () => {
  it("uses the curly ’ apostrophe everywhere, never a straight one", () => {
    const all = [
      ...strings(COPY),
      ...[...HULC_ERROR_CODES, ...HULC_CLIENT_CODES].map((code) => hulcErrorMessage(code, { ownerName: "Example" })),
    ];
    expect(all.length).toBeGreaterThan(100);
    expect(all.filter((s) => s.includes("'"))).toEqual([]);
  });

  it("never shouts: no exclamation mark and never “You’re all caught up”, in any copy or error sentence", () => {
    const all = [
      ...strings(COPY),
      ...[...HULC_ERROR_CODES, ...HULC_CLIENT_CODES].flatMap((code) => [
        hulcErrorMessage(code),
        hulcErrorMessage(code, { ownerName: "Example" }),
        hulcErrorMessage(code, { self: true }),
      ]),
      COPY.SENT.title("Lerato"),
      COPY.SENT.title(null),
    ];
    expect(all.filter((s) => s.includes("!"))).toEqual([]);
    expect(all.filter((s) => /all caught up/i.test(s))).toEqual([]);
    expect(COPY.CORE.emptyTitle).toBe("Nothing waiting for you.");
    expect(COPY.SENT.title("Lerato")).toBe("Thank you, Lerato.");
  });

  it("the agreement wording is keyed by version and marked PLACEHOLDER (provisional)", () => {
    for (const wording of Object.values(COPY.AGREEMENT_WORDING)) {
      expect(wording.status).toBe(COPY.PLACEHOLDER);
      expect(wording.lines.length).toBeGreaterThan(0);
    }
    expect(COPY.AGREEMENT.draftNote).toMatch(/PROVISIONAL/);
  });

  it("names the gap the way the mockup does", () => {
    expect(COPY.CLOSE.gapTitle("gave_life", 1)).toBe("1 person who gave their life isn’t added yet.");
    expect(COPY.CLOSE.gapTitle("need_prayer", 3)).toBe("3 people who need prayer aren’t added yet.");
  });

  it("the connect card header names the campus and night from the card info, with plain fallbacks", () => {
    expect(COPY.CONNECT.eyebrow("Ridgeview Campus")).toBe("HULC · Ridgeview Campus");
    expect(COPY.CONNECT.eyebrow()).toBe("HULC");
    expect(COPY.CONNECT.title("Jesus Night")).toBe("Jesus Night");
    expect(COPY.CONNECT.title(null)).toBe("Welcome.");
  });

  it("the agreement wording is keyed by the server's current version only (no local 'v1')", () => {
    expect(Object.keys(COPY.AGREEMENT_WORDING)).toEqual([HULC_AGREEMENT_VERSION]);
    expect(COPY.AGREEMENT_WORDING[HULC_AGREEMENT_VERSION]!.status).toBe(COPY.PLACEHOLDER);
  });

  it("labels are keyed by the contract's enums", () => {
    expect(Object.keys(COPY.TONIGHT_LABEL)).toEqual([...HULC_RESPONSES]);
    expect(Object.keys(COPY.TONIGHT_LABEL_THEY)).toEqual([...HULC_RESPONSES]);
    expect(Object.keys(COPY.COUNTER_LABEL)).toEqual([...HULC_COUNT_KINDS]);
    expect(Object.keys(COPY.GAP_REASON_LABEL)).toEqual([...HULC_GAP_REASONS]);
  });
});
