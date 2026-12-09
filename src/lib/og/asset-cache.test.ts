import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import {
  OG_ASSET_FAIL_PREFIX,
  logOgAssetFailed,
  readBundledAsset,
  relativeOgAssetPath,
} from "./asset-cache";

const dir = mkdtempSync(path.join(os.tmpdir(), "og-asset-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(() => vi.restoreAllMocks());

function assertNoAbsolutePath(args: unknown[]) {
  for (const arg of args) {
    const s = String(arg);
    expect(s).not.toMatch(/^\//);
    expect(s).not.toContain(dir);
    expect(s).not.toContain(process.cwd());
  }
}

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

  it("logs the error code once, with no absolute path in any arg, and retries silently", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const f = path.join(dir, "missing.bin");
    expect(await readBundledAsset(f)).toBeNull();
    expect(await readBundledAsset(f)).toBeNull();
    expect(spy).toHaveBeenCalledTimes(1);
    const args = spy.mock.calls[0];
    expect(args[0]).toBe(OG_ASSET_FAIL_PREFIX);
    expect(args[1]).toBe("missing.bin");
    expect(args[2]).toBe("ENOENT");
    assertNoAbsolutePath(args);
  });

  it("logs err.name when the error has no code, and never logs err.message", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const file = path.join(process.cwd(), "public", "brand", "fonts", "ghost.ttf");
    const err = new Error(`ENOENT: no such file or directory, open '${file}'`);
    logOgAssetFailed(file, err);
    logOgAssetFailed(file, err);
    expect(spy).toHaveBeenCalledTimes(1);
    const args = spy.mock.calls[0];
    expect(args[0]).toBe(OG_ASSET_FAIL_PREFIX);
    expect(args[1]).toBe("public/brand/fonts/ghost.ttf");
    expect(args[2]).toBe("Error");
    assertNoAbsolutePath(args);
    expect(JSON.stringify(args)).not.toContain("no such file");
  });

  it("relativeOgAssetPath never emits an absolute path", () => {
    const underRepo = path.join(process.cwd(), "public", "brand", "fonts", "Roboto-Black.ttf");
    expect(relativeOgAssetPath(underRepo)).toBe("public/brand/fonts/Roboto-Black.ttf");
    expect(relativeOgAssetPath("/tmp/secret/key.ttf")).toBe("key.ttf");
  });
});
