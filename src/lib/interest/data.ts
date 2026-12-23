// FFSA Hub — interest sign-up pages: ALL database access lives here.
//
// Schema: Hub Data's migration 510 (#859, docs/contracts/comms-interest-pages.md):
//   comms_interest_pages, comms_interest_signups, v_comms_interest_pages_public.
// The contact side (contacts, contact_labels, unsubscribes, consent_events,
// email_suppressions) is existing schema.
//
// Every query runs with the service-role client: anon has no grant on the
// base tables, and staff routes check canManageComms before calling in.

import type {
  InterestAnswers,
  InterestFormDefinition,
  InterestPage,
  InterestSignup,
  PublicInterestPage,
} from "./contracts";
import { DEFAULT_INTEREST_FORM_DEFINITION } from "./contracts";
import { upsertContactWithDedup } from "@/services/contact-upsert";
import { addLabelToContact, findOrCreateLabel } from "@/services/labels";
import type { ConsentEvidence } from "@/lib/consent/record";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export const INTEREST_TABLES = {
  pages: "comms_interest_pages",
  signups: "comms_interest_signups",
  publicView: "v_comms_interest_pages_public",
} as const;

/**
 * contact_labels.added_via for every interest sign-up: "interest:<page slug>"
 * (contract §6 / §10 step 1; 511 also accepts the older exact "interest_page"
 * but new rows use the slug form). The first source wins on an existing label
 * row, so this is never updated afterwards.
 */
export function interestAddedVia(pageSlug: string): string {
  return `interest:${pageSlug}`;
}

const PAGE_SELECT =
  "id, slug, label_id, title, blurb, cover_image_url, form_definition, opens_at, closes_at, is_closed, created_at, updated_at, labels(name)";
const SIGNUP_SELECT =
  "id, page_id, contact_id, answers, keep_updated, consent_text, source, created_at, contacts(first_name, last_name, email, phone)";

// ── Types the service layer uses ──────────────────────────────

export type PageWrite = Partial<{
  slug: string;
  title: string;
  blurb: string | null;
  coverImageUrl: string | null;
  labelId: string;
  opensAt: string | null;
  closesAt: string | null;
  isClosed: boolean;
  formDefinition: InterestFormDefinition;
  createdBy: string | null;
}>;

export type SignupWrite = {
  pageId: string;
  contactId: string;
  answers: InterestAnswers;
  keepUpdated: boolean;
  consentText: string | null;
  source: string | null;
};

export type WriteResult<T> =
  | { ok: true; value: T }
  | { ok: false; reason: "conflict" | "not_found" | "error"; message?: string };

export type SignupCounts = { total: number; keepUpdated: number };

export interface InterestStore {
  listPages(): Promise<InterestPage[]>;
  getPageById(id: string): Promise<InterestPage | null>;
  getPageBySlug(slug: string): Promise<InterestPage | null>;
  /** Through v_comms_interest_pages_public: open pages only. */
  getOpenPublicPage(slug: string): Promise<PublicInterestPage | null>;
  insertPage(row: PageWrite): Promise<WriteResult<InterestPage>>;
  updatePage(id: string, patch: PageWrite): Promise<WriteResult<InterestPage>>;
  countSignups(pageIds: string[]): Promise<Map<string, SignupCounts>>;
  findSignup(pageId: string, contactId: string): Promise<InterestSignup | null>;
  /** conflict = (page, contact) already signed up (unique key). */
  insertSignup(row: SignupWrite): Promise<WriteResult<InterestSignup>>;
  /** Repeat sign-up that ticked: keep_updated = true (never back to false). */
  markKeepUpdated(id: string, consentText: string | null, source: string | null): Promise<void>;
  listSignups(pageId: string, range: { limit: number; offset: number }): Promise<{ signups: InterestSignup[]; total: number }>;
  /** Every sign-up for a page, oldest first (CSV export). */
  allSignups(pageId: string): Promise<InterestSignup[]>;
  labelExists(labelId: string): Promise<boolean>;
  findOrCreateTopicLabel(args: { slug: string; name: string; createdBy: string | null }): Promise<string | null>;
}

export type TopicConsentContext = {
  labelId: string;
  pageSlug: string;
  consentText: string | null;
  source: string | null;
  evidence: ConsentEvidence;
};

/**
 * The contact side. Real schema, existing helpers; behind an interface so
 * the submit flow is unit-testable.
 */
