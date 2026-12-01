import { describe, expect, it } from "vitest";
import { publicStoreListing } from "./public-visibility";

const listed = { title: "Year-End Review 2026", status: "published" };

describe("publicStoreListing", () => {
  it("lists a published product and hides missing, draft, or archived ones", () => {
    expect(publicStoreListing(listed)).toEqual({ kind: "listed", product: listed });
    expect(publicStoreListing(null).kind).toBe("hidden");
    expect(publicStoreListing({ ...listed, status: "draft" }).kind).toBe("hidden");
    expect(publicStoreListing({ ...listed, status: "archived" }).kind).toBe(
      "hidden"
    );
  });
});
