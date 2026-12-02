/**
 * The host's QR code, made on the phone. No network, nothing stored.
 *
 * Reuses the Hub's existing `qrcode` dependency (already used by tickets and share links):
 * QRCode.create builds the module matrix synchronously (byte mode, error correction M), and
 * this file turns it into one SVG path. No canvas, no data URL, no image request.
 *
 * The text encoded is the night's connect URL, which carries the card token (a credential):
 * the matrix and path live only as long as the component that drew them.
 */
import QRCode from "qrcode";

export interface QrMatrix {
  /** Modules per side, without the quiet zone. */
  size: number;
  /** Row-major, true = dark. */
  dark: (x: number, y: number) => boolean;
  version: number;
}

/** The quiet zone the spec asks for, in modules, on every side. */
export const QR_QUIET_ZONE = 4;

/** Byte mode, error correction M. Throws if the text is too long for a QR code. */
export function encodeQr(text: string): QrMatrix {
  const qr = QRCode.create(text, { errorCorrectionLevel: "M" });
  const { size, data } = qr.modules;
  return { size, version: qr.version, dark: (x, y) => x >= 0 && y >= 0 && x < size && y < size && data[y * size + x] === 1 };
}

/**
 * One SVG path drawing every dark module as a 1×1 square, offset by the quiet zone. The
 * viewBox is (size + 2 × quiet zone) square.
 */
export function qrSvgPath(matrix: QrMatrix, quiet: number = QR_QUIET_ZONE): string {
  const parts: string[] = [];
  for (let y = 0; y < matrix.size; y++) {
    let x = 0;
    while (x < matrix.size) {
      if (!matrix.dark(x, y)) {
        x++;
        continue;
      }
      // Runs along a row become one rectangle: a shorter path.
      let run = 1;
      while (x + run < matrix.size && matrix.dark(x + run, y)) run++;
      parts.push(`M${x + quiet} ${y + quiet}h${run}v1h-${run}z`);
      x += run;
    }
  }
  return parts.join("");
}

export function qrViewBoxSize(matrix: QrMatrix, quiet: number = QR_QUIET_ZONE): number {
  return matrix.size + quiet * 2;
}
