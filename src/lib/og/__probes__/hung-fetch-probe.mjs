// Run in a child node process with --unhandled-rejections=strict (see
// safe-logo-hung-fetch.test.ts). Vitest installs its own unhandledRejection
// handler, so the in-process test cannot prove "no unhandled rejection";
// strict mode here makes one exit the process non-zero.
import { pathToFileURL } from "node:url";

const target = process.argv[2];
const { fetchAllowedStorageObject, ALLOWED_LOGO_HOST } = await import(
  pathToFileURL(target).href
);

// A fetch that only settles when aborted, like a hung socket.
globalThis.fetch = (_url, init) =>
  new Promise((_resolve, reject) => {
    const fail = () =>
      reject(new DOMException("The operation was aborted.", "AbortError"));
    if (init?.signal?.aborted) fail();
    else init?.signal?.addEventListener("abort", fail, { once: true });
  });

const url = `https://${ALLOWED_LOGO_HOST}/storage/v1/object/public/event-logos/mark.png`;
const out = await fetchAllowedStorageObject(url, { timeoutMs: 40 });
// Give a late loser rejection time to surface as unhandled.
await new Promise((r) => setTimeout(r, 200));
if (out !== null) {
  console.error("expected null, got bytes");
  process.exit(2);
}
console.log("OK");
