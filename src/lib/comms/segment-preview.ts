// Wave 4 (Comms): segment preview for POST /api/communications/segments/preview.
//
// Rule shape follows Hub Data's #860 contract (docs/contracts/comms-segments.md,
// migration 505): leaves {"type":"has_label","label_id"}, {"type":"in_list","list_id"},
// {"type":"in_country","countries":[...]}, groups {"op":"and"|"or","rules":[...]}
// and {"op":"not","rule":...}. This module adds preview-only leaves that 505
// does not store: status, consent_status, campus. Unknown keys are rejected,
// like 505.
//
// #860/#863 are not merged into feat/departments-services, so the preview is
// evaluated here against the tables that exist today (contacts, contact_labels,
// contact_list_members, unsubscribes, email_suppressions) with the caller's own
// session, so contacts RLS decides what the caller can count. When 505 lands,
// segment_members_preview can replace the rule evaluation without changing the
// response shape.
//
// Consent (PR #895 review M1): mirrors prod v_campaign_audience (migrations 234 +
// 511), checked in the #860 breakdown order:
//   no_email, suppressed, unsubscribed (global), not_subscribed,
//   unsubscribed_label, interest_topic_unconsented.
// Label rules behave like campaign labels: a membership only counts when the
// contact has not unsubscribed from THAT label and is not an unticked interest
// sign-up for it. A contact reached through labels and not through a list is
// excluded when none of those label memberships counts. Only a satisfied LIST
// condition is "reached another way" (#860: a list, segment or hand-pick path
// still includes someone who unsubscribed from a label). Narrowing filters
// (status, consent status, campus/city, country, NOT) only narrow the audience
// and never switch the label consent rules off (PR #895 v2 review M1). The same
// rule decides the 511 topic-only allow: a globally unsubscribed contact with a
// valid topic-only opt-in (contact_topic_optins) for a counting label is included.

export const SEGMENT_PREVIEW_SAMPLE_SIZE = 10;
const MAX_DEPTH = 5;
const MAX_GROUP = 50;
/** S6: cap on the whole tree (depth <= 5 and 50 per group alone allow millions of nodes). */
export const MAX_TOTAL_NODES = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const CONTACT_STATUSES = ["active", "inactive", "archived"] as const;
export const MARKETING_STATUSES = ["subscribed", "unsubscribed_all", "bounced", "pending"] as const;
/** Preview leaves that migration 505 cannot store. */
export const PREVIEW_ONLY_LEAF_TYPES = ["status", "consent_status", "campus"] as const;

export type SegmentLeaf =
  | { type: "has_label"; label_id: string }
  | { type: "in_list"; list_id: string }
  | { type: "in_country"; countries: string[] }
  | { type: "status"; values: string[] }
  | { type: "consent_status"; values: string[] }
  | { type: "campus"; values: string[] };

export type SegmentRule =
  | SegmentLeaf
  | { op: "and" | "or"; rules: SegmentRule[] }
  | { op: "not"; rule: SegmentRule };

export type RulesNormalized = { op: "and" | "or"; rules: SegmentRule[] };

export type NormalizeResult =
  | { ok: true; rules: RulesNormalized; usesPreviewOnlyLeaves: boolean }
  | { ok: false; error: string; fieldErrors: Record<string, string> };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

function onlyKeys(o: Obj, allowed: string[]): string | null {
  const extra = Object.keys(o).find((k) => !allowed.includes(k));
  return extra ?? null;
}

function stringList(v: unknown, allowed?: readonly string[]): string[] | null {
  const arr = typeof v === "string" ? [v] : v;
  if (!Array.isArray(arr) || arr.length < 1 || arr.length > 50) return null;
  const out: string[] = [];
  for (const item of arr) {
    if (typeof item !== "string" || !item.trim() || item.length > 200) return null;
    const value = item.trim();
    if (allowed && !allowed.includes(value)) return null;
    if (!out.includes(value)) out.push(value);
  }
  return out;
}

class RuleError extends Error {}

