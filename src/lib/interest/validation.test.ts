import { describe, expect, it } from "vitest";
import { defaultFormDefinition, type InterestFormDefinition, type InterestPageInput } from "./types";
import {
  cleanDefinition,
  csvCell,
  emptyPublicValues,
  formatAnswer,
  interestPageStatus,
  interestPageUrl,
  isoToSastLocal,
  moveQuestion,
  newQuestion,
  nextQuestionId,
  normalizeSource,
  sastLocalToIso,
  signupsToCsv,
  slugify,
  toSignupInput,
  validateDefinition,
  validatePageDraft,
  validatePublicSignup,
  QUESTION_ID_RE,
  OPTION_VALUE_RE,
} from "./validation";

function defWith(over: Partial<InterestFormDefinition> = {}): InterestFormDefinition {
  return { ...defaultFormDefinition(), ...over };
}

const CITY: InterestFormDefinition["questions"][number] = {
  id: "q1",
  type: "single_choice",
  label: "Which city will you come from?",
  required: true,
  options: [
    { value: "durban", label: "Durban" },
    { value: "pmb", label: "Pietermaritzburg" },
  ],
};

describe("public form validation", () => {
  it("needs first name and a valid email by default; last name and phone are optional", () => {
    const v = emptyPublicValues();
    expect(validatePublicSignup(defWith(), v)).toEqual({
      first_name: "Please add your first name.",
      email: "Please add your email address.",
    });
    v.fields = { first_name: "Thandi", last_name: "", email: "thandi.example@", phone: "" };
    expect(validatePublicSignup(defWith(), v).email).toMatch(/check your email/);
    v.fields.email = "thandi.example@example.com";
    expect(validatePublicSignup(defWith(), v)).toEqual({});
  });

  it("checks a shown phone and ignores hidden fields", () => {
    const def = defWith();
    def.fields.phone = { show: true, required: false };
    const v = { ...emptyPublicValues(), fields: { first_name: "Sipho", last_name: "", email: "sipho@example.com", phone: "12" } };
    expect(validatePublicSignup(def, v).phone).toMatch(/phone/);
    def.fields.phone = { show: false, required: false };
    expect(validatePublicSignup(def, v)).toEqual({});
  });

  it("validates required and typed questions", () => {
    const def = defWith({
      questions: [CITY, { id: "q2", type: "number", label: "How many?", required: false }, { id: "q3", type: "yes_no", label: "Coming?", required: true }],
    });
    const v = { ...emptyPublicValues(), fields: { first_name: "A", last_name: "", email: "a@example.com", phone: "" } };
    expect(validatePublicSignup(def, v)).toEqual({ "q:q1": "Please choose an answer.", "q:q3": "Please choose an answer." });
    v.answers = { q1: "cape-town", q2: "lots", q3: "yes" };
    const e = validatePublicSignup(def, v);
    expect(e["q:q1"]).toMatch(/options/);
    expect(e["q:q2"]).toMatch(/number/);
    expect(e["q:q3"]).toBeUndefined();
  });

  it("builds the body with typed answers, unticked consent by default and a cleaned src", () => {
    const def = defWith({
      questions: [CITY, { id: "q2", type: "number", label: "How many?", required: false }, { id: "q3", type: "yes_no", label: "Coming?", required: false }, { id: "q4", type: "multi_choice", label: "Which nights?", required: false, options: [{ value: "fri", label: "Fri" }, { value: "sat", label: "Sat" }] }],
    });
    const body = toSignupInput(def, { fields: { first_name: " Thandi ", last_name: "", email: "Thandi@Example.com ", phone: "082 000 0000" }, answers: { q1: "durban", q2: "3", q3: "no", q4: ["sat"], gone: "x" }, keepUpdated: false }, " sunday\u0007-slides ");
    expect(body).toEqual({
      first_name: "Thandi",
      last_name: null,
      email: "thandi@example.com",
      phone: null, // phone hidden in the default form
      answers: { q1: "durban", q2: 3, q3: false, q4: ["sat"] },
      keep_updated: false,
      src: "sunday-slides",
      website: "",
    });
  });
});

