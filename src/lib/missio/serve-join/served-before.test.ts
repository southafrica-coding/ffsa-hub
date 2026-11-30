import { describe, expect, it } from "vitest";
import { isMissingServedBeforeColumn } from "./errors";
import {
  cleanServedBefore,
  parseServedBefore,
  servedBeforeForStore,
  teamLabelWithServedBefore,
} from "./served-before";

describe("served-before helpers", () => {
  it("keeps only answers for selected teams and stores an empty map as null", () => {
    const raw = { welcoming: true, hospitality: false, "tech-team": true };
    expect(cleanServedBefore(["welcoming", "hospitality"], raw)).toEqual({ welcoming: true, hospitality: false });
    expect(servedBeforeForStore(["welcoming"], { hospitality: false })).toBeNull();
    expect(servedBeforeForStore(["welcoming"], { welcoming: true })).toEqual({ welcoming: true });
  });

  it("labels a team with the answered served-before state", () => {
    expect(teamLabelWithServedBefore("welcoming", { welcoming: true })).toBe("Welcoming (served before)");
    expect(teamLabelWithServedBefore("welcoming", { welcoming: false })).toBe("Welcoming (not before)");
    expect(teamLabelWithServedBefore("welcoming", {})).toBe("Welcoming");
    expect(teamLabelWithServedBefore("setup-and-set-down", null)).toBe("Setup and set down");
  });

  it("parses a jsonb-shaped object and ignores junk", () => {
    expect(parseServedBefore({ welcoming: true, skip: "yes" })).toEqual({ welcoming: true });
    expect(parseServedBefore(null)).toBeNull();
    expect(parseServedBefore(["welcoming"])).toBeNull();
  });
});

describe("isMissingServedBeforeColumn", () => {
  it("recognises a missing served_before column and ignores other errors", () => {
    expect(
      isMissingServedBeforeColumn({
        code: "42703",
        message: 'column "served_before" does not exist',
      })
    ).toBe(true);
    expect(
      isMissingServedBeforeColumn({
        code: "PGRST204",
        message: "Could not find the 'served_before' column of 'missio_serve_people' in the schema cache",
      })
    ).toBe(true);
    expect(isMissingServedBeforeColumn({ code: "42703", message: 'column "email" does not exist' })).toBe(false);
    expect(isMissingServedBeforeColumn({ code: "42501", message: "permission denied for column served_before" })).toBe(
      false
    );
  });
});
