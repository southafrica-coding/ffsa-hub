import sharp from "sharp";

/** WhatsApp caps preview images at 300 KB. Photo-led cards are JPEG;
 *  typographic cards stay PNG (they already land well under the cap). */
export const OG_PHOTO_MAX_BYTES = 300 * 1024;

export async function toOgJpeg(
  png: ArrayBuffer | Buffer,
  quality = 80
): Promise<{ body: Buffer; quality: number }> {
  let q = quality;
  let body = await sharp(png).jpeg({ quality: q, mozjpeg: true }).toBuffer();
  while (body.byteLength > OG_PHOTO_MAX_BYTES && q > 45) {
    q -= 10;
    body = await sharp(png).jpeg({ quality: q, mozjpeg: true }).toBuffer();
  }
  return { body, quality: q };
}

export function jpegResponse(body: Buffer): Response {
  return new Response(new Uint8Array(body), {
    headers: {
      "Content-Type": "image/jpeg",
      "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
    },
  });
}