function leaf(o: Obj): SegmentLeaf {
  switch (o.type) {
    case "has_label": {
      const extra = onlyKeys(o, ["type", "label_id"]);
      if (extra) throw new RuleError('Unknown key "' + extra + '" in has_label.');
      if (typeof o.label_id !== "string" || !UUID.test(o.label_id)) throw new RuleError("has_label needs a label_id uuid.");
      return { type: "has_label", label_id: o.label_id.toLowerCase() };
    }
    case "in_list": {
      const extra = onlyKeys(o, ["type", "list_id"]);
      if (extra) throw new RuleError('Unknown key "' + extra + '" in in_list.');
      if (typeof o.list_id !== "string" || !UUID.test(o.list_id)) throw new RuleError("in_list needs a list_id uuid.");
      return { type: "in_list", list_id: o.list_id.toLowerCase() };
    }
    case "in_country": {
      const extra = onlyKeys(o, ["type", "countries"]);
      if (extra) throw new RuleError('Unknown key "' + extra + '" in in_country.');
      const countries = stringList(o.countries);
      if (!countries) throw new RuleError("in_country needs 1 to 50 country names.");
      return { type: "in_country", countries };
    }
    case "status": {
      const extra = onlyKeys(o, ["type", "values"]);
      if (extra) throw new RuleError('Unknown key "' + extra + '" in status.');
      const values = stringList(o.values, CONTACT_STATUSES);
      if (!values) throw new RuleError("status needs values from active, inactive, archived.");
      return { type: "status", values };
    }
    case "consent_status": {
      const extra = onlyKeys(o, ["type", "values"]);
      if (extra) throw new RuleError('Unknown key "' + extra + '" in consent_status.');
      const values = stringList(o.values, MARKETING_STATUSES);
      if (!values) throw new RuleError("consent_status needs values from subscribed, unsubscribed_all, bounced, pending.");
      return { type: "consent_status", values };
    }
    case "campus": {
      const extra = onlyKeys(o, ["type", "values"]);
      if (extra) throw new RuleError('Unknown key "' + extra + '" in campus.');
      const values = stringList(o.values);
      if (!values) throw new RuleError("campus needs 1 to 50 campus or city names.");
      return { type: "campus", values };
    }
    default:
      throw new RuleError("Unknown rule type " + JSON.stringify(o.type ?? null) + ".");
  }
}

type Budget = { nodes: number };

function rule(v: unknown, depth: number, budget: Budget = { nodes: 0 }): SegmentRule {
  if (!isObj(v)) throw new RuleError("Each rule must be an object.");
  budget.nodes++;
  if (budget.nodes > MAX_TOTAL_NODES) throw new RuleError("A segment can have at most " + MAX_TOTAL_NODES + " rules in total.");
  if (depth > MAX_DEPTH) throw new RuleError("Rules can be nested at most " + MAX_DEPTH + " levels.");
  if ("op" in v) {
    if (v.op === "not") {
      const extra = onlyKeys(v, ["op", "rule"]);
      if (extra) throw new RuleError('Unknown key "' + extra + '" in not.');
      return { op: "not", rule: rule(v.rule, depth + 1, budget) };
    }
    if (v.op === "and" || v.op === "or") {
      const extra = onlyKeys(v, ["op", "rules"]);
      if (extra) throw new RuleError('Unknown key "' + extra + '" in ' + v.op + ".");
      if (!Array.isArray(v.rules) || v.rules.length < 1 || v.rules.length > MAX_GROUP) {
        throw new RuleError("A group holds 1 to " + MAX_GROUP + " rules.");
      }
      return { op: v.op, rules: v.rules.map((r) => rule(r, depth + 1, budget)) };
    }
    throw new RuleError("op must be and, or or not.");
  }
  return leaf(v);
}

function hasPreviewOnly(r: SegmentRule): boolean {
  if ("op" in r) return r.op === "not" ? hasPreviewOnly(r.rule) : r.rules.some(hasPreviewOnly);
  return (PREVIEW_ONLY_LEAF_TYPES as readonly string[]).includes(r.type);
}

/**
 * Accepts either a #860 rule tree ({ rule } or { rules } as a group) or the
 * flat builder form { match: "all"|"any", labelIds, listIds, statuses,
 * consentStatuses, campuses, countries }. Both normalise to one top-level
 * and/or group.
 */
