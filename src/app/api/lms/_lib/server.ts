import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { chunk, isMissingRpc, type EmailLookup, type LmsLoadError } from "@/lib/lms/roster";

// Server-only helpers for /api/lms/** routes. API routes may import the
// service-role client; src/lib/lms/** may not (eslint allowlist), so routes
// create it here and inject it after they have authorized the caller.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export function lmsAdminClient(): Client {
  return createAdminClient() as Client;
}

/**
 * Email lookup for students the 541 roster RPC already authorized.
 * Only id + email are read, only for the given ids.
 */
export function studentEmailLookup(admin: Client): EmailLookup {
  return async (userIds) => {
    const out = new Map<string, string | null>();
    for (const part of chunk([...new Set(userIds)])) {
      const { data, error } = await admin.from("users").select("id, email").in("id", part);
      if (error) continue;
      for (const row of (data ?? []) as Array<{ id: string; email: string | null }>) {
        out.set(row.id, row.email ?? null);
      }
    }
    return out;
  };
}

/** 500 without leaking the database error text (review S4). */
export function lmsServerError(error: LmsLoadError | string | null | undefined, context: string) {
  const err: LmsLoadError | null =
    typeof error === "string" ? { message: error } : error ?? null;
  if (err) console.error(`[lms] ${context}:`, err.code ?? "", err.message);
  if (isMissingRpc(err)) {
    return NextResponse.json(
      { error: "lms_unavailable", message: "LMS reporting is not available yet." },
      { status: 503 }
    );
  }
  return NextResponse.json({ error: "lms_load_failed", message: `Could not load ${context}.` }, { status: 500 });
}
