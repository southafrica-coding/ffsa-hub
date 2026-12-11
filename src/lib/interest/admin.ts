// FFSA Hub — interest sign-up pages: staff operations (create, edit,
// close / reopen, list with counts, sign-ups, CSV export).
//
// Routes check canManageComms first; these functions trust their caller.

import type {
  InterestQuestion,
  InterestAdminError,
  InterestPage,
  InterestPageWithCounts,
  InterestSignup,
} from "./contracts";
import { parsePageInput, type ParsedPageInput } from "./validate";
import type { InterestStore, PageWrite, SignupCounts } from "./data";
import { pageState } from "./submit";
import { csvCell } from "@/lib/store/orders-csv";

export type AdminResult<T> = { status: number; body: T | InterestAdminError };

const err = (status: number, error: InterestAdminError["error"], message: string, fieldErrors?: Record<string, string>) => ({
  status,
  body: { error, message, ...(fieldErrors ? { fieldErrors } : {}) } as InterestAdminError,
});

const NOT_FOUND = () => err(404, "not_found", "Interest page not found.");
const UNAVAILABLE = () => err(500, "unavailable", "Something went wrong. Please try again.");

export function withCounts(page: InterestPage, counts: SignupCounts | undefined, nowMs: number): InterestPageWithCounts {
  return {
    ...page,
    state: pageState(page, nowMs),
    signupCount: counts?.total ?? 0,
    keepUpdatedCount: counts?.keepUpdated ?? 0,
  };
}

async function resolveLabel(
  store: InterestStore,
  v: ParsedPageInput,
  fallback: { slug: string; title: string },
  userId: string
): Promise<{ labelId: string } | { error: AdminResult<never> }> {
  if (v.labelId) {
    if (!(await store.labelExists(v.labelId))) {
      return { error: err(400, "invalid", "Please check the highlighted fields.", { labelId: "That label doesn't exist." }) };
    }
    return { labelId: v.labelId };
  }
  const id = await store.findOrCreateTopicLabel({
    slug: `interest-${fallback.slug}`,
    name: v.labelName || fallback.title,
    createdBy: userId,
  });
  if (!id) return { error: UNAVAILABLE() };
  return { labelId: id };
}

export async function createPage(
  store: InterestStore,
  raw: unknown,
  userId: string,
  nowMs = Date.now()
): Promise<AdminResult<{ page: InterestPageWithCounts }>> {
  const parsed = parsePageInput(raw, "create");
  if (!parsed.ok) return err(400, "invalid", "Please check the highlighted fields.", parsed.fieldErrors);
  const v = parsed.value;
  if (await store.getPageBySlug(v.slug!)) {
    return err(409, "slug_taken", "That link is already used by another page.", { slug: "Already in use." });
  }
  const label = await resolveLabel(store, v, { slug: v.slug!, title: v.title! }, userId);
  if ("error" in label) return label.error;

  // No draft state in 510: a page is public while open. To prepare one
  // unpublished, give it a future opensAt (shows "not available").
  const row: PageWrite = {
    slug: v.slug,
    title: v.title,
    blurb: v.blurb ?? null,
    coverImageUrl: v.coverImageUrl ?? null,
    labelId: label.labelId,
    opensAt: v.opensAt ?? null,
    closesAt: v.closesAt ?? null,
    isClosed: false,
    formDefinition: v.formDefinition,
    createdBy: userId,
  };
  const res = await store.insertPage(row);
  if (!res.ok) {
    return res.reason === "conflict"
      ? err(409, "slug_taken", "That link is already used by another page.", { slug: "Already in use." })
      : UNAVAILABLE();
  }
  return { status: 201, body: { page: withCounts(res.value, undefined, nowMs) } };
}