export function normalizeSegmentRules(body: unknown): NormalizeResult {
  try {
    if (!isObj(body)) throw new RuleError("Send a JSON object.");
    const matchRaw = body.match ?? body.matchMode ?? "all";
    if (matchRaw !== "all" && matchRaw !== "any") throw new RuleError('match must be "all" or "any".');
    const topOp: "and" | "or" = matchRaw === "any" ? "or" : "and";

    const budget: Budget = { nodes: 0 };
    let normalized: RulesNormalized;
    if ("rule" in body) {
      const extra = onlyKeys(body, ["rule", "match", "matchMode", "sampleSize"]);
      if (extra) throw new RuleError('Unknown key "' + extra + '".');
      const r = rule(body.rule, 1, budget);
      normalized = "op" in r && r.op !== "not" ? r : { op: "and", rules: [r] };
    } else if ("rules" in body && Array.isArray(body.rules) && body.rules.some((r) => isObj(r) && ("op" in r || "type" in r))) {
      const extra = onlyKeys(body, ["rules", "match", "matchMode", "sampleSize"]);
      if (extra) throw new RuleError('Unknown key "' + extra + '".');
      normalized = rule({ op: topOp, rules: body.rules }, 1, budget) as RulesNormalized;
    } else {
      const extra = onlyKeys(body, ["rules", "match", "matchMode", "sampleSize", "labelIds", "listIds", "statuses", "consentStatuses", "campuses", "countries"]);
      if (extra) throw new RuleError('Unknown key "' + extra + '".');
      const flat = isObj(body.rules) ? body.rules : body;
      if (flat !== body) {
        const e2 = onlyKeys(flat, ["labelIds", "listIds", "statuses", "consentStatuses", "campuses", "countries"]);
        if (e2) throw new RuleError('Unknown key "' + e2 + '" in rules.');
      }
      const leaves: SegmentLeaf[] = [];
      const ids = (v: unknown, name: string): string[] => {
        if (v == null) return [];
        const list = stringList(v);
        if (!list || list.some((id) => !UUID.test(id))) throw new RuleError(name + " must be uuids.");
        return list.map((id) => id.toLowerCase());
      };
      for (const id of ids(flat.labelIds, "labelIds")) leaves.push({ type: "has_label", label_id: id });
      for (const id of ids(flat.listIds, "listIds")) leaves.push({ type: "in_list", list_id: id });
      if (flat.statuses != null) leaves.push(leaf({ type: "status", values: flat.statuses }));
      if (flat.consentStatuses != null) leaves.push(leaf({ type: "consent_status", values: flat.consentStatuses }));
      if (flat.campuses != null) leaves.push(leaf({ type: "campus", values: flat.campuses }));
      if (flat.countries != null) leaves.push(leaf({ type: "in_country", countries: flat.countries }));
      if (leaves.length === 0) throw new RuleError("Add at least one rule.");
      if (leaves.length > MAX_GROUP) throw new RuleError("A group holds 1 to " + MAX_GROUP + " rules.");
      if (leaves.length + 1 > MAX_TOTAL_NODES) throw new RuleError("A segment can have at most " + MAX_TOTAL_NODES + " rules in total.");
      normalized = { op: topOp, rules: leaves };
    }
    return { ok: true, rules: normalized, usesPreviewOnlyLeaves: hasPreviewOnly(normalized) };
  } catch (err) {
    if (err instanceof RuleError) return { ok: false, error: err.message, fieldErrors: { rules: err.message } };
    throw err;
  }
}

/* ------------------------------ evaluation ----------------------------- */

export type PreviewContact = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  email_normalized: string | null;
  marketing_status: string | null;
  status: string | null;
  city: string | null;
  country: string | null;
};

export type LabelMemberRow = { label_id: string; contact_id: string; added_via?: string | null };
export type LabelUnsubscribeRow = { contact_id: string; label_id: string };

export type InterestSignupRow = { contact_id: string; page_id: string; keep_updated: boolean | null };
export type InterestPageRow = { id: string; label_id: string | null };
export type ConsentEventRow = { contact_id: string; at: string; kind: string; label_id: string | null };
export type TopicOptinRow = { contact_id: string; label_id: string; granted_at: string };
export type UnsubscribeSourceRow = { contact_id: string; source: string | null };

/** Migration 511 data. Null when 510/511 tables are not present (guard not applied). */
export type InterestGuardData = {
  signups: InterestSignupRow[];
  pages: InterestPageRow[];
  consentEvents: ConsentEventRow[];
  topicOptins: TopicOptinRow[];
  unsubscribeSources: UnsubscribeSourceRow[];
};

