/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode; className?: string }) => (
    <a href={href} {...props}>{children}</a>
  ),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import { emptyAdminOrdersQuery, type AdminOrderListItem, type AdminOrdersListResponse } from "@/lib/store/admin-orders-client";
import { StoreOrdersListView, type StoreOrdersListViewProps } from "./orders-list";

const order: AdminOrderListItem = {
  id: "ord-1",
  reference: "ST-104221",
  buyer_name: "Jordan Hale",
  buyer_email: "jordan.hale@example.com",
  created_at: "2026-11-20T08:15:00.000Z",
  paid_at: "2026-11-20T08:16:00.000Z",
  status: "paid",
  payment_method: "payfast",
  total_cents: 18000,
  store_order_items: [{ id: "item-1", title: "Year End Review 2026", variant_label: null, quantity: 1, purpose: "self", unit_price_cents: 18000 }],
  store_fulfilments: null,
};

const page: AdminOrdersListResponse = {
  orders: [order],
  page: 1,
  page_size: 50,
  total: 1,
  has_more: false,
};

const handlers = {
  onQDraftChange: vi.fn(),
  onFromChange: vi.fn(),
  onToChange: vi.fn(),
  onToggleMethod: vi.fn(),
  onStatusChange: vi.fn(),
  onClear: vi.fn(),
  onRetry: vi.fn(),
  onPage: vi.fn(),
};

let host: HTMLDivElement;
let root: Root | null = null;

function render(overrides: Partial<StoreOrdersListViewProps> = {}) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  const props: StoreOrdersListViewProps = {
    query: emptyAdminOrdersQuery(),
    qDraft: "",
    result: page,
    loading: false,
    error: null,
    ...handlers,
    ...overrides,
  };
  act(() => {
    root!.render(<StoreOrdersListView {...props} />);
  });
}

afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  document.body.innerHTML = "";
  for (const fn of Object.values(handlers)) fn.mockReset();
});

describe("StoreOrdersListView", () => {
  it("renders a fixture order and not an empty state", () => {
    render();
    expect(host.textContent).toContain("ST-104221");
    expect(host.textContent).toContain("Jordan Hale");
    expect(host.textContent).not.toContain("No orders match these filters.");
    expect(host.textContent).not.toContain("No orders here.");
  });

  it("shows a no-matches empty state and a clear-filters action when filters are on", () => {
    render({
      query: { ...emptyAdminOrdersQuery(), q: "nobody" },
      qDraft: "nobody",
      result: { orders: [], page: 1, page_size: 50, total: 0, has_more: false },
    });
    expect(host.textContent).toContain("No orders match these filters.");
    const clear = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("CLEAR FILTERS"));
    expect(clear).toBeTruthy();
    act(() => clear!.click());
    expect(handlers.onClear).toHaveBeenCalled();
  });

  it("maps a load error by code, offers Retry, and never renders server text", () => {
    render({
      result: null,
      error: { code: "server_error", field: null },
    });
    expect(host.textContent).toContain("The orders didn’t load. Try again.");
    expect(host.textContent).not.toMatch(/relation|does not exist|ECONNRESET|leaked/i);
    const retry = [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Retry");
    expect(retry).toBeTruthy();
    act(() => retry!.click());
    expect(handlers.onRetry).toHaveBeenCalled();
  });

  it("shows invalid_date_range on the From field, not as a banner", () => {
    render({
      query: { ...emptyAdminOrdersQuery(), from: "2026-11-27", to: "2026-11-01" },
      result: page,
      error: { code: "invalid_date_range", field: "from" },
    });
    const fromError = host.querySelector("#store-orders-from-error");
    expect(fromError?.textContent).toBe("The start date needs to be on or before the end date.");
    expect(host.textContent).not.toContain("The orders didn’t load. Try again.");
    expect([...host.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Retry")).toBe(false);
  });

  it("caps the search input at 100 characters", () => {
    render();
    const input = host.querySelector("#store-orders-q") as HTMLInputElement;
    expect(input.maxLength).toBe(100);
  });

  it("offers Go to page 1 when a page is past the end of the results", () => {
    render({
      query: { ...emptyAdminOrdersQuery(), page: 9 },
      result: { orders: [], page: 9, page_size: 50, total: 12, has_more: false },
    });
    expect(host.textContent).toContain("This page is past the end of the results.");
    expect(host.textContent).not.toContain("No orders match these filters.");
    const go = [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Go to page 1");
    expect(go).toBeTruthy();
    act(() => go!.click());
    expect(handlers.onPage).toHaveBeenCalledWith(1);
  });

  it("shows a sign-in no-access state for 401 and never renders the server text", () => {
    render({
      result: null,
      error: { code: "unauthenticated", field: null },
    });
    expect(host.textContent).toContain("Sign in to see the orders.");
    expect(host.textContent).not.toMatch(/Not authenticated/i);
    const link = host.querySelector('a[href="/login?redirect=/store/admin"]');
    expect(link?.textContent).toMatch(/Sign in/i);
    expect([...host.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Retry")).toBe(false);
  });

  it("shows a no-access state for 403 and never renders the server text", () => {
    render({
      result: null,
      error: { code: "forbidden", field: null },
    });
    expect(host.textContent).toContain("You don’t have access to these orders.");
    expect(host.textContent).not.toMatch(/Store access/i);
    expect([...host.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Retry")).toBe(false);
  });
});
