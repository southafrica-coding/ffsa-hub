/** @vitest-environment happy-dom */
import { afterEach, describe, expect, it } from "vitest";
import { isNearBottom, isScrollable, NEAR_BOTTOM_PX, scrollContainerOf, scrollToEnd } from "./scroll";

function box(partial: Partial<CSSStyleDeclaration> & { scrollHeight?: number; clientHeight?: number; scrollTop?: number }) {
  const el = document.createElement("div");
  const scrollHeight = partial.scrollHeight ?? 0;
  const clientHeight = partial.clientHeight ?? 0;
  let scrollTop = partial.scrollTop ?? 0;
  const overflowY = partial.overflowY ?? "visible";
  Object.defineProperties(el, {
    scrollHeight: { get: () => scrollHeight, configurable: true },
    clientHeight: { get: () => clientHeight, configurable: true },
    scrollTop: {
      get: () => scrollTop,
      set: (v: number) => {
        scrollTop = v;
      },
      configurable: true,
    },
  });
  el.style.overflowY = overflowY;
  document.body.appendChild(el);
  return el;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("isScrollable", () => {
  it("is false when overflow is visible, even if the content is taller", () => {
    expect(isScrollable(box({ overflowY: "visible", scrollHeight: 800, clientHeight: 200 }))).toBe(false);
  });

  it("is false when overflow is auto but the content fits", () => {
    expect(isScrollable(box({ overflowY: "auto", scrollHeight: 200, clientHeight: 200 }))).toBe(false);
  });

  it("is true when overflow is auto or scroll and the content overflows", () => {
    expect(isScrollable(box({ overflowY: "auto", scrollHeight: 800, clientHeight: 200 }))).toBe(true);
    expect(isScrollable(box({ overflowY: "scroll", scrollHeight: 800, clientHeight: 200 }))).toBe(true);
  });
});

describe("scrollContainerOf", () => {
  it("returns the nearest overflow ancestor, not the inner list when it does not scroll", () => {
    const outer = box({ overflowY: "auto", scrollHeight: 900, clientHeight: 400 });
    const inner = box({ overflowY: "visible", scrollHeight: 900, clientHeight: 900 });
    outer.appendChild(inner);
    expect(scrollContainerOf(inner)).toBe(outer);
  });

  it("returns the list itself when it is the overflow box", () => {
    const list = box({ overflowY: "auto", scrollHeight: 900, clientHeight: 400 });
    expect(scrollContainerOf(list)).toBe(list);
  });

  it("returns null when nothing, including the document, overflows", () => {
    const inner = box({ overflowY: "visible", scrollHeight: 20, clientHeight: 20 });
    expect(scrollContainerOf(inner)).toBeNull();
  });
});

describe("isNearBottom", () => {
  it("is true at the end and within the slack, false when the pastor has scrolled up", () => {
    const el = box({ overflowY: "auto", scrollHeight: 1000, clientHeight: 400, scrollTop: 600 });
    expect(isNearBottom(el)).toBe(true);
    el.scrollTop = 1000 - 400 - NEAR_BOTTOM_PX;
    expect(isNearBottom(el)).toBe(true);
    el.scrollTop = 1000 - 400 - NEAR_BOTTOM_PX - 1;
    expect(isNearBottom(el)).toBe(false);
    el.scrollTop = 0;
    expect(isNearBottom(el)).toBe(false);
  });
});

describe("scrollToEnd", () => {
  it("sets scrollTop to the content height", () => {
    const el = box({ overflowY: "auto", scrollHeight: 1000, clientHeight: 400, scrollTop: 0 });
    scrollToEnd(el);
    expect(el.scrollTop).toBe(1000);
  });
});
