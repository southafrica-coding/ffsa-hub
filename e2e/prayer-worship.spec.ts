import { test, expect } from "./helpers/fixtures";
import { DEPT } from "./helpers/ids";
import { runPageQc } from "./helpers/qc";

test.describe("Prayer and worship", () => {
  test("Prayer Room wall loads", async ({ page }, testInfo) => {
    await page.goto("/prayer-room");
    await expect(page.getByRole("heading", { name: /Prayer room/i })).toBeVisible();
    await expect(page.getByRole("button", { name: "Week" }).or(page.getByText("Week"))).toBeVisible();
    await runPageQc(page, testInfo, "/prayer-room");
  });

  test("Song Library canonical route lists songs", async ({ page }, testInfo) => {
    await page.goto("/song-library");
    await expect(page.getByRole("heading", { name: "Song Library" })).toBeVisible();
    await runPageQc(page, testInfo, "/song-library");
  });

  test("duplicate songwriting library path still opens", async ({ page }, testInfo) => {
    await page.goto(`/departments/${DEPT.prayer.slug}/songwriting/library`);
    await expect(page.getByRole("heading", { name: /Songwriting/i })).toBeVisible();
    await expect(page.getByText("Holy Forever")).toBeVisible();
    await runPageQc(page, testInfo, "songwriting-library");
  });

  test("Evaluations tab is reachable for an evaluator", async ({ page }, testInfo) => {
    await page.goto("/prayer-room");
    const evaluators = page.getByRole("button", { name: /Evaluators/ });
    await expect(evaluators).toBeVisible();
    await evaluators.click();
    await runPageQc(page, testInfo, "prayer-evaluators");
  });

  test("Prayer Burn slot claim lands with Streams 1–3", async () => {
    test.fixme(true, "Prayer Burn is not on feat/departments-services yet (Stream 1 migration 524 + Stream 2/3 UI).");
  });

  test("canonical Song Library redirect lands with Stream 3", async () => {
    test.fixme(
      true,
      "Stream 3 canonicalizes /song-library and redirects /departments/[slug]/songwriting/library. Both routes currently render."
    );
  });

  test("unified Evaluations funnel lands with Streams 2–3", async () => {
    test.fixme(true, "The 4-stage Applied → Scheduled → Evaluated → Signed Off funnel is Stream 2/3 work.");
  });
});
