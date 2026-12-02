import { describe, expect, it } from "vitest";
import { HULC_WHATSAPP_PLACEHOLDER_TEXT, hulcWhatsAppLink } from "./whatsapp";

describe("hulcWhatsAppLink", () => {
  it("builds a wa.me link with the placeholder opening message, clearly marked", () => {
    const link = hulcWhatsAppLink("+27825550101", "Lerato", "Jack");
    expect(link).toMatch(/^https:\/\/wa\.me\/27825550101\?text=/);
    const text = decodeURIComponent(new URL(link!).searchParams.get("text")!);
    expect(text).toBe("Hi Lerato, it's Jack from HULC. Great to meet you! [PLACEHOLDER: first-message wording to be approved]");
    expect(HULC_WHATSAPP_PLACEHOLDER_TEXT).toMatch(/PLACEHOLDER/);
  });

  it("no number, or not E.164, is no link; a missing name falls back", () => {
    expect(hulcWhatsAppLink(null, "Lerato", "Jack")).toBeNull();
    expect(hulcWhatsAppLink("0825550101", "Lerato", "Jack")).toBeNull();
    const text = new URL(hulcWhatsAppLink("+27825550101", " ", null)!).searchParams.get("text");
    expect(text).toMatch(/^Hi there, it's someone from HULC/);
  });
});
