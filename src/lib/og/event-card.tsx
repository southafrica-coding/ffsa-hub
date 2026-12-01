import { ImageResponse } from "next/og";
import { logOgAssetFailed, readBundledAsset } from "@/lib/og/asset-cache";
import path from "node:path";
import sharp from "sharp";
import {
  MISSIO_OG_SLOGAN,
  OG_BRAND,
  formatEventOgMeta,
  ogBrandFromEvent,
  wrapPosterTitle,
  type OgBrand,
} from "@/lib/events/og";
import { OG_SIZE } from "./defaults";
import { logoIsLight } from "./logo-contrast";
import { fetchAllowedLogo } from "./safe-logo";

// Typographic 1200×630 event share cards. Missio matches the approved
// paper-in-frame mockup; Wild Ones uses the ember / ink palette; other
// brands use a typographic poster in their existing colours. Custom
// logos are fetched only through fetchAllowedLogo (allowlisted storage).
// events.hero_image_url is never read or fetched here.

export const EVENT_OG_SIZE = OG_SIZE;
export const EVENT_OG_CONTENT_TYPE = "image/png";
export const EVENT_OG_ALT = "FFSA Hub event";

export type EventOgInput = {
  title: string;
  start_date?: string | null;
  end_date?: string | null;
  location?: string | null;
  brand?: string | null;
  public_slug?: string | null;
  logo_url?: string | null;
  status?: string | null;
};

type Mark = { src: string; width: number; height: number; isLight: boolean };

const FONTS_DIR = path.join(process.cwd(), "public", "brand", "fonts");

const BUNDLED_MARK: Record<
  OgBrand,
  { file: string; height: number } | null
> = {
  missio: {
    file: path.join(process.cwd(), "public", "brands", "missio", "missio-wordmark.png"),
    height: 44,
  },
  wild_ones: {
    file: path.join(process.cwd(), "public", "brand", "wild-ones-wordmark-white.png"),
    height: 500,
  },
  ff: {
    file: path.join(process.cwd(), "public", "brand", "ff-wordmark-white.png"),
    height: 28,
  },
  preachers: {
    file: path.join(process.cwd(), "public", "brand", "preachers-wordmark-bone.png"),
    height: 40,
  },
  the_send: null,
  ffsa_camps: null,
};

async function readFont(name: string): Promise<Buffer | null> {
  try {
    return await readBundledAsset(path.join(FONTS_DIR, name));
  } catch {
    return null;
  }
}

async function loadBundledMark(
  file: string,
  displayHeight: number
): Promise<Mark | null> {
  try {
    const raw = await readBundledAsset(file);
    if (!raw) return null;
    const { data, info } = await sharp(raw)
      .resize({ height: displayHeight * 2, fit: "inside" })
      .png()
      .toBuffer({ resolveWithObject: true });
    return {
      src: `data:image/png;base64,${data.toString("base64")}`,
      width: Math.round(info.width / 2),
      height: Math.round(info.height / 2),
      isLight: await logoIsLight(raw),
    };
  } catch (err) {
    logOgAssetFailed(file, err);
    return null;
  }
}

const CUSTOM_LOGO_BOX = { width: 400, height: 120 };

export async function loadEventLogo(url: string): Promise<Mark | null> {
  const raw = await fetchAllowedLogo(url);
  if (!raw) return null;
  try {
    const { data, info } = await sharp(raw)
      .resize({ ...CUSTOM_LOGO_BOX, fit: "inside" })
      .png()
      .toBuffer({ resolveWithObject: true });
    return {
      src: `data:image/png;base64,${data.toString("base64")}`,
      width: info.width,
      height: info.height,
      isLight: await logoIsLight(raw),
    };
  } catch {
    return null;
  }
}

function statusKicker(status?: string | null): string | null {
  if (!status || status === "published") return null;
  if (status === "cancelled") return "Cancelled";
  return "No longer available";
}

function titleSize(lines: string[], large: number, small: number): number {
  const long = lines.some((l) => l.length > 16) || lines.length > 3;
  return long ? small : large;
}

