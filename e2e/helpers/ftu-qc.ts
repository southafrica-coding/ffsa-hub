import type { Page } from "@playwright/test";

export type FtuFinding = {
  kind: "jargon" | "empty-state" | "dead-end" | "error";
  detail: string;
};

const JARGON = [
  "STAFF_LANGUAGE",
  "FFSA staff with ministries under them",
  "not in the live schema",
  "module you already have",
  "This tab only points at that cycle",
  "The live roster is on Ministries",
  "Preview the Slack messages",
];

const DEAD_END = [
  "404",
  "This page could not be found",
  "This page did not load",
  "Application error",
  "Department data failed",
];

export async function auditFirstTimeUser(page: Page): Promise<FtuFinding[]> {
  const text = await page.locator("body").innerText();
  const findings: FtuFinding[] = [];

  for (const phrase of JARGON) {
    if (text.includes(phrase)) {
      findings.push({ kind: "jargon", detail: phrase });
    }
  }

  if (/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i.test(text)) {
    findings.push({ kind: "jargon", detail: "raw UUID visible in page text" });
  }

  for (const phrase of DEAD_END) {
    if (text.includes(phrase)) {
      findings.push({ kind: "dead-end", detail: phrase });
    }
  }

  const emptyNotes = page.locator("text=/No .+ yet|Nothing entered|No services/i");
  const emptyCount = await emptyNotes.count();
  if (emptyCount > 0) {
    const cta = page.getByRole("link").or(page.getByRole("button"));
    if ((await cta.count()) === 0) {
      findings.push({ kind: "empty-state", detail: "empty state without a next action" });
    }
  }

  const retry = page.getByRole("button", { name: /retry|try again/i });
  if (text.toLowerCase().includes("couldn't load") && (await retry.count()) === 0) {
    findings.push({ kind: "error", detail: "error copy without a Retry action" });
  }

  return findings;
}
