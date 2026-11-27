import { describe, expect, it } from "vitest";
import {
  bookBoxAspect,
  bookFit,
  bookPageAspect,
  buildSpreads,
  clipHalfPlane,
  cornerAt,
  curlFrame,
  FLIP_MAX_PAGE_WIDTH,
  FLIP_MAX_SPREAD_WIDTH,
  FLIP_MAX_TABLET_PAGE_WIDTH,
  flipLayoutFor,
  flipMaxBookWidth,
  slotsOf,
} from "../flip";

const P = { w: 1080, h: 1527 };
const L = { w: 1620, h: 1146 };
const whole = (...is: number[]) => is.map((i) => [{ i }]);

describe("flipbook spreads: phones (narrow)", () => {
  it("show one page at a time", () => {
    expect(buildSpreads([P, P, P], "narrow")).toEqual(whole(0, 1, 2));
  });
  it("split a landscape spread into its left then right half, in reading order", () => {
    expect(buildSpreads([P, L, P, L, L], "narrow")).toEqual([
      [{ i: 0 }],
      [{ i: 1, half: "left" }],
      [{ i: 1, half: "right" }],
      [{ i: 2 }],
      [{ i: 3, half: "left" }],
      [{ i: 3, half: "right" }],
      [{ i: 4, half: "left" }],
      [{ i: 4, half: "right" }],
    ]);
  });
  it("small tablets (medium) show one page at a time and keep landscape spreads whole", () => {
    expect(buildSpreads([P, L, P], "medium")).toEqual(whole(0, 1, 2));
  });
});

describe("flipbook spreads: tablet and desktop (wide) are an open book", () => {
  it("shows the cover alone on the right, then 2–3, 4–5", () => {
    expect(buildSpreads([P, P, P, P, P], "wide")).toEqual([
      [{ i: 0, side: "right" }],
      [{ i: 1, side: "left" }, { i: 2, side: "right" }],
      [{ i: 3, side: "left" }, { i: 4, side: "right" }],
    ]);
  });
  it("puts a last odd page alone on the left (the back of the book)", () => {
    expect(buildSpreads([P, P, P, P], "wide")).toEqual([
      [{ i: 0, side: "right" }],
      [{ i: 1, side: "left" }, { i: 2, side: "right" }],
      [{ i: 3, side: "left" }],
    ]);
  });
  it("keeps a landscape PDF page as one whole open spread, never split", () => {
    const s = buildSpreads([P, L, L, P, P], "wide");
    expect(s).toEqual([[{ i: 0, side: "right" }], [{ i: 1 }], [{ i: 2 }], [{ i: 3, side: "left" }, { i: 4, side: "right" }]]);
    expect(s.flat().some((v) => v.half)).toBe(false);
    expect(slotsOf(s[1], [P, L, L, P, P])).toEqual({ left: { i: 1, half: "left" }, right: { i: 1, half: "right" } });
  });
  it("leaves a portrait page alone on the left when the next page is a landscape spread", () => {
    expect(buildSpreads([P, P, L, P, P], "wide")).toEqual([
      [{ i: 0, side: "right" }],
      [{ i: 1, side: "left" }],
      [{ i: 2 }],
      [{ i: 3, side: "left" }, { i: 4, side: "right" }],
    ]);
  });
  it("maps spreads to the two sides of the book", () => {
    const pages = [P, P, P];
    const s = buildSpreads(pages, "wide");
    expect(slotsOf(s[0], pages)).toEqual({ right: { i: 0, half: undefined } });
    expect(slotsOf(s[1], pages)).toEqual({ left: { i: 1, half: undefined }, right: { i: 2, half: undefined } });
  });
  it("sizes each side of the book from a portrait page, or half a landscape one", () => {
    expect(bookPageAspect([L, P])).toBeCloseTo(P.w / P.h);
    expect(bookPageAspect([L])).toBeCloseTo(L.w / 2 / L.h);
  });
});


