/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import type { PaperbackRow } from "@/lib/store/paperback-interest";
import { PaperbackList } from "./paperback-list";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROWS: PaperbackRow[] = [
  { id: "1", name: "Thandi Example", email: "thandi.example@example.com", source: "poster", created_at: "2026-12-09T17:42:00Z", product_title: "Year-End Review 2026" },
  { id: "2", name: "Sipho Example", email: "sipho.example@example.com", source: null, created_at: "2026-12-08T09:00:00Z", product_title: "Year-End Review 2026" },
];
let root: Root | null = null;
let host: HTMLDivElement | null = null;
function render(el: React.ReactElement) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(el));
  return host;
}
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
});

describe("PaperbackList", () => {
  it("lists names and emails with a CSV button", () => {
    const el = render(<PaperbackList rows={ROWS} total={2} />);
    expect(el.querySelectorAll("[data-paperback-row]")).toHaveLength(2);
    expect(el.textContent).toContain("thandi.example@example.com");
    expect(el.textContent).toContain("9 Dec 2026, 19:42 SAST");
    expect(Array.from(el.querySelectorAll("button")).some((b) => /Download CSV/.test(b.textContent!))).toBe(true);
    expect(el.textContent).not.toMatch(/Showing the newest/);
  });
  it("says so when only the newest are loaded", () => {
    const el = render(<PaperbackList rows={ROWS} total={2500} />);
    expect(el.textContent).toMatch(/Showing the newest 2 of 2500/);
  });
  it("has a calm empty state", () => {
    const el = render(<PaperbackList rows={[]} total={0} />);
    expect(el.textContent).toMatch(/No one has put their name down yet/);
  });
});
