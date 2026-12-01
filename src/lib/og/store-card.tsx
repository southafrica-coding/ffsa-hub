import { ImageResponse } from "next/og";
import { OG_SIZE } from "./defaults";
import { loadFfsaOgFonts, loadFfsaWordmark, rasterDataUri } from "./card-assets";
import type { CoverBytes } from "./cover-bytes";
import { jpegResponse, toOgJpeg } from "./og-jpeg";

const WHITE = "#FFFFFF";
const INK = "#0A0A0A";
const MUTED = "#45423B";
const YELLOW = "#FFB801";
const PANE_WIDTH = 700;
const WORDMARK_HEIGHT = 22;

export function storeProductPosterTitle(title: string): string {
  return title.trim().replace(/(\S+)\s+(\d{4})$/, "$1\u00A0$2");
}

async function renderStoreProductCard(opts: {
  title: string;
  meta: string;
  cover: string | null;
}): Promise<ImageResponse> {
  const [{ fonts, roboto, condensed }, wordmark] = await Promise.all([
    loadFfsaOgFonts(),
    loadFfsaWordmark("black", WORDMARK_HEIGHT),
  ]);
  const title = storeProductPosterTitle(opts.title).toUpperCase();

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          background: WHITE,
          color: INK,
          fontFamily: roboto,
        }}
      >
        {opts.cover ? (
          <div
            style={{
              display: "flex",
              width: PANE_WIDTH,
              height: OG_SIZE.height,
              overflow: "hidden",
              background: "#111111",
              flexShrink: 0,
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={opts.cover}
              width={PANE_WIDTH}
              height={OG_SIZE.height}
              alt=""
              style={{ objectFit: "cover", objectPosition: "center 30%" }}
            />
          </div>
        ) : null}
        <div
          style={
            opts.cover
              ? {
                  display: "flex",
                  flexDirection: "column",
                  flex: 1,
                  padding: "52px 48px",
                  borderLeft: "2px solid #0A0A0A",
                }
              : {
                  display: "flex",
                  flexDirection: "column",
                  flex: 1,
                  padding: "56px 64px 52px",
                }
          }
        >
          {wordmark ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={wordmark.src}
              width={wordmark.width}
              height={wordmark.height}
              alt=""
              style={{ alignSelf: "flex-start" }}
            />
          ) : (
            <div
              style={{
                display: "flex",
                fontFamily: condensed,
                fontWeight: 700,
                fontSize: 18,
                letterSpacing: 3,
                textTransform: "uppercase",
              }}
            >
              Fire & Fragrance
            </div>
          )}
          <div style={{ display: "flex", flex: 1 }} />
          <div
            style={{
              display: "flex",
              alignItems: "center",
              fontFamily: condensed,
              fontWeight: 700,
              fontSize: 16,
              letterSpacing: 3.2,
              textTransform: "uppercase",
              color: MUTED,
            }}
          >
            <div
              style={{
                display: "flex",
                width: 28,
                height: 6,
                background: YELLOW,
                marginRight: 14,
              }}
            />
            Store
          </div>
          <div
            style={{
              display: "flex",
              marginTop: 16,
              fontWeight: 900,
              fontSize: opts.cover ? 52 : 64,
              lineHeight: 0.95,
              letterSpacing: -1.2,
              textTransform: "uppercase",
            }}
          >
            {title}
          </div>
          <div
            style={{
              display: "flex",
              marginTop: 18,
              fontSize: 22,
              color: MUTED,
            }}
          >
            {opts.meta}
          </div>
        </div>
      </div>
    ),
    { ...OG_SIZE, fonts }
  );
}

/** Store index: white editorial typographic card (PNG). */
export async function storeIndexOgCard(): Promise<ImageResponse> {
  return renderStoreProductCard({
    title: "Store",
    meta: "Reviews, books and merch",
    cover: null,
  });
}

/** Declared and served type for /store/p/[slug]/opengraph-image.
 *  Cover, typographic fallback, and hidden/default paths all JPEG so
 *  Next's static `contentType` matches the response. */
export const STORE_PRODUCT_OG_CONTENT_TYPE = "image/jpeg";

/** Product card. Always JPEG (cover or typographic fallback) so the
 *  declared og:image:type matches what is served. */
export async function storeProductOgCard(opts: {
  title: string;
  meta?: string;
  cover?: CoverBytes | null;
}): Promise<Response> {
  const meta = opts.meta ?? "Read in your browser";
  const cover = opts.cover
    ? await rasterDataUri(opts.cover.bytes, PANE_WIDTH, OG_SIZE.height, "north")
    : null;
  const res = await renderStoreProductCard({ title: opts.title, meta, cover });
  const { body } = await toOgJpeg(await res.arrayBuffer());
  return jpegResponse(body);
}
