/**
 * The ONE place the interest-page screens talk to the server.
 *
 * Paths and shapes come from Hub Backend's contract, src/lib/interest/contracts.ts
 * (draft #861, feat/interest-signups-api). Admin routes answer 401 signed out
 * and 403 without comms access; errors are mapped to plain copy in errors.ts
 * and the server's message text is never shown.
 *
 * One existing route is used as it is today:
 *   POST /api/campaigns  create a draft email ("Message these people")
 */
import { toInterestError, type InterestError } from "./errors";
import { INTEREST_SRC_PARAM, type InterestSubmitRequest } from "./contracts";
import type { InterestPage, InterestPageInput, InterestPageWithCounts, InterestSignup, InterestSignupResult } from "./types";

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: InterestError };

const ADMIN = "/api/communications/interest-pages";
const enc = encodeURIComponent;

export const INTEREST_PATHS = {
  list: ADMIN,
  create: ADMIN,
  page: (id: string) => `${ADMIN}/${enc(id)}`,
  close: (id: string) => `${ADMIN}/${enc(id)}/close`,
  reopen: (id: string) => `${ADMIN}/${enc(id)}/reopen`,
  signups: (id: string) => `${ADMIN}/${enc(id)}/signups`,
  export: (id: string) => `${ADMIN}/${enc(id)}/export`,
  publicPage: (slug: string) => `/api/public/interest/${enc(slug)}`,
  // TODO(contract): no cover upload route yet; the contract says upload to the
  // public campaign-images bucket. Until one exists this answers 404 and the
  // editor says "Cover upload isn't available yet".
  cover: `${ADMIN}/cover`,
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
  if (!res.ok) return { ok: false, error: toInterestError(res.status, body, res.headers?.get?.("Retry-After") ?? null) };
  const data = read(body);
  // A 2xx we can't read is treated like a server fault, never shown raw.
  if (data === null) return { ok: false, error: toInterestError(500, null) };
  return { ok: true, data };
}

function json(method: string, body: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

function obj(b: unknown): Record<string, unknown> | null {
  return b && typeof b === "object" && !Array.isArray(b) ? (b as Record<string, unknown>) : null;
}

/**
 * Every admin route that returns { page } returns it with counts and state
 * (admin.ts withCounts). contracts.ts only says { page }, so a page without
 * them is still accepted; screens fall back to their own state rule.
 */
const readPage = (b: unknown) => (obj(obj(b)?.page) as (InterestPage & Partial<Pick<InterestPageWithCounts, "state" | "signupCount" | "keepUpdatedCount">>) | null) ?? null;

export type SignupsPage = { signups: InterestSignup[]; total: number; nextOffset: number | null };

export const SIGNUPS_PAGE_SIZE = 100;

export function createInterestClient(f: FetchLike = (i, init) => fetch(i, init)) {
  return {
    // ── Staff ──
    listPages: () =>
      call(f, INTEREST_PATHS.list, undefined, (b) => {
        const pages = obj(b)?.pages;
        return Array.isArray(pages) ? (pages as InterestPageWithCounts[]) : null;
      }),

    getPage: (id: string) => call(f, INTEREST_PATHS.page(id), undefined, readPage),

    createPage: (input: InterestPageInput) => call(f, INTEREST_PATHS.create, json("POST", input), readPage),

    updatePage: (id: string, patch: Partial<InterestPageInput>) => call(f, INTEREST_PATHS.page(id), json("PATCH", patch), readPage),

    closePage: (id: string) => call(f, INTEREST_PATHS.close(id), { method: "POST" }, readPage),

    reopenPage: (id: string, closesAt?: string | null) =>
      call(f, INTEREST_PATHS.reopen(id), closesAt === undefined ? { method: "POST" } : json("POST", { closesAt }), readPage),

    listSignups: (id: string, opts: { offset?: number; limit?: number } = {}) => {
      const limit = opts.limit ?? SIGNUPS_PAGE_SIZE;
      const offset = opts.offset ?? 0;
      const q = new URLSearchParams({ limit: String(limit), offset: String(offset) });
      return call<SignupsPage>(f, `${INTEREST_PATHS.signups(id)}?${q}`, undefined, (b) => {
        const o = obj(b);
        if (!o || !Array.isArray(o.signups)) return null;
        const signups = o.signups as InterestSignup[];
        const total = typeof o.total === "number" ? o.total : offset + signups.length;
        const next = offset + signups.length;
        return { signups, total, nextOffset: signups.length > 0 && next < total ? next : null };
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

    // ── Existing route ──
    createCampaign: (input: { name: string; labelIds: string[]; sendingIdentityId: string }) =>
      call(f, INTEREST_PATHS.createCampaign, json("POST", input), (b) => {
        const c = obj(obj(b)?.campaign);
        return c && typeof c.id === "string" ? { id: c.id } : null;
      }),

    // ── Public ──
    /** 201 signed_up / 200 already_signed_up. src goes on the query (the contract says it wins). */
    submitSignup: (slug: string, input: InterestSubmitRequest) => {
      const q = input.src ? `?${new URLSearchParams({ [INTEREST_SRC_PARAM]: input.src })}` : "";
      return call<InterestSignupResult>(f, `${INTEREST_PATHS.publicPage(slug)}${q}`, json("POST", input), (b) => {
        const o = obj(b);
        if (o?.ok !== true) return null;
        if (o.status !== "signed_up" && o.status !== "already_signed_up") return null;
        return { status: o.status, signedUpAt: typeof o.signedUpAt === "string" ? o.signedUpAt : "" };
      });
    },
  };
}

export type InterestClient = ReturnType<typeof createInterestClient>;

export const interestClient: InterestClient = createInterestClient();
