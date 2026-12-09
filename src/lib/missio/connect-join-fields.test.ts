import { describe, expect, it } from "vitest";
import {
  EMPTY_JOIN_FIELDS,
  clearedJoinDependents,
  CARD_JOIN_FIELD_KEYS,
  joinFieldFacts,
  formatBaptism,
} from "./connect-join-fields";

describe("join field display and dependents", () => {
  it("omits empty fields", () => {
    expect(joinFieldFacts(EMPTY_JOIN_FIELDS)).toEqual([]);
  });

  it("labels filled fields, including Other text and a decline to be baptised", () => {
    const facts = joinFieldFacts({
      area: "Grimbeek Park",
      knowsSomeone: true,
      knowsSomeoneNames: "Thabo, North house",
      ageRange: "25_34",
      lifeStage: "other",
      lifeStageOther: "Gap year",
      heardAbout: "other",
      heardAboutOther: "A poster",
      baptized: false,
      baptismInterest: "maybe",
    });
    expect(facts).toEqual([
      { key: "area", label: "Area", value: "Grimbeek Park" },
      { key: "knows", label: "Knows someone", value: "Thabo, North house" },
      { key: "age", label: "Age", value: "25–34" },
      { key: "life", label: "Life stage", value: "Gap year" },
      { key: "heard", label: "How they heard", value: "A poster" },
      { key: "baptism", label: "Baptism", value: "Not baptised · Would like to be: Maybe" },
    ]);
    expect(formatBaptism(true, "yes")).toBe("Baptised");
  });

  it("limits the board card to area and knows-someone", () => {
    const filled = {
      area: "Grimbeek Park",
      knowsSomeone: true,
      knowsSomeoneNames: "Thabo, North house",
      ageRange: "25_34" as const,
      lifeStage: "other" as const,
      lifeStageOther: "Gap year",
      heardAbout: "other" as const,
      heardAboutOther: "A poster",
      baptized: false,
      baptismInterest: "maybe" as const,
    };
    expect(joinFieldFacts(filled).map((fact) => fact.key)).toEqual([
      "area",
      "knows",
      "age",
      "life",
      "heard",
      "baptism",
    ]);
    expect(joinFieldFacts(filled, CARD_JOIN_FIELD_KEYS).map((fact) => fact.key)).toEqual(["area", "knows"]);
  });

  it("clears dependents when the parent answer no longer allows them", () => {
    expect(
      clearedJoinDependents({
        ...EMPTY_JOIN_FIELDS,
        knowsSomeone: false,
        knowsSomeoneNames: "Thabo",
        lifeStage: "working",
        lifeStageOther: "Gap year",
        heardAbout: "social",
        heardAboutOther: "A poster",
        baptized: true,
        baptismInterest: "yes",
      })
    ).toMatchObject({
      knowsSomeoneNames: null,
      lifeStageOther: null,
      heardAboutOther: null,
      baptismInterest: null,
    });
  });
});

  it("sends null for *_other when the parent is blank, not only when another option is picked", () => {
    expect(
      clearedJoinDependents({
        ...EMPTY_JOIN_FIELDS,
        lifeStage: null,
        lifeStageOther: "Gap year",
        heardAbout: null,
        heardAboutOther: "A poster",
      })
    ).toMatchObject({ lifeStageOther: null, heardAboutOther: null });
  });

