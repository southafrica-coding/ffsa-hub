// In-memory fakes for the interest-page unit tests (no database).
import type { InterestPage, InterestSignup, PublicInterestPage } from "./contracts";
import { DEFAULT_INTEREST_FORM_DEFINITION } from "./contracts";
import type { InterestContactOps, InterestStore, PageWrite, SignupWrite, TopicConsentContext } from "./data";
import { pageState } from "./submit";

export function makePage(over: Partial<InterestPage> = {}): InterestPage {
  return {
    id: "page-1",
    slug: "outreach-2027",
    title: "Outreach 2027",
    blurb: null,
    coverImageUrl: null,
    labelId: "label-topic",
    labelName: "Outreach 2027",
    opensAt: null,
    closesAt: null,
    isClosed: false,
    formDefinition: structuredClone(DEFAULT_INTEREST_FORM_DEFINITION),
    createdAt: "2026-12-01T08:00:00.000Z",
    updatedAt: "2026-12-01T08:00:00.000Z",
    ...over,
  };
}

type StoredSignup = InterestSignup;

export class FakeStore implements InterestStore {
  pages: InterestPage[] = [];
  signups: StoredSignup[] = [];
  labels = new Set<string>(["11111111-1111-4111-8111-111111111111"]);
  createdLabels: { slug: string; name: string }[] = [];
  writes: { id?: string; patch: PageWrite }[] = [];
  clock = () => "2026-12-10T08:00:00.000Z";
  nowMs = Date.parse("2026-12-10T08:00:00.000Z");
  private n = 0;

  async listPages() {
    return [...this.pages];
  }
  async getPageById(id: string) {
    return this.pages.find((p) => p.id === id) ?? null;
  }
  async getPageBySlug(slug: string) {
    return this.pages.find((p) => p.slug === slug) ?? null;
  }
  async getOpenPublicPage(slug: string): Promise<PublicInterestPage | null> {
    const p = this.pages.find((x) => x.slug === slug);
    if (!p || pageState(p, this.nowMs) !== "open") return null;
    return {
      state: "open",
      slug: p.slug,
      title: p.title,
      blurb: p.blurb,
      coverImageUrl: p.coverImageUrl,
      opensAt: p.opensAt,
      closesAt: p.closesAt,
      formDefinition: p.formDefinition,
    };
  }
  async insertPage(row: PageWrite) {
    this.writes.push({ patch: row });
    if (this.pages.some((p) => p.slug === row.slug)) return { ok: false as const, reason: "conflict" as const };
    const page = makePage({
      id: `page-${++this.n + 100}`,
      slug: row.slug!,
      title: row.title!,
      blurb: row.blurb ?? null,
      coverImageUrl: row.coverImageUrl ?? null,
      labelId: row.labelId!,
      opensAt: row.opensAt ?? null,
      closesAt: row.closesAt ?? null,
      isClosed: row.isClosed ?? false,
      formDefinition: row.formDefinition ?? structuredClone(DEFAULT_INTEREST_FORM_DEFINITION),
    });
    this.pages.push(page);
    return { ok: true as const, value: page };
  }
  async updatePage(id: string, patch: PageWrite) {
    this.writes.push({ id, patch });
    const p = this.pages.find((x) => x.id === id);
    if (!p) return { ok: false as const, reason: "not_found" as const };
    const { createdBy: _c, ...rest } = patch;
    void _c;
    Object.assign(p, rest);
    return { ok: true as const, value: { ...p } };
  }
  async countSignups(ids: string[]) {
    const m = new Map<string, { total: number; keepUpdated: number }>();
    for (const id of ids) {
      const s = this.signups.filter((x) => x.pageId === id);
      m.set(id, { total: s.length, keepUpdated: s.filter((x) => x.keepUpdated).length });
    }
    return m;
  }
  async findSignup(pageId: string, contactId: string) {
    return this.signups.find((s) => s.pageId === pageId && s.contactId === contactId) ?? null;
  }
  async insertSignup(row: SignupWrite) {
    if (this.signups.some((s) => s.pageId === row.pageId && s.contactId === row.contactId)) {
      return { ok: false as const, reason: "conflict" as const };
    }
    const s: StoredSignup = {
      id: `signup-${++this.n}`,
      pageId: row.pageId,
      contactId: row.contactId,
      firstName: "",
      lastName: "",
      email: null,
      phone: null,
      answers: row.answers,
      keepUpdated: row.keepUpdated,
      consentText: row.consentText,
      source: row.source,
      createdAt: this.clock(),
    };
    this.signups.push(s);
    return { ok: true as const, value: s };
  }
  async markKeepUpdated(id: string, consentText: string | null, source: string | null) {
    const s = this.signups.find((x) => x.id === id)!;
    s.keepUpdated = true;
    s.consentText = consentText;
    if (source) s.source = source;
  }
  async listSignups(pageId: string, { limit, offset }: { limit: number; offset: number }) {
    const all = this.signups.filter((s) => s.pageId === pageId).reverse();
    return { signups: all.slice(offset, offset + limit), total: all.length };
  }
  async allSignups(pageId: string) {
    return this.signups.filter((s) => s.pageId === pageId);
  }
  async labelExists(id: string) {
    return this.labels.has(id);
  }
  async findOrCreateTopicLabel(args: { slug: string; name: string }) {
    this.createdLabels.push(args);
    return `label-${args.slug}`;
  }
}

export class FakeContacts implements InterestContactOps {
  calls: { op: string; args: unknown[] }[] = [];
  existing = new Map<string, string>(); // email → contactId
  suppressed = new Set<string>();
  failUpsert = false;
  private n = 0;

  async upsertContact(input: Parameters<InterestContactOps["upsertContact"]>[0]) {
    this.calls.push({ op: "upsertContact", args: [input] });
    if (this.failUpsert) throw new Error("boom");
    const key = input.email ?? `phone:${input.phone}`;
    const hit = this.existing.get(key);
    if (hit) return { contactId: hit, created: false };
    const id = `contact-${++this.n}`;
    this.existing.set(key, id);
    return { contactId: id, created: true };
  }
  globalUnsub = new Set<string>();
  async consentBlock(contactId: string) {
    this.calls.push({ op: "consentBlock", args: [contactId] });
    if (this.suppressed.has(contactId)) return "suppressed" as const;
    if (this.globalUnsub.has(contactId)) return "global_unsubscribe" as const;
    return null;
  }
  async promoteInterestPending(contactId: string) {
    this.calls.push({ op: "promoteInterestPending", args: [contactId] });
  }
  async liftTopicOptOut(contactId: string, ctx: TopicConsentContext) {
    this.calls.push({ op: "liftTopicOptOut", args: [contactId, ctx] });
  }
  grant: "granted" | "unavailable" | "not_eligible" = "granted";
  async grantTopicOnly(contactId: string, ctx: TopicConsentContext) {
    this.calls.push({ op: "grantTopicOnly", args: [contactId, ctx] });
    return this.grant;
  }
  async addLabel(contactId: string, labelId: string, pageSlug: string) {
    this.calls.push({ op: "addLabel", args: [contactId, labelId, pageSlug] });
  }
  async recordTopicOptIn(contactId: string, ctx: TopicConsentContext, outcome: { applied: boolean; reason?: string }) {
    this.calls.push({ op: "recordTopicOptIn", args: [contactId, ctx, outcome] });
  }
  ops() {
    return this.calls.map((c) => c.op);
  }
  call(op: string) {
    return this.calls.find((c) => c.op === op);
  }
}
