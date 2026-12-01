import { readFile } from "node:fs/promises";

/** Bundled card assets (fonts, wordmarks) are read from disk once per
 *  server instance and the promise is kept at module level, so concurrent
 *  and later renders share one read. A failed read is NOT cached: the next
 *  render retries instead of being stuck with a font-less card. Paths must
 *  be bundled files (public/brand/...), never user input. */
const cache = new Map<string, Promise<Buffer | null>>();

export function readBundledAsset(file: string): Promise<Buffer | null> {
  const hit = cache.get(file);
  if (hit) return hit;
  const p = readFile(file).then(
    (buf) => buf,
    () => {
      cache.delete(file);
      return null;
    }
  );
  cache.set(file, p);
  return p;
}
