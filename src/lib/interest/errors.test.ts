import { describe, expect, it } from "vitest";
import { interestErrorCopy, toInterestError } from "./errors";

describe("toInterestError", () => {
  it("reads the contract's error codes (body.error) before the status", () => {
    expect(toInterestError(410, { ok: false, error: "closed", message: "x" }).kind).toBe("closed");
    expect(toInterestError(404, { ok: false, error: "not_found", message: "x" }).kind).toBe("not_found");
    expect(toInterestError(409, { error: "slug_taken", message: "x", fieldErrors: { slug: "Already in use." } }).kind).toBe("conflict");
    expect(toInterestError(401, { error: "unauthenticated", message: "x" }).kind).toBe("unauthorized");
    expect(toInterestError(403, { error: "forbidden", message: "x" }).kind).toBe("forbidden");
    expect(toInterestError(403, { ok: false, error: "preview_writes_disabled", message: "x" }).kind).toBe("preview_disabled");
    expect(toInterestError(500, { ok: false, error: "unavailable", message: "x" }).kind).toBe("unavailable");
  });
  it("treats a bare 404/405 as not available yet", () => {
    expect(toInterestError(404, null).kind).toBe("unavailable");
    expect(toInterestError(405, null).kind).toBe("unavailable");
  });
  it("maps statuses", () => {
    expect(toInterestError(0, null).kind).toBe("network");
    expect(toInterestError(401, null).kind).toBe("unauthorized");
    expect(toInterestError(403, { error: "nope" }).kind).toBe("forbidden");
    expect(toInterestError(409, null).kind).toBe("conflict");
    expect(toInterestError(400, null).kind).toBe("validation");
    expect(toInterestError(429, null).kind).toBe("rate_limited");
    expect(toInterestError(500, { error: "duplicate key value violates unique constraint" }).kind).toBe("server");
  });
  it("maps fieldErrors by key only (firstName, answers.<id>) and drops their text", () => {
    const e = toInterestError(400, {
      ok: false,
      error: "invalid",
      message: "x",
      fieldErrors: { firstName: "column first_name is broken", email: "bad", "answers.city": "nope", secret: "x" },
    });
    expect(e.kind).toBe("validation");
    expect(e.fields).toEqual({ first_name: "Please add your first name.", email: expect.stringMatching(/email address/), "q:city": "Please check this answer." });
  });
  it("reads retryAfter from the body or the Retry-After header", () => {
    expect(toInterestError(429, { ok: false, error: "rate_limited", message: "x", retryAfter: 120 }).retryAfter).toBe(120);
    expect(toInterestError(429, null, "30").retryAfter).toBe(30);
  });
});

describe("interestErrorCopy", () => {
  it("never includes server text", () => {
    const leak = "relation comms_interest_pages does not exist";
    for (const status of [0, 400, 401, 403, 404, 409, 410, 413, 429, 500, 503]) {
      for (const ctx of ["public_submit", "staff_load", "staff_save", "cover_upload", "message_people"] as const) {
        const copy = interestErrorCopy(toInterestError(status, { error: leak, message: leak, fieldErrors: { firstName: leak } }), ctx);
        expect(copy).not.toContain("relation");
        expect(copy.length).toBeGreaterThan(10);
      }
    }
  });
  it("says calmly that previews don't save", () => {
    const e = toInterestError(403, { ok: false, error: "preview_writes_disabled", message: "This preview deployment cannot save sign-ups." });
    expect(interestErrorCopy(e, "public_submit")).toBe("Sign-ups are turned off on this preview. Nothing was saved.");
    expect(interestErrorCopy(e, "staff_save")).toMatch(/turned off on this preview/);
  });
  it("tells people how long to wait when rate limited", () => {
    expect(interestErrorCopy(toInterestError(429, { error: "rate_limited", retryAfter: 600 }), "public_submit")).toMatch(/wait 10 minutes/);
    expect(interestErrorCopy(toInterestError(429, null), "public_submit")).toMatch(/wait a minute/);
  });
  it("reads calm when the feature isn't switched on yet", () => {
    expect(interestErrorCopy(toInterestError(404, null), "staff_load")).toMatch(/aren't available yet/);
  });
});
