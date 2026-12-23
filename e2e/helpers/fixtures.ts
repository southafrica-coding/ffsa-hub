import { test as base } from "@playwright/test";
import { mockHubApis } from "./api-mocks";
import { signInAsStaff, stubTurnstile } from "./auth";

type Fixtures = {
  staffPage: void;
};

export const test = base.extend<Fixtures>({
  staffPage: [
    async ({ context, page, baseURL }, use) => {
      await stubTurnstile(page);
      await page.route("https://challenges.cloudflare.com/**", (route) =>
        route.fulfill({ status: 200, contentType: "application/javascript", body: "" })
      );
      await signInAsStaff(context, baseURL || "http://127.0.0.1:3000");
      await mockHubApis(page);
      await use();
    },
    { auto: true },
  ],
});

export { expect } from "@playwright/test";
