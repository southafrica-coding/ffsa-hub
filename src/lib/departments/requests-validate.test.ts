import { describe, expect, it } from "vitest";
import { hasTechNeeds, parseCreateRequest, parseListQuery, parsePatchRequest, parseTechNeeds } from "./requests-validate";

describe("tech needs", () => {
  it("treats empty values as no tech needs", () => {
    for (const v of [undefined, null, false, "", "  ", [], {}, { items: [], notes: "" }, { needed: false, items: ["sound"] }]) {
      expect(parseTechNeeds(v), JSON.stringify(v)).toEqual({ ok: true, value: null });
    }
  });

  it("normalises true, text, lists and objects", () => {
    expect(parseTechNeeds(true)).toEqual({ ok: true, value: { items: [], notes: null } });
    expect(parseTechNeeds({ needed: true })).toEqual({ ok: true, value: { items: [], notes: null } });
    expect(parseTechNeeds(" sound desk ")).toEqual({ ok: true, value: { items: [], notes: "sound desk" } });
    expect(parseTechNeeds(["sound", " sound ", "", "lights"])).toEqual({ ok: true, value: { items: ["sound", "lights"], notes: null } });
    expect(parseTechNeeds({ items: ["projection"], notes: " Sunday " })).toEqual({ ok: true, value: { items: ["projection"], notes: "Sunday" } });
  });

  it("rejects bad shapes", () => {
    expect(parseTechNeeds(3).ok).toBe(false);
    expect(parseTechNeeds([1]).ok).toBe(false);
    expect(parseTechNeeds({ items: "sound" }).ok).toBe(false);
    expect(parseTechNeeds({ notes: 4 }).ok).toBe(false);
  });

  it("reads stored json", () => {
    expect(hasTechNeeds({ items: ["sound"], notes: null })).toBe(true);
    expect(hasTechNeeds(null)).toBe(false);
  });
});

describe("create and patch bodies", () => {
  it("defaults kind to general and trims", () => {
    expect(parseCreateRequest({ title: " Hi ", sourceRef: " booking:1 " })).toEqual({
      ok: true,
      value: { kind: "general", title: "Hi", details: null, sourceRef: "booking:1", techNeeds: null },
    });
  });

  it("requires a title and valid kind", () => {
    expect(parseCreateRequest({}).ok).toBe(false);
    expect(parseCreateRequest({ title: "x", kind: "Not Valid" }).ok).toBe(false);
    expect(parseCreateRequest([]).ok).toBe(false);
    expect(parseCreateRequest({ title: "x".repeat(201) }).ok).toBe(false);
  });

  it("parses patch fields and rejects empty or invalid patches", () => {
    expect(parsePatchRequest({ status: "done" })).toEqual({ ok: true, value: { status: "done" } });
    expect(parsePatchRequest({ assigneeId: null })).toEqual({ ok: true, value: { assigneeId: null } });
    expect(parsePatchRequest({ techNeeds: null })).toEqual({ ok: true, value: { techNeeds: null } });
    expect(parsePatchRequest({}).ok).toBe(false);
    expect(parsePatchRequest({ status: "closed" }).ok).toBe(false);
    expect(parsePatchRequest({ assigneeId: "abc" }).ok).toBe(false);
  });
});

describe("list query", () => {
  it("defaults and parses", () => {
    expect(parseListQuery(new URLSearchParams(""))).toEqual({ ok: true, value: { limit: 50, offset: 0 } });
    expect(parseListQuery(new URLSearchParams("status=done&kind=general&scope=mine&limit=10&offset=5"))).toEqual({
      ok: true,
      value: { status: "done", kind: "general", scope: "mine", limit: 10, offset: 5 },
    });
  });
});