export interface InterestContactOps {
  /** Match on email, then phone (upsertContactWithDedup); create if new. No label. */
  upsertContact(input: {
    firstName: string;
    lastName: string;
    email: string | null;
    phone: string | null;
    /** Only used when a NEW contact is created; never changes an existing one. */
    newMarketingStatus: "subscribed" | "pending";
    source: string;
  }): Promise<{ contactId: string; created: boolean }>;
  /**
   * Why a tick can't take effect, or null when it can:
   *   "suppressed"        email_suppressions row, marketing_status 'bounced',
   *                       or a complaint / bounce_threshold unsubscribe
   *   "global_unsubscribe" a global unsubscribes row (label_id IS NULL) or
   *                       marketing_status 'unsubscribed_all'
   */
  consentBlock(contactId: string, emailNormalized: string | null): Promise<ConsentBlock>;
  /** Lift THIS topic's own opt-out only (see liftTopicOptOut). */
  liftTopicOptOut(contactId: string, ctx: TopicConsentContext): Promise<void>;
  /**
   * 'pending' → 'subscribed' ONLY for a contact the interest flow itself
   * created (source 'interest:%') and nothing has changed since. Any other
   * contact's marketing_status is never touched.
   */
  promoteInterestPending(contactId: string): Promise<void>;
  /**
   * Add the page label (insert-ignore: an existing label row keeps its
   * first added_via) with added_via "interest:<slug>".
   */
  addLabel(contactId: string, labelId: string, pageSlug: string): Promise<void>;
  /**
   * Design D (contract §10 step 4, 511): a globally unsubscribed contact who
   * ticked gets THIS topic only. Call AFTER the label is added and the
   * sign-up is saved. In order:
   *   1. eligibility: marketing_status 'subscribed' or 'unsubscribed_all'
   *      (never bounced / pending), else "not_eligible"
   *   2. probe contact_topic_optins; table missing (511 not applied) →
   *      "unavailable", NOTHING written (the caller records applied:false)
   *   3. insert the opted_in consent event (applied:true), keeping its id
   *   4. delete only THIS label's per-label unsubscribes row, if any
   *   5. insert contact_topic_optins (source 'interest:<slug>', that event id)
   *      ON CONFLICT DO NOTHING
   * Never changes marketing_status, never deletes the global unsubscribes
   * row, never writes opt-outs for other labels.
   */
  grantTopicOnly(contactId: string, ctx: TopicConsentContext): Promise<"granted" | "unavailable" | "not_eligible">;
  recordTopicOptIn(contactId: string, ctx: TopicConsentContext, outcome: { applied: boolean; reason?: string }): Promise<void>;
}

export type ConsentBlock = null | "suppressed" | "global_unsubscribe";

// ── Row mappers ───────────────────────────────────────────────

type Row = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : null);
const formOf = (v: unknown): InterestFormDefinition =>
  v && typeof v === "object" ? (v as InterestFormDefinition) : structuredClone(DEFAULT_INTEREST_FORM_DEFINITION);

export function pageFromRow(r: Row): InterestPage {
  const label = r.labels as { name?: string } | null | undefined;
  return {
    id: String(r.id),
    slug: String(r.slug),
    title: String(r.title ?? ""),
    blurb: str(r.blurb),
    coverImageUrl: str(r.cover_image_url),
    labelId: String(r.label_id ?? ""),
    labelName: label?.name ?? null,
    opensAt: str(r.opens_at),
    closesAt: str(r.closes_at),
    isClosed: r.is_closed === true,
    formDefinition: formOf(r.form_definition),
    createdAt: String(r.created_at ?? ""),
    updatedAt: String(r.updated_at ?? ""),
  };
}

const PAGE_COLUMN: Record<keyof PageWrite, string> = {
  slug: "slug",
  title: "title",
  blurb: "blurb",
  coverImageUrl: "cover_image_url",
  labelId: "label_id",
  opensAt: "opens_at",
  closesAt: "closes_at",
  isClosed: "is_closed",
  formDefinition: "form_definition",
  createdBy: "created_by",
};

function pageToRow(p: PageWrite): Row {
  const row: Row = {};
  for (const [k, v] of Object.entries(p)) {
    if (v !== undefined) row[PAGE_COLUMN[k as keyof PageWrite]] = v;
  }
  return row;
}

