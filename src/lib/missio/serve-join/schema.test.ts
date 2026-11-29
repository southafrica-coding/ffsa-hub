import { describe, expect, it } from "vitest";
import { joinSubmitSchema, joinSubmitSchemaFor } from "./schema";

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
  photoConsent: false,
  whatsappOptIn: true as const,
  dataConsent: true as const,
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

  it("requires data consent and WhatsApp opt-in, and a house or campus", () => {
    expect(joinSubmitSchema.safeParse({ ...valid, dataConsent: false }).success).toBe(false);
    expect(joinSubmitSchema.safeParse({ ...valid, whatsappOptIn: false }).success).toBe(false);
    expect(joinSubmitSchema.safeParse({ ...valid, inHouseChurch: true }).success).toBe(false);
    expect(joinSubmitSchema.safeParse({ ...valid, campus: undefined }).success).toBe(false);
  });

  it("treats photo consent as optional and stores the real answer", () => {
    expect(joinSubmitSchema.parse({ ...valid, photoConsent: false }).photoConsent).toBe(false);
    expect(joinSubmitSchema.parse({ ...valid, photoConsent: true }).photoConsent).toBe(true);
    expect(joinSubmitSchema.parse({ ...valid, photoConsent: undefined }).photoConsent).toBe(false);
  });

  it("requires guardian consent when a child is on the form", () => {
    const child = {
      role: "child" as const,
      kind: "child" as const,
      ageBand: "6-11" as const,
      firstName: "Lerato",
      lastName: "Ndlovu",
      teamIds: ["kids-church"],
    };
    expect(joinSubmitSchema.safeParse({ ...valid, people: [submitter, child] }).success).toBe(false);
    expect(joinSubmitSchema.safeParse({ ...valid, people: [submitter, child], guardianConsent: true }).success).toBe(
      true
    );
  });

  it("rejects a bad WhatsApp number and accepts a South African mobile", () => {
    expect(joinSubmitSchema.safeParse({ ...valid, people: [{ ...submitter, phone: "123" }] }).success).toBe(false);
    expect(joinSubmitSchema.safeParse({ ...valid, people: [{ ...submitter, phone: "not-a-number" }] }).success).toBe(
      false
    );
    expect(joinSubmitSchema.safeParse({ ...valid, people: [{ ...submitter, phone: "1".repeat(33) }] }).success).toBe(
      false
    );
    expect(joinSubmitSchema.safeParse({ ...valid, people: [{ ...submitter, phone: "082 360 8111" }] }).success).toBe(
      true
    );
  });

  it("accepts optional per-team served-before answers and rejects answers for unselected teams", () => {
    expect(joinSubmitSchema.parse({ ...valid, people: [{ ...submitter }] }).people[0]?.servedBefore).toBeUndefined();
    const withAnswers = joinSubmitSchema.parse({
      ...valid,
      people: [{ ...submitter, servedBefore: { welcoming: true, hospitality: false } }],
    });
    expect(withAnswers.people[0]?.servedBefore).toEqual({ welcoming: true, hospitality: false });
    expect(
      joinSubmitSchema.safeParse({
        ...valid,
        people: [{ ...submitter, servedBefore: { "tech-team": true } }],
      }).success
    ).toBe(false);
  });

});


describe("joinSubmitSchemaFor question toggles", () => {
  const off = {
    family: false,
    houseChurch: false,
    availability: false,
    servedBefore: false,
  };

  it("allows a submitter-only payload when optional questions are off", () => {
    const parsed = joinSubmitSchemaFor({ questions: off }).safeParse({
      startedAt: Date.now() - 5_000,
      people: [submitter],
      whatsappOptIn: true,
      dataConsent: true,
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.timeIds).toEqual([]);
      expect(parsed.data.availability).toBeUndefined();
      expect(parsed.data.inHouseChurch).toBeUndefined();
    }
  });

  it("rejects family members when the family question is off", () => {
    const parsed = joinSubmitSchemaFor({ questions: off }).safeParse({
      startedAt: Date.now() - 5_000,
      people: [submitter, { ...submitter, role: "spouse", firstName: "Sipho" }],
      whatsappOptIn: true,
      dataConsent: true,
    });
    expect(parsed.success).toBe(false);
  });

  it("accepts a custom team id from the form config", () => {
    const parsed = joinSubmitSchemaFor({
      knownTeamIds: new Set(["welcome-desk"]),
      questions: off,
    }).safeParse({
      startedAt: Date.now() - 5_000,
      people: [{ ...submitter, teamIds: ["welcome-desk"] }],
      whatsappOptIn: true,
      dataConsent: true,
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects a hidden team id when a config set is supplied, even if it is a default serve-teams id", () => {
    const parsed = joinSubmitSchemaFor({
      knownTeamIds: new Set(["welcoming"]),
      questions: off,
    }).safeParse({
      startedAt: Date.now() - 5_000,
      people: [{ ...submitter, teamIds: ["tech-team"] }],
      whatsappOptIn: true,
      dataConsent: true,
    });
    expect(parsed.success).toBe(false);
  });
});
