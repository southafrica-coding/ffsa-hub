import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import {
  OG_ASSET_FAIL_PREFIX,
  readBundledAsset,
  relativeOgAssetPath,
} from "./asset-cache";

const dir = mkdtempSync(path.join(os.tmpdir(), "og-asset-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(() => vi.restoreAllMocks());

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
    vi.spyOn(console, "error").mockImplementation(() => {});
    const f = path.join(dir, "late.bin");
    expect(await readBundledAsset(f)).toBeNull();
    writeFileSync(f, "now here");
    expect((await readBundledAsset(f))?.toString()).toBe("now here");
  });

  it("logs a repo-relative path and the error on a failed read, then returns null", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const f = path.join(dir, "missing.bin");
    expect(await readBundledAsset(f)).toBeNull();
    expect(spy).toHaveBeenCalledTimes(1);
    const [prefix, loggedPath, message] = spy.mock.calls[0];
    expect(prefix).toBe(OG_ASSET_FAIL_PREFIX);
    expect(String(loggedPath)).toBe("missing.bin");
    expect(String(loggedPath)).not.toMatch(/^[/\\]/);
    expect(String(loggedPath)).not.toContain(dir);
    expect(String(message)).toMatch(/ENOENT|no such file/i);
  });

  it("relativeOgAssetPath never emits an absolute path", () => {
    const underRepo = path.join(process.cwd(), "public", "brand", "fonts", "Roboto-Black.ttf");
    expect(relativeOgAssetPath(underRepo)).toBe("public/brand/fonts/Roboto-Black.ttf");
    expect(relativeOgAssetPath("/tmp/secret/key.ttf")).toBe("key.ttf");
  });
});