export function signupFromRow(r: Row): InterestSignup {
  const c = (r.contacts ?? {}) as { first_name?: string; last_name?: string; email?: string | null; phone?: string | null };
  const a = r.answers;
  return {
    id: String(r.id),
    pageId: String(r.page_id),
    contactId: String(r.contact_id),
    firstName: c.first_name ?? "",
    lastName: c.last_name ?? "",
    email: c.email ?? null,
    phone: c.phone ?? null,
    answers: a && typeof a === "object" && !Array.isArray(a) ? (a as InterestAnswers) : {},
    keepUpdated: r.keep_updated === true,
    consentText: str(r.consent_text),
    source: str(r.source),
    createdAt: String(r.created_at ?? ""),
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
      const { data, error } = await pages().select(PAGE_SELECT).order("created_at", { ascending: false });
      if (error) throw new Error(errMsg(error));
      return ((data ?? []) as Row[]).map(pageFromRow);
    },
    async getPageById(id) {
      const { data } = await pages().select(PAGE_SELECT).eq("id", id).maybeSingle();
      return data ? pageFromRow(data) : null;
    },
    async getPageBySlug(slug) {
      const { data } = await pages().select(PAGE_SELECT).eq("slug", slug).maybeSingle();
      return data ? pageFromRow(data) : null;
    },
    async getOpenPublicPage(slug) {
      const { data } = await admin
        .from(INTEREST_TABLES.publicView)
        .select("slug, title, blurb, cover_image_url, form_definition, opens_at, closes_at")
        .eq("slug", slug)
        .maybeSingle();
      if (!data) return null;
      return {
        state: "open",
        slug: data.slug,
        title: data.title,
        blurb: data.blurb ?? null,
        coverImageUrl: data.cover_image_url ?? null,
        opensAt: data.opens_at ?? null,
        closesAt: data.closes_at ?? null,
        formDefinition: formOf(data.form_definition),
      };
    },
    insertPage(row) {
      return writePage(pages().insert(pageToRow(row)).select(PAGE_SELECT).single());
    },
    updatePage(id, patch) {
      // updated_at is set by 510's trigger.
      return writePage(pages().update(pageToRow(patch)).eq("id", id).select(PAGE_SELECT).maybeSingle());
    },
    async countSignups(pageIds) {
      const out = new Map<string, SignupCounts>();
      for (const id of pageIds) out.set(id, { total: 0, keepUpdated: 0 });
      if (pageIds.length === 0) return out;
      // One narrow select; fine at sign-up-page scale. Swap for a Data view
      // or RPC if the counts get large.
      const { data, error } = await signups().select("page_id, keep_updated").in("page_id", pageIds);
      if (error) throw new Error(errMsg(error));
      for (const r of (data ?? []) as Row[]) {
        const c = out.get(String(r.page_id));
        if (!c) continue;
        c.total += 1;
        if (r.keep_updated === true) c.keepUpdated += 1;
      }
      return out;
    },
    async findSignup(pageId, contactId) {
      const { data } = await signups().select(SIGNUP_SELECT).eq("page_id", pageId).eq("contact_id", contactId).maybeSingle();
      return data ? signupFromRow(data) : null;
    },
    async insertSignup(row) {
      const { data, error } = await signups()
        .insert({
          page_id: row.pageId,
          contact_id: row.contactId,
          answers: row.answers,
          keep_updated: row.keepUpdated,
          consent_text: row.consentText,
          source: row.source,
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
    async markKeepUpdated(id, consentText, source) {
      const patch: Row = { keep_updated: true, consent_text: consentText };
      if (source) patch.source = source;
      await signups().update(patch).eq("id", id);
    },
    async listSignups(pageId, { limit, offset }) {
      const { data, error, count } = await signups()
        .select(SIGNUP_SELECT, { count: "exact" })
        .eq("page_id", pageId)
        .order("created_at", { ascending: false })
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
          .eq("page_id", pageId)
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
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
          // Only used on create: the matched path (overrideContact /
          // enrichContact) never touches marketing_status, so an existing
          // contact keeps whatever they had.
          marketing_status: input.newMarketingStatus,
        },
        labelId: null,
        addedVia: input.source,
        userId: null,
        source: input.source,
        reviewSource: { type: "form", id: null },
      });
      if (error || !data) throw new Error(`contact upsert failed: ${errMsg(error)}`);
      // comms_interest_signups.contact_id is NOT NULL.
      if (data.action === "queued_for_review") throw new Error("contact upsert queued for review");
      return { contactId: data.contactId, created: data.action === "created" };
    },

    async consentBlock(contactId, emailNormalized) {
      if (emailNormalized) {
        const { data: supp } = await admin
          .from("email_suppressions")
          .select("reason")
          .eq("email_normalized", emailNormalized)
          .limit(1)
          .maybeSingle();
        if (supp) return "suppressed";
      }
      const { data: c } = await admin.from("contacts").select("marketing_status").eq("id", contactId).maybeSingle();
      if (c?.marketing_status === "bounced") return "suppressed";
      const { data: blocked } = await admin
        .from("unsubscribes")
        .select("id")
        .eq("contact_id", contactId)
        .in("source", [...PROTECTED_UNSUBSCRIBE_SOURCES])
        .limit(1)
        .maybeSingle();
      if (blocked) return "suppressed";
      if (c?.marketing_status === "unsubscribed_all") return "global_unsubscribe";
      const { data: global } = await admin
        .from("unsubscribes")
        .select("id")
        .eq("contact_id", contactId)
        .is("label_id", null)
        .limit(1)
        .maybeSingle();
      return global ? "global_unsubscribe" : null;
    },

    async promoteInterestPending(contactId) {
      await admin
        .from("contacts")
        .update({ marketing_status: "subscribed" })
        .eq("id", contactId)
        .eq("marketing_status", "pending")
        .like("source", "interest:%");
    },

    async liftTopicOptOut(contactId, ctx) {
      await liftTopicOptOut(admin, contactId, ctx);
    },

    async addLabel(contactId, labelId, pageSlug) {
      const { error } = await addLabelToContact(admin, {
        contact_id: contactId,
        label_id: labelId,
        added_via: interestAddedVia(pageSlug),
      });
      if (error) throw new Error(`label add failed: ${errMsg(error)}`);
    },

    async grantTopicOnly(contactId, ctx) {
      const { data: c } = await admin.from("contacts").select("marketing_status").eq("id", contactId).maybeSingle();
      if (c?.marketing_status !== "subscribed" && c?.marketing_status !== "unsubscribed_all") return "not_eligible";

      // 511 not applied yet → no allow row can exist; write nothing at all.
      const probe = await admin.from(TOPIC_OPTINS_TABLE).select("contact_id").limit(1);
      if (probe.error) {
        if (isMissingTable(probe.error)) return "unavailable";
        throw new Error(`topic opt-in probe failed: ${errMsg(probe.error)}`);
      }

      const eventId = await insertConsentEvent(admin, contactId, ctx, { applied: true });
      if (!eventId) throw new Error("consent event not recorded");

      await liftTopicOptOut(admin, contactId, ctx);

      const { error } = await admin
        .from(TOPIC_OPTINS_TABLE)
        .upsert(
          { contact_id: contactId, label_id: ctx.labelId, source: interestAddedVia(ctx.pageSlug), consent_event_id: eventId },
          { onConflict: "contact_id,label_id", ignoreDuplicates: true }
        );
      if (error) {
        // The event above is append-only and already says applied:true, so
        // don't pretend this didn't happen: surface it loudly.
        if (isMissingTable(error)) return "unavailable";
        throw new Error(`topic opt-in insert failed: ${errMsg(error)}`);
      }
      return "granted";
    },

    async recordTopicOptIn(contactId, ctx, outcome) {
      await insertConsentEvent(admin, contactId, ctx, outcome);
    },
  };
}