export async function updatePage(
  store: InterestStore,
  id: string,
  raw: unknown,
  userId: string,
  nowMs = Date.now()
): Promise<AdminResult<{ page: InterestPageWithCounts }>> {
  const current = await store.getPageById(id);
  if (!current) return NOT_FOUND();
  const parsed = parsePageInput(raw, "update");
  if (!parsed.ok) return err(400, "invalid", "Please check the highlighted fields.", parsed.fieldErrors);
  const v = parsed.value;

  // Dates are checked against each other including the unchanged one.
  const opens = v.opensAt !== undefined ? v.opensAt : current.opensAt;
  const closes = v.closesAt !== undefined ? v.closesAt : current.closesAt;
  if (opens && closes && Date.parse(closes) <= Date.parse(opens)) {
    return err(400, "invalid", "Please check the highlighted fields.", {
      closesAt: "The closing date must be after the opening date.",
    });
  }
  if (v.slug && v.slug !== current.slug) {
    const other = await store.getPageBySlug(v.slug);
    if (other && other.id !== id) {
      return err(409, "slug_taken", "That link is already used by another page.", { slug: "Already in use." });
    }
  }
  // is_closed only changes through close / reopen.
  const patch: PageWrite = {};
  for (const k of ["slug", "title", "blurb", "coverImageUrl", "opensAt", "closesAt", "formDefinition"] as const) {
    if (v[k] !== undefined) (patch as Record<string, unknown>)[k] = v[k];
  }
  if (v.labelId !== undefined || v.labelName) {
    const label = await resolveLabel(store, v, { slug: v.slug ?? current.slug, title: v.title ?? current.title }, userId);
    if ("error" in label) return label.error;
    patch.labelId = label.labelId;
  }
  if (Object.keys(patch).length === 0) {
    const counts = await store.countSignups([id]);
    return { status: 200, body: { page: withCounts(current, counts.get(id), nowMs) } };
  }

  const res = await store.updatePage(id, patch);
  if (!res.ok) {
    if (res.reason === "conflict") return err(409, "slug_taken", "That link is already used by another page.", { slug: "Already in use." });
    if (res.reason === "not_found") return NOT_FOUND();
    return UNAVAILABLE();
  }
  const counts = await store.countSignups([id]);
  return { status: 200, body: { page: withCounts(res.value, counts.get(id), nowMs) } };
}

export async function closePage(
  store: InterestStore,
  id: string,
  userId: string,
  nowMs = Date.now()
): Promise<AdminResult<{ page: InterestPageWithCounts }>> {
  const current = await store.getPageById(id);
  if (!current) return NOT_FOUND();
  void userId;
  const res = await store.updatePage(id, { isClosed: true });
  if (!res.ok) return res.reason === "not_found" ? NOT_FOUND() : UNAVAILABLE();
  const counts = await store.countSignups([id]);
  return { status: 200, body: { page: withCounts(res.value, counts.get(id), nowMs) } };
}

/**
 * Back to open. A closesAt already in the past would keep it closed, so it
 * is cleared unless the body gives a new (future) one.
 */
export async function reopenPage(
  store: InterestStore,
  id: string,
  raw: unknown,
  userId: string,
  nowMs = Date.now()
): Promise<AdminResult<{ page: InterestPageWithCounts }>> {
  const current = await store.getPageById(id);
  if (!current) return NOT_FOUND();
  const body = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  void userId;
  const patch: PageWrite = { isClosed: false };
  if (body.closesAt !== undefined) {
    const parsed = parsePageInput({ closesAt: body.closesAt }, "update");
    if (!parsed.ok) return err(400, "invalid", "Please check the highlighted fields.", parsed.fieldErrors);
    const c = parsed.value.closesAt ?? null;
    if (c && Date.parse(c) <= nowMs) {
      return err(400, "invalid", "Please check the highlighted fields.", { closesAt: "Pick a closing date in the future." });
    }
    if (c && current.opensAt && Date.parse(c) <= Date.parse(current.opensAt)) {
      return err(400, "invalid", "Please check the highlighted fields.", { closesAt: "The closing date must be after the opening date." });
    }
    patch.closesAt = c;
  } else if (current.closesAt && Date.parse(current.closesAt) <= nowMs) {
    patch.closesAt = null;
  }
  const res = await store.updatePage(id, patch);
  if (!res.ok) return res.reason === "not_found" ? NOT_FOUND() : UNAVAILABLE();
  const counts = await store.countSignups([id]);
  return { status: 200, body: { page: withCounts(res.value, counts.get(id), nowMs) } };
}

