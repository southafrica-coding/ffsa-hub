import { OG_SIZE } from "@/lib/og/defaults";
import {
  STORE_INDEX_OG_ALT,
  STORE_INDEX_OG_CONTENT_TYPE,
  storeIndexShareCard,
} from "@/lib/og/store-index-card";

export const runtime = "nodejs";
// Static: rendered once at build (fonts and the cover are read from disk at
// build time), then served as a cached file. No per-request work.
export const dynamic = "force-static";
export const alt = STORE_INDEX_OG_ALT;
export const size = OG_SIZE;
export const contentType = STORE_INDEX_OG_CONTENT_TYPE;

export default async function Image() {
  return storeIndexShareCard();
}
