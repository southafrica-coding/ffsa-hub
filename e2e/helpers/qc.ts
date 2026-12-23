import fs from "node:fs";
import path from "node:path";
import type { Page, TestInfo } from "@playwright/test";
import { auditFirstTimeUser, type FtuFinding } from "./ftu-qc";
import { assertNoHorizontalOverflow, saveQaShot } from "./overflow";
import { auditTapTargets, type TapTargetFinding } from "./tap-targets";

export type QcReport = {
  route: string;
  overflow: Awaited<ReturnType<typeof assertNoHorizontalOverflow>>;
  tapTargets: TapTargetFinding[];
  ftu: FtuFinding[];
};

const reports: QcReport[] = [];

export function collectedQcReports() {
  return reports;
}

/** Overflow is a hard assertion. Tap-target and FTU findings are recorded for the review report. */
export async function runPageQc(page: Page, testInfo: TestInfo, route: string) {
  await page.waitForLoadState("domcontentloaded");
  const overflow = await assertNoHorizontalOverflow(page);
  const viewport = page.viewportSize();
  const tapTargets = viewport && viewport.width <= 390 ? await auditTapTargets(page) : [];
  const ftu = await auditFirstTimeUser(page);
  if (viewport && viewport.width <= 390) {
    const covered = await page.evaluate(() => {
      const bar = document.querySelector('[data-shell-tabbar="true"]');
      if (!(bar instanceof HTMLElement)) return false;
      const barBox = bar.getBoundingClientRect();
      const actions = Array.from(document.querySelectorAll("button, a")).filter((node) => {
        if (!(node instanceof HTMLElement)) return false;
        const box = node.getBoundingClientRect();
        return box.height > 0 && box.bottom > barBox.top + 4 && box.top < barBox.bottom;
      });
      return actions.length > 0;
    });
    if (covered) {
      ftu.push({ kind: "dead-end", detail: "phone tab bar overlaps a visible action" });
    }
  }
  const report: QcReport = { route, overflow, tapTargets, ftu };
  reports.push(report);
  const dir = path.join(process.cwd(), "e2e", "test-results");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "qc-findings.json"), JSON.stringify(reports, null, 2));
  await testInfo.attach(`qc-${route.replace(/\W+/g, "-")}`, {
    body: JSON.stringify(report, null, 2),
    contentType: "application/json",
  });
  await saveQaShot(page, `${testInfo.project.name}-${route.replace(/\W+/g, "-")}`);
  return report;
}