export type SegmentDataSource = {
  contacts(): Promise<PreviewContact[]>;
  labelMembers(labelIds: string[]): Promise<LabelMemberRow[]>;
  listMembers(listIds: string[]): Promise<Array<{ list_id: string; contact_id: string }>>;
  globalUnsubscribes(): Promise<string[]>;
  /** Per-label (topic) unsubscribes: unsubscribes.label_id IS NOT NULL. */
  labelUnsubscribes(labelIds: string[]): Promise<LabelUnsubscribeRow[]>;
  suppressedEmails(): Promise<string[]>;
  interestGuard(labelIds: string[]): Promise<InterestGuardData | null>;
};

const fold = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();

function collect(r: SegmentRule, labels: Set<string>, lists: Set<string>) {
  if ("op" in r) {
    if (r.op === "not") collect(r.rule, labels, lists);
    else r.rules.forEach((x) => collect(x, labels, lists));
    return;
  }
  if (r.type === "has_label") labels.add(r.label_id);
  if (r.type === "in_list") lists.add(r.list_id);
}

type Ctx = {
  labels: Map<string, Set<string>>;
  lists: Map<string, Set<string>>;
};

function matches(r: SegmentRule, c: PreviewContact, ctx: Ctx): boolean {
  if ("op" in r) {
    if (r.op === "not") return !matches(r.rule, c, ctx);
    return r.op === "and" ? r.rules.every((x) => matches(x, c, ctx)) : r.rules.some((x) => matches(x, c, ctx));
  }
  switch (r.type) {
    case "has_label":
      return ctx.labels.get(r.label_id)?.has(c.id) ?? false;
    case "in_list":
      return ctx.lists.get(r.list_id)?.has(c.id) ?? false;
    case "in_country":
      return r.countries.some((x) => fold(x) === fold(c.country));
    case "status":
      return r.values.includes(c.status ?? "");
    case "consent_status":
      return r.values.includes(c.marketing_status ?? "");
    case "campus":
      // contacts has no campus column; campus is matched on city (case/space-insensitive).
      return r.values.some((x) => fold(x) === fold(c.city));
  }
}

/**
 * How a matching contact was reached: the labels of satisfied positive
 * has_label leaves, and whether a satisfied in_list leaf reached them.
 * Narrowing filters and satisfied NOTs contribute neither.
 */
type Reach = { labels: Set<string>; viaList: boolean };

function reach(r: SegmentRule, c: PreviewContact, ctx: Ctx): Reach | null {
  if ("op" in r) {
    if (r.op === "not") return matches(r.rule, c, ctx) ? null : { labels: new Set(), viaList: false };
    if (r.op === "and") {
      const out: Reach = { labels: new Set(), viaList: false };
      for (const child of r.rules) {
        const x = reach(child, c, ctx);
        if (!x) return null;
        x.labels.forEach((l) => out.labels.add(l));
        out.viaList ||= x.viaList;
      }
      return out;
    }
    // OR: a contact matched by a satisfied list branch is reached through that
    // list, even if a label branch also matched (#860 list path).
    const out: Reach = { labels: new Set(), viaList: false };
    let any = false;
    for (const child of r.rules) {
      const x = reach(child, c, ctx);
      if (!x) continue;
      any = true;
      x.labels.forEach((l) => out.labels.add(l));
      out.viaList ||= x.viaList;
    }
    return any ? out : null;
  }
  if (!matches(r, c, ctx)) return null;
  if (r.type === "has_label") return { labels: new Set([r.label_id]), viaList: false };
  if (r.type === "in_list") return { labels: new Set(), viaList: true };
  return { labels: new Set(), viaList: false };
}

/* ----------------------- 511 interest guard (in app) --------------------- */

const key = (contactId: string, labelId: string) => contactId + "|" + labelId;
const isInterestVia = (via: string | null | undefined) => via === "interest_page" || (typeof via === "string" && via.startsWith("interest:"));
const time = (v: string) => Date.parse(v);

type GuardIndex = {
  interestMembership: Set<string>;
  tickedSignup: Set<string>;
  events: Map<string, ConsentEventRow[]>;
  optins: Map<string, TopicOptinRow>;
  finalUnsubscribe: Set<string>;
};