async function loadFonts() {
  const [archivo800, archivo700, archivo500, oswald, robotoBlack, condensed] =
    await Promise.all([
      readFont("Archivo-ExtraBold.ttf"),
      readFont("Archivo-Bold.ttf"),
      readFont("Archivo-Medium.ttf"),
      readFont("Oswald-Bold.ttf"),
      readFont("Roboto-Black.ttf"),
      readFont("RobotoCondensed-Bold.ttf"),
    ]);
  type FontWeight = 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900;
  const fonts: { name: string; data: Buffer; weight: FontWeight; style: "normal" }[] =
    [];
  if (archivo800)
    fonts.push({ name: "Archivo", data: archivo800, weight: 800, style: "normal" });
  if (archivo700)
    fonts.push({ name: "Archivo", data: archivo700, weight: 700, style: "normal" });
  if (archivo500)
    fonts.push({ name: "Archivo", data: archivo500, weight: 500, style: "normal" });
  if (oswald)
    fonts.push({ name: "Oswald", data: oswald, weight: 700, style: "normal" });
  if (robotoBlack)
    fonts.push({ name: "Roboto", data: robotoBlack, weight: 900, style: "normal" });
  if (condensed)
    fonts.push({
      name: "Roboto Condensed",
      data: condensed,
      weight: 700,
      style: "normal",
    });
  return fonts;
}

function MarkWithContrast({
  mark,
  surfaceIsLight,
}: {
  mark: Mark;
  surfaceIsLight: boolean;
}) {
  const needsChip = mark.isLight === surfaceIsLight;
  const img = (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={mark.src} width={mark.width} height={mark.height} alt="" />
  );
  if (!needsChip) return img;
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: surfaceIsLight ? "#1C1B17" : "#F7F5EF",
        padding: 16,
      }}
    >
      {img}
    </div>
  );
}

function TitleBlock({
  lines,
  size,
  color,
  fontFamily,
  fontWeight,
  letterSpacing,
  lineHeight,
}: {
  lines: string[];
  size: number;
  color: string;
  fontFamily: string;
  fontWeight: number;
  letterSpacing: number;
  lineHeight: number;
}) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        fontFamily,
        fontWeight,
        fontSize: size,
        lineHeight,
        letterSpacing,
        color,
        textTransform: "uppercase",
        maxWidth: 1080,
      }}
    >
      {lines.map((line, i) => (
        <div key={i} style={{ display: "flex" }}>
          {line}
        </div>
      ))}
    </div>
  );
}

export async function eventOgCard(event: EventOgInput): Promise<ImageResponse> {
  const brand = ogBrandFromEvent(event);
  const b = OG_BRAND[brand];
  const title = (event.title ?? "FFSA Hub").slice(0, 90);
  const lines = wrapPosterTitle(title);
  const meta = formatEventOgMeta(event.start_date, event.end_date, event.location);
  const kicker = statusKicker(event.status);
  const custom = event.logo_url ? await loadEventLogo(event.logo_url) : null;
  const bundledSpec = BUNDLED_MARK[brand];
  const bundled =
    !custom && bundledSpec
      ? await loadBundledMark(bundledSpec.file, bundledSpec.height)
      : null;
  const mark = custom ?? bundled;
  const fonts = await loadFonts();

  const element =
    brand === "missio"
      ? missioCard({ mark, lines, meta, kicker })
      : brand === "wild_ones" && !custom && bundled
        ? wildOnesPortraitCard({ mark: bundled, lines, meta, kicker })
        : posterCard({
            brand,
            mark,
            lines,
            meta,
            kicker,
            label: b.label,
            bg: b.bg,
            text: b.text,
            accent: b.accent,
          });

  return new ImageResponse(element, { ...EVENT_OG_SIZE, fonts });
}

