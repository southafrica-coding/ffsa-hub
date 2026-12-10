"use client";

// OPS Building Access: the whole service on one client tree. Each page
// passes the screen it shows; the server page decides LIVE or DEMO.

import Link from "next/link";
import { useMemo, useState } from "react";
import { Masthead, NeedsYou, KpiStrip, Kpi, SectionBar, StatusPill } from "@/components/ffsa";
import { cn } from "@/lib/utils/cn";
import {
  ACCESS_ADMIN_NAMES,
  CONDITIONS,
  CONDITIONS_TITLE,
  CONDITIONS_VERSION,
  FACE_ENROLLER_NAME,
  WALKTHROUGH_SIGNOFF_NAME,
  LOCKUP_CHECKLIST,
  LOCKUP_CHECKLIST_VERSION,
  MAIN_OPS_CONTACT,
  SLACK_CHANNEL_PLACEHOLDER,
  STAFF_HOURS,
} from "@/lib/operations/building-access/config";
import { COMMAND_LABEL, REVOKE_REASON_LABEL } from "@/lib/operations/building-access/labels";
import {
  STATUS_LABEL,
  STATUS_TONE,
  viewerAlarmAllowed,
  canDecide,
  canLinkUser,
  canMarkFace,
  canSeeMember,
  selfRequestGroup,
  canSign,
  canSponsorInto,
  canSponsor,
  canTickWalkthrough,
  capCheck,
  onboarding,
  ownMember,
  seasonEnded,
} from "@/lib/operations/building-access/rules";
import { REVOKE_REASONS, type AccessMember, type AlarmCommand, type AlarmLogEntry, type RevokeReason, type Snapshot } from "@/lib/operations/building-access/types";
import { ACCESS_PAGE_BASE } from "@/lib/operations/building-access/paths";
import { useAccess, type AccessApi, type AccessMode } from "./use-access";
import { AccessTabs, Btn, DemoBanner, Empty, Msg, field, fmtDay, fmtWhen, labelCls, sastToday, type AccessScreen } from "./ui";

export function AccessApp({
  base = ACCESS_PAGE_BASE,
  apiPath,
  mode,
  initial,
  screen,
  personId,
  offline,
}: {
  /** Page base for links and tabs. Default /operations/access (standalone). */
  base?: string;
  /** POST endpoint. Default /api/operations/access. */
  apiPath?: string;
  mode: AccessMode;
  initial: Snapshot;
  screen: AccessScreen;
  personId?: string;
  /** Local screenshot harness only: actions don't post. */
  offline?: boolean;
}) {
  const api = useAccess({ apiPath, mode, initial, offline });
  const { snap } = api;
  const pending = snap.viewer.isAdmin ? snap.members.filter((m) => m.status === "pending") : [];
  return (
    <div className="ffsa-screen min-w-0">
      {mode === "demo" && <DemoBanner persona={snap.demo?.persona ?? "admin"} onPersona={api.setPersona} onReset={api.resetDemo} />}
      <Masthead context="Operations · Building access" title={TITLES[screen]} />
      {screen !== "school" && <AccessTabs base={base} active={screen} isAdmin={snap.viewer.isAdmin} />}
      {pending.length > 0 && screen === "list" && (
        <NeedsYou>{pending.length === 1 ? "1 request waiting for a decision" : `${pending.length} requests waiting for a decision`}</NeedsYou>
      )}
      {screen === "list" && <ListScreen api={api} base={base} />}
      {screen === "request" && <RequestScreen api={api} base={base} />}
      {screen === "school" && <SchoolScreen api={api} base={base} />}
      {screen === "person" && <PersonScreen api={api} base={base} personId={personId ?? ""} />}
      {screen === "alarm" && <AlarmScreen api={api} />}
      {screen === "lockups" && <LockupsScreen api={api} />}
    </div>
  );
}

const TITLES: Record<AccessScreen, string> = {
  list: "Access list",
  request: "Ask for access",
  person: "Onboarding",
  school: "School leaders",
  alarm: "Alarm",
  lockups: "Failed lockups",
};

// ── List ───────────────────────────────────────────────────

