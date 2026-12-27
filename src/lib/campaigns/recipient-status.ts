// One terminal status per campaign recipient, mirroring migration 502's
// recipient_terminal_status():
//   complained  complained_at set
//   bounced     bounced_at set and no delivery at or after the bounce
//   delivered   delivered_at set and no later bounce
//   sent        handed to the provider, no outcome yet
//   queued      not handed over yet
// delivered and bounced are mutually exclusive.

export type RecipientTerminalStatus = "complained" | "bounced" | "delivered" | "sent" | "queued";

export interface RecipientStatusRow {
  sent_at?: string | null;
  delivered_at?: string | null;
  bounced_at?: string | null;
  complained_at?: string | null;
}

const ts = (v: string | null | undefined) => {
  if (!v) return null;
  const n = Date.parse(v);
  return Number.isFinite(n) ? n : null;
};

export function recipientTerminalStatus(r: RecipientStatusRow): RecipientTerminalStatus {
  if (r.complained_at) return "complained";
  const bounced = ts(r.bounced_at);
  const delivered = ts(r.delivered_at);
  if (r.bounced_at && (!r.delivered_at || bounced === null || delivered === null || bounced >= delivered)) return "bounced";
  if (r.delivered_at) return "delivered";
  if (r.sent_at) return "sent";
  return "queued";
}

export function countTerminalStatuses(rows: readonly RecipientStatusRow[]) {
  const out = { complained: 0, bounced: 0, delivered: 0, sent: 0, queued: 0 };
  for (const r of rows) out[recipientTerminalStatus(r)] += 1;
  return out;
}