function missioCard({
  mark,
  lines,
  meta,
  kicker,
}: {
  mark: Mark | null;
  lines: string[];
  meta: string;
  kicker: string | null;
}) {
  const size = titleSize(lines, 96, 72);
  return (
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
          padding: "52px 64px 48px",
          fontFamily: "Archivo",
        }}
      >
        {mark ? (
          <MarkWithContrast mark={mark} surfaceIsLight />
        ) : (
          <div
            style={{
              display: "flex",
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
        <TitleBlock
          lines={lines}
          size={size}
          color="#1C1B17"
          fontFamily="Archivo"
          fontWeight={800}
          letterSpacing={Math.round(size * -0.03 * 10) / 10}
          lineHeight={0.88}
        />
        {meta ? (
          <div
            style={{
              display: "flex",
              marginTop: 28,
              fontFamily: "Archivo",
              fontSize: 26,
              fontWeight: 500,
              letterSpacing: 0.26,
              color: "#5B574D",
            }}
          >
            {meta}
          </div>
        ) : null}
        <div
          style={{
            display: "flex",
            marginTop: 18,
            fontFamily: "Archivo",
            fontSize: 15,
            fontWeight: 700,
            letterSpacing: 2.7,
            textTransform: "uppercase",
            color: "#6E685B",
          }}
        >
          {kicker ?? MISSIO_OG_SLOGAN}
        </div>
      </div>
    </div>
  );
}

function wildOnesPortraitCard({
  mark,
  lines,
  meta,
  kicker,
}: {
  mark: Mark;
  lines: string[];
  meta: string;
  kicker: string | null;
}) {
  const size = titleSize(lines, 72, 56);
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "row",
        backgroundColor: "#141210",
        color: "#FFFFFF",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          width: 420,
          height: 630,
          padding: 36,
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={mark.src} width={mark.width} height={mark.height} alt="" />
      </div>
      <div
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          padding: "56px 56px 52px 12px",
        }}
      >
        <div style={{ display: "flex", flex: 1 }} />
        <TitleBlock
          lines={lines}
          size={size}
          color="#FFFFFF"
          fontFamily="Oswald"
          fontWeight={700}
          letterSpacing={-1}
          lineHeight={0.94}
        />
        <div
          style={{
            display: "flex",
            width: 72,
            height: 8,
            backgroundColor: "#F26B21",
            marginTop: 28,
            marginBottom: 22,
          }}
        />
        <div
          style={{
            display: "flex",
            fontFamily: "Oswald",
            fontSize: 26,
            fontWeight: 700,
            letterSpacing: 1,
            textTransform: "uppercase",
            color: "#F26B21",
          }}
        >
          {kicker ? `${kicker}  ·  ${meta}` : meta}
        </div>
      </div>
    </div>
  );
}

function posterCard({
  brand,
  mark,
  lines,
  meta,
  kicker,
  label,
  bg,
  text,
  accent,
}: {
  brand: OgBrand;
  mark: Mark | null;
  lines: string[];
  meta: string;
  kicker: string | null;
  label: string;
  bg: string;
  text: string;
  accent: string;
}) {
  const isFf = brand === "ff";
  const size = titleSize(lines, isFf ? 86 : 72, 56);
  const displayKicker = kicker ?? (isFf ? "Event" : label);
  const surfaceIsLight = false;
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        backgroundColor: bg,
        color: text,
        padding: "56px 64px 52px",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        {mark ? (
          <MarkWithContrast mark={mark} surfaceIsLight={surfaceIsLight} />
        ) : (
          <div
            style={{
              display: "flex",
              fontFamily: "Roboto Condensed",
              fontSize: 22,
              fontWeight: 700,
              letterSpacing: 4,
              textTransform: "uppercase",
              color: accent,
            }}
          >
            {label}
          </div>
        )}
        <div
          style={{
            display: "flex",
            fontFamily: "Roboto Condensed",
            fontSize: 18,
            fontWeight: 700,
            letterSpacing: 4,
            textTransform: "uppercase",
            color: accent,
          }}
        >
          {displayKicker}
        </div>
      </div>
      <div style={{ display: "flex", flex: 1 }} />
      <TitleBlock
        lines={lines}
        size={size}
        color={text}
        fontFamily={brand === "wild_ones" ? "Oswald" : "Roboto"}
        fontWeight={brand === "wild_ones" ? 700 : 900}
        letterSpacing={Math.round(size * -0.025 * 10) / 10}
        lineHeight={0.92}
      />
      <div
        style={{
          display: "flex",
          width: 72,
          height: 8,
          backgroundColor: accent,
          marginTop: 28,
          marginBottom: 22,
        }}
      />
      {meta ? (
        <div
          style={{
            display: "flex",
            fontFamily: "Roboto Condensed",
            fontSize: 28,
            fontWeight: 700,
            letterSpacing: 1.1,
            textTransform: "uppercase",
            color: isFf ? "#C5C2AE" : accent,
          }}
        >
          {meta}
        </div>
      ) : null}
    </div>
  );
}
