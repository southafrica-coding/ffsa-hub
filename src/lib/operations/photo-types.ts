// Operations — which files count as a photo (migration 466). Pure, so it's
// tested on its own: the type comes from the file's first bytes, never from
// what the browser or Slack says it is.

export const PHOTO_BUCKET = "ops-photos";
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
export const SIGNED_PHOTO_TTL = 300; // seconds

export type ImageKind = { type: "image/jpeg" | "image/png" | "image/webp" | "image/heic"; ext: "jpg" | "png" | "webp" | "heic" };

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

export function detectImage(b: Uint8Array): ImageKind | null {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { type: "image/jpeg", ext: "jpg" };
  if (b[0] === 0x89 && ascii(b, 1, 4) === "PNG" && b[4] === 0x0d && b[5] === 0x0a) return { type: "image/png", ext: "png" };
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP") return { type: "image/webp", ext: "webp" };
  // HEIC/HEIF (iPhone photos): an ISO box "ftyp" with a HEIF brand.
  if (ascii(b, 4, 8) === "ftyp" && ["heic", "heix", "hevc", "heim", "heis", "mif1", "msf1"].includes(ascii(b, 8, 12))) {
    return { type: "image/heic", ext: "heic" };
  }
  return null;
}
