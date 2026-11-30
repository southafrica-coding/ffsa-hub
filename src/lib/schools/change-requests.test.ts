import { describe, expect, it } from "vitest";
import {
  CHANGE_REQUEST_TTL_MS,
  answersForEdit,
  changeRequestAccessError,
  changeRequestExpiry,
  changesRequestedEmailGuarantees,
  createChangeRequestToken,
  filterValidSectionIds,
  hashChangeRequestToken,
  isLockedAnswerQuestion,
  isOpenChangeRequest,
  mergeApplicationAnswers,
  normalizeNote,
  normalizeSectionIds,
  questionIsFlagged,
  sectionIdForQuestion,
  sendBackNeedsConfirm,
  updateUrl,
} from "./change-requests";

const PERSONAL = "11111111-1111-4111-8111-111111111111";
const FAITH = "22222222-2222-4222-8222-222222222222";
const PASSPORT = "33333333-3333-4333-8333-333333333333";
const CHURCH_Q = "44444444-4444-4444-8444-444444444444";
const PHOTO_Q = "55555555-5555-4555-8555-555555555555";
const EMAIL_Q = "email";

const sections = [
  { id: PERSONAL, label: "Personal details", type: "section_header", sort_order: 0 },
  { id: "dob", label: "Date of birth", type: "short_answer", sort_order: 1 },
  { id: FAITH, label: "Faith & church", type: "section_header", sort_order: 2 },
  { id: CHURCH_Q, label: "Current church", type: "long_answer", sort_order: 3 },
  { id: PASSPORT, label: "Passport & travel", type: "section_header", sort_order: 4 },
  { id: PHOTO_Q, label: "Passport photo", type: "file", sort_order: 5 },
];

describe("change request tokens", () => {
  it("hashes a raw token to 64 lowercase hex and does not echo the raw value in the hash helper output shape", () => {
    const { raw, hash } = createChangeRequestToken();
    expect(raw).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(hashChangeRequestToken(raw));
    expect(hash).not.toBe(hashChangeRequestToken(raw + "x"));
    expect(hash).not.toContain(raw);
  });

  it("expires in 14 days", () => {
    const from = new Date("2026-11-30T09:20:00.000Z");
    expect(changeRequestExpiry(from).toISOString()).toBe(
      new Date(from.getTime() + CHANGE_REQUEST_TTL_MS).toISOString()
    );
    expect(CHANGE_REQUEST_TTL_MS).toBe(14 * 24 * 60 * 60 * 1000);
  });
});

describe("open / access errors", () => {
  const now = new Date("2026-11-30T12:00:00.000Z");
  const future = "2026-12-14T09:20:00.000Z";
  const past = "2026-11-29T09:20:00.000Z";

  it("treats an unconsumed, unsuperseded, unexpired row as open", () => {
    expect(
      isOpenChangeRequest({ consumed_at: null, superseded_at: null, expires_at: future }, now)
    ).toBe(true);
  });

  it("reports unknown, expired, and consumed tokens", () => {
    expect(changeRequestAccessError(null, now)).toBe("unknown_token");
    expect(
      changeRequestAccessError({ consumed_at: null, superseded_at: null, expires_at: past }, now)
    ).toBe("expired");
    expect(
      changeRequestAccessError(
        { consumed_at: now.toISOString(), superseded_at: null, expires_at: future },
        now
      )
    ).toBe("consumed");
    expect(
      changeRequestAccessError(
        { consumed_at: null, superseded_at: now.toISOString(), expires_at: future },
        now
      )
    ).toBe("consumed");
  });

  it("does not treat a token from one hash as valid for another (A cannot open B)", () => {
    const a = createChangeRequestToken();
    const b = createChangeRequestToken();
    expect(a.hash).not.toBe(b.hash);
    expect(hashChangeRequestToken(a.raw)).not.toBe(b.hash);
  });
});

