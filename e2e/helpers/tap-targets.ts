import type { Page } from "@playwright/test";

export type TapTargetFinding = {
  tag: string;
  text: string;
  width: number;
  height: number;
};

/** Flags visible interactive controls smaller than 44×44 on a phone viewport. */
export async function auditTapTargets(page: Page, min = 44): Promise<TapTargetFinding[]> {
  return page.evaluate((minSize) => {
    const findings: TapTargetFinding[] = [];
    const nodes = Array.from(
      document.querySelectorAll("a, button, [role='button'], input, select, textarea, [role='tab']")
    );
    for (const node of nodes) {
      if (!(node instanceof HTMLElement)) continue;
      const style = window.getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden" || style.pointerEvents === "none") continue;
      const rect = node.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      if (rect.bottom < 0 || rect.top > window.innerHeight) continue;
      if (rect.width + 0.5 < minSize || rect.height + 0.5 < minSize) {
        findings.push({
          tag: node.tagName.toLowerCase(),
          text: (node.innerText || node.getAttribute("aria-label") || node.getAttribute("name") || "").trim().slice(0, 60),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        });
      }
    }
    return findings.slice(0, 40);
  }, min);
}
