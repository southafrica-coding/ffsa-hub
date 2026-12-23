import { test, expect } from "./helpers/fixtures";
import { CONNECT_TOKEN, DEPT, NIGHT_ID, PERSON_ID } from "./helpers/ids";
import { runPageQc } from "./helpers/qc";

test.describe("HULC mobile", () => {
  test("public QR Connect Card submits on a phone viewport", async ({ page }, testInfo) => {
    await page.goto(`/connect/hulc/${CONNECT_TOKEN}`);
    await expect(page.getByText(/Welcome|Jesus Night|HULC/i).first()).toBeVisible();
    await runPageQc(page, testInfo, "hulc-connect");

    await page.getByLabel("First name").fill("Lebo");
    await page.getByLabel("Surname").fill("Mokoena");
    await page.getByLabel("WhatsApp number").fill("0825550100");
    await page.getByRole("radio", { name: "Yes" }).check();
    await page.getByLabel(/I agree that Groot Universities/i).check();
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByText(/Thank you/i)).toBeVisible({ timeout: 15_000 });
    await runPageQc(page, testInfo, "hulc-connect-sent");
  });

  test("Agreement Gate, Follow-up home, host night QR/counter, WhatsApp link", async ({ page }, testInfo) => {
    await page.goto(`/departments/${DEPT.hulc.slug}/follow-up`);
    await expect(page.getByTestId("agreement")).toBeVisible();
    await runPageQc(page, testInfo, "hulc-agreement");
    await page.getByRole("button", { name: "I agree" }).click();
    await expect(page.getByText(/Potch Campus|Follow-up|Jesus Night|Lebo/i).first()).toBeVisible();
    await runPageQc(page, testInfo, "hulc-follow-up");

    await page.goto(`/departments/${DEPT.hulc.slug}/follow-up/nights/${NIGHT_ID}`);
    await expect(page.getByText(/Jesus Night|In the room/i).first()).toBeVisible();
    await runPageQc(page, testInfo, "hulc-night");

    await page.goto(`/departments/${DEPT.hulc.slug}/follow-up/people/${PERSON_ID}`);
    await expect(page.getByRole("heading", { name: /Lebo/ })).toBeVisible();
    await page.getByTestId("whatsapp").click();
    const wa = page.locator('a[href*="wa.me"]');
    await expect(wa.first()).toBeVisible();
    await runPageQc(page, testInfo, "hulc-person");
  });
});
