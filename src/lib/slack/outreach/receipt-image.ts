/**
 * A copy of a receipt photo that Claude can read. The original bytes are
 * stored with location metadata stripped (see stripReceiptLocationMetadata);
 * this module also builds the payload sent to the model.
 *
 * Slack's mimetype is ignored. We sniff magic bytes and either pass a
 * JPEG/PNG/WebP/GIF through, or convert (including HEIC) to JPEG.
 */

import sharp from "sharp";
import {
  canSendImageDirectly,
  HEIC_MAX_DECODE_PIXELS,
  heicMaxPixelsFromHeader,
  sniffReceiptBytes,
  type SniffedReceiptType,
} from "./receipt-logic";

export type ClaudeImageBlock = {
  type: "image";
  source: {
    type: "base64";
    media_type: "image/jpeg" | "image/png" | "image/webp" | "image/gif";
    data: string;
  };
};

const JPEG = { quality: 85 } as const;
const FIT = { fit: "inside" as const, withoutEnlargement: true };

/** libheif is given this long, then we fall back to a Slack thumbnail. */
export const HEIC_CONVERT_TIMEOUT_MS = 8_000;

export async function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function resizeToJpeg(buf: Buffer): Promise<Buffer> {
  return sharp(buf).rotate().resize(2000, 2000, FIT).jpeg(JPEG).toBuffer();
}

/** Decode a HEIC/HEIF buffer to JPEG bytes (libheif-js via heic-convert). */
export async function heicToJpeg(original: Buffer): Promise<Buffer> {
  const pixels = heicMaxPixelsFromHeader(original);
  if (pixels != null && pixels > HEIC_MAX_DECODE_PIXELS) {
    throw new Error(`HEIC image is too large to decode (${pixels} pixels)`);
  }
  const convert = (await import("heic-convert")).default;
  const out = await withTimeout(
    convert({ buffer: original, format: "JPEG", quality: 0.85 }),
    HEIC_CONVERT_TIMEOUT_MS,
    "HEIC conversion timed out"
  );
  return Buffer.from(out);
}

/**
 * JPEG bytes Claude can read: sniff, convert HEIC, resize oversized photos.
 * Throws if the buffer cannot be decoded; the caller may fall back to a
 * Slack JPEG thumbnail.
 */
export async function toJpegForClaude(original: Buffer): Promise<Buffer> {
  try {
    return await resizeToJpeg(original);
  } catch (err) {
    if (sniffReceiptBytes(original) !== "image/heic") throw err;
    return resizeToJpeg(await heicToJpeg(original));
  }
}

/**
 * Store a copy of the receipt with EXIF/GPS removed. PDFs and unknown
 * types are left unchanged (we will not re-encode them). HEIC is stored
 * as JPEG because there is no safe way to strip HEIF metadata in-place.
 * Applies EXIF orientation first so the pixels stay upright.
 */
export async function stripReceiptLocationMetadata(
  original: Buffer,
  sniffed: SniffedReceiptType | null = sniffReceiptBytes(original)
): Promise<{ buffer: Buffer; contentType: string }> {
  switch (sniffed) {
    case "image/jpeg":
      return { buffer: await sharp(original).rotate().jpeg({ quality: 90 }).toBuffer(), contentType: "image/jpeg" };
    case "image/png":
      return { buffer: await sharp(original).rotate().png().toBuffer(), contentType: "image/png" };
    case "image/webp":
      return { buffer: await sharp(original).rotate().webp({ quality: 90 }).toBuffer(), contentType: "image/webp" };
    case "image/gif":
      return { buffer: await sharp(original).rotate().gif().toBuffer(), contentType: "image/gif" };
    case "image/heic":
      return { buffer: await heicToJpeg(original), contentType: "image/jpeg" };
    case "application/pdf":
      return { buffer: original, contentType: "application/pdf" };
    default:
      return { buffer: original, contentType: "application/octet-stream" };
  }
}

/**
 * Build the Claude image block from the original file bytes. Never uses
 * a caller-supplied MIME type — only sniffed bytes (or a JPEG we made).
 */
export async function prepareClaudeImage(
  original: Buffer,
  fallbackJpeg?: () => Promise<Buffer>
): Promise<ClaudeImageBlock> {
  const direct = canSendImageDirectly(original);
  if (direct) {
    return {
      type: "image",
      source: { type: "base64", media_type: direct, data: original.toString("base64") },
    };
  }
  try {
    const jpeg = await toJpegForClaude(original);
    return {
      type: "image",
      source: { type: "base64", media_type: "image/jpeg", data: jpeg.toString("base64") },
    };
  } catch (err) {
    if (!fallbackJpeg) throw err;
    const buf = await fallbackJpeg();
    return {
      type: "image",
      source: { type: "base64", media_type: "image/jpeg", data: buf.toString("base64") },
    };
  }
}
