import { defineConfig, devices } from "@playwright/test";

const baseURL = process.env.BASE_URL || "http://127.0.0.1:3000";
const usingExternalBase = Boolean(process.env.BASE_URL);

/**
 * Local E2E env. Placeholder keys only — never production Supabase.
 * The mock Auth/REST server listens on 54321.
 */
export const e2eEnv = {
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "e2e-anon-key",
  SUPABASE_SERVICE_ROLE_KEY: "e2e-service-role-key",
  NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3000",
  NEXT_PUBLIC_SITE_URL: "http://127.0.0.1:3000",
  HULC_FOLLOW_UP_ENABLED: "true",
  HULC_CONNECT_CARD_LIVE: "true",
  HULC_TURNSTILE_SECRET_KEY: "e2e-turnstile-secret",
  HULC_TURNSTILE_HOSTNAMES: "127.0.0.1,localhost",
  NEXT_PUBLIC_HULC_TURNSTILE_SITE_KEY: "e2e-site-key",
};

export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.spec.ts",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [["list"], ["html", { open: "never", outputFolder: "e2e/playwright-report" }]],
  outputDir: "e2e/test-results",
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
    locale: "en-ZA",
    timezoneId: "Africa/Johannesburg",
  },
  projects: [
    {
      name: "desktop",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: "iphone",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
      },
    },
  ],
  webServer: usingExternalBase
    ? undefined
    : {
        command: "node scripts/qa/start-e2e.mjs",
        url: "http://127.0.0.1:3000/login",
        reuseExistingServer: !process.env.CI,
        timeout: 180_000,
        stdout: "pipe",
        stderr: "pipe",
        env: {
          ...process.env,
          ...e2eEnv,
        },
      },
});
