import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => {
  const missing = { data: null, error: { code: "PGRST205" } };
  return {
    createAdminClient: () => ({
      from: (table: string) =>
        table === "missio_pco_config"
          ? { select: () => ({ limit: () => ({ maybeSingle: async () => missing }) }) }
          : { select: () => ({ order: async () => missing }) },
    }),
  };
});

const access = vi.hoisted(() => ({
  result: null as unknown,
  calls: [] as Array<{ slug: string; roles?: readonly string[] }>,
}));
vi.mock("@/lib/missio/access", () => ({
  MISSIO_SLUG: "missio",
  requireOrgRole: vi.fn(async (slug: string, roles?: readonly string[]) => {
    access.calls.push({ slug, roles });
    return access.result;
  }),
}));

import { MISSIO_SUNDAYS_ACCESS_ROLES } from "@/components/missio/access";
import { PcoRateLimiter, resetPcoSundayCache } from "./pco-services";
import { PCO_FIXTURE_PLANS } from "./pco-services.fixtures";
import {
  PCO_FIXTURE_PLAN_ITEMS,
  PCO_FIXTURE_PLAN_NOTES,
} from "./pco-plan-items.fixtures";
import {
  buildRunSheet,
  itemFromResource,
  lengthSecondsOf,
  loadMissioSundayRunSheet,
  noteFromResource,
  normalizeItemKind,
  normalizeServicePosition,
  resetPcoRunSheetCache,
  SCRUB_FREE_TEXT_MAX_CHARS,
  scrubFreeText,
  scrubPersonNamesInText,
  shortPersonName,
  stripContactUrls,
  stripHtml,
  stripPhonesAndEmails,
  tidyAfterStrip,
} from "./pco-plan-items";
import type { Resource } from "./pco-services";

const ENV = { PCO_APP_ID: "app-id-test", PCO_SECRET: "secret-test" };
const FETCHED = "2026-12-02T12:37:00Z";
const PASTOR = { user: { id: "u-pastor" }, orgId: "o1", roles: ["pastor"], supabase: {} };

function fakeClock(start = Date.parse("2026-12-02T12:37:00Z")) {
  let t = start;
  return {
    now: () => t,
    sleep: vi.fn(async (ms: number) => {
      t += ms;
    }),
    advance: (ms: number) => {
      t += ms;
    },
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function pcoFetch(
  overrides: Partial<Record<"plans" | "items" | "notes", () => Response>> = {}
) {
  const calls: Array<{ url: string; method: string }> = [];
  const impl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = String(init?.method ?? "GET").toUpperCase();
    calls.push({ url, method });
    const path = new URL(url).pathname;
    if (path.endsWith("/plans")) return overrides.plans?.() ?? json(PCO_FIXTURE_PLANS);
    if (path.endsWith("/items")) return overrides.items?.() ?? json(PCO_FIXTURE_PLAN_ITEMS);
    if (path.endsWith("/notes")) return overrides.notes?.() ?? json(PCO_FIXTURE_PLAN_NOTES);
    return json({}, 404);
  });
  return { impl: impl as unknown as typeof fetch, calls };
}

function opts(extra: Record<string, unknown> = {}) {
  return {
    env: { ...ENV, PCO_SUNDAYS_ENABLED: "true" },
    enabled: true,
    fetchImpl: pcoFetch().impl,
    clock: fakeClock(),
    limiter: new PcoRateLimiter(fakeClock()),
    ...extra,
  };
}

beforeEach(() => {
  access.result = PASTOR;
  access.calls = [];
  resetPcoRunSheetCache();
  resetPcoSundayCache();
});
afterEach(() => vi.unstubAllGlobals());

const RAW = {
  plan: PCO_FIXTURE_PLANS.data[0],
  planIncluded: PCO_FIXTURE_PLANS.included,
  items: PCO_FIXTURE_PLAN_ITEMS,
  notes: PCO_FIXTURE_PLAN_NOTES,
};

describe("normalizeItemKind", () => {
  it("maps PCO item_type to header, song or item (media becomes item)", () => {
    expect(normalizeItemKind("song")).toBe("song");
    expect(normalizeItemKind("header")).toBe("header");
    expect(normalizeItemKind("item")).toBe("item");
    expect(normalizeItemKind("media")).toBe("item");
    expect(normalizeItemKind("MEDIA")).toBe("item");
    expect(normalizeItemKind(null)).toBe("item");
  });
});

