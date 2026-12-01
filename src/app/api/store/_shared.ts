// Small helpers shared by the Store route handlers.
import { NextResponse } from "next/server";

export const NO_STORE = { "Cache-Control": "no-store" };

export function bad(error: string, status = 400) {
  return NextResponse.json({ error }, { status, headers: NO_STORE });
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

/** A refusal with a stable machine code and the field it's about: { error, code, field }. */
export function badField(error: string, code: string, field: string, status = 400) {
  return NextResponse.json({ error, code, field }, { status, headers: NO_STORE });
}
