import { describe, expect, it } from "vitest";
import { joinSubmitSchema } from "./schema";

const submitter = {
  role: "submitter" as const,
  kind: "adult" as const,
  firstName: "Thandi",
  lastName: "Ndlovu",
  phone: "082 360 7001",
  email: "thandi@example.com",
  teamIds: ["welcoming", "hospitality"],
};

const valid = {
  startedAt: Date.now() - 5_000,
  people: [submitter],
  timeIds: ["sunday_service"],
  availability: "most_sundays" as const,
  experience: "yes" as const,
  inHouseChurch: false,
  campus: "potch" as const,
  photoConsent: true as const,
  whatsappOptIn: true as const,
};

describe("joinSubmitSchema", () => {
  it("accepts a complete sign-up with Marlon’s team ids", () => {
    expect(joinSubmitSchema.parse(valid).people[0]?.teamIds).toEqual(["welcoming", "hospitality"]);
  });

  it("rejects starter-list ids that are not on the serve form", () => {
    const parsed = joinSubmitSchema.safeParse({
      ...valid,
      people: [{ ...submitter, teamIds: ["sound"] }],
    });
    expect(parsed.success).toBe(false);
  });

  it("requires photo consent, WhatsApp opt-in, and a house or campus", () => {
    expect(joinSubmitSchema.safeParse({ ...valid, photoConsent: false }).success).toBe(false);
    expect(joinSubmitSchema.safeParse({ ...valid, inHouseChurch: true }).success).toBe(false);
    expect(joinSubmitSchema.safeParse({ ...valid, campus: undefined }).success).toBe(false);
  });
});
