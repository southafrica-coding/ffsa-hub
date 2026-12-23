import { describe, expect, it } from "vitest";
import {
  GENERIC_COPY,
  NOT_FOUND_COPY,
  PERMISSION_COPY,
  SIGNED_OUT_COPY,
  commsErrorCopy,
  statusOf,
  type CommsAction,
} from "./error-copy";

const ACTIONS: CommsAction[] = [
  "unschedule",
  "create-label",
  "update-label",
  "delete-label",
];

describe("commsErrorCopy", () => {
  it("maps 403 to the permission copy for every action", () => {
    for (const a of ACTIONS) expect(commsErrorCopy(403, a)).toBe(PERMISSION_COPY);
  });

  it("maps 401 to the signed-out copy", () => {
    for (const a of ACTIONS) expect(commsErrorCopy(401, a)).toBe(SIGNED_OUT_COPY);
  });

  it("maps 404 to the not-found copy", () => {
    for (const a of ACTIONS) expect(commsErrorCopy(404, a)).toBe(NOT_FOUND_COPY);
  });

  it("explains a 409 on unschedule (already sent) and on delete (preset or in use)", () => {
    expect(commsErrorCopy(409, "unschedule")).toMatch(/already been sent/);
    expect(commsErrorCopy(409, "delete-label")).toMatch(/hide it instead/);
  });

  it("gives specific 400 copy for label create and update", () => {
    expect(commsErrorCopy(400, "create-label")).toMatch(/name/);
    expect(commsErrorCopy(400, "update-label")).toMatch(/name or colour/);
  });

  it("falls back to the generic copy for 500, 429, 0 (network) and unknown codes", () => {
    for (const a of ACTIONS) {
      expect(commsErrorCopy(500, a)).toBe(GENERIC_COPY);
      expect(commsErrorCopy(429, a)).toBe(GENERIC_COPY);
      expect(commsErrorCopy(0, a)).toBe(GENERIC_COPY);
    }
  });

  it("never echoes server text: every message is from the fixed set", () => {
    const fixed = new Set([
      PERMISSION_COPY,
      SIGNED_OUT_COPY,
      NOT_FOUND_COPY,
      GENERIC_COPY,
      "This email has already been sent, so it can't be unscheduled.",
      "This label is built in or still in use, so it can't be deleted. You can hide it instead.",
      "That label name can't be used. Try a different name.",
      "That change couldn't be saved. Check the name or colour and try again.",
    ]);
    for (const a of ACTIONS) {
      for (const s of [0, 400, 401, 403, 404, 409, 422, 429, 500, 502, 503]) {
        expect(fixed.has(commsErrorCopy(s, a))).toBe(true);
      }
    }
  });
});

describe("statusOf", () => {
  it("returns the response and its status", async () => {
    const r = new Response("{}", { status: 403 });
    const out = await statusOf(Promise.resolve(r));
    expect(out.res).toBe(r);
    expect(out.status).toBe(403);
  });

  it("returns status 0 when the request throws", async () => {
    const out = await statusOf(Promise.reject(new TypeError("Failed to fetch")));
    expect(out.res).toBeNull();
    expect(out.status).toBe(0);
  });
});
