/** Slack, in CSS pixels, for "the pastor is still reading the latest messages." */
export const NEAR_BOTTOM_PX = 80;

/** True when `el` can actually scroll on the block axis. */
export function isScrollable(el: Element): boolean {
  const style = getComputedStyle(el);
  if (style.overflowY !== "auto" && style.overflowY !== "scroll") return false;
  return el.scrollHeight > el.clientHeight + 1;
}

/** Nearest overflow ancestor of `el`, or the document scroller if that is the only box. */
export function scrollContainerOf(el: Element | null): HTMLElement | null {
  if (!el) return null;
  let node: Element | null = el;
  while (node) {
    if (isScrollable(node)) return node as HTMLElement;
    node = node.parentElement;
  }
  const root = document.scrollingElement;
  if (root && root.scrollHeight > root.clientHeight + 1) return root as HTMLElement;
  return null;
}

/** True when the scroller is within `slack` pixels of its end. */
export function isNearBottom(el: HTMLElement, slack = NEAR_BOTTOM_PX): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight <= slack;
}

/** Jump a scroller to its latest content. */
export function scrollToEnd(el: HTMLElement): void {
  el.scrollTop = el.scrollHeight;
}
