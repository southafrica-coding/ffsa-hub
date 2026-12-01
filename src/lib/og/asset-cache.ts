import { readFile } from "node:fs/promises";
import path from "node:path";

/** Bundled card assets (fonts, wordmarks) are read from disk once per
 *  server instance and the promise is kept at module level, so concurrent
 *  and later renders share one read. A failed read is NOT cached: the next
 *  render retries instead of being stuck with a font-less card. Paths must
 *  be bundled files (public/brand/...), never user input. */
const cache = new Map<string, Promise<Buffer | null>>();

export const OG_ASSET_FAIL_PREFIX = "[og] asset load failed";

/** Repo-relative path for logs. Never emit an absolute path. */
export function relativeOgAssetPath(file: string): string {
  const rel = path.relative(process.cwd(), file);
  if (!rel || path.isAbsolute(rel) || rel.startsWith("..")) {
    return path.basename(file);
  }
  return rel.split(path.sep).join("/");
}

export function logOgAssetFailed(file: string, err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  console.error(OG_ASSET_FAIL_PREFIX, relativeOgAssetPath(file), message);
}

export function readBundledAsset(file: string): Promise<Buffer | null> {
  const hit = cache.get(file);
  if (hit) return hit;
  const p = readFile(file).then(
    (buf) => buf,
    (err) => {
      cache.delete(file);
      logOgAssetFailed(file, err);
      return null;
    }
  );
  cache.set(file, p);
  return p;
}
