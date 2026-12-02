import { z } from "zod";

// Zero-width characters (U+200B-U+200D, U+2060, U+FEFF) are not trimmed by JS
// trim() but Data's btrim strips them, so a name made only of those would pass
// the app and arrive empty at the database. Strip them before checking.
export const ZERO_WIDTH = /[\u200B-\u200D\u2060\uFEFF]/g;

export const stripZeroWidth = (value: string) => value.replace(ZERO_WIDTH, "");

/** Required text: zero-width characters removed, trimmed, 1..max characters. */
export const requiredText = (max: number) =>
  z.preprocess((value) => (typeof value === "string" ? stripZeroWidth(value) : value), z.string().trim().min(1).max(max));
