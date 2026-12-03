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

  it("owner_not_eligible on a self-take uses self wording, like owner_at_cap", () => {
    expect(hulcErrorMessage("owner_not_eligible", { self: true })).toBe("You can’t take people on this campus.");
    expect(hulcErrorMessage("owner_not_eligible", { ownerName: "Anri" })).toBe(
      "That person can’t follow up people on this campus. Choose someone else."
    );
    expect(hulcErrorMessage("owner_not_eligible")).toBe("That person can’t follow up people on this campus. Choose someone else.");
  });

  it("the agreement codes are the contract's server codes now (no local copies), with their own copy", () => {
    expect(errorCodeFromResponse({ code: "agreement_required" })).toBe("agreement_required");
    expect(errorCodeFromResponse({ code: "agreement_outdated" })).toBe("agreement_outdated");
    expect(isHulcServerCode("agreement_required")).toBe(true);
    expect(isHulcServerCode("agreement_outdated")).toBe(true);
    expect(HULC_CLIENT_CODES as readonly string[]).not.toContain("agreement_required");
    expect(HULC_CLIENT_CODES as readonly string[]).not.toContain("agreement_outdated");
    for (const code of ["agreement_required", "agreement_outdated", "outbox_expired"]) {
      expect(hulcErrorMessage(code)).not.toBe(GENERIC);
    }
  });

  it("every delta 3 / efef1b18 code has plain copy of its own: no exclamation marks, read from the body's code", () => {
    const expected: Record<string, string> = {
      agreement_required: "Please read and agree to the volunteer agreement first.",
      agreement_outdated: "The volunteer agreement has changed. Please read the new one.",
      existing_login_needs_admin_link: "This email already has a Hub or Store login. Ask an FFSA admin to link it before it can be given a HULC role.",
      minor_not_allowed: "This person is under 18, so their answers can’t be added and they can’t be reconnected.",
      already_resolved: "Someone has already dealt with this request.",
      use_confirm_reconnect: "This person asked to be contacted again. Confirm that from the inbox instead.",
    };
    for (const [code, sentence] of Object.entries(expected)) {
      expect(isHulcServerCode(code), code).toBe(true);
      expect(errorCodeFromResponse({ code, error: "server sentence" }), code).toBe(code);
      expect(hulcErrorMessage(code), code).toBe(sentence);
      expect(hulcErrorMessage(code), code).not.toContain("!");
    }
  });

  it("confirm / attach reason codes have plain copy", () => {
    expect(hulcErrorMessage("reason_too_long")).toBe("Keep the reason to 500 characters or fewer.");
    expect(hulcErrorMessage("check_reason")).toBe("Check the reason. Write a few words, up to 500 characters.");
  });

  it("night_create_rate_limited is our copy for a host's 429 on POST nights (no auto-retry)", () => {
    expect(HULC_CLIENT_CODES).toContain("night_create_rate_limited");
    expect(hulcErrorMessage("night_create_rate_limited")).toBe(
      "You’ve already started 3 nights today. This resets at 2am. Ask a captain if you need another.",
    );
    expect(hulcErrorMessage("night_create_rate_limited")).not.toContain("!");
  });

  it("the new client codes: a refused number, a neutral can't-open, the create-night fields and a closed night's QR", () => {
    expect(hulcErrorMessage("check_number")).toBe("Check this number.");
    expect(hulcErrorMessage("cannot_open")).toBe("We can’t open this.");
    expect(fieldErrorCode("nightTypeId")).toBe("missing_night_type");
    expect(fieldErrorCode("startsAt")).toBe("check_starts_at");
    expect(hulcErrorMessage("link_night_closed")).not.toBe(GENERIC);
  });

  it("phone wording isn't South Africa only any more", () => {
    expect(hulcErrorMessage("invalid_phone")).toMatch(/country code/);
    expect(hulcErrorMessage("phone_too_short")).not.toMatch(/\+27/);
  });

  it("person_not_contactable has plain copy", () => {
    expect(hulcErrorMessage("person_not_contactable")).toBe(
      "This person asked us not to contact them, so they can’t be given to anyone."
    );
  });

  it("the #845 codes have plain copy of their own", () => {
    expect(hulcErrorMessage("already_granted")).toBe("They already have this role here.");
    expect(hulcErrorMessage("consent_unavailable")).toBe("Sign-up isn’t open yet. Ask your captain.");
    expect(hulcErrorMessage("opt_out_locked")).toBe(
      "This person asked us not to contact them. Only a captain can undo that, with a reason."
    );
    expect(hulcErrorMessage("busy")).toBe("Please try again.");
    const all = ["already_granted", "consent_unavailable", "opt_out_locked", "busy"].map((c) => hulcErrorMessage(c));
    expect(new Set(all).size).toBe(4);
  });

  it("under-18 guardian field errors are plain sentences", () => {
    expect(hulcErrorMessage("missing_guardian_name")).toBe("Add the parent or guardian’s name.");
    expect(hulcErrorMessage("missing_guardian_phone")).toBe("Add the parent or guardian’s WhatsApp number.");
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
    expect(fieldErrorCode("guardianName")).toBe("missing_guardian_name");
    expect(fieldErrorCode("consentConfirmed")).toBe("missing_consent");
    expect(fieldErrorCode("nextStep")).toBe("check_next_step");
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

  it("only no-signal, 429, 5xx and busy codes are retryable", () => {
    // server_error is not here: the outbox gives it 3 attempts, then drops it.
    expect([...RETRYABLE_CODES].sort()).toEqual(["busy", "network", "offline", "rate_limited"]);
  });
});
