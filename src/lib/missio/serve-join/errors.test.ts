import { describe, expect, it } from "vitest";
import { isMissingServeFormConfigTable, isMissingServeJoinTable, isMissingWhatsAppServeColumns } from "./errors";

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

describe("isMissingServeFormConfigTable", () => {
  it("recognises a missing missio_serve_form_config table", () => {
    expect(
      isMissingServeFormConfigTable({ code: "42P01", message: 'relation "public.missio_serve_form_config" does not exist' })
    ).toBe(true);
    expect(
      isMissingServeFormConfigTable({
        code: "PGRST205",
        message: "Could not find the table 'public.missio_serve_form_config' in the schema cache",
      })
    ).toBe(true);
  });

  it("ignores missing serve-join tables and ordinary errors", () => {
    expect(
      isMissingServeFormConfigTable({ code: "42P01", message: 'relation "public.missio_serve_submissions" does not exist' })
    ).toBe(false);
    expect(isMissingServeFormConfigTable({ code: "42501", message: "permission denied for table missio_serve_form_config" })).toBe(
      false
    );
  });
});

describe("isMissingWhatsAppServeColumns", () => {
  it("recognises a missing 429 column", () => {
    expect(isMissingWhatsAppServeColumns({ code: "42703", message: "column session_id does not exist" })).toBe(true);
    expect(isMissingWhatsAppServeColumns({ code: "PGRST204", message: "Could not find the 'thread_id' column in the schema cache" })).toBe(true);
  });

  it("ignores ordinary errors", () => {
    expect(isMissingWhatsAppServeColumns({ code: "42501", message: "permission denied for table missio_serve_submissions" })).toBe(false);
    expect(isMissingWhatsAppServeColumns({ code: "42703", message: "column served_before does not exist" })).toBe(false);
  });
});