function ListScreen({ api, base }: { api: AccessApi; base: string }) {
  const { snap } = api;
  const { viewer } = snap;
  const today = sastToday();
  const visible = snap.members.filter((m) => canSeeMember(viewer, m, snap.members));
  const live = visible.filter((m) => m.status !== "declined" && m.status !== "revoked");
  const pending = viewer.isAdmin ? snap.members.filter((m) => m.status === "pending") : [];
  const recentLockups = snap.lockups.filter((f) => Date.parse(f.occurredOn) > Date.now() - 30 * 86400_000);

  return (
    <>
      <KpiStrip>
        <Kpi label="Alarm on" value={String(live.filter((m) => m.status === "active").length)} lead />
        <Kpi label="Onboarding" value={String(live.filter((m) => m.status === "approved").length)} />
        <Kpi label="Waiting" value={String(live.filter((m) => m.status === "pending").length)} />
        <Kpi label="Failed lockups" value={String(recentLockups.length)} foot="Last 30 days" />
      </KpiStrip>

      {pending.length > 0 && (
        <section aria-label="Waiting for a decision">
          <SectionBar title="Waiting for a decision" meta={String(pending.length)} />
          <ul className="divide-y divide-rule">
            {pending.map((m) => (
              <PendingRow key={m.id} api={api} m={m} base={base} />
            ))}
          </ul>
        </section>
      )}

      {snap.groups.map((g) => {
        const rows = live.filter((m) => m.groupId === g.id);
        const cap = capCheck(g, snap.members);
        if (rows.length === 0 && !viewer.isAdmin) return null;
        return (
          <section key={g.id} aria-label={g.name}>
            <SectionBar
              title={g.name}
              meta={[g.kind === "core" ? "Core · admins add" : null, g.cap === null ? "No cap" : `${cap.used} of ${cap.cap}`, g.seasonal ? "seasonal" : null]
                .filter(Boolean)
                .join(" · ")}
            />
            {viewer.isAdmin && <CapEditor api={api} groupId={g.id} cap={g.cap} used={cap.used} />}
            {rows.length === 0 ? (
              <p className="px-5 py-4 text-[14px] text-[color:var(--text-tertiary)] md:px-8">Nobody on the list yet.</p>
            ) : (
              <ul className="divide-y divide-rule">
                {rows.map((m) => (
                  <MemberRow key={m.id} m={m} base={base} ended={seasonEnded(m, today)} />
                ))}
              </ul>
            )}
          </section>
        );
      })}

      {visible.length === 0 && !viewer.isAdmin && (
        <Empty title="Nobody you can see is on the list yet">
          {canSponsor(viewer) ? (
            <>
              As a ministry leader you can <Link className="underline" href={`${base}/request`}>ask for access</Link> for your people.
            </>
          ) : (
            <>Ask your ministry leader to sponsor you.</>
          )}
        </Empty>
      )}

      <SectionBar title="Who decides" />
      <div className="space-y-2 px-5 py-4 text-[14px] text-[color:var(--text-secondary)] md:px-8">
        <p>
          <span className="font-semibold text-ink">Access admins:</span> {ACCESS_ADMIN_NAMES.join(", ")}.
        </p>
        <p>
          <span className="font-semibold text-ink">Main OPS contact:</span> {MAIN_OPS_CONTACT}. <span className="font-semibold text-ink">Face enrolment:</span> {FACE_ENROLLER_NAME}.
        </p>
        <p>
          <span className="font-semibold text-ink">Walkthrough sign-off:</span> {WALKTHROUGH_SIGNOFF_NAME}.
        </p>
        <p>
          Staff hours are {STAFF_HOURS}, through Toro. Out of hours only list people open the building. Requests go to{" "}
          {SLACK_CHANNEL_PLACEHOLDER}.
        </p>
      </div>
    </>
  );
}

function MemberRow({ m, base, ended }: { m: AccessMember; base: string; ended: boolean }) {
  const o = onboarding(m);
  return (
    <li>
      <Link href={`${base}/people/${encodeURIComponent(m.id)}`} className="grid min-h-11 gap-1 px-5 py-3 hover:bg-bone md:grid-cols-[1fr_auto] md:items-center md:px-8">
        <div className="min-w-0">
          <div className="truncate text-[15px] font-semibold text-ink">{m.fullName}</div>
          <div className="truncate text-[13px] text-[color:var(--text-tertiary)]">
            {[m.sponsorName && `sponsor ${m.sponsorName}`, m.seasonEnd && `until ${fmtDay(m.seasonEnd)}`].filter(Boolean).join(" · ") || "No sponsor needed"}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusPill tone={STATUS_TONE[m.status]}>{STATUS_LABEL[m.status]}</StatusPill>
          {m.status === "approved" && <StatusPill tone="quiet">{`${o.done} of 3 steps`}</StatusPill>}
          {ended && <StatusPill tone="warn">Season ended</StatusPill>}
        </div>
      </Link>
    </li>
  );
}

function PendingRow({ api, m, base }: { api: AccessApi; m: AccessMember; base: string }) {
  const group = api.snap.groups.find((g) => g.id === m.groupId);
  return (
    <li className="px-5 py-3 md:px-8">
      <Link href={`${base}/people/${encodeURIComponent(m.id)}`} className="block min-w-0">
        <div className="truncate text-[15px] font-semibold text-ink">{m.fullName}</div>
        <div className="text-[13px] text-[color:var(--text-tertiary)]">
          {group?.name} · {m.requestType === "school_leader_self" ? "asked for themselves (school leader)" : `sponsored by ${m.sponsorName ?? "someone"}`} · {fmtWhen(m.requestedAt)}
        </div>
        {m.reason && <p className="mt-1 text-[14px] text-[color:var(--text-secondary)]">{m.reason}</p>}
      </Link>
      {canDecide(api.snap.viewer, m) ? (
        <div className="mt-2 flex flex-wrap gap-2">
          <Btn disabled={!!api.busy} onClick={() => api.act("decide", { member_id: m.id, decision: "approved" }, `${m.fullName} approved. Onboarding is next.`)}>
            Approve
          </Btn>
          <Btn tone="outline" disabled={!!api.busy} onClick={() => api.act("decide", { member_id: m.id, decision: "declined" }, `${m.fullName} declined.`)}>
            Decline
          </Btn>
        </div>
      ) : (
        <p className="mt-2 text-[13px] text-[color:var(--text-tertiary)]">
          {m.userId === api.snap.viewer.userId ? "This is your own request, so another access admin decides it." : "You sponsored this one, so another access admin decides it."}
        </p>
      )}
      <Msg error={api.error} done={api.done} />
    </li>
  );
}