describe("length and position", () => {
  it("keeps a positive length in seconds and treats 0 or junk as null", () => {
    expect(lengthSecondsOf(300)).toBe(300);
    expect(lengthSecondsOf("90")).toBe(90);
    expect(lengthSecondsOf(0)).toBeNull();
    expect(lengthSecondsOf(-4)).toBeNull();
    expect(lengthSecondsOf("nope")).toBeNull();
  });
  it("maps service_position, defaulting to during", () => {
    expect(normalizeServicePosition("pre")).toBe("pre");
    expect(normalizeServicePosition("post")).toBe("post");
    expect(normalizeServicePosition("during")).toBe("during");
    expect(normalizeServicePosition("other")).toBe("during");
  });
});

describe("PII and HTML scrub", () => {
  it("shortens a person name to first name plus last initial", () => {
    expect(shortPersonName("Gabriel Strydom")).toBe("Gabriel S.");
    expect(shortPersonName("Jack Kilman")).toBe("Jack K.");
    expect(shortPersonName("Marlon Van Zyl")).toBe("Marlon Z.");
    expect(shortPersonName("Davis")).toBe("Davis");
  });

  it("strips emails and phone numbers from free text", () => {
    expect(stripPhonesAndEmails("Call +27 82 123 4567 or jack.kilman@example.test if late.")).toBe(
      "Call or if late."
    );
    expect(stripPhonesAndEmails("Phone 082 555 0100.")).toBe("Phone .");
    expect(stripPhonesAndEmails("Be there at 09:30 in Hall 2.")).toBe("Be there at 09:30 in Hall 2.");
  });

  it("strips HTML to plain text", () => {
    expect(stripHtml("<p>Play the <strong>mp4</strong>.</p>")).toBe("Play the mp4.");
    expect(stripHtml("Jack Kilman<br>jack@example.test")).toBe("Jack Kilman\njack@example.test");
  });

  it("scrubs notes: plain text, no HTML, no PII, names shortened; places and teams stay", () => {
    expect(scrubFreeText("Jack Kilman<br>jack.kilman@example.test")).toBe("Jack K.");
    expect(scrubFreeText("Transportation with Wikus Roestorf. Phone 082 555 0100.")).toBe(
      "Transportation with Wikus R."
    );
    expect(scrubFreeText("Jack Kilman leads. Call +27 82 123 4567 or jack.kilman@example.test if late.")).toBe(
      "Jack K. leads. Call if late."
    );
    expect(scrubFreeText("Big Hall · Chapel")).toBe("Big Hall · Chapel");
    expect(scrubFreeText("Kids Church")).toBe("Kids Church");
    expect(scrubFreeText("  ")).toBeNull();
  });
});


