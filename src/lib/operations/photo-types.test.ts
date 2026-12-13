import { describe, expect, it } from "vitest";
import { detectImage } from "./photo-types";

const bytes = (...parts: (number[] | string)[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p)).concat(new Array(16).fill(0)));

describe("detectImage", () => {
  it("knows photos by their first bytes", () => {
    expect(detectImage(bytes([0xff, 0xd8, 0xff, 0xe0]))).toEqual({ type: "image/jpeg", ext: "jpg" });
    expect(detectImage(bytes([0x89], "PNG", [0x0d, 0x0a, 0x1a, 0x0a]))).toEqual({ type: "image/png", ext: "png" });
    expect(detectImage(bytes("RIFF", [0, 0, 0, 0], "WEBP"))).toEqual({ type: "image/webp", ext: "webp" });
    expect(detectImage(bytes([0, 0, 0, 0x18], "ftypheic"))).toEqual({ type: "image/heic", ext: "heic" });
  });

  it("refuses anything else, whatever it's called", () => {
    expect(detectImage(bytes("%PDF-1.7"))).toBeNull();
    expect(detectImage(bytes("<svg xmlns"))).toBeNull();
    expect(detectImage(bytes([0, 0, 0, 0x18], "ftypmp42"))).toBeNull(); // a video
    expect(detectImage(new Uint8Array([0xff, 0xd8]))).toBeNull(); // too short
  });
});
