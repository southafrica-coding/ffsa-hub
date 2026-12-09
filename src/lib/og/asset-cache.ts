import { readFile } from "node:fs/promises";
import path from "node:path";

/** Bundled card assets (fonts, wordmarks) are read from disk once per
 *  server instance and the promise is kept at module level, so concurrent
 *  and later renders share one read. A failed read is NOT cached: the next
 *  render retries instead of being stuck with a font-less card. Paths must
 *  be bundled files (public/brand/...), never user input. */
const cache = new Map<string, Promise<Buffer | null>>();

/** Log at most once per asset per instance. Failures are still retried. */
const logged = new Set<string>();

export const OG_ASSET_FAIL_PREFIX = "[og] asset load failed";

/** Repo-relative path for logs. Never emit an absolute path. */
export function relativeOgAssetPath(file: string): string {
  const rel = path.relative(process.cwd(), file);
  if (!rel || path.isAbsolute(rel) || rel.startsWith("..")) {
    return path.basename(file);
  }
  return rel.split(path.sep).join("/");
}

/** Node's ENOENT message includes the absolute path, so we log only
 *  `err.code` (e.g. "ENOENT"), falling back to `err.name`. */
function ogAssetFailCode(err: unknown): string {
  if (err && typeof err === "object") {
    const rec = err as { code?: unknown; name?: unknown };
    if (typeof rec.code === "string" && rec.code) return rec.code;
    if (typeof rec.name === "string" && rec.name) return rec.name;
  }
  return "Error";
}

export function logOgAssetFailed(file: string, err: unknown): void {
  if (logged.has(file)) return;
  logged.add(file);
  console.error(
    OG_ASSET_FAIL_PREFIX,
    relativeOgAssetPath(file),
    ogAssetFailCode(err)
  );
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
