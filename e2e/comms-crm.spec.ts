import { test, expect } from "./helpers/fixtures";
import { CAMPAIGN_ID } from "./helpers/ids";
import { runPageQc } from "./helpers/qc";

test.describe("Comms and Contacts CRM", () => {
  test("campaigns list and contacts directory load", async ({ page }, testInfo) => {
    await page.goto("/communications");
    await expect(page.getByRole("heading", { name: "Communications" })).toBeVisible();
    await expect(page.getByText("December partners letter")).toBeVisible();
    await runPageQc(page, testInfo, "/communications");

    await page.goto("/contacts");
    await expect(page.getByRole("heading", { name: /Contacts/i })).toBeVisible();
    await runPageQc(page, testInfo, "/contacts");
  });

  test("campaign composer shows audience count and send guard copy", async ({ page }, testInfo) => {
    await page.goto(`/communications/campaigns/${CAMPAIGN_ID}`);
    await expect(page.getByRole("heading", { name: "December partners letter" })).toBeVisible();
    await expect(page.getByText(/Current audience:/)).toBeVisible();
    await expect(page.getByText(/subscribed, not unsubscribed or bounced/)).toBeVisible();
    await runPageQc(page, testInfo, "campaign-composer");
  });

  test("segment builder, Personal Letter 390px preview, and Pre-Flight cockpit land with Streams 2–3", async () => {
    test.fixme(
      true,
      "Segment live count (#860), Personal Letter / Gmail Primary composer, and Pre-Flight deliverability cockpit are Stream 2–3. Current composer audience count and unsubscribe copy are covered above."
    );
  });
});
