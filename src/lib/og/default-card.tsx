import { ImageResponse } from "next/og";
import { logOgAssetFailed, readBundledAsset } from "@/lib/og/asset-cache";
import path from "node:path";
import sharp from "sharp";
import { OG_SIZE } from "./defaults";

// Default 1200×630 link-preview poster. Replaces the 4000×474 black
// wordmark that iMessage, WhatsApp and Slack could not crop into a card.
// The rendered artwork is committed at public/brand/og-default.png and
// referenced from metadata — there is no root opengraph-image.tsx,
// because that route is not public in middleware and would 307 to /login.
//
// The layout matches the approved "Default / login / hub home" mockup:
// black ground, white Fire & Fragrance wordmark, "South Africa · Hub"
// kicker, the FFSA tagline stacked as a poster headline, yellow rule.
// Satori cannot use the app's woff2 next/font files, so Roboto Black and
// Roboto Condensed Bold are bundled as TTFs and read off disk. A read
// failure falls back to system sans rather than failing the image.

export const DEFAULT_OG_SIZE = OG_SIZE;
export const DEFAULT_OG_CONTENT_TYPE = "image/png";
export const DEFAULT_OG_ALT = "Fire & Fragrance South Africa";

const BLACK = "#000000";
const WHITE = "#FFFFFF";
const YELLOW = "#FFB801";
const KICKER = "rgba(197, 194, 174, 0.55)";

const FONTS_DIR = path.join(process.cwd(), "public", "brand", "fonts");
const WORDMARK_PATH = path.join(
  process.cwd(),
  "public",
  "brand",
  "ff-wordmark-white.png"
);

const WORDMARK_DISPLAY_HEIGHT = 28;

/** Line breaks from the approved default-card mockup. The wording is
 *  the FFSA tagline (`CATALYZE OUR GENERATION · EVANGELIZE THE WORLD`);
 *  the wrap is the poster's, not a second slogan. */
export const DEFAULT_OG_HEADLINE = [
  "Catalyze our",
  "generation",
  "Evangelize",
  "the world",
] as const;

export const DEFAULT_OG_KICKER = "South Africa · Hub";

async function readFont(name: string): Promise<Buffer | null> {
  try {
    return await readBundledAsset(path.join(FONTS_DIR, name));
  } catch {
    return null;
  }
}

type Wordmark = { src: string; width: number; height: number };

async function loadWordmark(): Promise<Wordmark | null> {
  try {
    const raw = await readBundledAsset(WORDMARK_PATH);
    if (!raw) return null;
    // 2× the display size so the mark stays sharp on the 1200×630 card.
    const { data, info } = await sharp(raw)
      .resize({ height: WORDMARK_DISPLAY_HEIGHT * 2, fit: "inside" })
      .png()
      .toBuffer({ resolveWithObject: true });
    return {
      src: `data:image/png;base64,${data.toString("base64")}`,
      width: Math.round(info.width / 2),
      height: WORDMARK_DISPLAY_HEIGHT,
    };
  } catch (err) {
    logOgAssetFailed(WORDMARK_PATH, err);
    return null;
  }
}

export async function defaultOgCard(): Promise<ImageResponse> {
  const [black, condensed, wordmark] = await Promise.all([
    readFont("Roboto-Black.ttf"),
    readFont("RobotoCondensed-Bold.ttf"),
    loadWordmark(),
  ]);

  const fonts = [
    black
      ? { name: "FFSA Roboto", data: black, weight: 900 as const, style: "normal" as const }
      : null,
    condensed
      ? {
          name: "FFSA Condensed",
          data: condensed,
          weight: 700 as const,
          style: "normal" as const,
        }
      : null,
  ].filter(Boolean) as {
    name: string;
    data: Buffer;
    weight: 700 | 900;
    style: "normal";
  }[];

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          background: BLACK,
          color: WHITE,
          padding: "56px 64px 52px",
          fontFamily: black ? "FFSA Roboto" : "sans-serif",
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
              fontFamily: condensed ? "FFSA Condensed" : "sans-serif",
              fontWeight: 700,
              fontSize: 22,
              letterSpacing: 4,
              textTransform: "uppercase",
              color: WHITE,
            }}
          >
            Fire & Fragrance
          </div>
        )}

        <div style={{ display: "flex", flex: 1 }} />

        <div
          style={{
            display: "flex",
            fontFamily: condensed ? "FFSA Condensed" : "sans-serif",
            fontWeight: 700,
            fontSize: 16,
            letterSpacing: 4.5,
            textTransform: "uppercase",
            color: KICKER,
            marginBottom: 18,
          }}
        >
          {DEFAULT_OG_KICKER}
        </div>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            fontWeight: 900,
            fontSize: 78,
            lineHeight: 0.9,
            letterSpacing: -1.56,
            textTransform: "uppercase",
            color: WHITE,
            maxWidth: 1100,
          }}
        >
          {DEFAULT_OG_HEADLINE.map((line) => (
            <div key={line} style={{ display: "flex" }}>
              {line}
            </div>
          ))}
        </div>

        <div
          style={{
            display: "flex",
            width: 72,
            height: 8,
            background: YELLOW,
            marginTop: 32,
          }}
        />
      </div>
    ),
    {
      ...DEFAULT_OG_SIZE,
      fonts: fonts.length ? fonts : undefined,
    }
  );
}