function CapEditor({ api, groupId, cap, used }: { api: AccessApi; groupId: string; cap: number | null; used: number }) {
  // Empty = exempt (no cap). A new group starts at DEFAULT_GROUP_CAP.
  const current = cap === null ? "" : String(cap);
  const [value, setValue] = useState(current);
  const tooLow = value !== "" && Number(value) < used;
  return (
    <form
      className="flex flex-wrap items-end gap-2 border-b border-rule px-5 py-3 md:px-8"
      onSubmit={(e) => {
        e.preventDefault();
        api.act("set_cap", { group_id: groupId, cap: value === "" ? null : Number(value) }, value === "" ? "Cap removed: this group has no cap." : "Cap saved.");
      }}
    >
      <label className="min-w-0">
        <span className={labelCls}>Cap</span>
        <input
          className={cn(field, "w-28")}
          inputMode="numeric"
          placeholder="No cap"
          value={value}
          onChange={(e) => setValue(e.target.value.replace(/\D/g, ""))}
          aria-label="Cap for this group (empty means no cap)"
        />
      </label>
      <Btn tone="outline" type="submit" disabled={!!api.busy || value === current || tooLow}>
        Save cap
      </Btn>
      <span className="pb-3 text-[12px] text-[color:var(--text-tertiary)]">Empty = no cap (exempt)</span>
      {tooLow && (
        <p className="w-full text-[13px] text-destructive">
          {used} hold places now. Remove someone before setting the cap below {used}.
        </p>
      )}
    </form>
  );
}

// ── Request ────────────────────────────────────────────────

function RequestScreen({ api, base }: { api: AccessApi; base: string }) {
  const { snap } = api;
  const groups = snap.groups.filter((g) => canSponsorInto(snap.viewer, g));
  const [groupId, setGroupId] = useState("");
  const [form, setForm] = useState({ full_name: "", email: "", phone: "", reason: "", season_end: "" });
  const [sent, setSent] = useState<string | null>(null);
  const group = groups.find((g) => g.id === groupId);
  const cap = group ? capCheck(group, snap.members) : null;

  if (!canSponsor(snap.viewer)) {
    return (
      <Empty title="Only ministry leaders ask for access">
        Nobody can put themselves forward here. Your ministry leader sponsors you, and an access admin decides. School leaders ask for themselves on{" "}
        <Link className="underline" href={`${base}/school-leader`}>
          the school-leader page
        </Link>
        .
      </Empty>
    );
  }
  if (sent) {
    return (
      <div className="px-5 py-6 md:px-8">
        <p className="text-[15px] font-semibold text-ink">{sent}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Btn
            tone="outline"
            onClick={() => {
              setSent(null);
              setForm({ full_name: "", email: "", phone: "", reason: "", season_end: "" });
            }}
          >
            Ask for someone else
          </Btn>
          <Link href={base} className="inline-flex min-h-11 items-center border border-ink bg-ink px-4 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white">
            Back to the list
          </Link>
        </div>
      </div>
    );
  }
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value });

  return (
    <form
      className="space-y-4 px-5 py-5 md:max-w-xl md:px-8"
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await api.act("request", { group_id: groupId, ...form, season_end: form.season_end || null });
        if (ok)
          setSent(
            group?.kind === "core"
              ? `${form.full_name} is approved (core group). Next: sign the conditions, the walkthrough, and the face scan with ${FACE_ENROLLER_NAME}.`
              : `Sent to OPS. An access admin will approve or decline ${form.full_name}.`
          );
      }}
    >
      <p className="text-[14px] text-[color:var(--text-secondary)]">
        You sponsor this person: you vouch for them and they lock up properly. Only access admins add people to core groups. Other groups wait for an admin, and some have a cap.
      </p>
      <label className="block">
        <span className={labelCls}>Group</span>
        <select className={field} value={groupId} onChange={(e) => setGroupId(e.target.value)} required>
          <option value="">Pick a group</option>
          {groups.map((g) => {
            const c = capCheck(g, snap.members);
            return (
              <option key={g.id} value={g.id} disabled={!c.ok}>
                {g.name}
                {g.kind === "core" ? " (core)" : c.cap === null ? "" : ` (${c.used} of ${c.cap}${c.ok ? "" : ", full"})`}
              </option>
            );
          })}
        </select>
      </label>
      {cap && !cap.ok && (
        <p role="alert" className="border border-destructive px-3 py-2 text-[14px] text-destructive">
          {group?.name} is full ({cap.used} of {cap.cap}). Ask OPS to raise the cap or remove someone first.
        </p>
      )}
      <label className="block">
        <span className={labelCls}>Full name</span>
        <input className={field} value={form.full_name} onChange={set("full_name")} autoComplete="off" required />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block min-w-0">
          <span className={labelCls}>Email</span>
          <input className={field} type="email" value={form.email} onChange={set("email")} autoComplete="off" />
        </label>
        <label className="block min-w-0">
          <span className={labelCls}>Phone</span>
          <input className={field} type="tel" value={form.phone} onChange={set("phone")} autoComplete="off" />
        </label>
      </div>
      <label className="block">
        <span className={labelCls}>Why they need access</span>
        <textarea className={cn(field, "min-h-24")} value={form.reason} onChange={set("reason")} required />
      </label>
      <label className="block">
        <span className={labelCls}>End date {group?.seasonal ? "(needed: seasonal group)" : "(if seasonal)"}</span>
        <input className={field} type="date" value={form.season_end} onChange={set("season_end")} required={!!group?.seasonal} />
      </label>
      <Btn type="submit" disabled={!!api.busy || !group || (cap ? !cap.ok : false)}>
        {api.busy === "request" ? "Sending…" : group?.kind === "core" ? "Add to the list" : "Send to OPS"}
      </Btn>
      <Msg error={api.error} done={api.done} />
    </form>
  );
}

