import { ApiError, createApiFetch } from "@/lib/api";

import { detailErrorMessage, getDepartment, getDepartments, getServices, listErrorMessage } from "../api";
import { loadDepartmentHome, loadDepartmentsIndex } from "../load";
import { strings } from "../strings";

function server(respond: (url: string) => { status?: number; body?: unknown }) {
  const calls: { url: string }[] = [];
  const fetchImpl = jest.fn(async (url: string) => {
    calls.push({ url });
    const r = respond(url);
    return new Response(r.body === undefined ? "" : JSON.stringify(r.body), { status: r.status ?? 200 });
  }) as unknown as typeof fetch;
  const apiFetch = createApiFetch({
    baseUrl: "https://hub.test",
    getAccessToken: async () => "tok",
    onAuthFailure: jest.fn(),
    fetchImpl,
  });
  return { apiFetch, calls };
}

describe("GET /api/departments", () => {
  it("parses a bare array and skips a broken row", async () => {
    const { apiFetch, calls } = server(() => ({
      body: [
        { slug: "media", name: "Media", purpose: "", memberCount: 3, active: true, budgetOnly: false, access: {}, extra: 1 },
        { slug: 12 },
      ],
    }));
    const out = await getDepartments(apiFetch);
    expect(calls[0].url).toBe("https://hub.test/api/departments");
    expect(out).toEqual([
      expect.objectContaining({ slug: "media", name: "Media", purpose: null, memberCount: 3 }),
    ]);
  });
});

describe("GET /api/services", () => {
  it("parses HubService cards", async () => {
    const { apiFetch, calls } = server(() => ({
      body: [{ id: "prayer_room", name: "Prayer Room", href: "/prayer-room", audience: "all_signed_in" }],
    }));
    const out = await getServices(apiFetch);
    expect(calls[0].url).toBe("https://hub.test/api/services");
    expect(out[0]).toMatchObject({ id: "prayer_room", name: "Prayer Room" });
  });
});

describe("GET /api/departments/[slug]", () => {
  it("keeps rocks, and treats a missing rocks list as none yet", async () => {
    const { apiFetch } = server(() => ({
      body: {
        department: { slug: "media", name: "Media", access: {} },
        access: {},
        rocks: [{ id: "r1", title: "Launch the hub", status: "on_track", owner: "Sam" }, { id: 1 }],
        people: null,
        okrs: null,
        budget: null,
      },
    }));
    const home = await getDepartment(apiFetch, "media");
    expect(home.rocks).toEqual([expect.objectContaining({ id: "r1", title: "Launch the hub" })]);
  });
});

describe("loadDepartmentsIndex", () => {
  it("is unavailable when the departments endpoint 404s", async () => {
    const { apiFetch } = server(() => ({ status: 404, body: { error: "not found" } }));
    await expect(loadDepartmentsIndex(apiFetch)).resolves.toEqual({
      departments: [],
      services: [],
      unavailable: true,
      servicesUnavailable: false,
      servicesError: false,
    });
  });

  it("still shows departments when services 404, and marks services unavailable", async () => {
    const { apiFetch } = server((url) =>
      url.endsWith("/api/services")
        ? { status: 404, body: {} }
        : { body: [{ slug: "media", name: "Media", access: {} }] },
    );
    const out = await loadDepartmentsIndex(apiFetch);
    expect(out.unavailable).toBe(false);
    expect(out.departments).toHaveLength(1);
    expect(out.services).toEqual([]);
    expect(out.servicesUnavailable).toBe(true);
    expect(out.servicesError).toBe(false);
  });

  it("does not treat a services 500 as an empty list", async () => {
    const { apiFetch } = server((url) =>
      url.endsWith("/api/services")
        ? { status: 500, body: { error: "boom" } }
        : { body: [{ slug: "media", name: "Media", access: {} }] },
    );
    const out = await loadDepartmentsIndex(apiFetch);
    expect(out.departments).toHaveLength(1);
    expect(out.services).toEqual([]);
    expect(out.servicesError).toBe(true);
    expect(out.servicesUnavailable).toBe(false);
  });
});

describe("loadDepartmentHome", () => {
  it("says coming soon when the collection 404s", async () => {
    const { apiFetch } = server(() => ({ status: 404, body: {} }));
    await expect(loadDepartmentHome(apiFetch, "media")).rejects.toThrow("coming-soon");
  });

  it("says not found when the collection is live but the slug 404s", async () => {
    const { apiFetch } = server((url) =>
      url.endsWith("/api/departments")
        ? { body: [{ slug: "media", name: "Media", access: {} }] }
        : { status: 404, body: {} },
    );
    await expect(loadDepartmentHome(apiFetch, "missing")).rejects.toMatchObject({ status: 404 });
  });
});

describe("error messages", () => {
  it("uses plain words, never a status code", () => {
    expect(listErrorMessage(new ApiError("http", "x", 404))).toBe(strings.common.comingSoon);
    expect(detailErrorMessage(new ApiError("http", "x", 404))).toBe(strings.common.notFound);
    expect(detailErrorMessage(new ApiError("forbidden", "x", 403))).toBe(strings.common.notFound);
    expect(listErrorMessage(new ApiError("network", "x"))).toBe(strings.common.network);
    expect(listErrorMessage(new Error("?"))).toBe(strings.common.generic);
    expect(strings.common.generic).not.toMatch(/something went wrong/i);
    expect(strings.common.generic).not.toMatch(/\d{3}/);
    expect(strings.common.notFound).toMatch(/don't have access/i);
  });
});
