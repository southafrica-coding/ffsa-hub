// FFSA Hub — interest sign-up pages: ALL database access lives here.
//
// ┌──────────────────────────────────────────────────────────────────────┐
// │ PLACEHOLDER SCHEMA. Hub Data is writing the real migration in        │
// │ parallel. When their contract lands, update INTEREST_TABLES /        │
// │ PAGE_COLS / SIGNUP_COLS (and the row mappers below) to match. Nothing │
// │ outside this file names an interest table or column.                 │
// └──────────────────────────────────────────────────────────────────────┘
//
// Assumed (to confirm with Hub Data):
//   interest_pages   id uuid pk, slug text unique, title, description,
//                    image_url, label_id → labels, opens_at, closes_at,
//                    status ('draft'|'open'|'closed'), closed_at, closed_by,
//                    form_definition jsonb, created_by, updated_by,
//                    created_at, updated_at
//   interest_signups id uuid pk, page_id → interest_pages, contact_id →
//                    contacts (null ok), name, email, email_normalized,
//                    phone, answers jsonb, keep_me_updated bool,
//                    consent_at, source_tag, ip, user_agent, created_at;
//                    UNIQUE (page_id, email_normalized)
//
// The contact side (contacts, contact_labels, unsubscribes, consent_events,
// email_suppressions) is existing schema and is NOT a placeholder.

import type {
  InterestAnswers,
  InterestFormDefinition,
  InterestPage,
  InterestPageStatus,
  InterestSignup,
} from "./contracts";
import { DEFAULT_INTEREST_FORM_DEFINITION } from "./contracts";
import { upsertContactWithDedup } from "@/services/contact-upsert";
import { addLabelToContact, findOrCreateLabel } from "@/services/labels";
import { recordConsentEvent, type ConsentEvidence } from "@/lib/consent/record";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

// ── Placeholder names (the single place to rewire) ────────────

export const INTEREST_TABLES = {
  pages: "interest_pages",
  signups: "interest_signups",
} as const;

export const PAGE_COLS = {
  id: "id",
  slug: "slug",
  title: "title",
  description: "description",
  imageUrl: "image_url",
  labelId: "label_id",
  opensAt: "opens_at",
  closesAt: "closes_at",
  status: "status",
  closedAt: "closed_at",
  closedBy: "closed_by",
  formDefinition: "form_definition",
  createdBy: "created_by",
  updatedBy: "updated_by",
  createdAt: "created_at",
  updatedAt: "updated_at",
} as const;

export const SIGNUP_COLS = {
  id: "id",
  pageId: "page_id",
  contactId: "contact_id",
  name: "name",
  email: "email",
  emailNormalized: "email_normalized",
  phone: "phone",
  answers: "answers",
  keepMeUpdated: "keep_me_updated",
  consentAt: "consent_at",
  sourceTag: "source_tag",
  ip: "ip",
  userAgent: "user_agent",
  createdAt: "created_at",
} as const;

const PAGE_SELECT = `${Object.values(PAGE_COLS).join(", ")}, labels(name)`;
const SIGNUP_SELECT = [
  SIGNUP_COLS.id,
  SIGNUP_COLS.pageId,
  SIGNUP_COLS.contactId,
  SIGNUP_COLS.name,
  SIGNUP_COLS.email,
  SIGNUP_COLS.phone,
  SIGNUP_COLS.answers,
  SIGNUP_COLS.keepMeUpdated,
  SIGNUP_COLS.consentAt,
  SIGNUP_COLS.sourceTag,
  SIGNUP_COLS.createdAt,
].join(", ");

// ── Types the service layer uses ──────────────────────────────

export type PageWrite = Partial<{
  slug: string;
  title: string;
  description: string | null;
  imageUrl: string | null;
  labelId: string | null;
  opensAt: string | null;
  closesAt: string | null;
  status: InterestPageStatus;
  closedAt: string | null;
  closedBy: string | null;
  formDefinition: InterestFormDefinition;
  createdBy: string | null;
  updatedBy: string | null;
}>;

export type SignupWrite = {
  pageId: string;
  contactId: string | null;
  name: string;
  email: string;
  phone: string | null;
  answers: InterestAnswers;
  keepMeUpdated: boolean;
  consentAt: string | null;
  sourceTag: string | null;
  ip: string | null;
  userAgent: string | null;
};

