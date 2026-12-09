// Client-safe: no Node imports. Used by client components (admin orders list).
import type { FulfilmentStatus } from "./types";

export function fulfilmentLabel(s: FulfilmentStatus): string {
  return {
    preorder: "Preorder, waiting for stock",
    to_pack: "To pack",
    ready_to_collect: "Ready to collect",
    shipped: "Shipped",
    collected: "Collected",
    delivered: "Delivered",
  }[s];
}
