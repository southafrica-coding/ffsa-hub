import { describe, expect, it } from "vitest";
import { confirmationPco, PUBLIC_PCO_FOLLOW_UP } from "./pco-copy";

describe("confirmationPco", () => {
  it("uses the same public message whether a profile was found or not", () => {
    const matched = confirmationPco({ status: "matched", person: { id: "1", name: "Thandi", emails: ["a@b.c"], phonesE164: [] } });
    const missing = confirmationPco({ status: "not_found", person: null });
    const ambiguous = confirmationPco({ status: "ambiguous", person: null });
    expect(matched.message).toBe(PUBLIC_PCO_FOLLOW_UP);
    expect(missing.message).toBe(PUBLIC_PCO_FOLLOW_UP);
    expect(ambiguous.message).toBe(PUBLIC_PCO_FOLLOW_UP);
    expect(matched.message).toBe(missing.message);
  });
});