describe("staff definition rules (contract §2)", () => {
  it("accepts the minimal form", () => {
    expect(validateDefinition(defaultFormDefinition())).toEqual({});
  });
  it("needs first name required and email or phone required", () => {
    const d = defaultFormDefinition();
    d.fields.email = { show: true, required: false };
    expect(validateDefinition(d).fields).toMatch(/email or phone/);
    d.fields.phone = { show: true, required: true };
    expect(validateDefinition(d).fields).toBeUndefined();
    d.fields.first_name = { show: true, required: false };
    expect(validateDefinition(d).fields).toMatch(/First name/);
  });
  it("flags empty questions, too few options and empty wording", () => {
    const d = defaultFormDefinition();
    d.questions = [{ id: "q1", type: "text", label: " ", required: false }, { id: "q2", type: "single_choice", label: "Pick", required: false, options: [{ value: "opt1", label: "One" }] }];
    d.wording.submit_label = "";
    const e = validateDefinition(d);
    expect(e.questions).toEqual({ q1: "Write the question, or remove it.", q2: "Add at least 2 options." });
    expect(e.wording?.submit_label).toMatch(/button text/);
  });
  it("caps questions at 30", () => {
    const d = defaultFormDefinition();
    d.questions = Array.from({ length: 31 }, (_, i) => ({ id: `q${i + 1}`, type: "text" as const, label: `Q${i}`, required: false }));
    expect(validateDefinition(d).questionsAll).toMatch(/30/);
  });
  it("cleans to contract keys only, filling option values", () => {
    const d = defaultFormDefinition();
    d.fields.phone = { show: false, required: true, label: "  " };
    d.questions = [
      { id: "q1", type: "text", label: " City ", required: false, help: " ", options: [{ value: "x", label: "x" }] },
      { id: "q2", type: "single_choice", label: "Night", required: true, options: [{ value: "", label: "Fri" }, { value: "BAD VALUE", label: "Sat" }, { value: "opt9", label: " " }] },
    ];
    d.wording.consent_help = " ";
    const c = cleanDefinition(d);
    expect(c.fields.phone).toEqual({ show: false, required: false });
    expect(c.questions[0]).toEqual({ id: "q1", type: "text", label: "City", required: false });
    expect(c.questions[1].options).toEqual([{ value: "opt1", label: "Fri" }, { value: "opt2", label: "Sat" }]);
    expect(c.questions[1].options!.every((o) => OPTION_VALUE_RE.test(o.value))).toBe(true);
    expect("consent_help" in c.wording).toBe(false);
  });
  it("new question ids are stable, unique and valid", () => {
    expect(nextQuestionId(["q1", "q3"])).toBe("q2");
    const q = newQuestion(["q1"], "multi_choice");
    expect(q.id).toBe("q2");
    expect(QUESTION_ID_RE.test(q.id)).toBe(true);
    expect(q.options).toHaveLength(2);
  });
  it("moves questions up and down, ignoring out-of-range moves", () => {
    expect(moveQuestion(["a", "b", "c"], 2, -1)).toEqual(["a", "c", "b"]);
    const same = ["a", "b"];
    expect(moveQuestion(same, 0, -1)).toBe(same);
  });
  it("checks the page draft: label, slug, title, future close date on create", () => {
    const now = new Date("2026-12-10T08:00:00Z");
    const d: InterestPageInput = { slug: "No Good", label_id: "", title: "", blurb: null, cover_image_url: "http://x", form_definition: defaultFormDefinition(), opens_at: null, closes_at: "2026-12-01T00:00:00Z" };
    const e = validatePageDraft(d, now, { isNew: true });
    expect(Object.keys(e).sort()).toEqual(["closes_at", "cover_image_url", "label_id", "slug", "title"]);
    expect(validatePageDraft({ ...d, slug: "send-night-2026", label_id: "l1", title: "Send Night", cover_image_url: null, closes_at: null }, now, { isNew: true })).toEqual({});
  });
});

describe("helpers", () => {
  it("slugifies titles", () => {
    expect(slugify("Send Night Durban 2026: Interest!")).toBe("send-night-durban-2026-interest");
    expect(slugify("Café & Prayer")).toBe("cafe-and-prayer");
  });
  it("builds share links with a src tag", () => {
    expect(interestPageUrl("https://ffsa-hub.vercel.app/", "send-night", "whatsapp")).toBe("https://ffsa-hub.vercel.app/interest/send-night?src=whatsapp");
    expect(interestPageUrl("https://x.test", "a-b", "")).toBe("https://x.test/interest/a-b");
    expect(normalizeSource("  ")).toBeNull();
    expect(normalizeSource("x".repeat(80))).toHaveLength(64);
  });
  it("works out open, closed and scheduled like the database (§3)", () => {
    const now = new Date("2026-12-10T08:00:00Z");
    expect(interestPageStatus({ is_closed: false, opens_at: null, closes_at: null }, now)).toBe("open");
    expect(interestPageStatus({ is_closed: true, opens_at: null, closes_at: null }, now)).toBe("closed");
    expect(interestPageStatus({ is_closed: false, opens_at: null, closes_at: "2026-12-10T08:00:00Z" }, now)).toBe("closed");
    expect(interestPageStatus({ is_closed: false, opens_at: "2026-12-11T00:00:00Z", closes_at: null }, now)).toBe("scheduled");
  });
  it("round-trips SAST datetime-local values", () => {
    expect(sastLocalToIso("2027-02-28T23:59")).toBe("2027-02-28T21:59:00.000Z");
    expect(isoToSastLocal("2027-02-28T21:59:00.000Z")).toBe("2027-02-28T23:59");
  });
  it("formats answers for display", () => {
    expect(formatAnswer(CITY, "pmb")).toBe("Pietermaritzburg");
    expect(formatAnswer({ id: "x", type: "yes_no", label: "", required: false }, true)).toBe("Yes");
    expect(formatAnswer({ id: "x", type: "multi_choice", label: "", required: false, options: [{ value: "a", label: "A" }] }, ["a", "zz"])).toBe("A; zz");
  });
  it("CSV defuses formulas and quotes commas", () => {
    expect(csvCell("=HYPERLINK(1)")).toBe(`"'=HYPERLINK(1)"`);
    expect(csvCell("a,b")).toBe(`"a,b"`);
    expect(csvCell("plain")).toBe("plain");
    const csv = signupsToCsv(defWith({ questions: [CITY] }), [
      { id: "s1", page_id: "p", answers: { q1: "durban" }, keep_updated: true, source: "whatsapp", created_at: "2026-12-03T08:00:00Z", updated_at: "", contact: { id: "c", first_name: "Thandi", last_name: "Example", email: "thandi@example.com", phone: null } },
    ]);
    const [head, row] = csv.trim().split("\r\n");
    expect(head).toBe("First name,Last name,Email,Phone,Which city will you come from?,Keep me updated,Source,Signed up (SAST)");
    expect(row).toBe("Thandi,Example,thandi@example.com,,Durban,Yes,whatsapp,\"3 Dec 2026, 10:00 SAST\"");
  });
});
