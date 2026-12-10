import path from "node:path";
import { ImageResponse } from "next/og";
import { readBundledAsset } from "./asset-cache";
import { loadFfsaOgFonts, loadFfsaWordmark, rasterDataUri } from "./card-assets";
import { OG_SIZE } from "./defaults";
import { jpegResponse, toOgJpeg } from "./og-jpeg";

/** Link-preview card for /store: black, FFSA yellow, the Year-End Review
 *  cover tilted on the right. Photo-led, so it is served as JPEG (WhatsApp
 *  caps previews at 300 KB). The cover is a bundled file, not a DB read:
 *  this card is rendered once at build. Swap the file to feature a new
 *  product. */

export const STORE_INDEX_OG_ALT =
  "FFSA Store: Year-End Review, books and merch from Fire & Fragrance South Africa";
export const STORE_INDEX_OG_CONTENT_TYPE = "image/jpeg";
export const STORE_INDEX_COVER_FILE = path.join(
  process.cwd(),
  "public",
  "store",
  "og",
  "year-end-review-cover.jpg"
);

const INK = "#0A0A0A";
const BONE = "#F4F1E8";
const YELLOW = "#FFB801";
const COVER_W = 396;
const COVER_H = 560;

async function loadCover(): Promise<string | null> {
  const raw = await readBundledAsset(STORE_INDEX_COVER_FILE);
  if (!raw) return null;
  // 1.5x the displayed size keeps the tilted edges crisp.
  return rasterDataUri(raw, Math.round(COVER_W * 1.5), Math.round(COVER_H * 1.5), "north");
}

export async function storeIndexShareCard(): Promise<Response> {
  const [{ fonts, roboto, condensed }, wordmark, cover] = await Promise.all([
    loadFfsaOgFonts(),
    loadFfsaWordmark("white", 26),
    loadCover(),
  ]);

  const res = new ImageResponse(
    (
      <div
        style={{
          position: "relative",
          width: "100%",
          height: "100%",
          display: "flex",
          background: INK,
          backgroundImage: cover
            ? "radial-gradient(circle at 960px 340px, rgba(255,184,1,0.30), rgba(10,10,10,0) 440px)"
            : undefined,
          color: BONE,
          overflow: "hidden",
        }}
      >
        {cover ? (
          <>
            {/* The yellow plate behind the cover gives it depth. */}
            <div
              style={{
                position: "absolute",
                left: 766,
                top: 66,
                width: COVER_W,
                height: COVER_H,
                background: YELLOW,
                transform: "rotate(-5deg)",
              }}
            />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={cover}
              width={COVER_W}
              height={COVER_H}
              alt=""
              style={{
                position: "absolute",
                left: 752,
                top: 34,
                width: COVER_W,
                height: COVER_H,
                transform: "rotate(4deg)",
                boxShadow: "0 24px 60px rgba(0,0,0,0.7)",
              }}
            />
          </>
        ) : null}

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            width: cover ? 700 : "100%",
            height: "100%",
            padding: "56px 0 56px 64px",
          }}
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
                fontSize: 24,
                letterSpacing: 4,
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
              flexDirection: "column",
              marginTop: 0,
              fontFamily: roboto,
              fontWeight: 900,
              fontSize: 176,
              lineHeight: 0.84,
              letterSpacing: -5,
              textTransform: "uppercase",
            }}
          >
            <div style={{ display: "flex", color: BONE }}>FFSA</div>
            <div style={{ display: "flex", color: YELLOW }}>Store</div>
          </div>
          <div
            style={{
              display: "flex",
              marginTop: 28,
              fontFamily: condensed,
              fontWeight: 700,
              fontSize: 32,
              letterSpacing: 0.4,
              color: BONE,
            }}
          >
            Year-End Review, books and merch
          </div>
          <div
            style={{
              display: "flex",
              alignSelf: "flex-start",
              marginTop: 26,
              padding: "11px 18px",
              background: YELLOW,
              color: INK,
              fontFamily: condensed,
              fontWeight: 700,
              fontSize: 22,
              letterSpacing: 4,
              textTransform: "uppercase",
            }}
          >
            ffsahub.com/store
          </div>
        </div>
      </div>
    ),
    { ...OG_SIZE, fonts }
  );
  const { body } = await toOgJpeg(await res.arrayBuffer());
  return jpegResponse(body);
}
