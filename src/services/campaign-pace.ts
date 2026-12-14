// Optional gradual sending for one campaign.
//
// A null daily cap leaves order and volume alone (contact id order, up to
// the run limit). A cap sends at most that many people per Johannesburg day,
// recently engaged first and never-emailed last. The existing cron calls
// sendCampaignBatch again on the next tick; this module only decides who
// is in today's slice.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

/** How far back "recent" engagement reaches. */
export const ENGAGEMENT_WINDOW_DAYS = 90;
const WINDOW_MS = ENGAGEMENT_WINDOW_DAYS * 24 * 60 * 60 * 1000;
const SAST = "Africa/Johannesburg";

export type EngagementSignal = {
  lastDeliveredAt: string | null;
  lastInteractionAt: string | null;
  everEmailed: boolean;
};

export type PacePlan<T> = {
  toSend: T[];
  dailyCap: number | null;
  sentToday: number;
  /** Today's cap is already full, so this run sends nobody. */
  held: boolean;
  error?: string;
};

export const DAILY_SEND_CAP_MAX = 100_000;

function capNumber(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = typeof value === "number" ? value : Number(String(value).trim());
  return Number.isFinite(n) ? n : null;
}

/**
 * A cap above 100,000 is a mistake, not "send everyone". Callers that send
 * mail must refuse it. Blank, zero, and non-integers are "no cap".
 */
export function dailySendCapTooHigh(value: unknown): boolean {
  const n = capNumber(value);
  return n != null && Number.isInteger(n) && n > DAILY_SEND_CAP_MAX;
}

/** Null means "no cap" — blank, zero, and anything that isn't a whole number from 1 to 100000. A number above 100000 is also null here; senders must check dailySendCapTooHigh first and refuse. */
export function normalizeDailySendCap(value: unknown): number | null {
  const n = capNumber(value);
  if (n == null || !Number.isInteger(n) || n < 1 || n > DAILY_SEND_CAP_MAX) return null;
  return n;
}

