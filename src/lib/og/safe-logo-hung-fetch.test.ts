import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

/** Vitest swallows `unhandledRejection`, so a leaked AbortError from the
 *  timeout race would pass an in-process test. Run the probe in a real
 *  node process where an unhandled rejection kills it. */
describe("fetchAllowedStorageObject hung fetch (strict child process)", () => {
  it("falls back to null with no unhandled rejection", () => {
    const probe = path.join(__dirname, "__probes__", "hung-fetch-probe.mjs");
    const target = path.join(__dirname, "safe-logo.ts");
    const res = spawnSync(
      process.execPath,
      ["--no-warnings", "--unhandled-rejections=strict", probe, target],
      { encoding: "utf8", timeout: 20_000 }
    );
    expect(res.stderr).not.toMatch(/AbortError|unhandled/i);
    expect(res.stdout.trim()).toBe("OK");
    expect(res.status).toBe(0);
  });
});
