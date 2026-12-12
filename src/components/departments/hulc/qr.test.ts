// @vitest-environment node
import jsQR from "jsqr";
import { describe, expect, it } from "vitest";
import { QR_QUIET_ZONE, encodeQr, qrSvgPath, qrViewBoxSize, type QrMatrix } from "./qr";

/** Draws the matrix (with its quiet zone) into RGBA pixels, `scale` px per module, for jsQR. */
function rasterize(matrix: QrMatrix, scale = 4) {
  const side = qrViewBoxSize(matrix) * scale;
  const pixels = new Uint8ClampedArray(side * side * 4).fill(255);
  for (let y = 0; y < matrix.size; y++) {
    for (let x = 0; x < matrix.size; x++) {
      if (!matrix.dark(x, y)) continue;
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const px = (x + QR_QUIET_ZONE) * scale + dx;
          const py = (y + QR_QUIET_ZONE) * scale + dy;
          const i = (py * side + px) * 4;
          pixels[i] = pixels[i + 1] = pixels[i + 2] = 0;
        }
      }
    }
  }
  return { pixels, side };
}

// A made-up token in the real shape (32 of [A-Za-z0-9_-]): never a real one.
const URL_VECTOR = "https://hub.example.test/connect/hulc/AbCdEfGhIjKlMnOpQrStUvWxYz012345";

describe("encodeQr", () => {
  it("round-trips a connect URL through a real decoder (jsQR)", () => {
    const matrix = encodeQr(URL_VECTOR);
    const { pixels, side } = rasterize(matrix);
    const decoded = jsQR(pixels, side, side);
    expect(decoded?.data).toBe(URL_VECTOR);
  });

  it("matches the known size for a short byte-mode text at level M (version 1, 21 modules)", () => {
    const matrix = encodeQr("HULC");
    expect(matrix.version).toBe(1);
    expect(matrix.size).toBe(21);
    // Finder pattern corners are dark, the separator next to them is light.
    expect(matrix.dark(0, 0)).toBe(true);
    expect(matrix.dark(7, 0)).toBe(false);
    expect(matrix.dark(20, 0)).toBe(true);
    expect(matrix.dark(0, 20)).toBe(true);
  });

  it("a ~80 character URL stays small enough to scan from a phone (version 6 or lower at M)", () => {
    const matrix = encodeQr(URL_VECTOR);
    expect(matrix.version).toBeLessThanOrEqual(6);
    expect(matrix.size).toBe(17 + 4 * matrix.version);
  });
});

describe("qrSvgPath", () => {
  it("offsets every module by the quiet zone and only draws dark modules", () => {
    const matrix: QrMatrix = { size: 3, version: 1, dark: (x, y) => (x === 0 && y === 0) || (y === 2 && x >= 1) };
    expect(qrSvgPath(matrix)).toBe("M4 4h1v1h-1zM5 6h2v1h-2z");
    expect(qrViewBoxSize(matrix)).toBe(11);
  });
});
