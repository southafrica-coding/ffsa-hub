/**
 * The ONE place the interest-page screens talk to the server.
 *
 * The data contract is docs/contracts/comms-interest-pages.md (migration 510,
 * draft PR #859, head b00c5727). That branch has no API routes yet, so every
 * staff and submit path below is a placeholder marked TODO(contract). When
 * Backend's routes land, change the paths and response readers HERE only;
 * the screens import nothing else. (The public page read does not go through
 * here: src/lib/interest/server.ts reads the public view, contract §4.)
 *
 * Until then, a missing route answers 404/405 and every screen shows a calm
 * "not available yet" state instead of an error.
 *
 * Two existing routes are used as they are today:
 *   POST /api/labels     create a label (step 1)
 *   POST /api/campaigns  create a draft email ("Message these people")
 */
import { toInterestError, type InterestError } from "./errors";
import type { InterestPage, InterestPageInput, InterestSignupInput, InterestSignupResult, InterestSignupRow } from "./types";

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: InterestError };

// TODO(contract): placeholder paths until Backend publishes theirs.
export const INTEREST_PATHS = {
  list: "/api/interest-pages",
  create: "/api/interest-pages",
  page: (id: string) => `/api/interest-pages/${encodeURIComponent(id)}`,
  signups: (id: string) => `/api/interest-pages/${encodeURIComponent(id)}/signups`,
  cover: "/api/interest-pages/cover",
  publicSignup: (slug: string) => `/api/public/interest/${encodeURIComponent(slug)}`,
  // Existing routes.
  createLabel: "/api/labels",
  createCampaign: "/api/campaigns",
} as const;

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

async function call<T>(f: FetchLike, path: string, init: RequestInit | undefined, read: (body: unknown) => T | null): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await f(path, { credentials: "same-origin", cache: "no-store", ...init });
  } catch {
    return { ok: false, error: toInterestError(0, null) };
  }
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) return { ok: false, error: toInterestError(res.status, body) };
  const data = read(body);
  // A 2xx we can't read is treated like a server fault, never shown raw.
  if (data === null) return { ok: false, error: toInterestError(500, null) };
  return { ok: true, data };
}

function json(method: string, body: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

function obj(b: unknown): Record<string, unknown> | null {
  return b && typeof b === "object" ? (b as Record<string, unknown>) : null;
}

export type SignupsPage = { signups: InterestSignupRow[]; total: number; nextCursor: string | null };

export function createInterestClient(f: FetchLike = (i, init) => fetch(i, init)) {
  return {
    // ── Staff (TODO(contract)) ──
    listPages: () =>
      call(f, INTEREST_PATHS.list, undefined, (b) => {
        const pages = obj(b)?.pages;
        return Array.isArray(pages) ? (pages as InterestPage[]) : null;
      }),

    getPage: (id: string) =>
      call(f, INTEREST_PATHS.page(id), undefined, (b) => {
        const o = obj(b);
        return o && obj(o.page) ? (o.page as InterestPage) : null;
      }),

    createPage: (input: InterestPageInput) =>
      call(f, INTEREST_PATHS.create, json("POST", input), (b) => (obj(obj(b)?.page) as InterestPage | null) ?? null),

    updatePage: (id: string, patch: Partial<InterestPageInput> & { is_closed?: boolean }) =>
      call(f, INTEREST_PATHS.page(id), json("PATCH", patch), (b) => (obj(obj(b)?.page) as InterestPage | null) ?? null),

    listSignups: (id: string, opts: { cursor?: string | null; limit?: number } = {}) => {
      const q = new URLSearchParams();
      if (opts.cursor) q.set("cursor", opts.cursor);
      q.set("limit", String(opts.limit ?? 50));
      return call<SignupsPage>(f, `${INTEREST_PATHS.signups(id)}?${q}`, undefined, (b) => {
        const o = obj(b);
        if (!o || !Array.isArray(o.signups)) return null;
        return {
          signups: o.signups as InterestSignupRow[],
          total: typeof o.total === "number" ? o.total : (o.signups as unknown[]).length,
          nextCursor: typeof o.nextCursor === "string" ? o.nextCursor : null,
        };
      });
    },

    uploadCover: (file: File) => {
      const fd = new FormData();
      fd.append("file", file);
      return call(f, INTEREST_PATHS.cover, { method: "POST", body: fd }, (b) => {
        const url = obj(b)?.url;
        return typeof url === "string" ? url : null;
      });
    },

    // ── Existing routes ──
    createLabel: (name: string) =>
      call(f, INTEREST_PATHS.createLabel, json("POST", { name }), (b) => {
        const o = obj(b);
        return o && typeof o.id === "string" && typeof o.name === "string" ? { id: o.id, name: o.name, slug: String(o.slug ?? "") } : null;
      }),

    createCampaign: (input: { name: string; labelIds: string[]; sendingIdentityId: string }) =>
      call(f, INTEREST_PATHS.createCampaign, json("POST", input), (b) => {
        const c = obj(obj(b)?.campaign);
        return c && typeof c.id === "string" ? { id: c.id } : null;
      }),

    // ── Public (TODO(contract)) ──
    submitSignup: (slug: string, input: InterestSignupInput) =>
      call<InterestSignupResult>(f, INTEREST_PATHS.publicSignup(slug), json("POST", input), (b) => {
        const o = obj(b);
        if (o?.status === "signed_up") return { status: "signed_up" };
        if (o?.status === "already_signed_up") {
          return { status: "already_signed_up", signedUpAt: typeof o.signedUpAt === "string" ? o.signedUpAt : null };
        }
        return null;
      }),
  };
}

export type InterestClient = ReturnType<typeof createInterestClient>;

export const interestClient: InterestClient = createInterestClient();
