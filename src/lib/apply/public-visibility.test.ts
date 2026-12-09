import { describe, expect, it } from "vitest";
import { publicApplyListing } from "./public-visibility";

const now = new Date("2026-12-01T12:00:00+02:00");
const open = {
  name: "Fire & Fragrance SA Experience 2027",
  code: "FFX",
  status: "active",
  application_open: true,
  application_deadline: "2027-06-01T22:00:00.000Z",
};

describe("publicApplyListing", () => {
  it("lists an active programme whose applications are still open", () => {
    expect(publicApplyListing(open, now)).toEqual({ kind: "open", program: open });
  });

  it("hides missing, inactive, closed, and past-deadline programmes", () => {
    expect(publicApplyListing(null, now).kind).toBe("hidden");
    expect(publicApplyListing(undefined, now).kind).toBe("hidden");
    expect(publicApplyListing({ ...open, status: "inactive" }, now).kind).toBe(
      "hidden"
    );
    expect(publicApplyListing({ ...open, application_open: false }, now).kind).toBe(
      "hidden"
    );
    expect(
      publicApplyListing(
        { ...open, application_deadline: "2026-11-01T22:00:00.000Z" },
        now
      ).kind
    ).toBe("hidden");
  });
});
