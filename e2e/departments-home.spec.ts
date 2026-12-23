import { test, expect } from "./helpers/fixtures";
import { DEPT } from "./helpers/ids";
import { runPageQc } from "./helpers/qc";

test.describe("Departments home", () => {
  test("switcher lists departments and opens a department home", async ({ page }, testInfo) => {
    await page.goto("/departments");
    await expect(page.getByRole("heading", { name: "Departments" })).toBeVisible();
    const listLink = page.locator(`a.block[href="/departments/${DEPT.prayer.slug}"]`);
    await expect(listLink).toBeVisible();
    await runPageQc(page, testInfo, "/departments");

    await listLink.click();
    await expect(page.getByRole("heading", { name: DEPT.prayer.name })).toBeVisible();
    await expect(page.getByRole("link", { name: "Overview" })).toBeVisible();
    await runPageQc(page, testInfo, `/departments/${DEPT.prayer.slug}`);
  });

  test("department home tabs render without a dead end", async ({ page }, testInfo) => {
    await page.goto(`/departments/${DEPT.prayer.slug}?tab=rocks`);
    await expect(page.getByRole("heading", { name: DEPT.prayer.name })).toBeVisible();
    await runPageQc(page, testInfo, `/departments/${DEPT.prayer.slug}?tab=rocks`);

    await page.goto(`/departments/${DEPT.prayer.slug}?tab=people`);
    await expect(page.getByRole("heading", { name: DEPT.prayer.name })).toBeVisible();
    await runPageQc(page, testInfo, `/departments/${DEPT.prayer.slug}?tab=people`);
  });

  test("search and My Departments pinning land with Stream 3 UI", async () => {
    test.fixme(
      true,
      "Stream 3 rebuilds /departments with search and a pinned My Departments section. Current page is the local-ui list."
    );
  });
});