export type WriteResult<T> =
  | { ok: true; value: T }
  | { ok: false; reason: "conflict" | "not_found" | "error"; message?: string };

export type SignupCounts = { total: number; keepMeUpdated: number };

export interface InterestStore {
  listPages(): Promise<InterestPage[]>;
  getPageById(id: string): Promise<InterestPage | null>;
  getPageBySlug(slug: string): Promise<InterestPage | null>;
  insertPage(row: PageWrite): Promise<WriteResult<InterestPage>>;
  updatePage(id: string, patch: PageWrite): Promise<WriteResult<InterestPage>>;
  countSignups(pageIds: string[]): Promise<Map<string, SignupCounts>>;
  findSignup(pageId: string, emailNormalized: string): Promise<InterestSignup | null>;
  /** conflict = (page, email) already signed up (unique index). */
  insertSignup(row: SignupWrite): Promise<WriteResult<InterestSignup>>;
  setSignupConsent(id: string, consentAt: string, contactId: string | null): Promise<void>;
  listSignups(pageId: string, range: { limit: number; offset: number }): Promise<{ signups: InterestSignup[]; total: number }>;
  /** Every sign-up for a page, oldest first (CSV export). */
  allSignups(pageId: string): Promise<InterestSignup[]>;
  labelExists(labelId: string): Promise<boolean>;
  findOrCreateTopicLabel(args: { slug: string; name: string; createdBy: string | null }): Promise<string | null>;
}

export type TopicConsentContext = {
  labelId: string;
  pageSlug: string;
  evidence: ConsentEvidence;
};

export type ContactUpsertResult = { contactId: string | null; created: boolean };

/**
 * The contact side. Real schema, existing helpers; only behind an
 * interface so the submit flow can be unit-tested.
 */
export interface InterestContactOps {
  /** Match on email (upsertContactWithDedup), create if new. No label yet. */
  upsertContact(input: {
    firstName: string;
    lastName: string;
    email: string;
    phone: string | null;
    /** Only used when a NEW contact is created. */
    newMarketingStatus: "subscribed" | "pending";
    source: string;
  }): Promise<ContactUpsertResult>;
  /** True for hard bounce / complaint / bounce-threshold — never undone here. */
  isSuppressed(contactId: string, emailNormalized: string): Promise<boolean>;
  /** Re-subscribe to THIS topic only (see applyTopicOnlyResubscribe). */
  resubscribeTopicOnly(contactId: string, ctx: TopicConsentContext): Promise<void>;
  addLabel(contactId: string, labelId: string, addedVia: string): Promise<void>;
  recordTopicOptIn(contactId: string, ctx: TopicConsentContext): Promise<void>;
}

// ── Row mappers ───────────────────────────────────────────────

type Row = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : null);

export function pageFromRow(r: Row): InterestPage {
  const fd = r[PAGE_COLS.formDefinition];
  const label = r.labels as { name?: string } | null | undefined;
  return {
    id: String(r[PAGE_COLS.id]),
    slug: String(r[PAGE_COLS.slug]),
    title: String(r[PAGE_COLS.title] ?? ""),
    description: str(r[PAGE_COLS.description]),
    imageUrl: str(r[PAGE_COLS.imageUrl]),
    labelId: str(r[PAGE_COLS.labelId]),
    labelName: label?.name ?? null,
    opensAt: str(r[PAGE_COLS.opensAt]),
    closesAt: str(r[PAGE_COLS.closesAt]),
    status: (str(r[PAGE_COLS.status]) ?? "draft") as InterestPageStatus,
    closedAt: str(r[PAGE_COLS.closedAt]),
    formDefinition:
      fd && typeof fd === "object" ? (fd as InterestFormDefinition) : structuredClone(DEFAULT_INTEREST_FORM_DEFINITION),
    createdAt: String(r[PAGE_COLS.createdAt] ?? ""),
    updatedAt: String(r[PAGE_COLS.updatedAt] ?? ""),
  };
}

function pageToRow(p: PageWrite): Row {
  const row: Row = {};
  for (const [k, v] of Object.entries(p)) {
    if (v === undefined) continue;
    const col = PAGE_COLS[k as keyof typeof PAGE_COLS];
    if (col) row[col] = v;
  }
  return row;
}