function indexGuard(rows: LabelMemberRow[], data: InterestGuardData | null): GuardIndex | null {
  if (!data) return null;
  const idx: GuardIndex = { interestMembership: new Set(), tickedSignup: new Set(), events: new Map(), optins: new Map(), finalUnsubscribe: new Set() };
  for (const r of rows) if (isInterestVia(r.added_via)) idx.interestMembership.add(key(r.contact_id, r.label_id));
  const pageLabel = new Map(data.pages.map((p) => [p.id, p.label_id]));
  for (const s of data.signups) {
    const label = pageLabel.get(s.page_id);
    if (label && s.keep_updated) idx.tickedSignup.add(key(s.contact_id, label));
  }
  for (const e of data.consentEvents) {
    if (!idx.events.has(e.contact_id)) idx.events.set(e.contact_id, []);
    idx.events.get(e.contact_id)!.push(e);
  }
  for (const o of data.topicOptins) idx.optins.set(key(o.contact_id, o.label_id), o);
  for (const u of data.unsubscribeSources) if (u.source === "complaint" || u.source === "bounce_threshold") idx.finalUnsubscribe.add(u.contact_id);
  return idx;
}

/** Mirrors public.interest_topic_unconsented (511). */
function interestUnconsented(idx: GuardIndex | null, contactId: string, labelId: string): boolean {
  if (!idx) return false;
  const k = key(contactId, labelId);
  if (!idx.interestMembership.has(k)) return false;
  if (idx.tickedSignup.has(k)) return false;
  const events = idx.events.get(contactId) ?? [];
  const optedIn = events.some(
    (e) =>
      e.label_id === labelId &&
      (e.kind === "opted_in" || e.kind === "confirmed") &&
      !events.some(
        (w) =>
          time(w.at) > time(e.at) &&
          (((w.kind === "muted_topic" || w.kind === "unsubscribed" || w.kind === "objected" || w.kind === "deleted_request") && w.label_id === e.label_id) ||
            ((w.kind === "unsubscribed" || w.kind === "objected" || w.kind === "deleted_request") && w.label_id == null))
      )
  );
  return !optedIn;
}

/** Mirrors public.interest_topic_allowed (511) for a globally unsubscribed contact. */
function topicAllowed(idx: GuardIndex | null, c: PreviewContact, labelId: string): boolean {
  if (!idx) return false;
  const o = idx.optins.get(key(c.id, labelId));
  if (!o) return false;
  if (c.marketing_status !== "subscribed" && c.marketing_status !== "unsubscribed_all") return false;
  if (idx.finalUnsubscribe.has(c.id)) return false;
  const events = idx.events.get(c.id) ?? [];
  return !events.some(
    (w) =>
      time(w.at) >= time(o.granted_at) &&
      (((w.kind === "muted_topic" || w.kind === "unsubscribed" || w.kind === "objected" || w.kind === "deleted_request") && w.label_id === labelId) ||
        ((w.kind === "unsubscribed" || w.kind === "objected" || w.kind === "deleted_request") && w.label_id == null))
  );
}

export type ConsentExclusion = "no_email" | "suppressed" | "unsubscribed" | "not_subscribed" | "unsubscribed_label" | "interest_topic_unconsented";

export const CONSENT_EXCLUSIONS: readonly ConsentExclusion[] = ["no_email", "suppressed", "unsubscribed", "not_subscribed", "unsubscribed_label", "interest_topic_unconsented"];

export type ConsentContext = {
  globalUnsubscribed: ReadonlySet<string>;
  suppressed: ReadonlySet<string>;
  /** key(contact, label) for per-label unsubscribes. */
  labelUnsubscribed: ReadonlySet<string>;
  guard: GuardIndex | null;
};

export function consentExclusion(c: PreviewContact, reached: Reach | null, cx: ConsentContext): ConsentExclusion | null {
  if (!c.email || !c.email_normalized) return "no_email";
  if (cx.suppressed.has(c.email_normalized)) return "suppressed";

  // Label consent rules apply when the contact came in through labels and no
  // satisfied list condition reached them.
  const labelOnly = reached != null && !reached.viaList && reached.labels.size > 0;
  const labels = labelOnly ? [...reached!.labels] : [];
  const notUnsubscribedFromLabel = labels.filter((l) => !cx.labelUnsubscribed.has(key(c.id, l)));
  const counting = notUnsubscribedFromLabel.filter((l) => !interestUnconsented(cx.guard, c.id, l));

  const globallyOut = cx.globalUnsubscribed.has(c.id);
  if (globallyOut || c.marketing_status !== "subscribed") {
    // 511 topic-only allow: only through a label membership that itself counts.
    if (labelOnly && counting.some((l) => topicAllowed(cx.guard, c, l))) return null;
    if (globallyOut) return "unsubscribed";
    return "not_subscribed";
  }
  if (labelOnly && counting.length === 0) {
    return notUnsubscribedFromLabel.length === 0 ? "unsubscribed_label" : "interest_topic_unconsented";
  }
  return null;
}