// ── School leaders: ask for yourself ───────────────────────

function SchoolScreen({ api, base }: { api: AccessApi; base: string }) {
  const { snap } = api;
  const group = selfRequestGroup(snap.groups);
  const mine = group ? snap.members.find((m) => m.groupId === group.id && m.userId === snap.viewer.userId && ["pending", "approved", "active"].includes(m.status)) : null;
  const [form, setForm] = useState({ full_name: snap.viewer.name, email: "", phone: "", reason: "", season_end: "" });
  const [sent, setSent] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value });

  if (!group) return <Empty title="School leaders can't ask for access here yet">Ask OPS.</Empty>;
  if (mine || sent) {
    return (
      <div className="px-5 py-6 md:px-8">
        <p className="text-[15px] font-semibold text-ink">
          {mine && mine.status !== "pending" ? "You're approved. Next: sign the conditions and book your walkthrough and face scan." : "Request sent. An access admin will decide it."}
        </p>
        <p className="mt-1 text-[14px] text-[color:var(--text-secondary)]">
          Nothing is switched on by asking: an access admin approves it, then you sign the conditions, do the lockup walkthrough and have your face enrolled.
        </p>
        <div className="mt-3">
          {mine && (
            <Link href={`${base}/people/${encodeURIComponent(mine.id)}`} className="inline-flex min-h-11 items-center border border-ink bg-ink px-4 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white">
              See your request
            </Link>
          )}
        </div>
      </div>
    );
  }
  return (
    <form
      className="space-y-4 px-5 py-5 md:max-w-xl md:px-8"
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await api.act("school_request", { ...form, season_end: form.season_end || null });
        if (ok) setSent(true);
      }}
    >
      <p className="text-[14px] text-[color:var(--text-secondary)]">
        School leaders ask for out-of-hours building access for themselves. An access admin approves or declines every request: nothing is granted automatically, and you can&apos;t decide your own.
      </p>
      <label className="block">
        <span className={labelCls}>Full name</span>
        <input className={field} value={form.full_name} onChange={set("full_name")} autoComplete="name" required />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block min-w-0">
          <span className={labelCls}>Email</span>
          <input className={field} type="email" value={form.email} onChange={set("email")} autoComplete="email" />
        </label>
        <label className="block min-w-0">
          <span className={labelCls}>Phone</span>
          <input className={field} type="tel" value={form.phone} onChange={set("phone")} autoComplete="tel" />
        </label>
      </div>
      <label className="block">
        <span className={labelCls}>Which school, and why you need access</span>
        <textarea className={cn(field, "min-h-24")} value={form.reason} onChange={set("reason")} required />
      </label>
      <label className="block">
        <span className={labelCls}>Date your season ends</span>
        <input className={field} type="date" value={form.season_end} onChange={set("season_end")} required />
      </label>
      <Btn type="submit" disabled={!!api.busy}>
        {api.busy === "school_request" ? "Sending…" : "Ask for access"}
      </Btn>
      <Msg error={api.error} done={api.done} />
    </form>
  );
}

// ── Person: onboarding gates ───────────────────────────────

