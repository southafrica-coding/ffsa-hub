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
  loadRunSheet,
  normalizeItemKind,
  normalizeServicePosition,
  resetPcoRunSheetCache,
  scrubFreeText,
  shortPersonName,
  stripHtml,
  stripPhonesAndEmails,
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
      "Transportation with Wikus R. Phone ."
    );
    expect(scrubFreeText("Big Hall · Chapel")).toBe("Big Hall · Chapel");
    expect(scrubFreeText("Kids Church")).toBe("Kids Church");
    expect(scrubFreeText("  ")).toBeNull();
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
    expect(sheet.plan.updatedAt).toBe(FETCHED);
    expect(sheet.plan.times).toEqual([
      { kind: "other", name: "Setup", startsAt: "2026-12-05T12:00:00Z", endsAt: "2026-12-05T13:30:00Z" },
      { kind: "rehearsal", name: null, startsAt: "2026-12-05T13:30:00Z", endsAt: "2026-12-05T15:00:00Z" },
      { kind: "service", name: null, startsAt: "2026-12-06T07:30:00Z", endsAt: "2026-12-06T09:30:00Z" },
    ]);
    expect(sheet.plan.notes).toEqual([
      { category: "Rooms", content: "Big Hall · Chapel" },
      { category: "Rows", content: "20" },
      { category: "Contact", content: "Email or ." },
    ]);
    const sound = sheet.items.find((item) => item.id === "item-soundcheck")!;
    expect(sound.description).toBe("Jack K. leads. Call or if late.");
    expect(sound.notes).toEqual([{ category: "Point person", content: "Jack K." }]);
    expect(JSON.stringify(sheet)).not.toMatch(/@example\.|pcoPerson|person_id|\+27|082 /);
    expect(JSON.stringify(sheet)).not.toMatch(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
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

describe("loadRunSheet", () => {
  it("loads the next upcoming plan when serviceDate is omitted, GET only", async () => {
    const { impl, calls } = pcoFetch();
    const sheet = await loadRunSheet(opts({ fetchImpl: impl }));
    expect(sheet?.plan.pcoPlanId).toBe("93665456");
    expect(sheet?.plan.serviceDate).toBe("2026-12-06");
    expect(sheet?.items).toHaveLength(6);
    expect(calls.every((c) => c.method === "GET")).toBe(true);
    expect(calls.some((c) => c.url.includes("filter=future") && c.url.includes("order=sort_date"))).toBe(true);
    expect(calls.some((c) => c.url.includes("/items") && c.url.includes("include=arrangement,item_notes,song"))).toBe(
      true
    );
  });

  it("returns the plan on a given serviceDate, and null when none matches", async () => {
    const hit = pcoFetch();
    const sheet = await loadRunSheet(opts({ fetchImpl: hit.impl, serviceDate: "2026-12-06" }));
    expect(sheet?.plan.serviceDate).toBe("2026-12-06");
    expect(hit.calls.some((c) => c.url.includes("filter=after,before"))).toBe(true);

    const miss = pcoFetch();
    expect(await loadRunSheet(opts({ fetchImpl: miss.impl, serviceDate: "2026-12-13" }))).toBeNull();
    expect(await loadRunSheet(opts({ fetchImpl: pcoFetch().impl, serviceDate: "not-a-date" }))).toBeNull();
  });

  it("returns null when there is no upcoming plan", async () => {
    const { impl, calls } = pcoFetch({ plans: () => json({ data: [], included: [] }) });
    expect(await loadRunSheet(opts({ fetchImpl: impl }))).toBeNull();
    expect(calls.some((c) => c.url.includes("/items"))).toBe(false);
  });

  it("returns null without calling PCO when the flag is off or credentials are missing", async () => {
    const off = pcoFetch();
    expect(await loadRunSheet(opts({ enabled: false, env: { ...ENV, PCO_SUNDAYS_ENABLED: "true" }, fetchImpl: off.impl }))).toBeNull();
    expect(off.calls).toHaveLength(0);

    const noCreds = pcoFetch();
    expect(
      await loadRunSheet(opts({ enabled: true, env: { PCO_SUNDAYS_ENABLED: "true" }, fetchImpl: noCreds.impl }))
    ).toBeNull();
    expect(noCreds.calls).toHaveLength(0);
  });

  it("returns null (and does not throw) when a PCO request times out or errors", async () => {
    const timeout = pcoFetch({
      plans: () => {
        const error = new Error("The operation was aborted");
        error.name = "TimeoutError";
        throw error;
      },
    });
    await expect(loadRunSheet(opts({ fetchImpl: timeout.impl }))).resolves.toBeNull();

    const boom = pcoFetch({ plans: () => json({ errors: [{ title: "down" }] }, 503) });
    await expect(loadRunSheet(opts({ fetchImpl: boom.impl }))).resolves.toBeNull();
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

  it("is not_configured when the flag is off or credentials are missing, with no PCO request", async () => {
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