/** Midnight-to-midnight in Africa/Johannesburg (SAST, UTC+2, no DST). */
export function sastDayRange(now: Date): { start: Date; end: Date } {
  const day = new Intl.DateTimeFormat("en-CA", {
    timeZone: SAST,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const start = new Date(`${day}T00:00:00+02:00`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { start, end };
}

/**
 * Tier 0: a campaign email delivered in the window, or Hub activity in the
 * window (contacts.last_interaction_at), newest first.
 * Tier 1: emailed before, but nothing recent.
 * Tier 2: never emailed. Last.
 * contact id breaks ties so a resumed run stays stable.
 */
export function orderRecipientsByEngagement<T extends { contact_id: string }>(
  pending: T[],
  signals: ReadonlyMap<string, EngagementSignal>,
  nowMs: number
): T[] {
  const cutoff = nowMs - WINDOW_MS;
  const rank = (id: string): [number, number] => {
    const s = signals.get(id);
    const delivered = s?.lastDeliveredAt ? Date.parse(s.lastDeliveredAt) : NaN;
    const activity = s?.lastInteractionAt ? Date.parse(s.lastInteractionAt) : NaN;
    const recentDelivered = Number.isFinite(delivered) && delivered >= cutoff;
    const recentActivity = Number.isFinite(activity) && activity >= cutoff;
    if (recentDelivered || recentActivity) {
      const at = Math.max(recentDelivered ? delivered : 0, recentActivity ? activity : 0);
      return [0, -at];
    }
    if (s?.everEmailed) return [1, 0];
    return [2, 0];
  };
  return [...pending].sort((a, b) => {
    const ra = rank(a.contact_id);
    const rb = rank(b.contact_id);
    if (ra[0] !== rb[0]) return ra[0] - rb[0];
    if (ra[1] !== rb[1]) return ra[1] - rb[1];
    if (a.contact_id < b.contact_id) return -1;
    if (a.contact_id > b.contact_id) return 1;
    return 0;
  });
}

async function countSentToday(supabase: Client, campaignId: string, now: Date): Promise<number> {
  const { start, end } = sastDayRange(now);
  const { count, error } = await supabase
    .from("campaign_recipients")
    .select("contact_id", { count: "exact", head: true })
    .eq("campaign_id", campaignId)
    .gte("sent_at", start.toISOString())
    .lt("sent_at", end.toISOString());
  if (error) {
    throw new Error(error.message ?? "Could not read today's send count");
  }
  return typeof count === "number" ? count : 0;
}

async function fetchAllIn<T>(
  supabase: Client,
  table: string,
  columns: string,
  filterColumn: string,
  ids: string[],
  orderColumn: string
): Promise<T[]> {
  const all: T[] = [];
  const chunkSize = 150;
  const page = 1000;
  for (let i = 0; i < ids.length; i += chunkSize) {
    const chunk = ids.slice(i, i + chunkSize);
    for (let from = 0; ; from += page) {
      const { data, error } = await supabase
        .from(table)
        .select(columns)
        .in(filterColumn, chunk)
        .order(orderColumn, { ascending: true })
        .range(from, from + page - 1);
      if (error) throw new Error(error.message ?? "Could not read engagement");
      const rows = (data ?? []) as T[];
      all.push(...rows);
      if (rows.length < page) break;
    }
  }
  return all;
}

async function loadEngagement(
  supabase: Client,
  contactIds: string[]
): Promise<Map<string, EngagementSignal>> {
  const signals = new Map<string, EngagementSignal>();
  const touch = (id: string): EngagementSignal => {
    let row = signals.get(id);
    if (!row) {
      row = { lastDeliveredAt: null, lastInteractionAt: null, everEmailed: false };
      signals.set(id, row);
    }
    return row;
  };

  const contacts = await fetchAllIn<{ id: string; last_interaction_at: string | null }>(
    supabase,
    "contacts",
    "id, last_interaction_at",
    "id",
    contactIds,
    "id"
  );
  for (const c of contacts) {
    touch(c.id).lastInteractionAt = c.last_interaction_at;
  }

  const sends = await fetchAllIn<{
    contact_id: string;
    delivered_at: string | null;
    sent_at: string | null;
  }>(
    supabase,
    "campaign_recipients",
    "contact_id, delivered_at, sent_at",
    "contact_id",
    contactIds,
    "contact_id"
  );
  for (const row of sends) {
    const s = touch(row.contact_id);
    if (row.sent_at) s.everEmailed = true;
    if (row.delivered_at && (!s.lastDeliveredAt || row.delivered_at > s.lastDeliveredAt)) {
      s.lastDeliveredAt = row.delivered_at;
    }
  }
  return signals;
}

/**
 * Who this run may email. With no cap, the pending list is sliced in its
 * existing order and no engagement query is made.
 */
export async function planCampaignSend<T extends { contact_id: string }>(
  supabase: Client,
  args: {
    campaignId: string;
    pending: T[];
    maxRecipients: number;
    dailySendCap: unknown;
    now?: Date;
  }
): Promise<PacePlan<T>> {
  const now = args.now ?? new Date();
  if (dailySendCapTooHigh(args.dailySendCap)) {
    return {
      toSend: [],
      dailyCap: null,
      sentToday: 0,
      held: false,
      error: "Daily send cap cannot be more than 100000.",
    };
  }
  const dailyCap = normalizeDailySendCap(args.dailySendCap);
  const base = { dailyCap, sentToday: 0, held: false };

  if (dailyCap == null) {
    return { ...base, toSend: args.pending.slice(0, args.maxRecipients) };
  }

  let sentToday = 0;
  try {
    sentToday = await countSentToday(supabase, args.campaignId, now);
  } catch (err) {
    return {
      ...base,
      toSend: [],
      error: err instanceof Error ? err.message : "Could not read today's send count",
    };
  }

  const room = Math.max(0, dailyCap - sentToday);
  if (room === 0) {
    return { ...base, sentToday, toSend: [], held: true };
  }

  let ordered = args.pending;
  try {
    const signals = await loadEngagement(
      supabase,
      args.pending.map((r) => r.contact_id)
    );
    ordered = orderRecipientsByEngagement(args.pending, signals, now.getTime());
  } catch {
    // Still honour the cap. Keep the audience's existing order.
    ordered = args.pending;
  }

  const allowance = Math.min(args.maxRecipients, room);
  return { ...base, sentToday, toSend: ordered.slice(0, allowance) };
}
