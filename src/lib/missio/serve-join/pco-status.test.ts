import { describe, expect, it } from "vitest";
import { pcoBadgeState } from "./pco-status";

describe("pcoBadgeState", () => {
  it("is In Planning Center only when a person id is stored or the match was confirmed", () => {
    expect(pcoBadgeState({ pcoStatus: "matched", pcoPersonId: "123" })).toBe("in_pco");
    expect(pcoBadgeState({ pcoStatus: "matched", pcoPersonId: null })).toBe("in_pco");
    expect(pcoBadgeState({ pcoStatus: "not_found", pcoPersonId: "123" })).toBe("in_pco");
  });

  it("is Needs invite only after a completed lookup found no person", () => {
    expect(pcoBadgeState({ pcoStatus: "not_found", pcoPersonId: null })).toBe("needs_invite");
  });

  it("is Not checked yet when the lookup was skipped, failed, or ambiguous", () => {
    expect(pcoBadgeState({ pcoStatus: "skipped", pcoPersonId: null })).toBe("not_checked");
    expect(pcoBadgeState({ pcoStatus: "ambiguous", pcoPersonId: null })).toBe("not_checked");
  });
});
