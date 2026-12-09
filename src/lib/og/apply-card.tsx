import { ImageResponse } from "next/og";
import { OG_SIZE } from "./defaults";
import { loadFfsaOgFonts, loadFfsaWordmark, loadFfxGraphicPane } from "./card-assets";
import { jpegResponse, toOgJpeg } from "./og-jpeg";

const BLACK = "#000000";
const WHITE = "#FFFFFF";
const YELLOW = "#FFB801";
const META = "#C5C2AE";

const PANE_WIDTH = 700;
const WORDMARK_HEIGHT = 22;

/** FFX / SA Experience uses the bundled collage; FFBX and other
 *  programmes get the typographic apply card. */
export function isFfxApplyProgram(program: {
  code?: string | null;
  name?: string | null;
}): boolean {
  const hay = `${program.code ?? ""} ${program.name ?? ""}`;
  if (/\bFFBX\b|\bFFWX\b|\bFFWV\b|\bFFBW\b/i.test(hay)) return false;
  return /\bFFX\b/i.test(hay) || /sa experience/i.test(hay);
}

/** Drop a leading house name so "Fire & Fragrance SA Experience 2027"
 *  fits the approved poster as "SA Experience 2027". */
export function applyPosterTitle(name: string): string {
  const trimmed = name.trim();
  const stripped = trimmed.replace(/^(fire\s*&\s*fragrance|ffsa)\s+/i, "").trim();
  return stripped || trimmed;
}

export function applyMetaLine(open: boolean): string {
  return open ? "Applications are open" : "Applications are closed";
}

export type ApplyOgInput = {
  title: string;
  open: boolean;
  /** When true, try the bundled FFX collage as the left pane. */
  useFfxGraphic?: boolean;
};

async function renderApplyCard(
  input: ApplyOgInput,
  photo: string | null
): Promise<ImageResponse> {
  const [{ fonts, roboto, condensed }, wordmark] = await Promise.all([
    loadFfsaOgFonts(),
    loadFfsaWordmark("white", WORDMARK_HEIGHT),
  ]);
  const meta = applyMetaLine(input.open);
  const title = input.title.toUpperCase();

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          background: BLACK,
          color: WHITE,
          fontFamily: roboto,
        }}
      >
        {photo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={photo}
            width={PANE_WIDTH}
            height={OG_SIZE.height}
            alt=""
            style={{ objectFit: "cover", flexShrink: 0 }}
          />
        ) : null}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            flex: 1,
            padding: photo ? "56px 52px 48px 48px" : "56px 64px 52px",
            background: BLACK,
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
              fontFamily: condensed,
              fontWeight: 700,
              fontSize: 18,
              letterSpacing: 4,
              textTransform: "uppercase",
              color: YELLOW,
            }}
          >
            Apply
          </div>
          <div
            style={{
              display: "flex",
              marginTop: 16,
              fontWeight: 900,
              fontSize: photo ? 52 : 64,
              lineHeight: 0.96,
              letterSpacing: -1,
              textTransform: "uppercase",
            }}
          >
            {title}
          </div>
          <div
            style={{
              display: "flex",
              marginTop: 22,
              fontSize: 22,
              fontWeight: 400,
              color: META,
            }}
          >
            {meta}
          </div>
        </div>
      </div>
    ),
    { ...OG_SIZE, fonts }
  );
}

/** Photo-led FFX card as JPEG; typographic apply card as PNG. */
export async function applyOgCard(input: ApplyOgInput): Promise<Response> {
  const photo = input.useFfxGraphic
    ? await loadFfxGraphicPane(PANE_WIDTH, OG_SIZE.height)
    : null;
  const res = await renderApplyCard(input, photo);
  if (!photo) return res;
  const { body } = await toOgJpeg(await res.arrayBuffer());
  return jpegResponse(body);
}
