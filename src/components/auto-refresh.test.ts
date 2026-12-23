/** @vitest-environment happy-dom */
import { afterEach, describe, expect, it } from "vitest";
import { shouldPauseForEditing } from "./auto-refresh";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("shouldPauseForEditing", () => {
  it("runs normally on a quiet page", () => {
    document.body.innerHTML = "<p>list</p>";
    expect(shouldPauseForEditing(document)).toBe(false);
  });

  it("pauses while a screen marks unsaved work", () => {
    document.body.innerHTML = '<div data-pause-auto-refresh=""></div>';
    expect(shouldPauseForEditing(document)).toBe(true);
  });

  it("pauses while the cursor is in a text box", () => {
    document.body.innerHTML = "<textarea></textarea>";
    document.querySelector("textarea")!.focus();
    expect(shouldPauseForEditing(document)).toBe(true);
  });
});
