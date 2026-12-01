import { ImageResponse } from "next/og";
import { logOgAssetFailed, readBundledAsset } from "@/lib/og/asset-cache";
import path from "node:path";
import sharp from "sharp";
import { OG_SIZE } from "./defaults";

/**
 * Public Missio typographic cards: paper page in a dark frame, MISSIŌ
 * wordmark, Fraunces title, Archivo meta, terra rule. Matches the
 * approved connect mockup. Token-gated or personal pages must not use
 * this helper — they get defaultOgCard() instead.
 */
export type MissioPublicCardInput = {
  title: string | string[];
  meta?: string;
};

export const CONNECT_OG_TITLE_LINES = ["We’re glad", "you’re here."];
export const CONNECT_OG_META =
  "Tell us who you are and someone from Missio will say hi this week.";

export const JOIN_OG_TITLE_LINES = ["I’d like", "to serve"];
export const JOIN_OG_META = "Tell us how you can serve at Missio.";

export const SERVE_OG_TITLE = "Serve · Missio";
export const SERVE_OG_META = "Serving at Missio.";

const FONTS_DIR = path.join(process.cwd(), "public", "brand", "fonts");
const WORDMARK = path.join(
  process.cwd(),
  "public",
  "brands",
  "missio",
  "missio-wordmark.png"
);
const MARK_HEIGHT = 48;

function linesFrom(title: string | string[]): string[] {
  if (Array.isArray(title)) return title.map((l) => l.trim()).filter(Boolean);
  const trimmed = title.trim();
  return trimmed ? [trimmed] : ["Missio"];
}

async function readFont(name: string): Promise<Buffer | null> {
  try {
    return await readBundledAsset(path.join(FONTS_DIR, name));
  } catch {
    return null;
  }
}

async function loadMark() {
  try {
    const raw = await readBundledAsset(WORDMARK);
    if (!raw) return null;
    const { data, info } = await sharp(raw)
      .resize({ height: MARK_HEIGHT * 2, fit: "inside" })
      .png()
      .toBuffer({ resolveWithObject: true });
    return {
      src: `data:image/png;base64,${data.toString("base64")}`,
      width: Math.round(info.width / 2),
      height: Math.round(info.height / 2),
    };
  } catch (err) {
    logOgAssetFailed(WORDMARK, err);
    return null;
  }
}

async function loadFonts() {
  const [archivo500, archivo800, fraunces] = await Promise.all([
    readFont("Archivo-Medium.ttf"),
    readFont("Archivo-ExtraBold.ttf"),
    readFont("Fraunces-MediumDisplay.ttf"),
  ]);
  type FontWeight = 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900;
  const fonts: { name: string; data: Buffer; weight: FontWeight; style: "normal" }[] =
    [];
  if (fraunces)
    fonts.push({ name: "Fraunces", data: fraunces, weight: 600, style: "normal" });
  if (archivo800)
    fonts.push({ name: "Archivo", data: archivo800, weight: 800, style: "normal" });
  if (archivo500)
    fonts.push({ name: "Archivo", data: archivo500, weight: 500, style: "normal" });
  return fonts;
}

export async function missioPublicOgCard(input: MissioPublicCardInput) {
  const lines = linesFrom(input.title);
  const meta = (input.meta ?? "").trim();
  const [fonts, mark] = await Promise.all([loadFonts(), loadMark()]);
  const long = lines.some((l) => l.length > 18) || lines.length > 3;
  const size = long ? 72 : 92;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          backgroundColor: "#1D2520",
        }}
      >
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            marginTop: 28,
            marginRight: 28,
            marginBottom: 28,
            marginLeft: 0,
            backgroundColor: "#F3F0E8",
            color: "#1C1B17",
            padding: "56px 72px 52px",
            fontFamily: "Archivo",
          }}
        >
          {mark ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={mark.src} width={mark.width} height={mark.height} alt="" />
          ) : (
            <div
              style={{
                display: "flex",
                fontFamily: "Archivo",
                fontSize: 28,
                fontWeight: 800,
                letterSpacing: 4,
                textTransform: "uppercase",
              }}
            >
              Missio
            </div>
          )}
          <div style={{ display: "flex", flex: 1 }} />
          <div style={{ display: "flex", flexDirection: "column", maxWidth: 900 }}>
            {lines.map((line) => (
              <div
                key={line}
                style={{
                  display: "flex",
                  fontFamily: "Fraunces",
                  fontSize: size,
                  fontWeight: 600,
                  lineHeight: 0.95,
                  letterSpacing: Math.round(size * -0.02 * 10) / 10,
                  color: "#1C1B17",
                }}
              >
                {line}
              </div>
            ))}
          </div>
          {meta ? (
            <div
              style={{
                display: "flex",
                marginTop: 28,
                fontFamily: "Archivo",
                fontSize: 26,
                fontWeight: 500,
                lineHeight: 1.35,
                color: "#5B574D",
                maxWidth: 980,
              }}
            >
              {meta}
            </div>
          ) : null}
          <div
            style={{
              display: "flex",
              width: 64,
              height: 4,
              backgroundColor: "#B4532E",
              marginTop: 28,
            }}
          />
        </div>
      </div>
    ),
    { ...OG_SIZE, fonts }
  );
}

export function connectOgCard() {
  return missioPublicOgCard({
    title: CONNECT_OG_TITLE_LINES,
    meta: CONNECT_OG_META,
  });
}

export function joinOgCard() {
  return missioPublicOgCard({
    title: JOIN_OG_TITLE_LINES,
    meta: JOIN_OG_META,
  });
}

export function serveMissioOgCard() {
  return missioPublicOgCard({
    title: SERVE_OG_TITLE,
    meta: SERVE_OG_META,
  });
}
