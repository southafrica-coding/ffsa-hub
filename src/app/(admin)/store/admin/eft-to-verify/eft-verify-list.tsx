import Link from "next/link";
import { Masthead, SectionBar, StatusPill } from "@/components/ffsa";
import type { AdminOrderListItem } from "@/lib/store/admin-orders-client";
import { formatZar } from "@/lib/store/money";
import { EftVerifyActions } from "./eft-verify-actions";

export type EftVerifyRow = AdminOrderListItem & { eft_auto_settled_at?: string | null };

function when(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-ZA", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Johannesburg" });
}

function itemsLine(o: EftVerifyRow): string {
  return (o.store_order_items ?? []).map((i) => `${i.quantity > 1 ? `${i.quantity}× ` : ""}${i.title}`).join(", ");
}

/** The whole EFT to verify screen (the page passes server data; kept presentational so it can be rendered with fixtures). */
export function EftToVerifyView({
  orders,
  canManage,
  state = "ok",
  initialSteps,
}: {
  orders: EftVerifyRow[];
  canManage: boolean;
  state?: "ok" | "unavailable" | "error";
  initialSteps?: Record<string, "confirm" | "revoke">;
}) {
  const total = orders.reduce((s, o) => s + o.total_cents, 0);
  return (
    <div className="ffsa-screen">
      <Masthead
        context="Media · Store"
        title="EFT to verify"
        actions={
          <Link href="/store/admin" className="inline-flex min-h-11 items-center border border-ink bg-bone px-3 py-2 font-mono text-[9px] font-bold uppercase tracking-[0.14em] text-ink hover:bg-bone-2">
            All orders
          </Link>
        }
      />
      <p className="border-b border-rule px-5 py-3 text-[14px] leading-snug text-[color:var(--text-secondary)] md:px-8">
        These buyers uploaded proof of an EFT and already have their purchase. Find each amount and reference in the bank, then confirm it. If the money never arrives, revoke it.
      </p>
      <SectionBar title="Waiting for the bank" meta={orders.length ? `${orders.length} · ${formatZar(total)}` : "0"} />
      {state === "unavailable" ? (
        <p className="px-5 py-6 text-[14px] text-[color:var(--text-secondary)] md:px-8">This needs migration 519. Until it&apos;s applied, EFT orders wait for Mark paid as before.</p>
      ) : state === "error" ? (
        <p className="px-5 py-6 text-[14px] text-[color:var(--text-secondary)] md:px-8">The queue didn&apos;t load. Refresh to try again.</p>
      ) : orders.length === 0 ? (
        <p className="px-5 py-6 text-[14px] text-[color:var(--text-secondary)] md:px-8">Nothing to check. Every EFT paid on proof has been confirmed or revoked.</p>
      ) : (
        <EftVerifyList orders={orders} canManage={canManage} initialSteps={initialSteps} />
      )}
    </div>
  );
}

/** One card per order at every width: the actions need room, and the queue is short. */
export function EftVerifyList({ orders, canManage, initialSteps }: { orders: EftVerifyRow[]; canManage: boolean; initialSteps?: Record<string, "confirm" | "revoke"> }) {
  return (
    <ul>
      {orders.map((o) => (
        <li key={o.id} className="border-b border-rule px-5 py-4 md:px-8">
          <div className="flex min-w-0 flex-col gap-3 md:flex-row md:items-start md:justify-between md:gap-8">
            <div className="min-w-0 md:max-w-[52%]">
              <div className="flex items-baseline justify-between gap-3 md:justify-start">
                <Link href={`/store/admin/orders/${o.id}`} className="font-mono font-bold hover:underline">{o.reference}</Link>
                <span className="shrink-0 tabular-nums text-[17px] font-semibold">{formatZar(o.total_cents)}</span>
              </div>
              <p className="mt-0.5 truncate font-semibold">{o.buyer_name || "No name given"}</p>
              <p className="break-all text-[13px] text-[color:var(--text-secondary)]">{o.buyer_email}</p>
              {itemsLine(o) && <p className="mt-1 line-clamp-2 text-[13px] text-[color:var(--text-secondary)]">{itemsLine(o)}</p>}
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <StatusPill tone="warn">Paid on proof</StatusPill>
                <span className="font-mono text-[10px] text-[color:var(--text-tertiary)]">{when(o.eft_auto_settled_at ?? o.paid_at)}</span>
              </div>
            </div>
            {canManage && (
              <div className="min-w-0 md:w-[380px] md:shrink-0">
                <EftVerifyActions
                  orderId={o.id}
                  reference={o.reference}
                  amount={formatZar(o.total_cents)}
                  buyerName={o.buyer_name}
                  hasProof={!!o.eft_proof_path}
                  canConfirm={!o.eft_revoked_at}
                  initialStep={initialSteps?.[o.id]}
                />
              </div>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
