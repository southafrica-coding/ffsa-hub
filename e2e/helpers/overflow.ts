import { expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

export type OverflowFinding = {
  scrollWidth: number;
  viewportWidth: number;
  overflowing: { tag: string; className: string; scrollWidth: number; clientWidth: number }[];
};

export async function measureOverflow(page: Page): Promise<OverflowFinding> {
  return page.evaluate(() => {
    const viewportWidth = window.innerWidth;
    const scrollWidth = document.documentElement.scrollWidth;
    const overflowing: OverflowFinding["overflowing"] = [];
    const nodes = Array.from(document.querySelectorAll("body *"));
    for (const node of nodes) {
      if (!(node instanceof HTMLElement)) continue;
      const style = window.getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden") continue;
      if (node.scrollWidth > node.clientWidth + 1 && node.clientWidth > 0) {
        const overflowX = style.overflowX;
        if (overflowX === "visible" || overflowX === "hidden") {
          overflowing.push({
            tag: node.tagName.toLowerCase(),
            className: String(node.className).slice(0, 80),
            scrollWidth: node.scrollWidth,
            clientWidth: node.clientWidth,
          });
        }
      }
    }
    return { scrollWidth, viewportWidth, overflowing: overflowing.slice(0, 20) };
  });
}

/** Hard gate: the page itself must not scroll sideways. */
export async function assertNoHorizontalOverflow(page: Page) {
  const finding = await measureOverflow(page);
  expect(
    finding.scrollWidth,
    `documentElement.scrollWidth ${finding.scrollWidth} > viewport ${finding.viewportWidth}`
  ).toBeLessThanOrEqual(finding.viewportWidth);
  return finding;
}

export async function saveQaShot(page: Page, name: string) {
  if (process.env.QA_SHOTS !== "1" && process.env.QA_SHOTS !== "true") return;
  const dir = path.join(process.cwd(), "e2e", "test-results", "qa-shots");
  fs.mkdirSync(dir, { recursive: true });
  const viewport = page.viewportSize();
  const file = `${name}-${viewport?.width ?? "vp"}x${viewport?.height ?? "vh"}.png`;
  await page.screenshot({ path: path.join(dir, file), fullPage: true });
}