export function signupFromRow(r: Row): InterestSignup {
  const a = r[SIGNUP_COLS.answers];
  return {
    id: String(r[SIGNUP_COLS.id]),
    pageId: String(r[SIGNUP_COLS.pageId]),
    contactId: str(r[SIGNUP_COLS.contactId]),
    name: String(r[SIGNUP_COLS.name] ?? ""),
    email: String(r[SIGNUP_COLS.email] ?? ""),
    phone: str(r[SIGNUP_COLS.phone]),
    answers: a && typeof a === "object" ? (a as InterestAnswers) : {},
    keepMeUpdated: r[SIGNUP_COLS.keepMeUpdated] === true,
    consentAt: str(r[SIGNUP_COLS.consentAt]),
    sourceTag: str(r[SIGNUP_COLS.sourceTag]),
    createdAt: String(r[SIGNUP_COLS.createdAt] ?? ""),
  };
}

const isUniqueViolation = (e: unknown) => !!e && (e as { code?: string }).code === "23505";
const errMsg = (e: unknown) => (e as { message?: string } | null)?.message ?? String(e);

// ── Supabase implementations ──────────────────────────────────

export function supabaseInterestStore(admin: Client): InterestStore {
  const pages = () => admin.from(INTEREST_TABLES.pages);
  const signups = () => admin.from(INTEREST_TABLES.signups);

  async function writePage(q: Promise<{ data: Row | null; error: unknown }>): Promise<WriteResult<InterestPage>> {
    const { data, error } = await q;
    if (error) {
      return isUniqueViolation(error)
        ? { ok: false, reason: "conflict" }
        : { ok: false, reason: "error", message: errMsg(error) };
    }
    if (!data) return { ok: false, reason: "not_found" };
    return { ok: true, value: pageFromRow(data) };
  }

  return {
    async listPages() {
      const { data, error } = await pages().select(PAGE_SELECT).order(PAGE_COLS.createdAt, { ascending: false });
      if (error) throw new Error(errMsg(error));
      return ((data ?? []) as Row[]).map(pageFromRow);
    },
    async getPageById(id) {
      const { data } = await pages().select(PAGE_SELECT).eq(PAGE_COLS.id, id).maybeSingle();
      return data ? pageFromRow(data) : null;
    },
    async getPageBySlug(slug) {
      const { data } = await pages().select(PAGE_SELECT).eq(PAGE_COLS.slug, slug).maybeSingle();
      return data ? pageFromRow(data) : null;
    },
    insertPage(row) {
      return writePage(pages().insert(pageToRow(row)).select(PAGE_SELECT).single());
    },
    updatePage(id, patch) {
      return writePage(
        pages()
          .update({ ...pageToRow(patch), [PAGE_COLS.updatedAt]: new Date().toISOString() })
          .eq(PAGE_COLS.id, id)
          .select(PAGE_SELECT)
          .maybeSingle()
      );
    },
    async countSignups(pageIds) {
      const out = new Map<string, SignupCounts>();
      for (const id of pageIds) out.set(id, { total: 0, keepMeUpdated: 0 });
      if (pageIds.length === 0) return out;
      // Two head-count queries per page would be 2N round trips; one narrow
      // select is fine at sign-up-page scale. Swap for a Data view/RPC
      // (e.g. v_interest_page_counts) if Hub Data provides one.
      const { data, error } = await signups()
        .select(`${SIGNUP_COLS.pageId}, ${SIGNUP_COLS.keepMeUpdated}`)
        .in(SIGNUP_COLS.pageId, pageIds);
      if (error) throw new Error(errMsg(error));
      for (const r of (data ?? []) as Row[]) {
        const c = out.get(String(r[SIGNUP_COLS.pageId]));
        if (!c) continue;
        c.total += 1;
        if (r[SIGNUP_COLS.keepMeUpdated] === true) c.keepMeUpdated += 1;
      }
      return out;
    },
    async findSignup(pageId, emailNormalized) {
      const { data } = await signups()
        .select(SIGNUP_SELECT)
        .eq(SIGNUP_COLS.pageId, pageId)
        .eq(SIGNUP_COLS.emailNormalized, emailNormalized)
        .order(SIGNUP_COLS.createdAt, { ascending: true })
        .limit(1)
        .maybeSingle();
      return data ? signupFromRow(data) : null;
    },
    async insertSignup(row) {
      const { data, error } = await signups()
        .insert({
          [SIGNUP_COLS.pageId]: row.pageId,
          [SIGNUP_COLS.contactId]: row.contactId,
          [SIGNUP_COLS.name]: row.name,
          [SIGNUP_COLS.email]: row.email,
          [SIGNUP_COLS.emailNormalized]: row.email.trim().toLowerCase(),
          [SIGNUP_COLS.phone]: row.phone,
          [SIGNUP_COLS.answers]: row.answers,
          [SIGNUP_COLS.keepMeUpdated]: row.keepMeUpdated,
          [SIGNUP_COLS.consentAt]: row.consentAt,
          [SIGNUP_COLS.sourceTag]: row.sourceTag,
          [SIGNUP_COLS.ip]: row.ip,
          [SIGNUP_COLS.userAgent]: row.userAgent,
        })
        .select(SIGNUP_SELECT)
        .single();
      if (error) {
        return isUniqueViolation(error)
          ? { ok: false, reason: "conflict" }
          : { ok: false, reason: "error", message: errMsg(error) };
      }
      return { ok: true, value: signupFromRow(data) };
    },
    async setSignupConsent(id, consentAt, contactId) {
      const patch: Row = { [SIGNUP_COLS.keepMeUpdated]: true, [SIGNUP_COLS.consentAt]: consentAt };
      if (contactId) patch[SIGNUP_COLS.contactId] = contactId;
      await signups().update(patch).eq(SIGNUP_COLS.id, id);
    },
    async listSignups(pageId, { limit, offset }) {
      const { data, error, count } = await signups()
        .select(SIGNUP_SELECT, { count: "exact" })
        .eq(SIGNUP_COLS.pageId, pageId)
        .order(SIGNUP_COLS.createdAt, { ascending: false })
        .range(offset, offset + limit - 1);
      if (error) throw new Error(errMsg(error));
      return { signups: ((data ?? []) as Row[]).map(signupFromRow), total: count ?? 0 };
    },
    async allSignups(pageId) {
      const out: InterestSignup[] = [];
      const size = 1000;
      for (let from = 0; ; from += size) {
        const { data, error } = await signups()
          .select(SIGNUP_SELECT)
          .eq(SIGNUP_COLS.pageId, pageId)
          .order(SIGNUP_COLS.createdAt, { ascending: true })
          .order(SIGNUP_COLS.id, { ascending: true })
          .range(from, from + size - 1);
        if (error) throw new Error(errMsg(error));
        const rows = (data ?? []) as Row[];
        out.push(...rows.map(signupFromRow));
        if (rows.length < size) return out;
      }
    },
    async labelExists(labelId) {
      const { data } = await admin.from("labels").select("id").eq("id", labelId).maybeSingle();
      return !!data;
    },
    async findOrCreateTopicLabel({ slug, name, createdBy }) {
      const { data } = await findOrCreateLabel(admin, { slug, name, createdBy, category: "interest" });
      return (data as { id?: string } | null)?.id ?? null;
    },
  };
}

