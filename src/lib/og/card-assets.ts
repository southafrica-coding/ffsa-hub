import { logOgAssetFailed, readBundledAsset } from "@/lib/og/asset-cache";
import path from "node:path";
import sharp from "sharp";
import { SHARP_LIMIT_INPUT_PIXELS } from "@/lib/og/safe-logo";

/** Shared disk assets for FFSA typographic and photo-led cards.
 *  Satori cannot use the app's woff2 next/font files, so we read the
 *  bundled TTFs the default poster already ships. A read failure
 *  falls back to system sans rather than failing the image. */

const FONTS_DIR = path.join(process.cwd(), "public", "brand", "fonts");
const BRAND_DIR = path.join(process.cwd(), "public", "brand");

export type OgFont = {
  name: string;
  data: Buffer;
  weight: 700 | 900;
  style: "normal";
};

export type OgWordmark = { src: string; width: number; height: number };

async function readFontFile(name: string): Promise<Buffer | null> {
  try {
    return await readBundledAsset(path.join(FONTS_DIR, name));
  } catch {
    return null;
  }
}

export async function loadFfsaOgFonts(): Promise<{
  fonts: OgFont[];
  roboto: string;
  condensed: string;
}> {
  const [black, condensed] = await Promise.all([
    readFontFile("Roboto-Black.ttf"),
    readFontFile("RobotoCondensed-Bold.ttf"),
  ]);
  const fonts: OgFont[] = [];
  if (black) {
    fonts.push({
      name: "FFSA Roboto",
      data: black,
      weight: 900,
      style: "normal",
    });
  }
  if (condensed) {
    fonts.push({
      name: "FFSA Condensed",
      data: condensed,
      weight: 700,
      style: "normal",
    });
  }
  return {
    fonts,
    roboto: black ? "FFSA Roboto" : "sans-serif",
    condensed: condensed ? "FFSA Condensed" : "sans-serif",
  };
}

export async function loadFfsaWordmark(
  tone: "white" | "black",
  displayHeight: number
): Promise<OgWordmark | null> {
  const file =
    tone === "white" ? "ff-wordmark-white.png" : "ff-wordmark-black.png";
  try {
    const raw = await readBundledAsset(path.join(BRAND_DIR, file));
    if (!raw) return null;
    const { data, info } = await sharp(raw)
      .resize({ height: displayHeight * 2, fit: "inside" })
      .png()
      .toBuffer({ resolveWithObject: true });
    return {
      src: `data:image/png;base64,${data.toString("base64")}`,
      width: Math.round(info.width / 2),
      height: displayHeight,
    };
  } catch (err) {
    logOgAssetFailed(path.join(BRAND_DIR, file), err);
    return null;
  }
}

/** Prepare a raster (bundled file or already-loaded bytes) as a data URI
 *  cropped/covered to `width`×`height` for Satori. */
export async function rasterDataUri(
  input: Buffer,
  width: number,
  height: number,
  position: string = "centre"
): Promise<string | null> {
  try {
    const { data } = await sharp(input, { limitInputPixels: SHARP_LIMIT_INPUT_PIXELS })
      .resize(width, height, { fit: "cover", position })
      .png()
      .toBuffer({ resolveWithObject: true });
    return `data:image/png;base64,${data.toString("base64")}`;
  } catch {
    return null;
  }
}

export const FFX_GRAPHIC_PATH = path.join(
  BRAND_DIR,
  "ffx-graphic-blue.png"
);

export async function loadFfxGraphicPane(
  width: number,
  height: number
): Promise<string | null> {
  try {
    const raw = await readBundledAsset(FFX_GRAPHIC_PATH);
    if (!raw) return null;
    return await rasterDataUri(raw, width, height, "centre");
  } catch (err) {
    logOgAssetFailed(FFX_GRAPHIC_PATH, err);
    return null;
  }
}
