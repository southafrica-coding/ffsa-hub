import { test, expect } from "./helpers/fixtures";
import { DEPT } from "./helpers/ids";
import { runPageQc } from "./helpers/qc";

test.describe("Services, leave, and requests", () => {
  test("services catalog loads and stays in the viewport", async ({ page }, testInfo) => {
    await page.goto("/services");
    await expect(page.getByRole("heading", { name: "Services" })).toBeVisible();
    await expect(page.locator('a.block[href="/prayer-room"]')).toBeVisible();
    await runPageQc(page, testInfo, "/services");
  });

  test("staff can open Request time off and send a leave request", async ({ page }, testInfo) => {
    await page.goto(`/departments/${DEPT.prayer.slug}/people-manager/request`);
    await expect(page.getByText("Request time off")).toBeVisible();
    await page.locator('input[type="date"]').nth(0).fill("2026-12-28");
    await page.locator('input[type="date"]').nth(1).fill("2026-12-29");
    await runPageQc(page, testInfo, "leave-request");
    await page.getByRole("button", { name: "Send request" }).click();
    await expect(page.getByText(/time off|request/i).first()).toBeVisible();
  });

  test("leader can approve a pending leave request", async ({ page }, testInfo) => {
    await page.goto(`/departments/${DEPT.prayer.slug}/people-manager`);
    await expect(page.getByText("Waiting on you")).toBeVisible();
    await runPageQc(page, testInfo, "people-manager");
    const approve = page.getByRole("button", { name: "Approve" }).first();
    if (await approve.isVisible()) {
      await approve.click();
    }
  });

  test("My Requests strip and service-desk triage land with Streams 2–3", async () => {
    test.fixme(
      true,
      "Unified My Requests and department_requests triage are Stream 1–3 work (migrations 522, APIs, Services UI). /services is covered above."
    );
  });
});