/** Opt-out sources a person can't undo by signing up again. */
export const PROTECTED_UNSUBSCRIBE_SOURCES = ["complaint", "bounce_threshold"] as const;

export function supabaseInterestContactOps(admin: Client): InterestContactOps {
  return {
    async upsertContact(input) {
      const { data, error } = await upsertContactWithDedup(admin, {
        contact: {
          first_name: input.firstName,
          last_name: input.lastName,
          email: input.email,
          phone: input.phone,
          // Only applies on create: overrideContact never touches
          // marketing_status, so an existing contact keeps theirs.
          marketing_status: input.newMarketingStatus,
        },
        labelId: null,
        addedVia: input.source,
        userId: null,
        source: input.source,
        reviewSource: { type: "form", id: null },
      });
      if (error || !data) throw new Error(`contact upsert failed: ${errMsg(error)}`);
      if (data.action === "queued_for_review") return { contactId: null, created: false };
      return { contactId: data.contactId, created: data.action === "created" };
    },

    async isSuppressed(contactId, emailNormalized) {
      const { data: supp } = await admin
        .from("email_suppressions")
        .select("reason")
        .eq("email_normalized", emailNormalized)
        .limit(1)
        .maybeSingle();
      if (supp) return true;
      const { data: c } = await admin.from("contacts").select("marketing_status").eq("id", contactId).maybeSingle();
      if (c?.marketing_status === "bounced") return true;
      const { data: blocked } = await admin
        .from("unsubscribes")
        .select("id")
        .eq("contact_id", contactId)
        .in("source", [...PROTECTED_UNSUBSCRIBE_SOURCES])
        .limit(1)
        .maybeSingle();
      return !!blocked;
    },

    async resubscribeTopicOnly(contactId, ctx) {
      await applyTopicOnlyResubscribe(admin, contactId, ctx);
    },

    async addLabel(contactId, labelId, addedVia) {
      const { error } = await addLabelToContact(admin, { contact_id: contactId, label_id: labelId, added_via: addedVia });
      if (error) throw new Error(`label add failed: ${errMsg(error)}`);
    },

    async recordTopicOptIn(contactId, ctx) {
      await recordConsentEvent(admin, {
        contactId,
        kind: "opted_in",
        source: "web_form",
        labelId: ctx.labelId,
        evidence: { ...ctx.evidence, formId: `interest:${ctx.pageSlug}`, note: `Interest page ${ctx.pageSlug}: keep me updated (this topic only)` },
      });
    },
  };
}