export async function listPages(
  store: InterestStore,
  nowMs = Date.now()
): Promise<AdminResult<{ pages: InterestPageWithCounts[] }>> {
  try {
    const pages = await store.listPages();
    const counts = await store.countSignups(pages.map((p) => p.id));
    return { status: 200, body: { pages: pages.map((p) => withCounts(p, counts.get(p.id), nowMs)) } };
  } catch {
    return UNAVAILABLE();
  }
}

export async function getPage(
  store: InterestStore,
  id: string,
  nowMs = Date.now()
): Promise<AdminResult<{ page: InterestPageWithCounts }>> {
  const page = await store.getPageById(id);
  if (!page) return NOT_FOUND();
  const counts = await store.countSignups([id]);
  return { status: 200, body: { page: withCounts(page, counts.get(id), nowMs) } };
}

export async function listSignups(
  store: InterestStore,
  id: string,
  query: URLSearchParams
): Promise<AdminResult<{ signups: InterestSignup[]; total: number }>> {
  if (!(await store.getPageById(id))) return NOT_FOUND();
  const limit = Math.min(Math.max(Number(query.get("limit")) || 100, 1), 500);
  const offset = Math.max(Number(query.get("offset")) || 0, 0);
  try {
    return { status: 200, body: await store.listSignups(id, { limit, offset }) };
  } catch {
    return UNAVAILABLE();
  }
}

// ── CSV export ────────────────────────────────────────────────

function answerText(q: InterestQuestion | null, v: unknown): string {
  if (v === null || v === undefined) return "";
  const labelOf = (x: unknown) => q?.options?.find((o) => o.value === x)?.label ?? String(x);
  if (Array.isArray(v)) return v.map(labelOf).join("; ");
  if (v === true) return "Yes";
  if (v === false) return "No";
  return q?.options ? labelOf(v) : String(v);
}

/**
 * One row per sign-up, one column per question (current questions in page
 * order, then answers to questions since removed, so nothing is lost).
 * Choice answers are written as their option labels. Every cell goes
 * through csvCell: quoted, and a leading = + - @ tab or CR gets a ' so
 * spreadsheets don't run it as a formula.
 */
export function buildSignupsCsv(page: InterestPage, signups: InterestSignup[]): string {
  const questions = page.formDefinition.questions ?? [];
  const known = new Set(questions.map((q) => q.id));
  const extra: string[] = [];
  for (const s of signups) {
    for (const k of Object.keys(s.answers ?? {})) {
      if (!known.has(k) && !extra.includes(k)) extra.push(k);
    }
  }
  const header = [
    "Signed up at",
    "First name",
    "Last name",
    "Email",
    "Phone",
    "Keep me updated",
    "Consent wording",
    "Source",
    ...questions.map((q) => q.label),
    ...extra.map((k) => `${k} (removed question)`),
  ];
  const lines = [header.map(csvCell).join(",")];
  for (const s of signups) {
    const cells = [
      s.createdAt,
      s.firstName,
      s.lastName,
      s.email ?? "",
      s.phone ?? "",
      s.keepUpdated ? "Yes" : "No",
      s.consentText ?? "",
      s.source ?? "",
      ...questions.map((q) => answerText(q, s.answers?.[q.id])),
      ...extra.map((k) => answerText(null, s.answers?.[k])),
    ];
    lines.push(cells.map(csvCell).join(","));
  }
  // BOM so Excel opens UTF-8 names correctly.
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}

export function csvFilename(page: Pick<InterestPage, "slug">, nowMs = Date.now()): string {
  const day = new Date(nowMs).toISOString().slice(0, 10);
  return `interest-${page.slug.replace(/[^a-z0-9-]/g, "")}-signups-${day}.csv`;
}

export async function exportSignups(
  store: InterestStore,
  id: string,
  nowMs = Date.now()
): Promise<{ ok: true; csv: string; filename: string } | { ok: false; result: AdminResult<never> }> {
  const page = await store.getPageById(id);
  if (!page) return { ok: false, result: NOT_FOUND() };
  try {
    const signups = await store.allSignups(id);
    return { ok: true, csv: buildSignupsCsv(page, signups), filename: csvFilename(page, nowMs) };
  } catch {
    return { ok: false, result: UNAVAILABLE() };
  }
}