function PersonScreen({ api, base, personId }: { api: AccessApi; base: string; personId: string }) {
  const { snap } = api;
  const m = snap.members.find((x) => x.id === personId);
  if (!m || !canSeeMember(snap.viewer, m, snap.members)) {
    return (
      <Empty title="This person isn't on the list, or you can't see them">
        <Link className="underline" href={base}>
          Back to the list
        </Link>
      </Empty>
    );
  }
  const group = snap.groups.find((g) => g.id === m.groupId);
  const o = onboarding(m);
  const onboardingOpen = m.status === "approved" || m.status === "active";
  return (
    <>
      <div className="border-b border-rule px-5 py-4 md:px-8">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="min-w-0 text-[20px] font-semibold normal-case tracking-normal text-ink">{m.fullName}</h2>
          <StatusPill tone={STATUS_TONE[m.status]}>{STATUS_LABEL[m.status]}</StatusPill>
          {seasonEnded(m, sastToday()) && <StatusPill tone="warn">Season ended</StatusPill>}
        </div>
        <p className="mt-1 text-[14px] text-[color:var(--text-secondary)]">
          {[group?.name, m.requestType === "school_leader_self" ? "asked for themselves (school leader)" : m.sponsorName && `sponsored by ${m.sponsorName}`, m.seasonEnd && `until ${fmtDay(m.seasonEnd)}`].filter(Boolean).join(" · ")}
        </p>
        {m.reason && <p className="mt-1 text-[14px] text-[color:var(--text-secondary)]">{m.reason}</p>}
        {m.status === "revoked" && m.revokedReason && (
          <p className="mt-1 text-[14px] text-destructive">
            Removed {fmtDay(m.revokedAt)}: {REVOKE_REASON_LABEL[m.revokedReason]}. Alarm permission is off.
          </p>
        )}
      </div>

      {!m.userId && (m.status === "pending" || m.status === "approved") && (
        <p className="border-b border-rule px-5 py-3 text-[14px] text-[color:var(--text-secondary)] md:px-8">
          <span className="font-semibold text-ink">No Hub account linked.</span> Onboarding starts once an access admin links their Hub
          account. After the first step the link can&apos;t change.
        </p>
      )}
      {canLinkUser(snap.viewer, m) && <LinkUser api={api} m={m} />}

      {m.status === "pending" && snap.viewer.isAdmin && (
        <ul>
          <PendingRow api={api} m={m} base={base} />
        </ul>
      )}
      {m.status === "pending" && !snap.viewer.isAdmin && <Empty title="Waiting for an access admin to decide" />}

      {onboardingOpen && (
        <>
          <SectionBar title="Onboarding" meta={o.complete ? "Alarm on" : `${o.done} of 3`} />
          <p className="px-5 pt-3 text-[14px] text-[color:var(--text-secondary)] md:px-8">
            Alarm permission switches on by itself once all three are done. Nobody can switch it on by hand.
          </p>
          <ol className="divide-y divide-rule">
            <Step n="E" title="Sign the conditions" done={o.signed} meta={m.signedAt ? `Signed ${fmtWhen(m.signedAt)} as “${m.signedName}” · ${m.conditionsVersion}` : null}>
              {!o.signed && m.reinstatedAt && (
                <Hint>
                  {m.userId === snap.viewer.userId
                    ? `You were reinstated ${fmtWhen(m.reinstatedAt)}. Being removed cleared your signature, walkthrough and face, so you sign the conditions again first, then redo the walkthrough and face enrolment.`
                    : `Reinstated ${fmtWhen(m.reinstatedAt)}. Being removed cleared the signature, walkthrough and face: they sign the conditions again first, then redo the walkthrough and face enrolment.`}
                </Hint>
              )}
              {!o.signed && (canSign(snap.viewer, m) ? <SignForm api={api} m={m} /> : <Hint>{m.userId ? "The person signs this themselves." : "Waiting for the Hub account link."}</Hint>)}
            </Step>
            <Step n="F" title="Lockup walkthrough" done={o.walkthrough} meta={m.walkthroughAt ? `Ticked off by ${m.walkthroughByName} · ${fmtWhen(m.walkthroughAt)}` : null}>
              {!o.walkthrough &&
                (canTickWalkthrough(snap.viewer, m) ? (
                  <Btn disabled={!!api.busy} onClick={() => api.act("walkthrough", { member_id: m.id }, "Walkthrough ticked off.")}>
                    {m.userId === snap.viewer.userId ? "Sign off my own walkthrough" : "Sign off the walkthrough"}
                  </Btn>
                ) : (
                  <Hint>{WALKTHROUGH_SIGNOFF_NAME} walks the person through lockup and signs it off here. Nobody else can, admins included.</Hint>
                ))}
            </Step>
            <Step n="G" title="Face enrolled at the side door" done={o.face} meta={m.faceEnrolledAt ? `Marked by ${m.faceEnrolledByName} · ${fmtWhen(m.faceEnrolledAt)}` : null}>
              {!o.face &&
                (canMarkFace(snap.viewer, m) ? (
                  <Btn disabled={!!api.busy} onClick={() => api.act("face", { member_id: m.id }, "Face enrolment marked done.")}>
                    {m.userId === snap.viewer.userId ? "Mark my face enrolled" : "Mark face enrolled"}
                  </Btn>
                ) : (
                  <Hint>{FACE_ENROLLER_NAME} enrols the face and marks it done here (a face enroller may enrol their own). Other admins can&apos;t.</Hint>
                ))}
            </Step>
          </ol>
          <Msg error={api.error} done={api.done} />
        </>
      )}

      {snap.viewer.isAdmin && (m.status === "approved" || m.status === "active" || m.status === "pending") && (
        <AdminTools api={api} m={m} />
      )}
    </>
  );
}

function Step({ n, title, done, meta, children }: { n: string; title: string; done: boolean; meta: string | null; children?: React.ReactNode }) {
  return (
    <li className="px-5 py-4 md:px-8">
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className={cn("flex h-8 w-8 shrink-0 items-center justify-center border font-mono text-[11px] font-bold", done ? "border-grass bg-grass text-white" : "border-ink text-ink")}
        >
          {done ? "✓" : n}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold text-ink">
            {title} <span className="sr-only">{done ? "(done)" : "(not done)"}</span>
          </p>
          {meta && <p className="text-[13px] text-[color:var(--text-tertiary)]">{meta}</p>}
          {children && <div className="mt-2">{children}</div>}
        </div>
      </div>
    </li>
  );
}

const Hint = ({ children }: { children: React.ReactNode }) => <p className="text-[14px] text-[color:var(--text-secondary)]">{children}</p>;

function SignForm({ api, m }: { api: AccessApi; m: AccessMember }) {
  const [name, setName] = useState(m.fullName);
  const [sig, setSig] = useState("");
  const [agreed, setAgreed] = useState(false);
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        api.act("sign", { member_id: m.id, signer_name: name, typed_signature: sig, agreed }, "Signed. Thank you.");
      }}
    >
      <div className="border border-rule bg-bone p-3">
        <p className="mono-label">
          {CONDITIONS_TITLE} · {CONDITIONS_VERSION}
        </p>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-[14px] text-ink">
          {CONDITIONS.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ol>
      </div>
      <label className="block">
        <span className={labelCls}>Name</span>
        <input className={field} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="flex min-h-11 items-start gap-3 text-[14px] text-ink">
        <input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
        <span>I have read and agree to the building access conditions above.</span>
      </label>
      <label className="block">
        <span className={labelCls}>Signature: type your full name</span>
        <input className={field} value={sig} onChange={(e) => setSig(e.target.value)} placeholder="Full name" style={{ fontFamily: "cursive", fontSize: "1.05rem" }} />
      </label>
      <Btn type="submit" disabled={!!api.busy || !agreed || !sig.trim()}>
        {api.busy === "sign" ? "Signing…" : "Sign the conditions"}
      </Btn>
    </form>
  );
}