/**
 * "Keep me updated" from someone who had opted out: re-subscribe them to
 * THIS topic (label) only. Never touches complaint / bounce-threshold rows
 * or email_suppressions (callers check isSuppressed first).
 *
 * 1. Drop their opt-out for this label (unsubscribes row with this label_id).
 * 2. If they had opted out of everything (global row, or marketing_status
 *    'unsubscribed_all' / 'pending'), keep that true for every OTHER label:
 *    write a per-label opt-out for each label they still hold (046's trigger
 *    takes those labels off), then lift the global row and set
 *    marketing_status back to 'subscribed'. They are then mailable for this
 *    topic and nothing else; FFSA News etc. would need their own sign-up.
 *
 * Must run BEFORE the page label is added: an unsubscribes row for the
 * label would make the audience skip them, and the trigger in step 2 would
 * remove it.
 */
export async function applyTopicOnlyResubscribe(admin: Client, contactId: string, ctx: TopicConsentContext) {
  const protectedList = `(${PROTECTED_UNSUBSCRIBE_SOURCES.join(",")})`;
  await admin
    .from("unsubscribes")
    .delete()
    .eq("contact_id", contactId)
    .eq("label_id", ctx.labelId)
    .not("source", "in", protectedList);

  const { data: contact } = await admin.from("contacts").select("marketing_status").eq("id", contactId).maybeSingle();
  const { data: globalRow } = await admin
    .from("unsubscribes")
    .select("id, source")
    .eq("contact_id", contactId)
    .is("label_id", null)
    .maybeSingle();
  const status = contact?.marketing_status as string | undefined;
  const optedOutOfAll = !!globalRow || status === "unsubscribed_all" || status === "pending";
  if (!optedOutOfAll) return;
  if (globalRow && (PROTECTED_UNSUBSCRIBE_SOURCES as readonly string[]).includes(globalRow.source)) return;

  const { data: held } = await admin.from("contact_labels").select("label_id").eq("contact_id", contactId);
  const others = ((held ?? []) as { label_id: string }[]).map((r) => r.label_id).filter((id) => id !== ctx.labelId);
  if (others.length) {
    // Plain insert of the missing ones: the per-label unique index is
    // partial (label_id IS NOT NULL), which PostgREST's on_conflict can't use.
    const { data: existing } = await admin
      .from("unsubscribes")
      .select("label_id")
      .eq("contact_id", contactId)
      .in("label_id", others);
    const have = new Set(((existing ?? []) as { label_id: string }[]).map((r) => r.label_id));
    const missing = others.filter((id) => !have.has(id));
    if (missing.length) {
      await admin.from("unsubscribes").insert(
        missing.map((label_id) => ({
          contact_id: contactId,
          label_id,
          source: "staff_manual",
          reason: `kept opted out: re-subscribed to one topic via interest page ${ctx.pageSlug}`,
        }))
      );
    }
  }
  if (globalRow) await admin.from("unsubscribes").delete().eq("id", globalRow.id);
  await admin.from("contacts").update({ marketing_status: "subscribed" }).eq("id", contactId);
}
