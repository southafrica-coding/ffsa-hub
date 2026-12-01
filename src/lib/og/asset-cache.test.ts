import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { readBundledAsset } from "./asset-cache";

const dir = mkdtempSync(path.join(os.tmpdir(), "og-asset-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("readBundledAsset", () => {
  it("returns the same promise for the same file (one read per instance)", async () => {
    const f = path.join(dir, "a.bin");
    writeFileSync(f, "abc");
    const p1 = readBundledAsset(f);
    const p2 = readBundledAsset(f);
    expect(p1).toBe(p2);
    expect((await p1)?.toString()).toBe("abc");
  });

  it("does not cache a failed read, so a later render can recover", async () => {
    const f = path.join(dir, "late.bin");
    expect(await readBundledAsset(f)).toBeNull();
    writeFileSync(f, "now here");
    expect((await readBundledAsset(f))?.toString()).toBe("now here");
  });
});