function LinkUser({ api, m }: { api: AccessApi; m: AccessMember }) {
  const [email, setEmail] = useState(m.email ?? "");
  return (
    <form
      className="flex flex-wrap items-end gap-2 border-b border-rule px-5 py-3 md:px-8"
      onSubmit={(e) => {
        e.preventDefault();
        api.act("link_user", { member_id: m.id, email }, "Hub account linked.");
      }}
    >
      <label className="min-w-0 flex-1">
        <span className={labelCls}>Their Hub email</span>
        <input className={field} type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <Btn tone="outline" type="submit" disabled={!!api.busy || !email.trim()}>
        Link account
      </Btn>
    </form>
  );
}

function AdminTools({ api, m }: { api: AccessApi; m: AccessMember }) {
  const [reason, setReason] = useState<RevokeReason | "">("");
  const [confirming, setConfirming] = useState(false);
  const [end, setEnd] = useState(m.seasonEnd ?? "");
  return (
    <>
      <SectionBar title="Admin" />
      <div className="space-y-5 px-5 py-4 md:px-8">
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            api.act("set_season_end", { member_id: m.id, season_end: end || null }, "End date saved.");
          }}
        >
          <label className="min-w-0 flex-1">
            <span className={labelCls}>Season end (a date only: nothing removes them automatically yet)</span>
            <input className={field} type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
          </label>
          <Btn tone="outline" type="submit" disabled={!!api.busy || end === (m.seasonEnd ?? "")}>
            Save date
          </Btn>
        </form>

        {m.status !== "pending" && (
          <div>
            <label className="block">
              <span className={labelCls}>Remove from the list</span>
              <select className={field} value={reason} onChange={(e) => { setReason(e.target.value as RevokeReason); setConfirming(false); }}>
                <option value="">Pick a reason</option>
                {REVOKE_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {REVOKE_REASON_LABEL[r]}
                  </option>
                ))}
              </select>
            </label>
            {!confirming ? (
              <Btn className="mt-2" tone="outline" disabled={!reason} onClick={() => setConfirming(true)}>
                Remove…
              </Btn>
            ) : (
              <div className="mt-2 border border-destructive p-3">
                <p className="text-[14px] text-ink">
                  Remove {m.fullName}? Alarm permission goes off at once, and {FACE_ENROLLER_NAME} is asked to remove the face scan.
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Btn tone="danger" disabled={!!api.busy} onClick={() => api.act("revoke", { member_id: m.id, reason }, `${m.fullName} removed.`).then(() => setConfirming(false))}>
                    Yes, remove
                  </Btn>
                  <Btn tone="outline" onClick={() => setConfirming(false)}>
                    Cancel
                  </Btn>
                </div>
              </div>
            )}
          </div>
        )}
        <Msg error={api.error} done={api.done} />
      </div>
    </>
  );
}

// ── Alarm (Olarm: live on production, mock on the demo) ────

const ALARM_BUTTONS: { command: AlarmCommand; label: string; tone?: "outline" | "danger" }[] = [
  { command: "arm", label: "Arm" },
  { command: "stay", label: "Stay", tone: "outline" },
  { command: "sleep", label: "Sleep", tone: "outline" },
  { command: "disarm", label: "Disarm", tone: "danger" },
];

