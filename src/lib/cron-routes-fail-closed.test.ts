import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Guard: every Vercel cron route checks the caller through cron-auth, which
// refuses when CRON_SECRET is unset. A hand-rolled `cronSecret && auth !== …`
// check fails OPEN without the secret, so it isn't allowed here.

const CRON_DIR = join(process.cwd(), "src/app/api/cron");
// send-scheduled is moved to sendScheduledAuthorized (also fail closed) on
// fix/drip-cron-hmac; it's left alone here so the two branches don't conflict.
const HANDLED_ELSEWHERE = new Set(["send-scheduled"]);

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return routeFiles(path);
    return name === "route.ts" ? [path] : [];
  });
}

describe("cron routes fail closed", () => {
  const files = routeFiles(CRON_DIR).filter((f) => !HANDLED_ELSEWHERE.has(f.split("/").at(-2) ?? ""));

  it("finds the cron routes", () => {
    expect(files.length).toBeGreaterThanOrEqual(18);
  });

  it.each(files.map((f) => [f.slice(CRON_DIR.length + 1)]))("%s uses cronAuthorized", (rel) => {
    const src = readFileSync(join(CRON_DIR, rel), "utf8");
    expect(src).not.toMatch(/process\.env\.CRON_SECRET/);
    if (/\brentalCron\(request,/.test(src)) return; // checked below
    if (/\bhandleSundayFeedbackCron\(request,/.test(src)) return; // checked below
    expect(src).toMatch(/\b(cronAuthorized|sendScheduledAuthorized)\(request\)/);
  });

  it("the shared Sunday feedback cron handler checks cronAuthorized first", () => {
    const src = readFileSync(join(process.cwd(), "src/lib/missio/sunday-feedback/server/cron.ts"), "utf8");
    expect(src).not.toMatch(/process\.env\.CRON_SECRET/);
    expect(src).toMatch(/if \(!cronAuthorized\(request\)\) \{\s*return NextResponse\.json\(\{ error: "Unauthorized" \}, \{ status: 401 \}\);/);
  });

  it("the shared vehicle rental cron checks cronAuthorized first", () => {
    const src = readFileSync(join(process.cwd(), "src/lib/vehicles/rental-cron.ts"), "utf8");
    expect(src).toMatch(/if \(!cronAuthorized\(request\)\) return NextResponse\.json\(\{ error: "Unauthorized" \}, \{ status: 401 \}\)/);
  });
});