describe("flipLayoutFor: single page on portrait tablets, open book in landscape", () => {
  it("keeps phones narrow and 640–767 medium, regardless of orientation", () => {
    expect(flipLayoutFor(390, 844)).toBe("narrow");
    expect(flipLayoutFor(639, 390)).toBe("narrow");
    expect(flipLayoutFor(640, 360)).toBe("medium");
    expect(flipLayoutFor(744, 1133)).toBe("medium"); // iPad mini portrait is still below md
    expect(flipLayoutFor(767, 1024)).toBe("medium");
  });

  it("uses a single page (medium) on iPad portrait, including the 12.9\" ", () => {
    expect(flipLayoutFor(768, 1024)).toBe("medium");
    expect(flipLayoutFor(820, 1180)).toBe("medium");
    expect(flipLayoutFor(1024, 1366)).toBe("medium");
  });

  it("opens the two-page book on landscape tablets and desktops", () => {
    expect(flipLayoutFor(1024, 768)).toBe("wide");
    expect(flipLayoutFor(1180, 820)).toBe("wide");
    expect(flipLayoutFor(1440, 900)).toBe("wide");
    expect(flipLayoutFor(768, 768)).toBe("wide"); // square: two pages still fit
  });
});

describe("bookFit and bookBoxAspect: fill the available box, keep the ratio", () => {
  const pageAspect = 1080 / 1527; // typical review page

  it("sizes a phone page from width only, with the 560px cap, so 390 is unchanged", () => {
    const aspect = bookBoxAspect({ pageAspect, wide: false });
    const fit = bookFit({
      availableWidth: 390 - 16, // flipbook px-2
      availableHeight: Number.POSITIVE_INFINITY,
      aspect,
      maxWidth: flipMaxBookWidth({ layout: "medium", viewportWidth: 390 }),
    });
    expect(flipMaxBookWidth({ layout: "medium", viewportWidth: 390 })).toBe(FLIP_MAX_PAGE_WIDTH);
    expect(fit.width).toBe(374);
    expect(fit.height).toBeCloseTo(374 / pageAspect);
  });

  it("stops the iPad portrait product-page preview shrinking to a ~255×180 book", () => {
    // 768×1024 product page: md 2-col, preview is 1.25fr of (768 - 64 pad - 40 gap).
    const col = ((768 - 32 * 2 - 40) * 1.25) / 2.25;
    const pageAspectLocal = pageAspect;

    // The old bug: wide spread + md:px-14 (56px each side) + (100vh - 300px).
    const oldPad = 56 * 2;
    const oldAspect = 2 * pageAspectLocal;
    const oldW = Math.min(col - oldPad, FLIP_MAX_SPREAD_WIDTH, (1024 - 300) * oldAspect);
    const oldH = oldW / oldAspect;
    expect(oldW).toBeCloseTo(256.9, 0);
    expect(oldH).toBeCloseTo(181.6, 0);

    expect(flipLayoutFor(768, 1024)).toBe("medium");
    const aspect = bookBoxAspect({ pageAspect: pageAspectLocal, wide: false });
    const fit = bookFit({
      availableWidth: col - 24, // reduced md padding (px-3 × 2)
      availableHeight: 700, // stretched column, roughly the buy-box height
      aspect,
      maxWidth: flipMaxBookWidth({ layout: "medium", viewportWidth: 768 }),
    });
    expect(fit.width).toBeGreaterThan(300);
    expect(fit.height).toBeGreaterThan(400);
    expect(fit.width / fit.height).toBeCloseTo(pageAspectLocal, 6);
    expect(fit.height).toBeGreaterThan(oldH * 2);
  });

  it("fits a landscape open book to both width and height", () => {
    const aspect = bookBoxAspect({ pageAspect, wide: true });
    const fit = bookFit({
      availableWidth: 1180 - 48,
      availableHeight: 820 - 120,
      aspect,
      maxWidth: flipMaxBookWidth({ layout: "wide", viewportWidth: 1180 }),
    });
    expect(fit.width / fit.height).toBeCloseTo(aspect, 6);
    expect(fit.width).toBeLessThanOrEqual(1180 - 48);
    expect(fit.height).toBeLessThanOrEqual(820 - 120);
    // Height binds on this short landscape frame.
    expect(fit.height).toBeCloseTo(820 - 120, 4);
  });

  it("caps tablet single-page width above the phone 560px cap so an iPad page can grow", () => {
    expect(flipMaxBookWidth({ layout: "medium", viewportWidth: 768 })).toBe(FLIP_MAX_TABLET_PAGE_WIDTH);
    const aspect = bookBoxAspect({ pageAspect, wide: false });
    const fit = bookFit({
      availableWidth: 736,
      availableHeight: 900,
      aspect,
      maxWidth: flipMaxBookWidth({ layout: "medium", viewportWidth: 768 }),
    });
    expect(fit.width).toBeGreaterThan(560);
    expect(fit.width).toBeLessThanOrEqual(736);
  });

  it("returns a zero box for unusable measurements", () => {
    expect(bookFit({ availableWidth: 0, availableHeight: 100, aspect: 1, maxWidth: 560 })).toEqual({ width: 0, height: 0 });
    expect(bookFit({ availableWidth: 100, availableHeight: 0, aspect: 1, maxWidth: 560 })).toEqual({ width: 0, height: 0 });
  });

  it("uses a whole landscape page's own aspect when not in wide mode", () => {
    const landscape = { w: 1620, h: 1146 };
    expect(bookBoxAspect({ pageAspect, wide: false, page: landscape })).toBeCloseTo(1620 / 1146);
    expect(bookBoxAspect({ pageAspect, wide: false, half: true, page: landscape })).toBeCloseTo(810 / 1146);
  });
});