export const TOPIC_OPTINS_TABLE = "contact_topic_optins";

/** Table-not-found from Postgres (42P01) or PostgREST's schema cache (PGRST205). */
export function isMissingTable(e: unknown): boolean {
  const x = e as { code?: string; message?: string } | null;
  if (!x) return false;
  if (x.code === "42P01" || x.code === "PGRST205") return true;
  return /relation .*does not exist|could not find the table/i.test(x.message ?? "");
}

/**
 * The opted_in consent event (contract §6 step 4). Returns its id, or null
 * when it couldn't be written (best-effort, like recordConsentEvent: losing
 * the log row must not fail the sign-up). consent_events is append-only, so
 * `applied` is decided before the row is written.
 */
async function insertConsentEvent(
  admin: Client,
  contactId: string,
  ctx: TopicConsentContext,
  outcome: { applied: boolean; reason?: string }
): Promise<string | null> {
  const evidence: Record<string, unknown> = {};
  for (const [k, v] of Object.entries({
    ...ctx.evidence,
    formId: `interest:${ctx.pageSlug}`,
    page_slug: ctx.pageSlug,
    src: ctx.source,
    consent_text: ctx.consentText,
    applied: outcome.applied,
    ...(outcome.reason ? { reason: outcome.reason } : {}),
  })) {
    if (v !== undefined && v !== null && v !== "") evidence[k] = v;
  }
  try {
    const { data, error } = await admin
      .from("consent_events")
      .insert({
        contact_id: contactId,
        kind: "opted_in",
        source: "web_form",
        label_id: ctx.labelId,
        evidence,
      })
      .select("id")
      .single();
    if (error) return null;
    return (data as { id?: string } | null)?.id ?? null;
  } catch {
    return null;
  }
}

/**
 * "Keep me updated" ticked by someone who had opted out of THIS topic:
 * delete that one per-label opt-out (unsubscribes row with this label_id).
 * No trigger fires on an unsubscribes DELETE, so nothing else changes.
 *
 * Deliberately narrow (Lead + Hub Data proposal §7, 10 Dec 2026):
 *   - never touches a global opt-out (label_id IS NULL),
 *   - never changes contacts.marketing_status,
 *   - never writes opt-outs for the contact's other labels,
 *   - never touches complaint / bounce-threshold rows or email_suppressions.
 */
export async function liftTopicOptOut(admin: Client, contactId: string, ctx: Pick<TopicConsentContext, "labelId">) {
  await admin
    .from("unsubscribes")
    .delete()
    .eq("contact_id", contactId)
    .eq("label_id", ctx.labelId)
    .not("source", "in", `(${PROTECTED_UNSUBSCRIBE_SOURCES.join(",")})`);
}