describe("send-back confirm and notes", () => {
  it("needs confirm only from a decided application", () => {
    expect(sendBackNeedsConfirm("submitted")).toBe(false);
    expect(sendBackNeedsConfirm("references_received")).toBe(false);
    expect(sendBackNeedsConfirm("resubmitted")).toBe(false);
    expect(sendBackNeedsConfirm("accepted")).toBe(true);
    expect(sendBackNeedsConfirm("rejected")).toBe(true);
    expect(sendBackNeedsConfirm("cancelled")).toBe(true);
    expect(sendBackNeedsConfirm("waitlisted")).toBe(true);
  });

  it("requires a non-empty note up to the cap", () => {
    expect(normalizeNote("  Please update the photo.  ")).toBe("Please update the photo.");
    expect(normalizeNote("")).toBeNull();
    expect(normalizeNote("   ")).toBeNull();
    expect(normalizeNote(1)).toBeNull();
    expect(normalizeNote("x".repeat(4001))).toBeNull();
    expect(normalizeNote("x".repeat(4000))?.length).toBe(4000);
  });

  it("accepts a unique uuid list and rejects junk", () => {
    expect(normalizeSectionIds([FAITH, FAITH, PASSPORT])).toEqual([FAITH, PASSPORT]);
    expect(normalizeSectionIds([])).toEqual([]);
    expect(normalizeSectionIds(undefined)).toEqual([]);
    expect(normalizeSectionIds(["not-a-uuid"])).toBeNull();
    expect(normalizeSectionIds("x")).toBeNull();
  });
});

describe("answers and sections", () => {
  const existing = [
    { question_id: "email", question_label: "Email", answer: "thandi.mokoena@gmail.com" },
    { question_id: CHURCH_Q, question_label: "Current church", answer: "Hillsong Cape Town" },
    { question_id: PHOTO_Q, question_label: "Passport photo", answer: "apps/old.jpg" },
  ];

  it("locks the email answer even when the incoming payload tries to change it", () => {
    expect(isLockedAnswerQuestion("email", "Email")).toBe(true);
    const merged = mergeApplicationAnswers(existing, [
      { question_id: "email", question_label: "Email", answer: "other@example.com" },
      { question_id: CHURCH_Q, question_label: "Current church", answer: "Hillsong Cape Town, since 2023." },
    ]);
    expect(merged.find((row) => row.question_id === "email")?.answer).toBe(
      "thandi.mokoena@gmail.com"
    );
    expect(merged.find((row) => row.question_id === CHURCH_Q)?.answer).toContain("since 2023");
  });

  it("prefers a draft, then the submitted answers, still locking email", () => {
    const draft = [
      { question_id: EMAIL_Q, question_label: "Email", answer: "hacked@x.com" },
      { question_id: CHURCH_Q, question_label: "Current church", answer: "Draft church" },
    ];
    const forEdit = answersForEdit(existing, draft);
    expect(forEdit.find((row) => row.question_id === "email")?.answer).toBe(
      "thandi.mokoena@gmail.com"
    );
    expect(forEdit.find((row) => row.question_id === CHURCH_Q)?.answer).toBe("Draft church");
  });

  it("keeps only section_header ids that belong to this form", () => {
    expect(filterValidSectionIds([FAITH, "99999999-9999-4999-8999-999999999999"], sections)).toEqual([
      FAITH,
    ]);
  });

  it("flags questions under a ticked section and not others", () => {
    expect(sectionIdForQuestion(sections, CHURCH_Q)).toBe(FAITH);
    expect(sectionIdForQuestion(sections, PHOTO_Q)).toBe(PASSPORT);
    expect(questionIsFlagged(sections, CHURCH_Q, [FAITH, PASSPORT])).toBe(true);
    expect(questionIsFlagged(sections, "dob", [FAITH])).toBe(false);
    expect(questionIsFlagged(sections, CHURCH_Q, [])).toBe(false);
  });
});

describe("email guarantees", () => {
  it("always carries the Update my application CTA and the expiry line", () => {
    const url = updateUrl("https://www.ffsahub.com", "tok_abc");
    expect(url).toBe("https://www.ffsahub.com/apply/update/tok_abc");
    const guaranteed = changesRequestedEmailGuarantees({
      updateUrl: url,
      expiresAt: "2026-12-14T09:20:00.000Z",
    });
    expect(guaranteed.cta).toEqual({ label: "Update my application", url });
    expect(guaranteed.notice.html).toMatch(/expires on 14 Dec 2026/i);
    expect(guaranteed.notice.html).toMatch(/don't need a Hub account/i);
  });
});
