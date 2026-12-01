import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FORBIDDEN_OG_IMAGE_PATHS, OG_SIZE } from "./defaults";

const APP = path.resolve(__dirname, "../../app");

const OG_FILE_NAMES = new Set([
  "opengraph-image.tsx",
  "opengraph-image.ts",
  "opengraph-image.jsx",
  "opengraph-image.js",
  "opengraph-image.png",
  "opengraph-image.jpg",
  "opengraph-image.jpeg",
  "opengraph-image.gif",
  "opengraph-image.webp",
]);

const FORBIDDEN: ReadonlySet<string> = new Set(FORBIDDEN_OG_IMAGE_PATHS);

type ImageSource =
  | { kind: "file"; file: string }
  | { kind: "metadata"; value: string; file: string };

function walkPages(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (name === "api") continue;
      walkPages(full, acc);
    } else if (name === "page.tsx" || name === "page.ts" || name === "page.jsx" || name === "page.js") {
      acc.push(full);
    }
  }
  return acc;
}

function listOgFiles(dir: string): string[] {
  try {
    return readdirSync(dir).filter((n) => OG_FILE_NAMES.has(n)).map((n) => path.join(dir, n));
  } catch {
    return [];
  }
}

/** Collect string literals assigned to an `images` key inside an openGraph
 *  object (or a direct `images: [...]` in a metadata export). Good enough
 *  for this repo: no page builds og images from a variable today. */
function metadataImages(file: string): string[] {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return [];
  }
  const found: string[] = [];
  // images: "/path" or images: ["/path", ...] or images: [{ url: "/path" }]
  // or images: [DEFAULT_OG_IMAGE] — the crawlable default card.
  if (
    /images\s*:\s*\[\s*DEFAULT_OG_IMAGE\s*\]/.test(text) ||
    /shareMetadata\s*\(/.test(text)
  ) {
    found.push("/brand/og-default.png");
  }
  const block = /images\s*:\s*(\[[^\]]*\]|"[^"]+"|'[^']+')/g;
  for (const m of text.matchAll(block)) {
    const raw = m[1];
    for (const lit of raw.matchAll(/["']([^"']+)["']/g)) {
      found.push(lit[1]);
    }
  }
  return found;
}

function segmentFiles(dir: string, isLeaf: boolean): { layouts: string[]; pages: string[]; ogFiles: string[] } {
  const layouts = ["layout.tsx", "layout.ts"].map((n) => path.join(dir, n)).filter((f) => {
    try {
      statSync(f);
      return true;
    } catch {
      return false;
    }
  });
  const pages = isLeaf
    ? ["page.tsx", "page.ts", "page.jsx", "page.js"].map((n) => path.join(dir, n)).filter((f) => {
        try {
          statSync(f);
          return true;
        } catch {
          return false;
        }
      })
    : [];
  return { layouts, pages, ogFiles: listOgFiles(dir) };
}

function ancestors(pageFile: string): string[] {
  const dirs: string[] = [];
  let dir = path.dirname(pageFile);
  while (true) {
    dirs.push(dir);
    if (path.resolve(dir) === path.resolve(APP)) break;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return dirs;
}

/** Next.js uses the nearest opengraph-image file, unless a metadata
 *  `openGraph.images` in that segment or a closer one replaces it. */
function resolveOgImage(pageFile: string): ImageSource | { kind: "missing" } | { kind: "empty"; file: string } {
  const dirs = ancestors(pageFile).reverse(); // root → leaf
  let current: ImageSource | { kind: "empty"; file: string } | null = null;
  for (let i = 0; i < dirs.length; i++) {
    const isLeaf = i === dirs.length - 1;
    const { layouts, pages, ogFiles } = segmentFiles(dirs[i], isLeaf);
    if (ogFiles.length > 0) {
      current = { kind: "file", file: ogFiles[0] };
    }
    for (const file of [...layouts, ...pages]) {
      const images = metadataImages(file);
      if (images.length > 0) {
        current = { kind: "metadata", value: images[0], file };
      } else if (/images\s*:\s*\[\s*\]/.test(readFileSync(file, "utf8"))) {
        current = { kind: "empty", file };
      }
    }
  }
  return current ?? { kind: "missing" };
}

describe("every route resolves an og:image", () => {
  const pages = walkPages(APP);

  it("ships a crawlable 1200×630 default card at /brand/og-default.png", () => {
    // A root opengraph-image.tsx would be auto-wired as og:image, but
    // /opengraph-image is not a public middleware route (it 307s to
    // /login). Static .png paths skip the matcher, so metadata points here.
    expect(OG_SIZE).toEqual({ width: 1200, height: 630 });
    const defaults = readFileSync(path.resolve(__dirname, "./defaults.ts"), "utf8");
    expect(defaults).toContain("/brand/og-default.png");
    expect(existsSync(path.join(process.cwd(), "public/brand/og-default.png"))).toBe(true);
    expect(existsSync(path.join(APP, "opengraph-image.tsx"))).toBe(false);
  });

  it("does not use the 4000×474 wordmark as the root metadata image", () => {
    const layout = readFileSync(path.join(APP, "layout.tsx"), "utf8");
    for (const banned of FORBIDDEN) {
      expect(layout).not.toContain(`"${banned}"`);
      expect(layout).not.toContain(`'${banned}'`);
    }
    expect(layout).toContain("DEFAULT_OG_IMAGE");
    const defaults = readFileSync(path.resolve(__dirname, "./defaults.ts"), "utf8");
    expect(defaults).toContain("/brand/og-default.png");
  });

  it(`covers every page.tsx (${pages.length} routes)`, () => {
    expect(pages.length).toBeGreaterThan(50);
    const failures: string[] = [];
    for (const page of pages) {
      const rel = path.relative(APP, page);
      const resolved = resolveOgImage(page);
      if (resolved.kind === "missing") {
        failures.push(`${rel}: no opengraph-image and no openGraph.images`);
        continue;
      }
      if (resolved.kind === "empty") {
        failures.push(`${rel}: openGraph.images is empty in ${path.relative(APP, resolved.file)}`);
        continue;
      }
      if (resolved.kind === "metadata") {
        const url = resolved.value.split("?")[0];
        if (FORBIDDEN.has(url) || [...FORBIDDEN].some((b) => url.endsWith(b))) {
          failures.push(`${rel}: og:image is the wordmark (${resolved.value})`);
        }
      }
    }
    expect(failures, failures.join("\n")).toEqual([]);
  });
});
