import { describe, expect, it } from "vitest";
import { isMissingServeJoinTable } from "./errors";

describe("isMissingServeJoinTable", () => {
  it("recognises Postgres and PostgREST missing-table errors", () => {
    expect(isMissingServeJoinTable({ code: "42P01", message: 'relation "public.missio_serve_submissions" does not exist' })).toBe(
      true
    );
    expect(isMissingServeJoinTable({ code: "PGRST205", message: "Could not find the table 'public.missio_serve_submissions' in the schema cache" })).toBe(
      true
    );
    expect(isMissingServeJoinTable({ message: 'relation "missio_serve_people" does not exist' })).toBe(true);
  });

  it("ignores ordinary query errors", () => {
    expect(isMissingServeJoinTable(null)).toBe(false);
    expect(isMissingServeJoinTable({ code: "42501", message: "permission denied for table missio_serve_submissions" })).toBe(
      false
    );
    expect(isMissingServeJoinTable({ message: "network error" })).toBe(false);
  });
});
