import { describe, expect, it } from "vitest";
import { HULC_CORE_TEAM_CAP, HULC_ERROR_CODES } from "@/lib/hulc/contract";
import {
  errorCodeFromResponse,
  errorCodeFromStatus,
  fieldErrorCode,
  fieldKeysFromResponse,
  hulcErrorMessage,
  HULC_CLIENT_CODES,
  isHulcServerCode,
  isHulcUiCode,
  RETRYABLE_CODES,
} from "./errors";

const GENERIC = hulcErrorMessage("unknown");

describe("hulcErrorMessage", () => {
  it("gives fixed, non-generic copy for every one of Backend's codes", () => {
    for (const code of HULC_ERROR_CODES) {
      const message = hulcErrorMessage(code);
      expect(message, code).toBeTruthy();
      expect(message, code).not.toBe(GENERIC);
    }
  });

  it("gives copy for every client code", () => {
    for (const code of HULC_CLIENT_CODES) expect(hulcErrorMessage(code), code).toBeTruthy();
  });

  it("card_closed is the one friendly closed sentence", () => {
    expect(hulcErrorMessage("card_closed")).toBe("This card isn’t open right now. Ask someone on the team for tonight’s QR code.");
  });

  it("owner_at_cap names the owner the caller picked, with the cap from the contract", () => {
    expect(hulcErrorMessage("owner_at_cap", { ownerName: "Anri" })).toBe(
      `Anri already has ${HULC_CORE_TEAM_CAP} people. Choose someone else.`
    );
    expect(hulcErrorMessage("owner_at_cap")).toBe(`They already have ${HULC_CORE_TEAM_CAP} people. Choose someone else.`);
    expect(hulcErrorMessage("owner_at_cap", { self: true })).toMatch(/^You already have 5 people/);
  });

  it("person_not_contactable has plain copy", () => {
    expect(hulcErrorMessage("person_not_contactable")).toBe(
      "This person asked us not to contact them, so they can’t be given to anyone."
    );
  });

  it("gives the generic sentence for unknown or non-string codes", () => {
    for (const value of ["nope", "", 42, null, undefined, {}, ["card_closed"]]) {
      expect(hulcErrorMessage(value)).toBe(GENERIC);
    }
  });

  it("does not treat prototype keys as codes", () => {
    for (const value of ["toString", "constructor", "__proto__", "hasOwnProperty"]) {
      expect(isHulcUiCode(value)).toBe(false);
      expect(hulcErrorMessage(value)).toBe(GENERIC);
    }
  });
});

describe("errorCodeFromResponse", () => {
  it("reads a known code", () => {
    expect(errorCodeFromResponse({ code: "owner_at_cap", error: "x" })).toBe("owner_at_cap");
    expect(errorCodeFromResponse({ code: "offline" })).toBe("offline");
  });

  it("reads ONLY code: error and message are ignored, even when they look like codes", () => {
    expect(errorCodeFromResponse({ error: "card_closed" })).toBe("unknown");
    expect(errorCodeFromResponse({ message: "forbidden" })).toBe("unknown");
  });

  it("server text never reaches the copy", () => {
    const body = { code: "server_error", error: "relation hulc_people does not exist", message: "DROP TABLE" };
    const message = hulcErrorMessage(errorCodeFromResponse(body));
    expect(message).not.toContain("relation");
    expect(message).not.toContain("DROP");
    expect(message).toBe(hulcErrorMessage("server_error"));
  });

  it("an unknown code in the body is unknown", () => {
    expect(errorCodeFromResponse({ code: "HU001" })).toBe("unknown");
    expect(errorCodeFromResponse({ code: "Something broke" })).toBe("unknown");
  });

  it("returns unknown for bodies that aren't objects", () => {
    for (const body of [null, undefined, "card_closed", 404, ["card_closed"]]) {
      expect(errorCodeFromResponse(body)).toBe("unknown");
    }
  });
});

describe("errorCodeFromStatus", () => {
  it("maps statuses to Backend's codes", () => {
    expect(errorCodeFromStatus(400)).toBe("invalid_input");
    expect(errorCodeFromStatus(401)).toBe("not_authenticated");
    expect(errorCodeFromStatus(403)).toBe("forbidden");
    expect(errorCodeFromStatus(404)).toBe("not_found");
    expect(errorCodeFromStatus(429)).toBe("rate_limited");
    expect(errorCodeFromStatus(500)).toBe("server_error");
    expect(errorCodeFromStatus(503)).toBe("server_error");
    expect(errorCodeFromStatus(418)).toBe("unknown");
  });
});

describe("field errors", () => {
  it("keeps the KEYS of fieldErrors, never the values", () => {
    const body = { code: "invalid_input", fieldErrors: { whatsapp: "Server says <b>bad</b>", firstName: "x" } };
    const keys = fieldKeysFromResponse(body);
    expect(keys).toEqual(["whatsapp", "firstName"]);
    expect(keys.map(fieldErrorCode).map((c) => hulcErrorMessage(c)).join(" ")).not.toContain("Server says");
  });

  it("drops odd keys and keeps only allowed ones when asked", () => {
    const body = { fieldErrors: { "<script>": "x", "a b": "x", school: "x", token: "x" } };
    expect(fieldKeysFromResponse(body)).toEqual(["school", "token"]);
    expect(fieldKeysFromResponse(body, ["school"])).toEqual(["school"]);
    expect(fieldKeysFromResponse({ fieldErrors: ["whatsapp"] })).toEqual([]);
    expect(fieldKeysFromResponse(null)).toEqual([]);
  });

  it("maps each contract field to our own sentence, and anything else to the general one", () => {
    expect(fieldErrorCode("whatsapp")).toBe("invalid_phone");
    expect(fieldErrorCode("guardianName")).toBe("guardian_pair");
    expect(fieldErrorCode("school")).toBe("missing_school");
    expect(fieldErrorCode("token")).toBe("invalid_input");
    expect(fieldErrorCode("constructor")).toBe("invalid_input");
  });
});

describe("codes", () => {
  it("Backend's codes are recognised as server codes; ours aren't", () => {
    for (const code of HULC_ERROR_CODES) expect(isHulcServerCode(code)).toBe(true);
    expect(isHulcServerCode("offline")).toBe(false);
  });

  it("only no-signal, 429 and 5xx codes are retryable", () => {
    expect([...RETRYABLE_CODES].sort()).toEqual(["network", "offline", "rate_limited", "server_error"]);
  });
});
