"use server";

// Server action for the paperback "express interest" form. UI-side: it only
// validates, rate-limits and hands one row to src/lib/store/paperback-interest.ts.
// No email is sent. Refuses on preview deployments (they share the prod DB).
import { headers } from "next/headers";
import { previewWritesDisabled } from "@/lib/preview-writes";
import { getRateLimiter } from "@/lib/rate-limit";
import { storeAdminClient } from "@/lib/store/db";
import { cleanPaperbackInput, insertPaperbackInterest, paperbackOffer, type SubmitResult } from "@/lib/store/paperback-interest";

export type PaperbackSubmission = { slug: string; name: string; email: string; src?: string | null; website?: string };

export async function submitPaperbackInterest(input: PaperbackSubmission): Promise<SubmitResult> {
  if (!input || typeof input !== "object" || typeof input.slug !== "string" || !paperbackOffer(input.slug)) {
    return { status: "error", kind: "unavailable" };
  }
  // Honeypot: look saved, store nothing.
  if (typeof input.website === "string" && input.website.trim() !== "") return { status: "saved" };
  const clean = cleanPaperbackInput({ name: input.name, email: input.email, src: input.src });
  if (!clean.ok) return { status: "error", kind: "invalid", fields: clean.fields };
  if (previewWritesDisabled()) return { status: "error", kind: "preview" };
  try {
    const h = await headers();
    const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown";
    const hit = await getRateLimiter().hit(`store-paperback:${ip}`, { limit: 6, windowSeconds: 600 });
    if (!hit.allowed) return { status: "error", kind: "rate_limited" };
    const admin = storeAdminClient();
    const { data: product, error } = await admin.from("store_products").select("id, status").eq("slug", input.slug).maybeSingle();
    if (error || !product || product.status !== "published") return { status: "error", kind: "unavailable" };
    return await insertPaperbackInterest(admin, product.id as string, clean.value);
  } catch {
    return { status: "error", kind: "server" };
  }
}
