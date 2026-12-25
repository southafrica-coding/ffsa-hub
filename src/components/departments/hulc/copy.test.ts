import { describe, expect, it } from "vitest";
import * as COPY from "./copy";
import { HULC_COUNT_KINDS, HULC_ERROR_CODES, HULC_GAP_REASONS, HULC_RESPONSES } from "@/lib/hulc/contract";
import { HULC_MINOR_GUARDIAN_AWARE_WORDING } from "@/lib/hulc/connect";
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

  it("the agreement wording is signed off, not keyed by a hardcoded version", () => {
    expect(COPY.AGREEMENT_WORDING).not.toHaveProperty("status");
    expect(JSON.stringify(COPY.AGREEMENT_WORDING)).not.toMatch(/PLACEHOLDER|PROVISIONAL/);
    expect(COPY.AGREEMENT_WORDING.lines).toEqual([
      "You’ll see personal details (names, numbers, and prayer needs) of people who attended a HULC night.",
      "Use these details only for HULC follow-up. Don’t copy, export, screenshot, or share them outside HULC.",
      "Keep prayer needs and personal conversations confidential between you, your campus captain, and FFSA leadership.",
      "If someone asks to be removed or not contacted, mark them right away and stop messaging them.",
      "If you step down from HULC, delete any personal notes or chats from your device. If a device is lost or details are exposed, report it to your captain immediately.",
    ]);
    expect(COPY.AGREEMENT.draftNote).not.toMatch(/PROVISIONAL|Draft wording/i);
    expect(COPY.AGREEMENT.draftNote).toBe("Volunteer privacy commitment");
    expect(JSON.stringify(COPY.AGREEMENT_WORDING)).not.toContain("2026-12-draft-1");
  });

  it("the connect card uses the signed-off POPIA consent and guardian-aware wording", () => {
    expect(COPY.CONNECT.consent).toBe(
      "I consent to Fire & Fragrance South Africa (HULC) contacting me on WhatsApp to follow up and storing my details securely in the FFSA contact system for ministry follow-up. My answers stay private, and I can withdraw consent or ask for my details to be deleted at any time."
    );
    expect(COPY.CONNECT.guardianAware).toBe(HULC_MINOR_GUARDIAN_AWARE_WORDING);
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

  it("close-night host copy talks about numbers added, not people", () => {
    expect(COPY.CLOSE.closedBodyHost(1)).toBe("Thanks for hosting. 1 number was added.");
    expect(COPY.CLOSE.closedBodyHost(4)).toBe("Thanks for hosting. 4 numbers were added.");
    // Captains / admins: no "Thanks for hosting" (they may not have hosted).
    expect(COPY.CLOSE.closedBody(4)).toBe("4 people are in follow-up.");
    expect(COPY.CLOSE.closedBody(1)).toBe("1 person is in follow-up.");
    expect(COPY.COMMON.noLongerAvailable).toBe("Not found, or it’s not in your area.");
  });

  it("labels are keyed by the contract's enums", () => {
    expect(Object.keys(COPY.TONIGHT_LABEL)).toEqual([...HULC_RESPONSES]);
    expect(Object.keys(COPY.TONIGHT_LABEL_THEY)).toEqual([...HULC_RESPONSES]);
    expect(Object.keys(COPY.COUNTER_LABEL)).toEqual([...HULC_COUNT_KINDS]);
    expect(Object.keys(COPY.GAP_REASON_LABEL)).toEqual([...HULC_GAP_REASONS]);
  });
});
