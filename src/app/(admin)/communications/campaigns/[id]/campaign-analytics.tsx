import { SectionBar } from "@/components/ffsa";
import type { CampaignStats } from "@/services/campaigns";

function pct(n: number, d: number): string {
  if (d <= 0) return "—";
  return `${Math.round((n / d) * 100)}%`;
}

export function CampaignAnalytics({ stats }: { stats: CampaignStats }) {
  const metrics = [
    { label: "Sent", value: stats.sent.toLocaleString(), sub: null },
    {
      label: "Delivered",
      value: stats.delivered.toLocaleString(),
      sub: pct(stats.delivered, stats.sent),
    },
    {
      label: "Bounced",
      value: stats.bounced.toLocaleString(),
      sub: pct(stats.bounced, stats.sent),
    },
    {
      label: "Unsubscribed",
      value: stats.unsubscribed.toLocaleString(),
      sub: pct(stats.unsubscribed, stats.delivered),
    },
  ];

  return (
    <div className="border border-ink bg-white" data-testid="campaign-analytics">
      <SectionBar title="Delivery summary" meta="Privacy-first webhook events" />
      <div className="grid grid-cols-2 lg:grid-cols-4">
        {metrics.map((m) => (
          <div key={m.label} className="kpi border-b border-rule">
            <div className="mono-label mb-2.5">{m.label}</div>
            <span className="numeral text-[38px]">{m.value}</span>
            {m.sub && (
              <div className="tabular mt-2 font-mono text-[10px] tracking-[0.08em] text-[color:var(--text-secondary)]">
                {m.sub}
              </div>
            )}
          </div>
        ))}
      </div>
      <p className="px-5 py-3 text-[11px] text-[color:var(--text-tertiary)]">
        Privacy-first delivery tracking: Resend open and click tracking stay off.
      </p>
    </div>
  );
}
