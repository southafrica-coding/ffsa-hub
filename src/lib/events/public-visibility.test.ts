import { describe, expect, it } from "vitest";
import { publicEventListing } from "./public-visibility";

const listed = {
  title: "Missio Students camp",
  status: "published",
  ticketing_enabled: true,
  location: "Takwasa camp site",
};

describe("publicEventListing", () => {
  it("lists a published, ticketed event", () => {
    expect(publicEventListing(listed)).toEqual({ kind: "listed", event: listed });
  });

  it("hides missing, draft, unpublished, completed, and unticketed events", () => {
    expect(publicEventListing(null).kind).toBe("hidden");
    expect(publicEventListing(undefined).kind).toBe("hidden");
    expect(publicEventListing({ ...listed, status: "draft" }).kind).toBe("hidden");
    expect(publicEventListing({ ...listed, status: "unpublished" }).kind).toBe(
      "hidden"
    );
    expect(publicEventListing({ ...listed, status: "completed" }).kind).toBe(
      "hidden"
    );
    expect(publicEventListing({ ...listed, ticketing_enabled: false }).kind).toBe(
      "hidden"
    );
    expect(
      publicEventListing({ title: "Ghost", status: "published" }).kind
    ).toBe("hidden");
  });

  it("treats cancelled as public cancellation, even without ticketing", () => {
    const cancelled = {
      title: "THE SEND",
      status: "cancelled",
      ticketing_enabled: false,
      cancellation_message: "We have postponed this gathering.",
    };
    expect(publicEventListing(cancelled)).toEqual({
      kind: "cancelled",
      event: cancelled,
    });
  });
});
