import { beforeEach, describe, expect, it } from "vitest";
import { buildSignupsCsv, closePage, createPage, listPages, reopenPage, updatePage } from "./admin";
import { FakeStore, makePage } from "./test-fakes";
import { parseFormDefinition } from "./validate";

const NOW = Date.parse("2026-12-10T08:00:00.000Z");
const LABEL = "11111111-1111-4111-8111-111111111111";
let store: FakeStore;
beforeEach(() => {
  store = new FakeStore();
});

describe("createPage / updatePage", () => {
  it("creates with the default form and a found-or-created topic label", async () => {
    const r = await createPage(store, { slug: "missions-trips", title: "Missions trips" }, "u1", NOW);
    expect(r.status).toBe(201);
    expect(store.createdLabels).toEqual([{ slug: "interest-missions-trips", name: "Missions trips", createdBy: "u1" }]);
    expect(store.writes[0].patch).toMatchObject({ isClosed: false, createdBy: "u1", labelId: "label-interest-missions-trips" });
  });

  it("uses an existing label and rejects an unknown one", async () => {
    expect((await createPage(store, { slug: "abc", title: "A", labelId: LABEL }, "u1", NOW)).status).toBe(201);
    const bad = await createPage(store, { slug: "abd", title: "A", labelId: "22222222-2222-4222-8222-222222222222" }, "u1", NOW);
    expect(bad.status).toBe(400);
  });

  it("validates slug, title, cover URL and dates", async () => {
    const r = await createPage(
      store,
      { slug: "Bad Slug", title: "", coverImageUrl: "http://x.test/a.png", opensAt: "2026-12-20", closesAt: "2026-12-19" },
      "u1",
      NOW
    );
    expect(r.status).toBe(400);
    expect(Object.keys((r.body as { fieldErrors: object }).fieldErrors).sort()).toEqual(["closesAt", "coverImageUrl", "slug", "title"]);
  });

  it("409 on a taken slug", async () => {
    store.pages.push(makePage({ slug: "taken" }));
    expect((await createPage(store, { slug: "taken", title: "T" }, "u1", NOW)).status).toBe(409);
  });

  it("edit changes only the sent keys and never is_closed", async () => {
    store.pages.push(makePage());
    const r = await updatePage(store, "page-1", { title: "New", isClosed: true }, "u1", NOW);
    expect(r.status).toBe(200);
    expect(store.writes.at(-1)!.patch).toEqual({ title: "New" });
  });
});

describe("close / reopen", () => {
  it("close sets is_closed; reopen clears it and a past closesAt", async () => {
    store.pages.push(makePage({ closesAt: "2026-12-01T00:00:00.000Z" }));
    await closePage(store, "page-1", "u1", NOW);
    expect(store.pages[0].isClosed).toBe(true);
    const r = await reopenPage(store, "page-1", {}, "u1", NOW);
    expect(r.status).toBe(200);
    expect(store.pages[0]).toMatchObject({ isClosed: false, closesAt: null });
    expect((r.body as { page: { state: string } }).page.state).toBe("open");
  });

  it("reopen refuses a closesAt in the past", async () => {
    store.pages.push(makePage({ isClosed: true }));
    expect((await reopenPage(store, "page-1", { closesAt: "2026-12-09T00:00:00Z" }, "u1", NOW)).status).toBe(400);
  });
});

describe("listPages", () => {
  it("includes sign-up and keep-updated counts and the derived state", async () => {
    store.pages.push(makePage(), makePage({ id: "page-2", slug: "two", isClosed: true }));
    await store.insertSignup({ pageId: "page-1", contactId: "c1", answers: {}, keepUpdated: true, consentText: "x", source: null });
    await store.insertSignup({ pageId: "page-1", contactId: "c2", answers: {}, keepUpdated: false, consentText: null, source: null });
    const r = await listPages(store, NOW);
    const pages = (r.body as { pages: { id: string; signupCount: number; keepUpdatedCount: number; state: string }[] }).pages;
    expect(pages.find((p) => p.id === "page-1")).toMatchObject({ signupCount: 2, keepUpdatedCount: 1, state: "open" });
    expect(pages.find((p) => p.id === "page-2")).toMatchObject({ signupCount: 0, state: "closed" });
  });
});

describe("buildSignupsCsv", () => {
  it("one column per question, option labels, and formula-safe cells", () => {
    const page = makePage();
    page.formDefinition.questions = [
      { id: "church", type: "text", label: "Which church?", required: false },
      { id: "areas", type: "multi_choice", label: "Areas", required: false, options: [{ value: "a", label: "Short trips" }, { value: "b", label: "Long" }] },
      { id: "kids", type: "yes_no", label: "Kids?", required: false },
    ];
    const csv = buildSignupsCsv(page, [
      {
        id: "s1", pageId: "page-1", contactId: "c1", firstName: "=HYPERLINK(\"x\")", lastName: "O\"Neil",
        email: "a@example.test", phone: "+27821234567", answers: { church: "@SUM(1)", areas: ["a", "b"], kids: true, old_q: "kept" },
        keepUpdated: true, consentText: "Keep me updated about this", source: "-qr", createdAt: "2026-12-10T08:00:00.000Z",
      },
    ]);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    const [header, row] = csv.slice(1).trim().split("\r\n");
    expect(header).toBe(
      '"Signed up at","First name","Last name","Email","Phone","Keep me updated","Consent wording","Source","Which church?","Areas","Kids?","old_q (removed question)"'
    );
    expect(row).toContain('"\'=HYPERLINK(""x"")"');
    expect(row).toContain('"O""Neil"');
    expect(row).toContain('"\'+27821234567"');
    expect(row).toContain('"\'@SUM(1)"');
    expect(row).toContain('"\'-qr"');
    expect(row).toContain('"Short trips; Long"');
    expect(row).toContain('"Yes"');
    expect(row).toContain('"kept"');
  });
});

describe("parseFormDefinition (mirrors 510)", () => {
  it("rejects a form without first name required or without email/phone required", () => {
    const errors: Record<string, string> = {};
    parseFormDefinition(
      { fields: { first_name: { show: true, required: false }, email: { show: true, required: false } } },
      errors
    );
    expect(errors).toHaveProperty(["formDefinition.fields.first_name"]);
    expect(errors).toHaveProperty(["formDefinition.fields.email"]);
  });

  it("rejects bad question ids, one-option choices and hidden-but-required fields", () => {
    const errors: Record<string, string> = {};
    parseFormDefinition(
      {
        fields: { phone: { show: false, required: true } },
        questions: [
          { id: "1bad", type: "text", label: "x", required: false },
          { id: "pick", type: "single_choice", label: "x", required: false, options: [{ value: "a", label: "A" }] },
        ],
      },
      errors
    );
    expect(Object.keys(errors).sort()).toEqual([
      "formDefinition.fields.phone",
      "formDefinition.questions.0.id",
      "formDefinition.questions.1.options",
    ]);
  });
});
