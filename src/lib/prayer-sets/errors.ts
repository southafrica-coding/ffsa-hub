// Shared by services and routes (kept free of next/server and Supabase imports
// so services stay plain, testable modules).

// The prayer-set tables are not in the generated Database types yet (#878
// adds no db-types), so clients are used loosely — the same convention as
// services/prayer-room*.ts.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Db = any;

/** A failure with an HTTP status, thrown by services and mapped by routes. */
export class ServiceError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
    this.name = "ServiceError";
  }
}

export function statusForDbError(error: { code?: string } | null | undefined): number {
  switch (error?.code) {
    case "42501":
      return 403;
    case "23505":
      return 409;
    case "23503":
    case "23514":
    case "22P02":
    case "22007":
    case "22008":
      return 400;
    case "PGRST116":
      return 404;
    default:
      return 500;
  }
}

/** Throw a ServiceError for a PostgREST error (no-op when there is none). */
export function throwIfDbError(error: { code?: string; message?: string } | null | undefined, what: string): void {
  if (!error) return;
  throw new ServiceError(statusForDbError(error), `${what}: ${error.message ?? "database error"}`);
}