export type SegmentPreview = {
  count: number;
  matchedCount: number;
  sampleContacts: Array<{ id: string; firstName: string | null; lastName: string | null; email: string | null }>;
  excludedByConsentCount: number;
  excludedByConsent: Record<ConsentExclusion, number>;
  /** False when the 510/511 interest tables are not available, so the interest guard was not applied. */
  interestGuardApplied: boolean;
  rulesNormalized: RulesNormalized;
};

export async function previewSegment(source: SegmentDataSource, rules: RulesNormalized, sampleSize = SEGMENT_PREVIEW_SAMPLE_SIZE): Promise<SegmentPreview> {
  const labelIds = new Set<string>();
  const listIds = new Set<string>();
  collect(rules, labelIds, listIds);
  const labels = [...labelIds];
  const [contacts, labelRows, listRows, unsub, labelUnsub, suppressedList, guardData] = await Promise.all([
    source.contacts(),
    labels.length ? source.labelMembers(labels) : Promise.resolve([] as LabelMemberRow[]),
    listIds.size ? source.listMembers([...listIds]) : Promise.resolve([]),
    source.globalUnsubscribes(),
    labels.length ? source.labelUnsubscribes(labels) : Promise.resolve([] as LabelUnsubscribeRow[]),
    source.suppressedEmails(),
    labels.length ? source.interestGuard(labels) : Promise.resolve(null),
  ]);
  const ctx: Ctx = { labels: new Map(), lists: new Map() };
  for (const r of labelRows) {
    if (!ctx.labels.has(r.label_id)) ctx.labels.set(r.label_id, new Set());
    ctx.labels.get(r.label_id)!.add(r.contact_id);
  }
  for (const r of listRows) {
    if (!ctx.lists.has(r.list_id)) ctx.lists.set(r.list_id, new Set());
    ctx.lists.get(r.list_id)!.add(r.contact_id);
  }
  const cx: ConsentContext = {
    globalUnsubscribed: new Set(unsub),
    suppressed: new Set(suppressedList),
    labelUnsubscribed: new Set(labelUnsub.map((u) => key(u.contact_id, u.label_id))),
    guard: indexGuard(labelRows, guardData),
  };

  const matched: Array<{ c: PreviewContact; reached: Reach | null }> = [];
  for (const c of contacts) {
    const reached = reach(rules, c, ctx);
    if (reached) matched.push({ c, reached });
  }
  const excludedByConsent = Object.fromEntries(CONSENT_EXCLUSIONS.map((k) => [k, 0])) as Record<ConsentExclusion, number>;
  const included: PreviewContact[] = [];
  for (const { c, reached } of matched) {
    const reason = consentExclusion(c, reached, cx);
    if (reason) excludedByConsent[reason]++;
    else included.push(c);
  }
  const sorted = [...included].sort(
    (a, b) => (a.last_name ?? "").localeCompare(b.last_name ?? "") || (a.first_name ?? "").localeCompare(b.first_name ?? "") || a.id.localeCompare(b.id)
  );
  return {
    count: included.length,
    matchedCount: matched.length,
    sampleContacts: sorted.slice(0, Math.max(0, Math.min(100, sampleSize))).map((c) => ({
      id: c.id,
      firstName: c.first_name,
      lastName: c.last_name,
      email: c.email,
    })),
    excludedByConsentCount: matched.length - included.length,
    excludedByConsent,
    interestGuardApplied: guardData != null,
    rulesNormalized: rules,
  };
}

/* ------------------------- Supabase data source ------------------------ */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

async function pageAll<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message?: string } | null }>): Promise<T[]> {
  const page = 1000;
  const all: T[] = [];
  for (let from = 0; ; from += page) {
    const { data, error } = await build(from, from + page - 1);
    if (error) throw new Error(error.message ?? "Could not read contacts");
    const rows = data ?? [];
    all.push(...rows);
    if (rows.length < page) break;
  }
  return all;
}