describe("page curl geometry", () => {
  const W = 400;
  const H = 600;
  const area = (poly: { x: number; y: number }[]) =>
    Math.abs(poly.reduce((s, p, k) => { const q = poly[(k + 1) % poly.length]; return s + p.x * q.y - q.x * p.y; }, 0)) / 2;

  it("starts flat and ends fully turned over onto the left", () => {
    const start = curlFrame(0, W, H);
    expect(area(start.flat)).toBeCloseTo(W * H);
    expect(start.lifted).toHaveLength(0);
    const end = curlFrame(1, W, H);
    expect(area(end.flat)).toBeCloseTo(0, 0);
    // Fully turned, the back face lies exactly on [-W, 0]: an identity copy shifted left.
    const [a, b, c, d, e, f] = end.backMatrix;
    expect([a, b, c, d]).toEqual([expect.closeTo(1, 6), expect.closeTo(0, 6), expect.closeTo(0, 6), expect.closeTo(1, 6)]);
    expect(e).toBeCloseTo(-W, 6);
    expect(f).toBeCloseTo(0, 6);
  });

  it("never loses paper: flat + lifted is the whole leaf at every step", () => {
    for (let t = 0; t <= 1; t += 0.1) {
      const fr = curlFrame(t, W, H);
      expect(area(fr.flat) + area(fr.lifted)).toBeCloseTo(W * H, 3);
    }
  });

  it("keeps the turning corner within a page's width of the spine, so the leaf never tears", () => {
    for (let t = 0; t <= 1; t += 0.05) {
      const p = cornerAt(t, W, H);
      expect(Math.hypot(p.x, p.y - H)).toBeLessThanOrEqual(W + 1e-9);
    }
  });

  it("clips a square by a half-plane", () => {
    const sq = [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 2 }];
    expect(area(clipHalfPlane(sq, { x: 1, y: 0 }, { x: 1, y: 0 }))).toBeCloseTo(2);
    expect(area(clipHalfPlane(sq, { x: 1, y: 0 }, { x: 1, y: 0 }, true))).toBeCloseTo(2);
  });
});
