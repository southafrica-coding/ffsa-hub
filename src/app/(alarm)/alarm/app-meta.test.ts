import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { metadata, viewport } from "./layout";

const root = path.resolve(__dirname, "../../../..");

describe("/alarm home-screen app (r10)", () => {
  it("only this segment carries the manifest and Apple web-app tags", () => {
    expect(metadata.manifest).toBe("/alarm.webmanifest");
    expect(metadata.appleWebApp).toMatchObject({ capable: true, title: "FFSA Alarm" });
    expect(metadata.other).toMatchObject({ "apple-mobile-web-app-capable": "yes" });
    expect(viewport.themeColor).toBe("#0A0A0A");
    const rootLayout = readFileSync(path.join(root, "src/app/layout.tsx"), "utf8");
    expect(rootLayout).not.toMatch(/manifest/);
  });

  it("the manifest is scoped to /alarm and starts there; its icons exist", () => {
    const m = JSON.parse(readFileSync(path.join(root, "public/alarm.webmanifest"), "utf8"));
    expect(m).toMatchObject({ name: "FFSA Alarm", start_url: "/alarm", scope: "/alarm", display: "standalone" });
    for (const icon of m.icons) expect(() => readFileSync(path.join(root, "public", icon.src))).not.toThrow();
    expect(() => readFileSync(path.join(root, "public/alarm/icon-180.png"))).not.toThrow();
  });
});
