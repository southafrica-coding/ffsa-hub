import Link from "next/link";
import { StatusPill } from "@/components/ffsa";
import type { AdminOrderListItem } from "@/lib/store/admin-orders-client";
import { fulfilmentOf } from "@/lib/store/admin-orders-client";
import { formatZar } from "@/lib/store/money";
import { fulfilmentLabel } from "@/lib/store/fulfilment-label";
import { isAwaitingEftVerification } from "@/lib/store/eft-verify-shared";

function orderDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-ZA", { day: "numeric", month: "short" });
}

function itemsLine(order: AdminOrderListItem): string {
  return order.store_order_items
    .map((i) => `${i.quantity > 1 ? `${i.quantity}× ` : ""}${i.title}`)
    .join(", ");
}

function statusLabel(order: AdminOrderListItem): string {
  return order.status === "pending" && order.payment_method === "eft" ? "EFT due" : order.status;
}

function statusTone(order: AdminOrderListItem): "good" | "warn" | "quiet" {
  return order.status === "paid" ? "good" : order.status === "pending" ? "warn" : "quiet";
}

/** Phone cards and the md+ table for one page of admin orders. */
export function OrdersRows({ orders }: { orders: AdminOrderListItem[] }) {
  return (
    <>
      <ul className="md:hidden">
        {orders.map((o) => {
          const f = fulfilmentOf(o);
          return (
            <li key={o.id} className="border-b border-rule">
              <Link href={`/store/admin/orders/${o.id}`} className="block min-w-0 px-5 py-3.5 active:bg-bone">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="font-mono font-bold">{o.reference}</span>
                  <span className="shrink-0 tabular-nums font-semibold">{formatZar(o.total_cents)}</span>
                </div>
                <div className="mt-0.5 flex items-baseline justify-between gap-3 text-[13px]">
                  <span className="min-w-0 truncate">{o.buyer_name}</span>
                  <span className="shrink-0 font-mono text-[10px] text-[color:var(--text-tertiary)]">{orderDate(o.created_at)}</span>
                </div>
                <p className="mt-1 line-clamp-2 text-[13px] text-[color:var(--text-secondary)]">{itemsLine(o)}</p>
                <div className="mt-2 flex flex-wrap gap-1">
                  <StatusPill tone={statusTone(o)}>{statusLabel(o)}</StatusPill>
                  {isAwaitingEftVerification(o) && <StatusPill tone="warn">EFT to verify</StatusPill>}
                  {f && <StatusPill tone="quiet">{fulfilmentLabel(f.status)}</StatusPill>}
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
      <div className="hidden md:block">
        <table className="w-full text-[13px]">
          <thead>
            <tr className="border-b border-rule text-left">
              {["Order", "Buyer", "Items", "Total", "Status"].map((h) => (
                <th key={h} className="mono-label px-5 py-2.5 font-bold md:px-8">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {orders.map((o) => {
              const f = fulfilmentOf(o);
              return (
                <tr key={o.id} className="border-b border-rule hover:bg-bone">
                  <td className="px-5 py-3 md:px-8">
                    <Link href={`/store/admin/orders/${o.id}`} className="font-mono font-bold hover:underline">{o.reference}</Link>
                    <div className="font-mono text-[10px] text-[color:var(--text-tertiary)]">{orderDate(o.created_at)}</div>
                  </td>
                  <td className="max-w-[200px] truncate px-5 py-3 md:px-8">{o.buyer_name}</td>
                  <td className="px-5 py-3 md:px-8">{itemsLine(o)}</td>
                  <td className="px-5 py-3 tabular-nums md:px-8">{formatZar(o.total_cents)}</td>
                  <td className="space-x-1 px-5 py-3 md:px-8">
                    <StatusPill tone={statusTone(o)}>{statusLabel(o)}</StatusPill>
                    {isAwaitingEftVerification(o) && <StatusPill tone="warn">EFT to verify</StatusPill>}
                    {f && <StatusPill tone="quiet">{fulfilmentLabel(f.status)}</StatusPill>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
