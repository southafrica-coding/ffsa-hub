// POST /api/webhooks/pco/missio — Planning Center Services webhooks for
// the Missio scheduling request (pco-notify). Public in middleware; the
// X-PCO-Webhooks-Authenticity HMAC (PCO_WEBHOOK_AUTHENTICITY_SECRET) is
// checked here on the raw body. Each delivery id is stored once
// (missio_pco_webhook_receipts); a plan change runs one reconcile after
// the 200 (next/server after()), which re-reads PCO itself.
// While PCO_WA_NOTIFY_ENABLED is off it answers 200 and does nothing, so
// PCO doesn't disable the subscription.

import { after, NextResponse } from "next/server";
import { PCO_WA_NOTIFY_ENABLED } from "@/lib/missio/pco-notify/flags";
import { PCO_AUTHENTICITY_HEADER, parsePcoDeliveries, verifyPcoAuthenticity } from "@/lib/missio/pco-notify/pco-webhook";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_BODY_BYTES = 512 * 1024;

export async function POST(request: Request) {
  if (!PCO_WA_NOTIFY_ENABLED) return NextResponse.json({ status: "disabled" });
  const secret = process.env.PCO_WEBHOOK_AUTHENTICITY_SECRET?.trim() || null;
  if (!secret) return NextResponse.json({ error: "Not configured" }, { status: 503 });

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return NextResponse.json({ error: "Too large" }, { status: 413 });
  if (!verifyPcoAuthenticity(raw, request.headers.get(PCO_AUTHENTICITY_HEADER), secret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const deliveries = parsePcoDeliveries(raw);
  if (deliveries.length === 0) return NextResponse.json({ status: "ignored" });

  const [{ liveNotifyDeps, liveServiceTypeId }, { runNotifyCycle }] = await Promise.all([
    import("@/lib/missio/pco-notify/live"),
    import("@/lib/missio/pco-notify/reconcile"),
  ]);
  const deps = liveNotifyDeps();
  const orgId = await deps.store.missioOrgId();
  if (!orgId) return NextResponse.json({ status: "ignored" });

  const toReconcile: number[] = [];
  for (const delivery of deliveries) {
    const receipt = await deps.store.insertReceipt({
      orgId,
      deliveryId: delivery.deliveryId,
      eventName: delivery.eventName,
      planId: delivery.planId,
    });
    if (!receipt.inserted || receipt.id === null) continue;
    if (delivery.relevant) toReconcile.push(receipt.id);
    else await deps.store.finishReceipt(receipt.id, "ignored", new Date().toISOString());
  }

  if (toReconcile.length > 0) {
    after(async () => {
      let outcome: "reconciled" | "failed" = "failed";
      try {
        const result = await runNotifyCycle(deps, { serviceTypeId: await liveServiceTypeId() });
        outcome = result.status === "ok" ? "reconciled" : "failed";
      } catch (error) {
        console.error("[missio-pco-notify] webhook cycle failed", error instanceof Error ? error.name : "unknown");
      }
      const at = new Date().toISOString();
      for (const id of toReconcile) await deps.store.finishReceipt(id, outcome, at).catch(() => undefined);
    });
  }
  return NextResponse.json({ status: "ok" });
}