/** Reads with the caller's session client: contacts RLS filters what is counted. */
export function supabaseSegmentSource(supabase: Client): SegmentDataSource {
  return {
    contacts: () =>
      pageAll<PreviewContact>((from, to) =>
        supabase
          .from("contacts")
          .select("id, first_name, last_name, email, email_normalized, marketing_status, status, city, country")
          .order("id", { ascending: true })
          .range(from, to)
      ),
    labelMembers: (labelIds) =>
      pageAll((from, to) =>
        supabase.from("contact_labels").select("label_id, contact_id, added_via").in("label_id", labelIds).order("contact_id", { ascending: true }).order("label_id", { ascending: true }).range(from, to)
      ),
    listMembers: (listIds) =>
      pageAll((from, to) =>
        supabase.from("contact_list_members").select("list_id, contact_id").in("list_id", listIds).order("contact_id", { ascending: true }).order("list_id", { ascending: true }).range(from, to)
      ),
    globalUnsubscribes: async () =>
      (await pageAll<{ contact_id: string }>((from, to) =>
        supabase.from("unsubscribes").select("contact_id").is("label_id", null).order("id", { ascending: true }).range(from, to)
      )).map((r) => r.contact_id),
    labelUnsubscribes: (labelIds) =>
      pageAll<LabelUnsubscribeRow>((from, to) =>
        supabase.from("unsubscribes").select("contact_id, label_id").in("label_id", labelIds).order("id", { ascending: true }).range(from, to)
      ),
    interestGuard: async (labelIds) => {
      // 510/511 tables. Missing table (42P01 / PGRST205) = guard not available.
      const missing = (e: { code?: string } | null) => !!e && (e.code === "42P01" || e.code === "PGRST205");
      const pages = await supabase.from("comms_interest_pages").select("id, label_id").in("label_id", labelIds);
      if (pages.error) {
        if (missing(pages.error)) return null;
        throw new Error(pages.error.message ?? "Could not read interest pages");
      }
      const pageRows = (pages.data ?? []) as InterestPageRow[];
      const pageIds = pageRows.map((p) => p.id);
      const chunked = async <T,>(table: string, columns: string, column: string, values: string[], order: string): Promise<T[]> => {
        const out: T[] = [];
        for (let i = 0; i < values.length; i += 150) {
          const chunk = values.slice(i, i + 150);
          out.push(...(await pageAll<T>((from, to) => supabase.from(table).select(columns).in(column, chunk).order(order, { ascending: true }).range(from, to))));
        }
        return out;
      };
      const members = await pageAll<{ contact_id: string }>((from, to) =>
        supabase.from("contact_labels").select("contact_id").in("label_id", labelIds).order("contact_id", { ascending: true }).range(from, to)
      );
      const contactIds = [...new Set(members.map((m) => m.contact_id))];
      const signups = pageIds.length ? await chunked<InterestSignupRow>("comms_interest_signups", "contact_id, page_id, keep_updated", "page_id", pageIds, "id") : [];
      const consentEvents = contactIds.length ? await chunked<ConsentEventRow>("consent_events", "contact_id, at, kind, label_id", "contact_id", contactIds, "id") : [];
      let topicOptins: TopicOptinRow[] = [];
      if (contactIds.length) {
        try {
          topicOptins = await chunked<TopicOptinRow>("contact_topic_optins", "contact_id, label_id, granted_at", "contact_id", contactIds, "contact_id");
        } catch (err) {
          // 511 not present: no topic-only allows.
          if (!/contact_topic_optins|schema cache|does not exist/i.test(err instanceof Error ? err.message : "")) throw err;
        }
      }
      const unsubscribeSources = contactIds.length ? await chunked<UnsubscribeSourceRow>("unsubscribes", "contact_id, source", "contact_id", contactIds, "id") : [];
      return { signups, pages: pageRows, consentEvents, topicOptins, unsubscribeSources };
    },
    suppressedEmails: async () =>
      (await pageAll<{ email_normalized: string }>((from, to) =>
        supabase.from("email_suppressions").select("email_normalized").order("email_normalized", { ascending: true }).range(from, to)
      )).map((r) => r.email_normalized),
  };
}
