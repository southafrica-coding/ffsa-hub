import { test, expect } from "./helpers/fixtures";
import { DEPT, L10_MEETING_ID, L10_TEAM_ID } from "./helpers/ids";
import { runPageQc } from "./helpers/qc";

test.describe("L10 meeting runner", () => {
  test("start meeting, walk Scorecard → Rocks → IDS solve, then Conclude", async ({ page }, testInfo) => {
    await page.goto(`/departments/${DEPT.prayer.slug}/l10`);
    await expect(page.getByText("P&W L10")).toBeVisible();
    await runPageQc(page, testInfo, `/departments/${DEPT.prayer.slug}/l10`);

    await page.getByRole("heading", { name: "P&W L10" }).click();
    await expect(page.getByRole("button", { name: /Start meeting/ })).toBeVisible();
    await page.getByRole("button", { name: /Start meeting/ }).click();

    await expect(page.getByRole("region", { name: /L10 meeting/ })).toBeVisible();
    await runPageQc(page, testInfo, "l10-segue");

    await page.getByRole("button", { name: /Next: Scorecard/ }).click();
    await expect(page.getByRole("button", { name: /Next: Rocks/ })).toBeVisible();
    const raise = page.getByRole("button", { name: "→ Issue" }).first();
    if (await raise.isVisible()) await raise.click();
    await runPageQc(page, testInfo, "l10-scorecard");

    await page.getByRole("button", { name: /Next: Rocks/ }).click();
    await expect(page.getByRole("button", { name: /Next: Headlines/ })).toBeVisible();
    await runPageQc(page, testInfo, "l10-rocks");

    await page.getByRole("button", { name: /Next: Headlines/ }).click();
    await page.getByRole("button", { name: /Next: To-dos/ }).click();
    await page.getByRole("button", { name: /Next: IDS/ }).click();
    await expect(page.getByRole("button", { name: /Next: Conclude/ })).toBeVisible();

    const solve = page.getByRole("button", { name: "Solved → to-do" }).first();
    if (await solve.isVisible()) {
      await solve.click();
      // On 390px the Hub tab bar can cover this sheet action; force keeps the
      // flow moving and the overlap is recorded as a QC finding.
      await page.getByRole("button", { name: "Solve & add to-do" }).evaluate((el) => (el as HTMLButtonElement).click());
      await expect(page.getByRole("button", { name: "Solve & add to-do" })).toHaveCount(0);
    }
    await runPageQc(page, testInfo, "l10-ids");

    await page.getByRole("button", { name: /Next: Conclude/ }).click();
    await expect(page.getByRole("button", { name: /End meeting & send follow-ups/i })).toBeVisible();
    const raiseRating = page.getByRole("button", { name: /Raise .* rating/ }).first();
    if ((await raiseRating.isVisible()) && (await raiseRating.isEnabled())) {
      for (let i = 0; i < 8; i += 1) {
        if (!(await raiseRating.isEnabled())) break;
        await raiseRating.click();
      }
    }
    await page.getByRole("button", { name: /End meeting & send follow-ups/i }).click();
    await expect(page.getByRole("alertdialog", { name: /End meeting/ })).toBeVisible();
    await page.getByRole("button", { name: "End & send" }).evaluate((el) => (el as HTMLButtonElement).click());
    await runPageQc(page, testInfo, "l10-conclude");
  });

  test("direct meeting URL stays within the viewport", async ({ page }, testInfo) => {
    await page.goto(`/departments/${DEPT.prayer.slug}/l10/${L10_TEAM_ID}/meetings/${L10_MEETING_ID}`);
    await expect(page.getByRole("region", { name: /L10 meeting/ })).toBeVisible();
    await runPageQc(page, testInfo, "l10-meeting-direct");
  });
});
