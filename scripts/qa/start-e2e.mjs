/**
 * Starts the mock Supabase, then Next.js, for Playwright.
 * Uses placeholder env only. Never production credentials.
 */
import { spawn } from "node:child_process";
import { startMockSupabase } from "./mock-supabase.mjs";

const env = {
  ...process.env,
  NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL || "http://127.0.0.1:54321",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "e2e-anon-key",
  SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY || "e2e-service-role-key",
  NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL || "http://127.0.0.1:3000",
  NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL || "http://127.0.0.1:3000",
  HULC_FOLLOW_UP_ENABLED: process.env.HULC_FOLLOW_UP_ENABLED || "true",
  HULC_CONNECT_CARD_LIVE: process.env.HULC_CONNECT_CARD_LIVE || "true",
  HULC_TURNSTILE_SECRET_KEY: process.env.HULC_TURNSTILE_SECRET_KEY || "e2e-turnstile-secret",
  HULC_TURNSTILE_HOSTNAMES: process.env.HULC_TURNSTILE_HOSTNAMES || "127.0.0.1,localhost",
  NEXT_PUBLIC_HULC_TURNSTILE_SITE_KEY: process.env.NEXT_PUBLIC_HULC_TURNSTILE_SITE_KEY || "e2e-site-key",
};

await startMockSupabase();
console.log("mock supabase ready on http://127.0.0.1:54321");

const child = spawn("npx", ["next", "dev", "-p", "3000", "-H", "127.0.0.1"], {
  stdio: "inherit",
  env,
});

const stop = () => {
  child.kill("SIGTERM");
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
child.on("exit", (code) => process.exit(code ?? 0));
