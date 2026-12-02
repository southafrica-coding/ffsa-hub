import { describe, expect, it } from "vitest";
import * as COPY from "./copy";
import { HULC_COUNT_KINDS, HULC_ERROR_CODES, HULC_GAP_REASONS, HULC_RESPONSES } from "@/lib/hulc/contract";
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

  it("names the gap the way the mockup does", () => {
    expect(COPY.CLOSE.gapTitle("gave_life", 1)).toBe("1 person who gave their life isn’t added yet.");
    expect(COPY.CLOSE.gapTitle("need_prayer", 3)).toBe("3 people who need prayer aren’t added yet.");
  });

  it("the connect card header is neutral (no endpoint names the campus for a token)", () => {
    expect(COPY.CONNECT.eyebrow).toBe("HULC · Groot Universities");
    expect(COPY.CONNECT.title).toBe("Welcome!");
  });

  it("labels are keyed by the contract's enums", () => {
    expect(Object.keys(COPY.TONIGHT_LABEL)).toEqual([...HULC_RESPONSES]);
    expect(Object.keys(COPY.TONIGHT_LABEL_THEY)).toEqual([...HULC_RESPONSES]);
    expect(Object.keys(COPY.COUNTER_LABEL)).toEqual([...HULC_COUNT_KINDS]);
    expect(Object.keys(COPY.GAP_REASON_LABEL)).toEqual([...HULC_GAP_REASONS]);
  });
});
