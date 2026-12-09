import { describe, expect, it } from "vitest";
import { defaultOgCard } from "@/lib/og/default-card";
import {
  APPLY_UNAVAILABLE_DESCRIPTION,
  APPLY_UNAVAILABLE_TITLE,
  applyShareCard,
  applyShareMetadata,
} from "./apply-share";

const now = new Date("2026-12-01T12:00:00+02:00");
const SECRET = "Secret Leadership Track";
const open = {
  name: "Fire & Fragrance SA Experience 2027",
  code: "FFX",
  status: "active",
  application_open: true,
  application_deadline: "2027-06-01T22:00:00.000Z",
};

function leaks(meta: unknown, secrets: string[] = [SECRET]) {
  const blob = JSON.stringify(meta);
  return secrets.filter((s) => blob.includes(s));
}

describe("applyShareMetadata", () => {
  it("uses generic copy and no programme name when applications are not open", () => {
    for (const program of [
      null,
      { ...open, name: SECRET, application_open: false },
      { ...open, name: SECRET, status: "inactive" },
      {
        ...open,
        name: SECRET,
        application_deadline: "2026-01-01T00:00:00.000Z",
      },
    ]) {
      const meta = applyShareMetadata(program, now);
      expect(meta.title).toBe(APPLY_UNAVAILABLE_TITLE);
      expect(meta.description).toBe(APPLY_UNAVAILABLE_DESCRIPTION);
      expect(meta.openGraph).not.toHaveProperty("images");
      expect(leaks(meta)).toEqual([]);
    }
  });

  it("keeps the programme name for an open application", () => {
    const meta = applyShareMetadata(open, now);
    expect(meta.title).toBe("Apply · Fire & Fragrance SA Experience 2027");
    expect(String(meta.description)).toContain("Applications are open");
    expect(String(meta.description)).toContain(open.name);
  });
});

describe("applyShareCard", () => {
  it("returns the generic branded default card when applications are closed", async () => {
    const [hidden, generic] = await Promise.all([
      applyShareCard({ ...open, name: SECRET, application_open: false }, now),
      defaultOgCard(),
    ]);
    expect(Buffer.from(await hidden.arrayBuffer())).toEqual(
      Buffer.from(await generic.arrayBuffer())
    );
  }, 30_000);

  it("renders the FFX apply card for an open Experience programme", async () => {
    const [listed, generic] = await Promise.all([
      applyShareCard(open, now),
      defaultOgCard(),
    ]);
    const listedBuf = Buffer.from(await listed.arrayBuffer());
    expect(listedBuf).not.toEqual(Buffer.from(await generic.arrayBuffer()));
    expect(listed.headers.get("content-type")).toBe("image/jpeg");
  }, 30_000);
});