function AlarmScreen({ api }: { api: AccessApi }) {
  const { snap } = api;
  const me = ownMember(snap.viewer, snap.members);
  // Demo only: preview what everyone sees before the Olarm settings are in.
  const [previewOff, setPreviewOff] = useState(false);
  const control = api.mode === "demo" && previewOff ? "off" : snap.alarmControl;
  const areas = control === "off" ? [] : snap.areas;
  // Not connected: no buttons, and the server makes no Olarm call either.
  const viewerAllowed = viewerAlarmAllowed(snap.viewer, snap.members);
  const allowed = viewerAllowed && control !== "off";
  const [pending, setPending] = useState<{ command: AlarmCommand; area: number } | null>(null);
  const [ticks, setTicks] = useState<string[]>([]);
  const log = snap.viewer.isAdmin ? snap.alarmLog : snap.alarmLog.filter((l) => l.actorName === snap.viewer.name);

  const run = async (command: AlarmCommand, area: number) => {
    const ok = await api.act("alarm", { command, area, confirm: command === "disarm" }, `${COMMAND_LABEL[command]}: done. The alarm confirmed it.`);
    if (ok) {
      setPending(null);
      setTicks([]);
    }
  };

  return (
    <>
      <div className="border-b border-rule px-5 py-3 md:px-8">
        {control === "off" ? (
          <p className="text-[14px] text-[color:var(--text-secondary)]">
            <span className="mr-2 border border-ink px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-[0.12em] text-ink">Not connected</span>
            <strong className="text-ink">Alarm not connected yet.</strong> Use the keypad, or call {MAIN_OPS_CONTACT}.
          </p>
        ) : control === "live" ? (
          <p className="text-[14px] text-[color:var(--text-secondary)]">
            Every press is checked on the server and logged under your name. The Hub reads the alarm back after each press and shows what it really did.
          </p>
        ) : (
          <p className="text-[14px] text-[color:var(--text-secondary)]">
            <span className="mr-2 border border-ink px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-[0.12em] text-ink">Mock alarm</span>
            Demo: no real Olarm call is made. Every press is still checked on the server and logged.
          </p>
        )}
        {api.mode === "demo" && (
          <label className="mt-2 flex min-h-11 items-center gap-3 text-[14px] text-ink">
            <input type="checkbox" className="h-5 w-5 shrink-0" checked={previewOff} onChange={(e) => setPreviewOff(e.target.checked)} />
            <span className="min-w-0">Preview: alarm not connected</span>
          </label>
        )}
      </div>

      {control !== "off" && snap.alarmHealth === "needs_attention" && (
        <div role="alert" className="border-b-2 border-destructive px-5 py-3 md:px-8">
          <p className="text-[15px] font-semibold text-ink">Alarm connection needs attention</p>
          <p className="mt-1 text-[14px] text-[color:var(--text-secondary)]">
            Olarm turned the Hub&apos;s key down. Use the keypad, and tell {MAIN_OPS_CONTACT}. The state below is the last one the Hub saw.
          </p>
        </div>
      )}
      {control !== "off" && snap.alarmHealth === "unreachable" && (
        <p className="border-b border-rule px-5 py-3 text-[14px] text-[color:var(--text-secondary)] md:px-8">
          The alarm didn&apos;t answer just now. The state below is the last one the Hub saw.
        </p>
      )}

      {control !== "off" && !viewerAllowed && (
        <Empty title="Your alarm permission isn't on">
          {me ? (
            onboarding(me).complete ? (
              <>Your row isn&apos;t complete: it needs a linked Hub account, and your own walkthrough only counts if you hold walkthrough sign-off, and your own face only if you are a face enroller. Ask an access admin.</>
            ) : (
              <>You need all three onboarding steps done: {[!onboarding(me).signed && "sign the conditions", !onboarding(me).walkthrough && "the lockup walkthrough", !onboarding(me).face && "face enrolment"].filter(Boolean).join(", ")}.</>
            )
          ) : (
            <>Only people on the access list, fully onboarded, can use the alarm. Ask your ministry leader to sponsor you.</>
          )}
        </Empty>
      )}

      {areas.map((a) => {
        const label = a.label;
        const asking = pending?.area === a.area ? pending : null;
        return (
          <section key={a.area} aria-label={label}>
            <SectionBar title={label} meta={`Area ${a.area}`} />
            <div className="px-5 py-4 md:px-8">
              <p className="text-[15px] text-ink">
                Now: <AreaState state={a.state} />
                {a.updatedAt && <span className="text-[13px] text-[color:var(--text-tertiary)]"> · as of {fmtWhen(a.updatedAt)}</span>}
              </p>
              {allowed && !asking && (
                <div className="mt-3 grid grid-cols-2 gap-2 min-[400px]:grid-cols-4">
                  {ALARM_BUTTONS.map((b) => (
                    <Btn key={b.command} tone={b.tone} onClick={() => setPending({ command: b.command, area: a.area })} disabled={!!api.busy}>
                      {b.label}
                    </Btn>
                  ))}
                </div>
              )}
              {asking?.command === "disarm" && (
                <div role="alertdialog" aria-label="Confirm disarm" className="mt-3 border-2 border-destructive p-3">
                  <p className="text-[15px] font-semibold text-ink">Disarm {label}?</p>
                  <p className="mt-1 text-[14px] text-[color:var(--text-secondary)]">
                    The alarm goes off for this area. It&apos;s logged under your name. Only disarm when you&apos;re at the building.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Btn tone="danger" disabled={!!api.busy} onClick={() => run("disarm", a.area)}>
                      {api.busy === "alarm" ? "Disarming…" : "Yes, disarm"}
                    </Btn>
                    <Btn tone="outline" onClick={() => setPending(null)}>
                      Cancel
                    </Btn>
                  </div>
                </div>
              )}
              {asking && asking.command !== "disarm" && (
                <div className="mt-3 border border-ink p-3">
                  <p className="text-[15px] font-semibold text-ink">
                    Lockup checklist <span className="font-normal text-[color:var(--text-tertiary)]">· {LOCKUP_CHECKLIST_VERSION}</span>
                  </p>
                  <ul className="mt-2 space-y-1">
                    {LOCKUP_CHECKLIST.map((item) => (
                      <li key={item}>
                        <label className="flex min-h-11 items-center gap-3 text-[14px] text-ink">
                          <input
                            type="checkbox"
                            className="h-5 w-5 shrink-0"
                            checked={ticks.includes(item)}
                            onChange={(e) => setTicks(e.target.checked ? [...ticks, item] : ticks.filter((t) => t !== item))}
                          />
                          <span className="min-w-0">{item}</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Btn disabled={!!api.busy} onClick={() => run(asking.command, a.area)}>
                      {api.busy === "alarm" ? "Sending…" : `${COMMAND_LABEL[asking.command]} now`}
                    </Btn>
                    <Btn tone="outline" onClick={() => setPending(null)}>
                      Cancel
                    </Btn>
                  </div>
                </div>
              )}
              <Msg error={api.error} done={api.done} />
            </div>
          </section>
        );
      })}

      <SectionBar title={snap.viewer.isAdmin ? "Action log" : "Your actions"} meta={String(log.length)} />
      {log.length === 0 ? (
        <p className="px-5 py-4 text-[14px] text-[color:var(--text-tertiary)] md:px-8">Nothing yet.</p>
      ) : (
        <ul className="divide-y divide-rule">
          {log.slice(0, 20).map((l) => (
            <li key={l.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-5 py-2.5 md:px-8">
              <span className="min-w-0 text-[14px] text-ink">
                <span className="font-semibold">{COMMAND_LABEL[l.command]}</span> · {l.actorName}
                {l.area > 0 && <> · area {l.area}</>}
                {l.stateAfter && <span className="text-[color:var(--text-tertiary)]"> · then {STATE_WORDS[l.stateAfter] ?? l.stateAfter}</span>}
                {l.detail && l.result !== "ok" && <span className="block text-[13px] text-[color:var(--text-tertiary)]">{l.detail}</span>}
              </span>
              <span className="flex items-center gap-1.5 text-[13px] text-[color:var(--text-tertiary)]">
                {fmtWhen(l.at)}
                <StatusPill tone={RESULT_TONE[l.result]}>{RESULT_WORD[l.result]}</StatusPill>
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

const RESULT_WORD: Record<AlarmLogEntry["result"], string> = { ok: "Done", refused: "Refused", error: "Failed", unconfirmed: "Check keypad" };
const RESULT_TONE: Record<AlarmLogEntry["result"], "good" | "warn" | "bad"> = { ok: "good", refused: "warn", error: "bad", unconfirmed: "bad" };

const STATE_WORDS: Record<string, string> = {
  armed: "Armed",
  disarmed: "Disarmed",
  notready: "Not ready (a zone is open)",
  stay: "Stay (perimeter)",
  sleep: "Sleep",
  partial: "Part-armed",
  pending: "Counting down",
  alarm: "IN ALARM",
  unknown: "Unknown",
};

function AreaState({ state }: { state: string }) {
  return (
    <span className={cn("font-semibold", state === "disarmed" || state === "notready" ? "text-amber" : state === "alarm" ? "text-destructive" : "text-ink")}>
      {STATE_WORDS[state] ?? state}
    </span>
  );
}

// ── Failed lockups ─────────────────────────────────────────

function LockupsScreen({ api }: { api: AccessApi }) {
  const { snap } = api;
  const people = useMemo(() => snap.members.filter((m) => m.status === "active" || m.status === "approved" || m.status === "revoked"), [snap.members]);
  const [memberId, setMemberId] = useState("");
  const [name, setName] = useState("");
  const [on, setOn] = useState(sastToday());
  const [missed, setMissed] = useState<string[]>([]);
  const [note, setNote] = useState("");

  if (!snap.viewer.isAdmin) return <Empty title="Only access admins record failed lockups" />;
  return (
    <>
      <form
        className="space-y-4 border-b border-rule px-5 py-5 md:max-w-xl md:px-8"
        onSubmit={async (e) => {
          e.preventDefault();
          const ok = await api.act("lockup", { member_id: memberId || null, person_name: name, occurred_on: on, missed, note }, "Failed lockup recorded. It shows on the OPS dashboard.");
          if (ok) {
            setMemberId("");
            setName("");
            setMissed([]);
            setNote("");
          }
        }}
      >
        <p className="text-[14px] text-[color:var(--text-secondary)]">
          Record it here when a lockup was missed. Removing the person is a separate step on their page.
        </p>
        <label className="block">
          <span className={labelCls}>Who locked up</span>
          <select className={field} value={memberId} onChange={(e) => setMemberId(e.target.value)}>
            <option value="">Someone not on the list (type below)</option>
            {people.map((m) => (
              <option key={m.id} value={m.id}>
                {m.fullName}
              </option>
            ))}
          </select>
        </label>
        {!memberId && (
          <label className="block">
            <span className={labelCls}>Name</span>
            <input className={field} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
        )}
        <label className="block">
          <span className={labelCls}>Date</span>
          <input className={field} type="date" value={on} onChange={(e) => setOn(e.target.value)} required />
        </label>
        <fieldset>
          <legend className={labelCls}>What was missed ({LOCKUP_CHECKLIST_VERSION})</legend>
          {LOCKUP_CHECKLIST.map((item) => (
            <label key={item} className="flex min-h-11 items-center gap-3 text-[14px] text-ink">
              <input type="checkbox" className="h-5 w-5 shrink-0" checked={missed.includes(item)} onChange={(e) => setMissed(e.target.checked ? [...missed, item] : missed.filter((x) => x !== item))} />
              <span className="min-w-0">{item}</span>
            </label>
          ))}
        </fieldset>
        <label className="block">
          <span className={labelCls}>Note</span>
          <textarea className={cn(field, "min-h-20")} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <Btn type="submit" disabled={!!api.busy || (!memberId && !name.trim())}>
          {api.busy === "lockup" ? "Saving…" : "Record failed lockup"}
        </Btn>
        <Msg error={api.error} done={api.done} />
      </form>
      <LockupList lockups={snap.lockups} />
    </>
  );
}

export function LockupList({ lockups, limit }: { lockups: Snapshot["lockups"]; limit?: number }) {
  const rows = limit ? lockups.slice(0, limit) : lockups;
  return (
    <>
      <SectionBar title="Failed lockups" meta={String(lockups.length)} />
      {rows.length === 0 ? (
        <p className="px-5 py-4 text-[14px] text-[color:var(--text-tertiary)] md:px-8">None recorded. Good.</p>
      ) : (
        <ul className="divide-y divide-rule">
          {rows.map((f) => (
            <li key={f.id} className="px-5 py-3 md:px-8">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 text-[15px] font-semibold text-ink">{f.personName}</span>
                <span className="text-[13px] text-[color:var(--text-tertiary)]">{fmtDay(f.occurredOn)}</span>
              </div>
              {f.missed.length > 0 && <p className="text-[13px] text-[color:var(--text-secondary)]">Missed: {f.missed.join(", ")}</p>}
              {f.note && <p className="text-[14px] text-[color:var(--text-secondary)]">{f.note}</p>}
              <p className="text-[12px] text-[color:var(--text-tertiary)]">Recorded by {f.recordedByName}</p>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
