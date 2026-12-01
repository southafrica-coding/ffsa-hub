import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { defaultOgCard } from "@/lib/og/default-card";
import { EVENT_OG_SIZE } from "@/lib/og/event-card";
import {
  EVENT_UNAVAILABLE_DESCRIPTION,
  EVENT_UNAVAILABLE_TITLE,
  eventShareCard,
  eventShareMetadata,
} from "./event-share";

const SECRET = "Secret Draft Camp";
const PLACE = "Hidden valley";
const HERO = "https://cdn.example/secret-hero.jpg";

const published = {
  title: "Missio Students camp",
  status: "published",
  ticketing_enabled: true,
  start_date: "2027-01-27",
  end_date: "2027-01-30",
  location: "Takwasa camp site",
  description: "A camp for Missio students.",
  brand: "missio",
  public_slug: "missostudentcamp2027",
  hero_image_url: "https://cdn.example/camp.jpg",
};

function leaksSecret(meta: unknown, secrets: string[] = [SECRET, PLACE, HERO]) {
  const blob = JSON.stringify(meta);
  return secrets.filter((s) => blob.includes(s));
}

describe("eventShareMetadata", () => {
  it("uses generic title and description, and no hero, for unpublished events", () => {
    for (const event of [
      null,
      {
        title: SECRET,
        status: "draft",
        ticketing_enabled: true,
        location: PLACE,
        start_date: "2027-06-01",
        hero_image_url: HERO,
      },
      {
        title: SECRET,
        status: "completed",
        ticketing_enabled: true,
        location: PLACE,
        hero_image_url: HERO,
      },
      {
        title: SECRET,
        status: "published",
        ticketing_enabled: false,
        location: PLACE,
        hero_image_url: HERO,
      },
    ]) {
      const meta = eventShareMetadata(event);
      expect(meta.title, JSON.stringify(event)).toBe(EVENT_UNAVAILABLE_TITLE);
      expect(meta.description).toBe(EVENT_UNAVAILABLE_DESCRIPTION);
      expect(meta.openGraph).toMatchObject({
        title: EVENT_UNAVAILABLE_TITLE,
        description: EVENT_UNAVAILABLE_DESCRIPTION,
      });
      expect(meta.openGraph).not.toHaveProperty("images");
      expect(meta.twitter).not.toHaveProperty("images");
      expect(leaksSecret(meta)).toEqual([]);
    }
  });

  it("keeps title, description and hero for a published ticketed event", () => {
    const meta = eventShareMetadata(published);
    expect(meta.title).toBe("Missio Students camp");
    expect(String(meta.description)).toContain("A camp for Missio students");
    expect(meta.openGraph).toMatchObject({ title: "Missio Students camp" });
    expect(meta.openGraph).toHaveProperty("images");
    expect(JSON.stringify(meta.openGraph?.images)).toContain(
      "https://cdn.example/camp.jpg"
    );
  });

  it("names a cancelled event without attaching a hero image", () => {
    const meta = eventShareMetadata({
      title: "THE SEND South Africa Conference",
      status: "cancelled",
      ticketing_enabled: true,
      cancellation_message: "This gathering is no longer going ahead.",
      hero_image_url: HERO,
      location: PLACE,
    });
    expect(meta.title).toBe("THE SEND South Africa Conference has been cancelled");
    expect(meta.description).toBe("This gathering is no longer going ahead.");
    expect(meta.openGraph).not.toHaveProperty("images");
    expect(JSON.stringify(meta)).not.toContain(HERO);
  });
});

describe("eventShareCard", () => {
  it("returns the generic branded default card for an unpublished event", async () => {
    const [hidden, generic] = await Promise.all([
      eventShareCard(
        {
          title: SECRET,
          status: "draft",
          ticketing_enabled: true,
          start_date: "2027-06-01",
          end_date: "2027-06-03",
          location: PLACE,
          brand: "missio",
          logo_url:
            "https://thodakhvkcodfystnkxa.supabase.co/storage/v1/object/public/event-logos/x.png",
        },
        "secret-draft-camp"
      ),
      defaultOgCard(),
    ]);
    const hiddenBuf = Buffer.from(await hidden.arrayBuffer());
    const genericBuf = Buffer.from(await generic.arrayBuffer());
    expect(hiddenBuf).toEqual(genericBuf);
  }, 30_000);

  it("renders the typographic event card for a published ticketed event", async () => {
    const [listed, generic] = await Promise.all([
      eventShareCard(published, published.public_slug),
      defaultOgCard(),
    ]);
    const listedBuf = Buffer.from(await listed.arrayBuffer());
    const genericBuf = Buffer.from(await generic.arrayBuffer());
    expect(listedBuf).not.toEqual(genericBuf);
    const info = await sharp(listedBuf).metadata();
    expect(info.format).toBe("png");
    expect(info.width).toBe(EVENT_OG_SIZE.width);
    expect(info.height).toBe(EVENT_OG_SIZE.height);
  }, 30_000);
});
