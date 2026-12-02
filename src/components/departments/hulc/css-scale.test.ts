/**
 * hulc.module.css stays on the Hub scale: every gap / padding / margin is a --space-* token
 * (or 0), every font-size a --text-*-size token or one of the named display sizes, and the
 * tap targets stay 44px or more.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const CSS = readFileSync(join(process.cwd(), "src/components/departments/hulc/hulc.module.css"), "utf8");

/** [selector, declaration] pairs, comments stripped. */
function declarations(): Array<[string, string, string]> {
  const out: Array<[string, string, string]> = [];
  const body = CSS.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const match of body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = match[1]!.trim();
    for (const line of match[2]!.split(";")) {
      const [prop, ...rest] = line.split(":");
      if (!prop || rest.length === 0) continue;
      out.push([selector, prop.trim(), rest.join(":").replace(/!important/, "").trim()]);
    }
  }
  return out;
}

const SPACING = /^(gap|row-gap|column-gap|padding(-top|-right|-bottom|-left)?|margin(-top|-right|-bottom|-left)?)$/;
const SPACE_TOKEN = /^var\(--space-[1-7], \d+px\)$/;
/** Masthead title and display numerals: above the type scale on purpose. */
const DISPLAY_SIZES = new Set(["32px", "40px", "44px"]);

describe("hulc.module.css on the Hub scale", () => {
  it("spacing uses --space-* tokens (or 0) only", () => {
    const off: string[] = [];
    for (const [selector, prop, value] of declarations()) {
      if (!SPACING.test(prop)) continue;
      // Visually-hidden helpers use the standard -1px / 0 trick.
      if (selector.includes("visuallyHidden") || selector.includes("honeypot")) continue;
      const tokens = value
        .replace(/calc\((.*)\)/, "$1")
        .replace(/\+ env\([^)]*\)\)?/, "")
        .split(/\s+/)
        .filter(Boolean);
      for (const token of tokens) {
        if (token === "0" || token === "auto" || SPACE_TOKEN.test(token) || /^var\(--space-[1-7],$/.test(token) || /^\d+px\)$/.test(token)) continue;
        off.push(`${selector} ${prop}: ${value}`);
      }
    }
    expect(off).toEqual([]);
  });

  it("font sizes use --text-*-size tokens, or a named display size", () => {
    const off = declarations()
      .filter(([, prop]) => prop === "font-size")
      .filter(([, , value]) => !/^var\(--text-[a-z]+-size, \d+px\)$/.test(value) && !DISPLAY_SIZES.has(value))
      .map(([selector, , value]) => `${selector}: ${value}`);
    expect(off).toEqual([]);
  });

  it("tap targets stay 44px or more", () => {
    const heights = declarations()
      .filter(([, prop]) => prop === "min-height" || prop === "height")
      .filter(([selector]) =>
        /^(\.primary|\.small|\.link|\.input|\.toggle|\.radio|\.check|\.option|\.row|\.countryButton|\.counterButton|\.errorSummary a|a\.rowName)$/.test(
          selector.split(",").pop()!.trim()
        )
      )
      .map(([selector, , value]) => [selector, parseInt(value, 10)] as const);
    expect(heights.length).toBeGreaterThan(8);
    for (const [selector, px] of heights) expect(px, selector).toBeGreaterThanOrEqual(44);
  });
});
