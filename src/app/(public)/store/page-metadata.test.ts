import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/store/cover", () => ({ coverSrcsFor: vi.fn() }));
vi.mock("@/lib/store/db", () => ({ storeAdminClient: vi.fn() }));
vi.mock("@/services/store", () => ({ listPublishedProducts: vi.fn() }));
vi.mock("./_components/email-forms", () => ({ ResendPurchasesForm: () => null }));
vi.mock("./_components/ui", () => ({ CoverImage: () => null }));

import { metadata } from "./page";
import * as ogImage from "./opengraph-image";

describe("/store share metadata", () => {
  it("has a sensible title and description for the link preview", () => {
    expect(metadata.title).toBe("FFSA Store");
    expect(metadata.description).toBe("Year-End Review, books and merch from Fire & Fragrance South Africa");
    expect(metadata.openGraph).toMatchObject({ title: "FFSA Store", url: "/store", type: "website" });
  });

  it("asks for the large card on Twitter and others", () => {
    expect(metadata.twitter).toMatchObject({ card: "summary_large_image", title: "FFSA Store" });
  });

  it("serves a 1200×630 JPEG image with alt text through the file convention", () => {
    expect(ogImage.size).toEqual({ width: 1200, height: 630 });
    expect(ogImage.contentType).toBe("image/jpeg");
    expect(ogImage.alt).toMatch(/Store/);
    expect(ogImage.dynamic).toBe("force-static");
  });
});
