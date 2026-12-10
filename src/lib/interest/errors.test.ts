import { describe, expect, it } from "vitest";
import { interestErrorCopy, toInterestError } from "./errors";

describe("toInterestError", () => {
  it("prefers a known code over the status", () => {
    expect(toInterestError(400, { error: { code: "page_closed" } }).kind).toBe("closed");
    expect(toInterestError(409, { code: "already_signed_up" }).kind).toBe("already_signed_up");
    expect(toInterestError(404, { error: { code: "not_found" } }).kind).toBe("not_found");
  });
  it("treats a bare 404/405 as not available yet", () => {
    expect(toInterestError(404, null).kind).toBe("unavailable");
    expect(toInterestError(405, { error: "Method Not Allowed" }).kind).toBe("unavailable");
  });
  it("maps statuses", () => {
    expect(toInterestError(0, null).kind).toBe("network");
    expect(toInterestError(401, null).kind).toBe("unauthorized");
    expect(toInterestError(403, { error: "nope" }).kind).toBe("forbidden");
    expect(toInterestError(409, null).kind).toBe("conflict");
    expect(toInterestError(422, null).kind).toBe("validation");
    expect(toInterestError(429, null).kind).toBe("rate_limited");
    expect(toInterestError(500, { error: "duplicate key value violates unique constraint" }).kind).toBe("server");
  });
  it("reads field codes only, never field text", () => {
    const e = toInterestError(400, { error: { code: "validation", fields: { email: "invalid_email", "answers.q1": "required", first_name: "column first_name is broken", secret: "x" } } });
    expect(e.fields).toEqual({ email: expect.stringMatching(/email address/), "q:q1": "Please fill this in.", first_name: "Please check this." });
  });
});

describe("interestErrorCopy", () => {
  it("never includes server text", () => {
    const leak = "relation comms_interest_pages does not exist";
    for (const status of [0, 400, 401, 403, 404, 409, 413, 429, 500, 503]) {
      for (const ctx of ["public_submit", "staff_load", "staff_save", "label_create", "cover_upload", "message_people"] as const) {
        const copy = interestErrorCopy(toInterestError(status, { error: leak, message: leak }), ctx);
        expect(copy).not.toContain("relation");
        expect(copy.length).toBeGreaterThan(10);
      }
    }
  });
  it("reads calm when the feature isn't switched on yet", () => {
    expect(interestErrorCopy(toInterestError(404, null), "staff_load")).toMatch(/aren't available yet/);
    expect(interestErrorCopy(toInterestError(403, null), "label_create")).toMatch(/can't create labels/);
  });
});
