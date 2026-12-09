import { afterEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { eventOgCard, EVENT_OG_CONTENT_TYPE, EVENT_OG_SIZE } from "./event-card";

const MISSIO_CAMP = {
  title: "Missio Students camp",
  start_date: "2027-01-27",
  end_date: "2027-01-30",
  location: "Takwasa camp site",
  brand: "missio",
  public_slug: "missostudentcamp2027",
  status: "published",
};

async function render(event: Parameters<typeof eventOgCard>[0]) {
  const res = await eventOgCard(event);
  expect(res.headers.get("content-type")).toBe(EVENT_OG_CONTENT_TYPE);
  const buf = Buffer.from(await res.arrayBuffer());
  const info = await sharp(buf).metadata();
  return { buf, info };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("eventOgCard", () => {
  it("renders the Missio Students camp typographic card at 1200×630 under 300 KB", async () => {
    const { buf, info } = await render(MISSIO_CAMP);
    expect(info.format).toBe("png");
    expect(info.width).toBe(EVENT_OG_SIZE.width);
    expect(info.height).toBe(EVENT_OG_SIZE.height);
    expect(buf.byteLength).toBeLessThan(300 * 1024);
  }, 30_000);

  it("never fetches hero_image_url, even if a caller spreads an event row", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { info } = await render({
      ...MISSIO_CAMP,
      // @ts-expect-error — hero is not part of the card input on purpose
      hero_image_url: "https://thodakhvkcodfystnkxa.supabase.co/storage/v1/object/public/heroes/x.jpg",
    });
    expect(info.width).toBe(1200);
    expect(fetchMock).not.toHaveBeenCalled();
  }, 30_000);

  it("falls back to the branded typographic card when logo fetch fails", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(null, { status: 302, headers: { Location: "https://evil.example/x.png" } })
    );
    vi.stubGlobal("fetch", fetchMock);
    const { buf, info } = await render({
      ...MISSIO_CAMP,
      logo_url:
        "https://thodakhvkcodfystnkxa.supabase.co/storage/v1/object/public/event-logos/mark.png",
    });
    expect(info.width).toBe(1200);
    expect(info.height).toBe(630);
    expect(buf.byteLength).toBeLessThan(300 * 1024);
    expect(fetchMock).toHaveBeenCalled();
  }, 30_000);

  it("renders a Wild Ones typographic card at 1200×630 under 300 KB", async () => {
    const { buf, info } = await render({
      title: "Wild Ones Youth Camp",
      start_date: "2026-12-03",
      end_date: "2026-12-06",
      location: "Mooiplaas Camp Terrain",
      brand: "wild_ones",
      public_slug: "wild-ones-youth-camp",
      status: "published",
    });
    expect(info.format).toBe("png");
    expect(info.width).toBe(1200);
    expect(info.height).toBe(630);
    expect(buf.byteLength).toBeLessThan(300 * 1024);
  }, 30_000);

});
