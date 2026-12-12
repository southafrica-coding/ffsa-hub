import { describe, expect, it } from "vitest";
import { formatPhone, waLink } from "./whatsapp";

describe("waLink", () => {
  it("builds a wa.me link from an E.164 number", () => {
    expect(waLink("+27825550100")).toBe("https://wa.me/27825550100");
  });

  it("adds the message as encoded text", () => {
    expect(waLink("+27825550100", "Hi Lerato & welcome! 50% sure?")).toBe(
      "https://wa.me/27825550100?text=Hi%20Lerato%20%26%20welcome!%2050%25%20sure%3F"
    );
  });

  it("encodes new lines and non-ASCII", () => {
    expect(waLink("+27825550100", "Hi\nThabo — it’s us")).toBe(
      "https://wa.me/27825550100?text=Hi%0AThabo%20%E2%80%94%20it%E2%80%99s%20us"
    );
  });

  it("leaves out empty text", () => {
    expect(waLink("+27825550100", "   ")).toBe("https://wa.me/27825550100");
    expect(waLink("+27825550100", null)).toBe("https://wa.me/27825550100");
  });

  it("refuses missing, local or junk numbers", () => {
    expect(waLink(null)).toBeNull();
    expect(waLink("")).toBeNull();
    expect(waLink("0825550100")).toBeNull();
    expect(waLink("+27 82 abc")).toBeNull();
    expect(waLink("+123")).toBeNull();
    expect(waLink("javascript:alert(1)")).toBeNull();
  });

  it("only ever links to wa.me", () => {
    expect(waLink("+27825550100", "https://evil.example")?.startsWith("https://wa.me/27825550100?text=")).toBe(true);
  });
});

describe("formatPhone", () => {
  it("spaces a South African number", () => {
    expect(formatPhone("+27825550100")).toBe("+27 82 555 0100");
  });

  it("leaves other numbers alone", () => {
    expect(formatPhone("+447700900123")).toBe("+447700900123");
    expect(formatPhone(null)).toBe("");
  });
});
