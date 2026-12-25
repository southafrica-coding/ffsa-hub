import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  chunk,
  formatDisplayName,
  isMissingLmsObject,
} from "@/lib/lms-wave-b/auth";
import type { StudentLookup, StudentProfile, WaveBError, WaveBResult } from "@/lib/lms-wave-b/types";

// Server-only helpers for /api/lms/** Wave B routes.
// API routes may import createAdminClient; src/lib/lms-wave-b/** may not (eslint allowlist).

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export function waveBAdminClient(): Client {
  return createAdminClient() as Client;
}

/**
 * Resolves student display names and emails using the service-role client
 * ONLY for student IDs already authorized by the route's course/quiz access check.
 * Prevents "Unknown student" caused by public.users RLS restricting non-admin staff.
 */
export function waveBStudentLookup(admin: Client): StudentLookup {
  return async (userIds: string[]) => {
    const out = new Map<string, StudentProfile>();
    const unique = [...new Set(userIds.filter(Boolean))];
    for (const part of chunk(unique, 200)) {
      const { data, error } = await admin
        .from("users")
        .select("id, first_name, last_name, preferred_name, email")
        .in("id", part);
      if (error) continue;
      for (const row of (data ?? []) as Array<{
        id: string;
        first_name: string | null;
        last_name: string | null;
        preferred_name: string | null;
        email: string | null;
      }>) {
        out.set(row.id, {
          id: row.id,
          firstName: row.first_name ?? null,
          lastName: row.last_name ?? null,
          preferredName: row.preferred_name ?? null,
          displayName: formatDisplayName(row.first_name, row.last_name, row.preferred_name),
          email: row.email ?? null,
        });
      }
    }
    return out;
  };
}

/**
 * Maps Wave B database errors to safe HTTP responses without leaking raw SQL/DB messages.
 */
export function waveBErrorResponse(
  error: WaveBError | string | null | undefined,
  context: string
): NextResponse {
  const err: WaveBError | null =
    typeof error === "string" ? { message: error } : error ?? null;
  if (err) {
    console.error(`[lms-wave-b] ${context}:`, err.code ?? "", err.message);
  }
  if (isMissingLmsObject(err)) {
    return NextResponse.json(
      { error: "lms_unavailable", message: "LMS Wave B is not available yet." },
      { status: 503 }
    );
  }
  const code = err?.code ?? "";
  if (code === "42501") {
    return NextResponse.json(
      { error: "forbidden", message: "Not authorized for this action." },
      { status: 403 }
    );
  }
  if (code === "P0002") {
    return NextResponse.json({ error: "not_found", message: "Resource not found." }, { status: 404 });
  }
  if (code === "23505") {
    return NextResponse.json(
      { error: "conflict", message: "A conflicting record already exists." },
      { status: 409 }
    );
  }
  if (/quiz time limit exceeded/i.test(err?.message ?? "")) {
    return NextResponse.json(
      {
        error: "time_limit_exceeded",
        message:
          "The quiz time limit has expired, so this attempt could not be submitted. Your saved answers are kept. Ask your instructor to close or reset this attempt.",
      },
      { status: 409 }
    );
  }
  if (code === "22023" || code === "23514" || code === "23503" || code === "22P02") {
    return NextResponse.json(
      { error: "invalid_request", message: "Request violated a data constraint." },
      { status: 400 }
    );
  }
  return NextResponse.json(
    { error: "lms_operation_failed", message: `Could not complete ${context}.` },
    { status: 500 }
  );
}

export function waveBResultToResponse<T>(
  result: WaveBResult<T>,
  context: string,
  okStatus = 200
): NextResponse {
  switch (result.status) {
    case "ok":
      return NextResponse.json(result.data, { status: okStatus });
    case "not_found":
      return NextResponse.json(
        { error: "not_found", message: result.message ?? "Not found." },
        { status: 404 }
      );
    case "forbidden":
      return NextResponse.json(
        { error: "forbidden", message: result.message ?? "Not authorized." },
        { status: 403 }
      );
    case "bad_request":
      return NextResponse.json({ error: "bad_request", message: result.message }, { status: 400 });
    case "conflict":
      return NextResponse.json(
        {
          error: "conflict",
          message: result.message,
          ...(result.pendingManualCount !== undefined
            ? { pendingManualCount: result.pendingManualCount }
            : {}),
          ...(result.pendingQuestionIds !== undefined
            ? { pendingQuestionIds: result.pendingQuestionIds }
            : {}),
        },
        { status: 409 }
      );
    case "time_limit_exceeded":
      return NextResponse.json(
        { error: "time_limit_exceeded", message: result.message },
        { status: 409 }
      );
    case "error":
      return waveBErrorResponse(result.error, context);
  }
}

export async function parseJsonBody(
  request: Request
): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; response: NextResponse }> {
  try {
    const raw = await request.json();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "bad_request", message: "Request body must be a JSON object." },
          { status: 400 }
        ),
      };
    }
    return { ok: true, body: raw as Record<string, unknown> };
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "bad_request", message: "Invalid JSON body." },
        { status: 400 }
      ),
    };
  }
}