describe("contact URL strip and leftover tidy", () => {
  it("strips WhatsApp, tel, sms, mailto, maps and profile URLs, leaving other https links", () => {
    expect(stripContactUrls("Chat wa.me/27821234567 or https://api.whatsapp.com/send?phone=27821234567")).toBe(
      "Chat or"
    );
    expect(stripContactUrls("Call tel:+27821234567 or sms:+27820001111.")).toBe("Call or");
    expect(stripContactUrls("Email mailto:jack@example.test please")).toBe("Email please");
    expect(
      stripContactUrls(
        "Meet at https://maps.google.com/maps?q=Feather+Hill or https://maps.app.goo.gl/abc and https://maps.apple.com/?q=Hall or https://goo.gl/maps/xyz"
      )
    ).toBe("Meet at or and or");
    expect(stripContactUrls("Also https://www.google.com/maps?q=x and https://google.co.za/maps?q=y")).toBe(
      "Also and"
    );
    expect(
      stripContactUrls(
        "See facebook.com/missio instagram.com/missio linkedin.com/in/jack x.com/jack twitter.com/jack"
      )
    ).toBe("See");
    expect(
      stripContactUrls(
        "PCO https://people.planningcenteronline.com/people/123 or https://planningcenteronline.com/people/123 and https://services.planningcenteronline.com/plans/93665456"
      )
    ).toBe("PCO or and https://services.planningcenteronline.com/plans/93665456");
    expect(stripContactUrls("Lyrics at https://youtu.be/abc123 stay")).toBe("Lyrics at https://youtu.be/abc123 stay");
  });

  it("removes a whole markdown link to a contact URL, leaving no \"[text](\" behind, and keeps other markdown links", () => {
    expect(stripContactUrls("Message [Jack](https://wa.me/27821234567) if late")).toBe("Message if late");
    expect(stripContactUrls("See [profile](https://facebook.com/jack) and [here](http://instagram.com/missio).")).toBe("See and .");
    expect(stripContactUrls("Map: ![pin](https://maps.apple.com/?q=Hall \"Hall\") ok")).toBe("Map: ok");
    expect(stripContactUrls("Call [me](tel:+27821234567)")).toBe("Call");
    expect(stripContactUrls("Watch [the lyric video](https://youtu.be/abc123) first")).toBe("Watch [the lyric video](https://youtu.be/abc123) first");
    for (const text of ["[Jack](https://wa.me/27821234567)", "ask [Jack](https://wa.me/27821234567).", "[profile](https://facebook.com/jack) [here](http://instagram.com/missio)"]) {
      expect(scrubFreeText(text) ?? "").not.toMatch(/\[|\]\(|\]/);
    }
  });

  it("removes protocol-relative contact URLs whole, with no bare \"//\" left", () => {
    expect(stripContactUrls("Chat //wa.me/27821234567 now")).toBe("Chat now");
    expect(stripContactUrls("See //www.facebook.com/jack.")).toBe("See");
    expect(scrubFreeText("Chat //wa.me/27821234567 now")).toBe("Chat now");
    expect(scrubFreeText("Chat //wa.me/27821234567")).toBe("Chat");
    // Other protocol-relative links, and slashes inside ordinary text, stay.
    expect(stripContactUrls("Slides //example.com/deck ok")).toBe("Slides //example.com/deck ok");
    expect(stripContactUrls("Hall A/B and 10//12 stay")).toBe("Hall A/B and 10//12 stay");
  });

  it("tidy drops a stray \"//\" and a dangling \"[text](\"", () => {
    expect(tidyAfterStrip("Chat // now")).toBe("Chat now");
    expect(tidyAfterStrip("Chat //")).toBe("Chat");
    expect(tidyAfterStrip("Message [Jack]( if late")).toBe("Message if late");
    expect(tidyAfterStrip("Link: http://x.test/a//b ok")).toBe("Link: http://x.test/a//b ok");
  });

  it("scrubs 50k unmatched '[' in well under 200ms (bounded markdown patterns and a 10k cap)", () => {
    const input = "[".repeat(50_000);
    const started = performance.now();
    const out = scrubFreeText(input);
    const elapsed = performance.now() - started;
    expect(out).toBe("[".repeat(SCRUB_FREE_TEXT_MAX_CHARS));
    expect(elapsed).toBeLessThan(200);
  });

  it("removes a contact markdown link whose label or title is longer than 200 characters, with no dangling '[label](' or leftover title", () => {
    const label = "A".repeat(201);
    const title = "T".repeat(201);
    expect(stripContactUrls(`Please message [${label}](https://wa.me/27821234567) if late`)).toBe("Please message if late");
    expect(stripContactUrls(`Message [Jack](https://wa.me/27821234567 "${title}") if late`)).toBe("Message if late");
    expect(stripContactUrls(`Please message [${label}](https://wa.me/27821234567 "${title}") if late`)).toBe("Please message if late");
    expect(stripContactUrls(`Watch [${label}](https://youtu.be/abc123) first`)).toBe(`Watch [${label}](https://youtu.be/abc123) first`);
    for (const text of [
      `Please message [${label}](https://wa.me/27821234567) if late`,
      `Message [Jack](https://wa.me/27821234567 "${title}") if late`,
      `Message [${"B".repeat(200)}](https://wa.me/27821234567 "${"C".repeat(200)}") if late`,
    ]) {
      const out = scrubFreeText(text) ?? "";
      expect(out).toBe(text.startsWith("Please") ? "Please message if late" : "Message if late");
      expect(out).not.toMatch(/\[|\]\(|https:\/\/wa/);
    }
  });

  it("does not leave a half contact token when one straddles the 10k cap", { timeout: 15_000 }, () => {
    const prefix = "x".repeat(9_990);
    const url = scrubFreeText(`${prefix} https://wa.me/27821234567 later`);
    expect(url).toBe(`${prefix} later`);
    expect(url).not.toMatch(/https:\/\/wa|wa\.m/);
    expect(url!.length).toBeLessThanOrEqual(SCRUB_FREE_TEXT_MAX_CHARS);
    const email = scrubFreeText(`${prefix} pastor@missio.org.za later`);
    expect(email).toBe(`${prefix} later`);
    expect(email).not.toMatch(/pastor@|missio\.or/);
  });

  it("drops a partial URL, email or phone at the 12k cut even when earlier contact URLs shrink the text under 10k", { timeout: 15_000 }, () => {
    const READ = 12_000;
    const contacts = "https://wa.me/27821234567 ".repeat(120); // 3,120 chars, all stripped
    const place = (token: string, cutInto: number) => {
      const start = READ - cutInto;
      const mid = `${"x".repeat(start - contacts.length - 1)} `;
      expect(contacts.length + mid.length).toBe(start);
      return `${contacts}${mid}${token} trailing-after-the-window`;
    };
    for (const [token, leak] of [
      ["https://wa.me/27821234567", /https:\/\/wa|wa\.m/],
      ["pastor@missio.org.za", /pastor@|missio\.or/],
      ["082 123 4567", /082 123|4567/],
      ["[Jack](https://wa.me/27821234567)", /\[Jack\]|https:\/\/wa|wa\.m/],
    ] as const) {
      for (const cutInto of [4, 8, 11, 15]) {
        const out = scrubFreeText(place(token, cutInto)) ?? "";
        expect(out, `${token} cut ${cutInto}`).not.toMatch(leak);
        expect(out.length).toBeLessThanOrEqual(SCRUB_FREE_TEXT_MAX_CHARS);
      }
    }
  });

  it("keeps a complete last word that ends exactly at the 12k read boundary", { timeout: 15_000 }, () => {
    const READ = 12_000;
    const contacts = "https://wa.me/27821234567 ".repeat(120); // 3,120 chars, all stripped
    const word = "PreserveMe";
    const intro = "KeepThisSentence. ";
    const mid = "x".repeat(READ - contacts.length - intro.length - word.length);
    expect(contacts.length + intro.length + mid.length + word.length).toBe(READ);
    const raw = `${contacts}${intro}${mid}${word} later-after-the-window`;
    expect(raw[READ]).toBe(" ");
    const out = scrubFreeText(raw) ?? "";
    expect(out).toContain("KeepThisSentence.");
    expect(out).toContain("PreserveMe");
    expect(out).not.toContain("later-after-the-window");
    expect(out.length).toBeLessThanOrEqual(SCRUB_FREE_TEXT_MAX_CHARS);
  });

  it("scrubs a complete contact token that ends exactly at the 12k boundary", { timeout: 15_000 }, () => {
    const READ = 12_000;
    const contacts = "https://wa.me/27821234567 ".repeat(120);
    const token = "https://wa.me/27821234567";
    const mid = `${"x".repeat(READ - contacts.length - token.length - 1)} `;
    expect(contacts.length + mid.length + token.length).toBe(READ);
    const raw = `${contacts}${mid}${token} later-after-the-window`;
    expect(raw[READ]).toBe(" ");
    const out = scrubFreeText(raw) ?? "";
    expect(out).not.toMatch(/https:\/\/wa|wa\.m/);
    expect(out).toContain("x");
    expect(out).not.toContain("later-after-the-window");
    expect(out.length).toBeLessThanOrEqual(SCRUB_FREE_TEXT_MAX_CHARS);
  });

  it("scrubs 12k of repeated 'x](' linearly (isolated is well under 20ms; 50ms cap under suite load)", () => {
    const dangling = "x]( ".repeat(3_000);
    const startedDangle = performance.now();
    const dangleOut = scrubFreeText(dangling);
    const dangleMs = performance.now() - startedDangle;
    expect(dangleOut).toBeDefined();
    expect((dangleOut ?? "").length).toBeLessThanOrEqual(SCRUB_FREE_TEXT_MAX_CHARS);
    expect(dangleMs).toBeLessThan(50);
  });

  it("the name pass on 12k of one capital letter stays under 20ms", () => {
    const input = "A".repeat(12_000);
    const started = performance.now();
    const named = scrubPersonNamesInText(input);
    const nameMs = performance.now() - started;
    expect(named).toBe(input);
    expect(nameMs).toBeLessThan(20);

    const out = scrubFreeText(input);
    expect(out).toBe("A".repeat(SCRUB_FREE_TEXT_MAX_CHARS));
  });

  it("tidies leftover labels, empty parentheses, dangling separators and doubled spaces", () => {
    expect(tidyAfterStrip("Phone .")).toBe("");
    expect(tidyAfterStrip("Email or .")).toBe("");
    expect(tidyAfterStrip("Call or if late.")).toBe("Call if late.");
    expect(tidyAfterStrip("Meet  ( )  at the hall —")).toBe("Meet at the hall");
    expect(tidyAfterStrip("band or choir")).toBe("band or choir");
    expect(tidyAfterStrip("Notes:  next   door")).toBe("Notes: next door");
  });

  it("scrubs contact URLs and tidies leftovers in free text", () => {
    expect(scrubFreeText("chat with Jack Kilman (https://wa.me/27821234567)")).toBe("chat with Jack K.");
    expect(scrubFreeText("Meet at https://maps.app.goo.gl/abc or https://maps.apple.com/?q=Hall")).toBe("Meet at");
    expect(scrubFreeText("See https://facebook.com/jack and https://youtu.be/keep")).toBe(
      "See and https://youtu.be/keep"
    );
    expect(scrubFreeText("Email pastor@example.test or +27111222333.")).toBeNull();
  });
});

describe("noteFromResource", () => {
  it("scrubs the PCO note category the same way as the note text", () => {
    const note = noteFromResource({
      id: "n1",
      type: "ItemNote",
      attributes: {
        category_name: 'Stage note — <a href="https://wa.me/27821234567">wa.me</a> or jack@example.test',
        content: "Meet at the hall. Phone 082 555 0100.",
      },
    } as Resource);
    expect(note).toEqual({ category: "Stage note", content: "Meet at the hall." });
    expect(JSON.stringify(note)).not.toMatch(/wa\.me|082 555|example\.test/);
  });

  it("falls back to Note when the category scrubs away, and drops a note with no content", () => {
    expect(
      noteFromResource({
        id: "n2",
        type: "ItemNote",
        attributes: { category_name: "082 555 0100", content: "Set the chairs." },
      } as Resource)
    ).toEqual({ category: "Note", content: "Set the chairs." });
    expect(
      noteFromResource({
        id: "n3",
        type: "ItemNote",
        attributes: { category_name: "Rooms", content: "jack@example.test" },
      } as Resource)
    ).toBeNull();
  });
});

describe("itemFromResource / buildRunSheet", () => {
  it("orders items by sequence, maps kinds, and attaches song key, arrangement and author", () => {
    const sheet = buildRunSheet(RAW, FETCHED)!;
    expect(sheet.items.map((item) => item.id)).toEqual([
      "item-header-pre",
      "item-soundcheck",
      "item-header-during",
      "item-welcome-song",
      "item-media",
      "item-after",
    ]);
    expect(sheet.items.map((item) => item.kind)).toEqual(["header", "item", "header", "song", "item", "item"]);
    const song = sheet.items.find((item) => item.kind === "song")!;
    expect(song.song).toEqual({ key: "G", arrangementName: "Standard", author: "Davis C." });
    expect(sheet.items.find((item) => item.id === "item-media")!.song).toBeNull();
    expect(sheet.items.find((item) => item.id === "item-media")!.description).toBe("Play the mp4.");
    expect(sheet.items.find((item) => item.id === "item-soundcheck")!.lengthSeconds).toBe(1800);
    expect(sheet.items.find((item) => item.id === "item-after")!.lengthSeconds).toBeNull();
  });

  it("builds plan times, startsAt from the first service, serviceDate in SAST, and scrubbed notes", () => {
    const sheet = buildRunSheet(RAW, FETCHED)!;
    expect(sheet.plan.pcoPlanId).toBe("93665456");
    expect(sheet.plan.serviceDate).toBe("2026-12-06");
    expect(sheet.plan.startsAt).toBe("2026-12-06T07:30:00Z");
    expect(sheet.plan.updatedAt).toBeNull();
    expect(sheet.fetchedAt).toBe(FETCHED);
    expect(sheet.plan.times).toEqual([
      { kind: "other", name: "Setup", startsAt: "2026-12-05T12:00:00Z", endsAt: "2026-12-05T13:30:00Z" },
      { kind: "rehearsal", name: null, startsAt: "2026-12-05T13:30:00Z", endsAt: "2026-12-05T15:00:00Z" },
      { kind: "service", name: null, startsAt: "2026-12-06T07:30:00Z", endsAt: "2026-12-06T09:30:00Z" },
    ]);
    expect(sheet.plan.notes).toEqual([
      { category: "Rooms", content: "Big Hall · Chapel" },
      { category: "Rows", content: "20" },
    ]);
    const sound = sheet.items.find((item) => item.id === "item-soundcheck")!;
    expect(sound.description).toBe("Jack K. leads. Call if late.");
    const after = sheet.items.find((item) => item.id === "item-after")!;
    expect(after.notes).toEqual([{ category: "Notes", content: "Transportation with Wikus R." }]);
    expect(sound.notes).toEqual([{ category: "Point person", content: "Jack K." }]);
    expect(JSON.stringify(sheet)).not.toMatch(/@example\.|pcoPerson|person_id|\+27|082 /);
    expect(JSON.stringify(sheet)).not.toMatch(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  });


  it("scrubs plan.title, seriesTitle and times[].name the same way as notes", () => {
    const plan = {
      ...RAW.plan,
      attributes: {
        ...RAW.plan.attributes,
        title: "Jack Kilman leads BIG CHURCH DECEMBER",
        series_title: "Advent with Wikus Roestorf — wa.me/27821234567",
        updated_at: "2026-12-01T08:00:00Z",
      },
    };
    const planIncluded = RAW.planIncluded.map((row) =>
      row.id === "pt-1"
        ? { ...row, attributes: { ...row.attributes, name: "Setup with Jack Kilman (tel:+27821234567)" } }
        : row
    );
    const sheet = buildRunSheet({ ...RAW, plan, planIncluded }, FETCHED)!;
    expect(sheet.plan.title).toBe("Jack K. leads BIG CHURCH DECEMBER");
    expect(sheet.plan.seriesTitle).toBe("Advent with Wikus R.");
    expect(sheet.plan.times[0].name).toBe("Setup with Jack K.");
    expect(sheet.plan.updatedAt).toBe("2026-12-01T08:00:00Z");
    expect(sheet.fetchedAt).toBe(FETCHED);
  });

  it("keeps plan.updatedAt null when PCO omits it, and never falls back to the read time", () => {
    const sheet = buildRunSheet(RAW, FETCHED)!;
    expect(sheet.plan.updatedAt).toBeNull();
    expect(sheet.fetchedAt).toBe(FETCHED);
    expect(sheet.plan.updatedAt).not.toBe(sheet.fetchedAt);
  });

  it("carries no people on items even when an assignment is in the payload", () => {
    const row = {
      ...PCO_FIXTURE_PLAN_ITEMS.data[1],
      relationships: {
        ...PCO_FIXTURE_PLAN_ITEMS.data[1].relationships,
        item_assignments: { data: [{ type: "ItemAssignment", id: "asg-1" }] },
      },
    } as Resource;
    const included = [
      ...PCO_FIXTURE_PLAN_ITEMS.included,
      {
        type: "ItemAssignment",
        id: "asg-1",
        attributes: { person_name: "Gabriel Strydom" },
        relationships: { person: { data: { type: "Person", id: "900001" } } },
      },
    ];
    const item = itemFromResource(row, included)!;
    expect(item).not.toHaveProperty("assignments");
    expect(item).not.toHaveProperty("people");
    expect(JSON.stringify(item)).not.toContain("900001");
    expect(JSON.stringify(item)).not.toContain("Gabriel");
  });
});

describe("ungated loadRunSheet is not part of the public API", () => {
  it("is not exported, so only the role-gated loader can be reached from other modules", async () => {
    const mod = await import("./pco-plan-items");
    expect(mod).not.toHaveProperty("loadRunSheet");
    expect(typeof mod.loadMissioSundayRunSheet).toBe("function");
  });

  it("loads the next upcoming plan when serviceDate is omitted, GET only", async () => {
    const { impl, calls } = pcoFetch();
    const out = await loadMissioSundayRunSheet(opts({ fetchImpl: impl }));
    const sheet = "result" in out ? out.result.runSheet : null;
    expect(sheet?.plan.pcoPlanId).toBe("93665456");
    expect(sheet?.plan.serviceDate).toBe("2026-12-06");
    expect(sheet?.plan.updatedAt).toBeNull();
    expect(sheet?.fetchedAt).toBe("2026-12-02T12:37:00.000Z");
    expect(sheet?.items).toHaveLength(6);
    expect(calls.every((c) => c.method === "GET")).toBe(true);
    expect(calls.some((c) => c.url.includes("filter=future") && c.url.includes("order=sort_date"))).toBe(true);
    expect(calls.some((c) => c.url.includes("/items") && c.url.includes("include=arrangement,item_notes,song"))).toBe(
      true
    );
  });

  it("returns the plan on a given serviceDate, and no sheet when none matches", async () => {
    const hit = pcoFetch();
    const out = await loadMissioSundayRunSheet(opts({ fetchImpl: hit.impl, serviceDate: "2026-12-06" }));
    expect("result" in out && out.result.runSheet?.plan.serviceDate).toBe("2026-12-06");
    expect(hit.calls.some((c) => c.url.includes("filter=after,before"))).toBe(true);

    const miss = pcoFetch();
    const missed = await loadMissioSundayRunSheet(opts({ fetchImpl: miss.impl, serviceDate: "2026-12-13" }));
    expect("result" in missed && missed.result.runSheet).toBeNull();
    const bad = await loadMissioSundayRunSheet(opts({ fetchImpl: pcoFetch().impl, serviceDate: "not-a-date" }));
    expect("result" in bad && bad.result.runSheet).toBeNull();
  });

  it("returns no sheet when there is no upcoming plan, without calling /items", async () => {
    const { impl, calls } = pcoFetch({ plans: () => json({ data: [], included: [] }) });
    const out = await loadMissioSundayRunSheet(opts({ fetchImpl: impl }));
    expect("result" in out && out.result.runSheet).toBeNull();
    expect(calls.some((c) => c.url.includes("/items"))).toBe(false);
  });

  it("returns no sheet without calling PCO when the flag is off or credentials are missing", async () => {
    const off = pcoFetch();
    const disabled = await loadMissioSundayRunSheet(
      opts({ enabled: false, env: { ...ENV, PCO_SUNDAYS_ENABLED: "true" }, fetchImpl: off.impl })
    );
    expect("result" in disabled && disabled.result.runSheet).toBeNull();
    expect(off.calls).toHaveLength(0);

    const noCreds = pcoFetch();
    const missing = await loadMissioSundayRunSheet(
      opts({ enabled: true, env: { PCO_SUNDAYS_ENABLED: "true" }, fetchImpl: noCreds.impl })
    );
    expect("result" in missing && missing.result.runSheet).toBeNull();
    expect(noCreds.calls).toHaveLength(0);
  });

  it("returns no sheet (and does not throw) when a PCO request times out or errors", async () => {
    const timeout = pcoFetch({
      plans: () => {
        const error = new Error("The operation was aborted");
        error.name = "TimeoutError";
        throw error;
      },
    });
    const failed = await loadMissioSundayRunSheet(opts({ fetchImpl: timeout.impl }));
    expect("result" in failed && failed.result.runSheet).toBeNull();

    const boom = pcoFetch({ plans: () => json({ errors: [{ title: "down" }] }, 503) });
    const down = await loadMissioSundayRunSheet(opts({ fetchImpl: boom.impl }));
    expect("result" in down && down.result.runSheet).toBeNull();
  });
});

describe("loadMissioSundayRunSheet role gate and flags", () => {
  it("uses the same Sundays page roles", () => {
    expect([...MISSIO_SUNDAYS_ACCESS_ROLES]).toEqual(["pastor", "coach", "house_church_leader", "team_leader"]);
  });

  it("returns 401 for signed-out callers and makes no PCO request", async () => {
    access.result = { response: NextResponse.json({ code: "unauthenticated" }, { status: 401 }) };
    const { impl, calls } = pcoFetch();
    const out = await loadMissioSundayRunSheet(opts({ fetchImpl: impl }));
    expect("response" in out && out.response.status).toBe(401);
    expect(calls).toHaveLength(0);
    expect(access.calls[0]).toEqual({ slug: "missio", roles: MISSIO_SUNDAYS_ACCESS_ROLES });
  });

  it("returns 401 for a signed-out caller even when serviceDate is malformed, and does not parse the date first", async () => {
    access.result = { response: NextResponse.json({ code: "unauthenticated" }, { status: 401 }) };
    const { impl, calls } = pcoFetch();
    const out = await loadMissioSundayRunSheet(opts({ fetchImpl: impl, serviceDate: "06-12-2026" }));
    expect("response" in out && out.response.status).toBe(401);
    expect(calls).toHaveLength(0);
    expect(access.calls).toHaveLength(1);
  });

  it("returns no_upcoming_plan for a malformed serviceDate only after the role gate passes", async () => {
    const { impl, calls } = pcoFetch();
    const out = await loadMissioSundayRunSheet(opts({ fetchImpl: impl, serviceDate: "06-12-2026" }));
    expect("result" in out && out.result.status).toBe("no_upcoming_plan");
    expect(access.calls).toHaveLength(1);
    expect(calls).toHaveLength(0);
  });

  it("returns 403 for a caller without the role even when serviceDate is malformed, with no PCO request and no date parsing", async () => {
    access.result = { response: NextResponse.json({ code: "forbidden" }, { status: 403 }) };
    const { impl, calls } = pcoFetch();
    const out = await loadMissioSundayRunSheet(opts({ fetchImpl: impl, serviceDate: "06-12-2026" }));
    expect("response" in out && out.response.status).toBe(403);
    expect("result" in out).toBe(false);
    expect(calls).toHaveLength(0);
    expect(access.calls).toHaveLength(1);
  });

  it("returns 403 for other roles and makes no PCO request", async () => {
    access.result = { response: NextResponse.json({ code: "forbidden" }, { status: 403 }) };
    const { impl, calls } = pcoFetch();
    const out = await loadMissioSundayRunSheet(opts({ fetchImpl: impl }));
    expect("response" in out && out.response.status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it("lets a pastor, coach, house church leader or team leader through", async () => {
    for (const role of MISSIO_SUNDAYS_ACCESS_ROLES) {
      access.result = { user: { id: `u-${role}` }, orgId: "o1", roles: [role], supabase: {} };
      access.calls = [];
      resetPcoRunSheetCache();
      const { impl } = pcoFetch();
      const out = await loadMissioSundayRunSheet(opts({ fetchImpl: impl }));
      expect("result" in out && out.result.status).toBe("ok");
      expect(access.calls[0]?.roles).toBe(MISSIO_SUNDAYS_ACCESS_ROLES);
    }
  });

  it("is disabled when the flag is off, and not_configured when credentials are missing, with no PCO request", async () => {
    const off = pcoFetch();
    const disabled = await loadMissioSundayRunSheet(
      opts({ enabled: undefined, env: { ...ENV, PCO_SUNDAYS_ENABLED: "TRUE" }, fetchImpl: off.impl })
    );
    expect("result" in disabled && disabled.result.status).toBe("disabled");
    expect(off.calls).toHaveLength(0);

    for (const value of [undefined, "1", "TRUE", " true", "false"]) {
      const { impl, calls } = pcoFetch();
      const env = value === undefined ? { ...ENV } : { ...ENV, PCO_SUNDAYS_ENABLED: value };
      const out = await loadMissioSundayRunSheet(opts({ enabled: undefined, env, fetchImpl: impl }));
      expect("result" in out && out.result.status).toBe("disabled");
      expect(calls).toHaveLength(0);
    }

    const missing = pcoFetch();
    const out = await loadMissioSundayRunSheet(
      opts({ enabled: true, env: { PCO_SUNDAYS_ENABLED: "true" }, fetchImpl: missing.impl })
    );
    expect("result" in out && out.result).toMatchObject({ status: "not_configured", runSheet: null });
    expect(missing.calls).toHaveLength(0);
  });

  it("is unavailable on a timeout, and no_upcoming_plan when PCO has no future plan", async () => {
    const timeout = pcoFetch({
      items: () => {
        const error = new Error("The operation was aborted");
        error.name = "TimeoutError";
        throw error;
      },
    });
    const failed = await loadMissioSundayRunSheet(opts({ fetchImpl: timeout.impl }));
    expect("result" in failed && failed.result.status).toBe("unavailable");
    expect("result" in failed && failed.result.runSheet).toBeNull();

    resetPcoRunSheetCache();
    const empty = pcoFetch({ plans: () => json({ data: [] }) });
    const none = await loadMissioSundayRunSheet(opts({ fetchImpl: empty.impl }));
    expect("result" in none && none.result.status).toBe("no_upcoming_plan");
    expect("result" in none && none.result.runSheet).toBeNull();
  });
});
