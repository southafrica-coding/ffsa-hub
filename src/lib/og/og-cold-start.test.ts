import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");

/** Cards with no per-request data. They must be prerendered at build
 *  (fonts read at build time) so a cold function never has to find font
 *  files on disk: a font-less render throws "No fonts are loaded" (500)
 *  and chat apps cache the miss. */
const STATIC_CARDS = [
  "src/app/connect/missio/opengraph-image.tsx",
  "src/app/(public)/serve/missio/opengraph-image.tsx",
  "src/app/(public)/serve/missio/join/opengraph-image.tsx",
  "src/app/(public)/serve/missio/care/opengraph-image.tsx",
  "src/app/(public)/serve/missio/privacy/opengraph-image.tsx",
  "src/app/(public)/store/opengraph-image.tsx",
  "src/app/(public)/store/library/opengraph-image.tsx",
  "src/app/(public)/store/library/[productId]/opengraph-image.tsx",
  "src/app/missio/sunday-feedback/open/opengraph-image.tsx",
];

/** Cards that read the database per slug: cached, not per-request. */
const REVALIDATED_CARDS = [
  "src/app/(public)/f/[slug]/opengraph-image.tsx",
  "src/app/(public)/fb/[slug]/opengraph-image.tsx",
  "src/app/(public)/e/[slug]/opengraph-image.tsx",
  "src/app/(public)/apply/[programId]/opengraph-image.tsx",
  "src/app/(public)/store/p/[slug]/opengraph-image.tsx",
];

describe("link-preview cards: cold-start safety", () => {
  it.each(STATIC_CARDS)("%s is force-static", (file) => {
    const src = read(file);
    expect(src).toMatch(/export const dynamic = "force-static";/);
    expect(src).not.toMatch(/force-dynamic/);
  });

  it.each(REVALIDATED_CARDS)("%s is cached, never force-dynamic", (file) => {
    const src = read(file);
    expect(src).toMatch(/export const revalidate = \d+;/);
    expect(src).not.toMatch(/force-dynamic/);
  });

  it("traces the font and mark files into every opengraph-image function", () => {
    const cfg = read("next.config.ts");
    expect(cfg).toContain('"/**/opengraph-image*"');
    expect(cfg).toContain('"/missio/sunday-feedback/open/og"');
    for (const f of [
      "./public/brand/fonts/*.ttf",
      "./public/brand/*wordmark*.png",
      "./public/brand/ffx-graphic-blue.png",
      "./public/brands/missio/*.png",
    ]) {
      expect(cfg).toContain(f);
    }
  });
});
