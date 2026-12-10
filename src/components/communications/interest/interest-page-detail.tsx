"use client";

import { useState } from "react";
import { Download, Mail } from "lucide-react";
import { interestClient, type InterestClient, type SignupsPage } from "@/lib/interest/client";
import { interestErrorCopy } from "@/lib/interest/errors";
import { defaultFormDefinition, type InterestFormDefinition, type InterestPage, type InterestSignupRow } from "@/lib/interest/types";
import { contactName, formatAnswer, formatSast, interestPageStatus, readDefinition, signupsToCsv } from "@/lib/interest/validation";
import { MessagePeople, type IdentityOption } from "./message-people";
import { SharePanel } from "./share-panel";
import { ActionButton, ActionLink, InterestNotice, LabelTag, LoadError, Loading, Panel, StatusTag, useInterestLoad } from "./ui";

type Loaded = { page: InterestPage; signups: SignupsPage | null };
const NO_SIGNUPS: SignupsPage = { signups: [], total: 0, nextCursor: null };

/** Staff page detail: count, sign-ups with their answers, export, share and "Message these people". */
export function InterestPageDetail({
  pageId,
  canManage,
  canMessage,
  identities,
  client = interestClient,
  saved,
  origin,
  now,
  initialOpen,
}: {
  pageId: string;
  canManage: boolean;
  /** May create draft emails (campaigns). */
  canMessage: boolean;
  identities: IdentityOption[];
  client?: InterestClient;
  saved?: boolean;
  origin?: string;
  now?: Date;
  /** Harness only: open a panel on first render. */
  initialOpen?: "share" | "message";
}) {
  const { state, reload, setState } = useInterestLoad<Loaded>(async () => {
    const [p, s] = await Promise.all([client.getPage(pageId), client.listSignups(pageId)]);
    if (!p.ok) return p;
    return { ok: true, data: { page: p.data, signups: s.ok ? s.data : null } };
  }, [pageId]);

  if (state.status === "loading") return <Loading />;
  if (state.status === "error") return <LoadError error={state.error} onRetry={reload} />;
  return (
    <DetailBody
      data={state.data}
      onData={(data) => setState({ status: "ready", data })}
      onReload={reload}
      canManage={canManage}
      canMessage={canMessage}
      identities={identities}
      client={client}
      saved={saved}
      origin={origin}
      now={now}
      initialOpen={initialOpen}
    />
  );
}

function DetailBody({ data, onData, onReload, canManage, canMessage, identities, client, saved, origin, now, initialOpen }: {
  data: Loaded;
  onData: (d: Loaded) => void;
  onReload: () => void;
  canManage: boolean;
  canMessage: boolean;
  identities: IdentityOption[];
  client: InterestClient;
  saved?: boolean;
  origin?: string;
  now?: Date;
  initialOpen?: "share" | "message";
}) {
  const { page } = data;
  const signupsFailed = data.signups === null;
  const signups = data.signups ?? NO_SIGNUPS;
  const def = readDefinition(page.form_definition, defaultFormDefinition());
  const status = interestPageStatus(page, now);
  const [showShare, setShowShare] = useState(initialOpen === "share");
  const [showMessage, setShowMessage] = useState(initialOpen === "message");
  const [note, setNote] = useState<string | null>(saved ? "Changes saved." : null);
  const [busy, setBusy] = useState<null | "toggle" | "more">(null);
  const total = page.signup_count ?? signups.total;
  const kept = page.keep_updated_count ?? signups.signups.filter((s) => s.keep_updated).length;
  const label = page.label ?? { id: page.label_id, name: "This page's label", color: null };

  async function toggleClosed() {
    const closing = !page.is_closed;
    if (closing && !window.confirm("Close sign-ups now? The page will show your closed message and offer FFSA News instead.")) return;
    setBusy("toggle");
    setNote(null);
    const res = await client.updatePage(page.id, { is_closed: closing });
    setBusy(null);
    if (res.ok) {
      onData({ ...data, page: { ...page, ...res.data } });
      setNote(closing ? "Sign-ups are closed." : "Sign-ups are open again.");
    } else setNote(interestErrorCopy(res.error, "staff_save"));
  }

  async function loadMore() {
    if (!signups.nextCursor) return;
    setBusy("more");
    const res = await client.listSignups(page.id, { cursor: signups.nextCursor });
    setBusy(null);
    if (res.ok) onData({ ...data, signups: { ...res.data, signups: [...signups.signups, ...res.data.signups] } });
    else setNote(interestErrorCopy(res.error, "staff_load"));
  }

  function exportCsv() {
    const csv = signupsToCsv(def, signups.signups);
    const href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = href;
    a.download = `${page.slug}-signups.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(href), 1000);
  }

  return (
    <div className="space-y-5" data-interest-detail="">
      {note && <p role="status" className="border border-ink bg-bone px-4 py-3 text-[13px] text-ink">{note}</p>}

      <section className="border border-ink bg-white" aria-label="Page">
        {page.cover_image_url && (
          // eslint-disable-next-line @next/next/no-img-element -- staff-uploaded cover
          <img src={page.cover_image_url} alt="" className="block w-full border-b-[3px] border-yellow object-cover" style={{ aspectRatio: "20 / 9" }} />
        )}
        <div className="space-y-3 p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="mono-label">Interest sign-up page</p>
              <h2 className="mt-1 break-words font-display text-[26px] font-black uppercase leading-[1.02] tracking-[0.01em] text-ink">{page.title}</h2>
            </div>
            <StatusTag status={status === "open" ? "open" : "closed"} />
          </div>
          <div className="flex flex-wrap items-center gap-2"><span className="mono-label">Label</span><LabelTag name={label.name} color={label.color} /></div>
          <p className="font-mono text-[11.5px] text-[color:var(--text-tertiary)] [overflow-wrap:anywhere]">
            /interest/{page.slug} · {page.is_closed ? "Closed by staff" : page.closes_at ? `${status === "closed" ? "Closed" : "Closes"} ${formatSast(page.closes_at)}` : "No close date"}
          </p>
          <div className="grid grid-cols-2 gap-2">
            {canManage && <ActionLink tone="outline" href={`/communications/interest/${page.id}/edit`}>Edit page</ActionLink>}
            <ActionButton tone="outline" aria-expanded={showShare} onClick={() => setShowShare((v) => !v)} className={canManage ? "" : "col-span-2"}>
              {showShare ? "Hide share" : "Share"}
            </ActionButton>
            {canManage && (
              <ActionButton tone="quiet" className="col-span-2" onClick={toggleClosed} disabled={busy === "toggle"}>
                {page.is_closed ? "Reopen sign-ups" : "Close sign-ups now"}
              </ActionButton>
            )}
          </div>
        </div>
        {showShare && (
          <div className="border-t border-ink">
            <SharePanel slug={page.slug} title={page.title} origin={origin} />
          </div>
        )}
      </section>

      <Panel title="Sign-ups">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-3 border-b border-rule p-4">
          <div>
            <span className="numeral block leading-none" style={{ fontSize: 56 }}>{total}</span>
            <span className="mt-1 block text-[13px] text-[color:var(--text-secondary)]">{total === 1 ? "person has" : "people have"} signed up</span>
          </div>
          <div className="text-right font-mono text-[10.5px] leading-relaxed tracking-[0.06em] text-[color:var(--text-tertiary)]">
            <div><strong className="text-ink">{kept}</strong> ticked “keep me updated”</div>
            <div><strong className="text-ink">{Math.max(0, total - kept)}</strong> didn&apos;t</div>
          </div>
        </div>
        {canMessage && (
          <div className="space-y-2 p-4">
            {!showMessage ? (
              <>
                <ActionButton tone="yellow" className="w-full" onClick={() => setShowMessage(true)}>
                  <Mail className="h-4 w-4" aria-hidden /> Message these people
                </ActionButton>
                <p className="text-[12px] leading-snug text-[color:var(--text-tertiary)]">Starts a draft email with the audience set to the label “{label.name}”.</p>
              </>
            ) : (
              <MessagePeople client={client} label={label} pageTitle={page.title} identities={identities} onCancel={() => setShowMessage(false)} />
            )}
          </div>
        )}
      </Panel>

      <Panel title="Sign-ups list" meta="Newest first">
        {signupsFailed ? (
          <div className="p-4"><InterestNotice title="Sign-ups aren't available yet" body="The list couldn't load. The count above may still be right." onRetry={onReload} /></div>
        ) : signups.signups.length === 0 ? (
          <p className="px-4 py-8 text-center text-[13px] text-[color:var(--text-tertiary)]">No sign-ups yet. Share the link or QR code to get started.</p>
        ) : (
          <>
            <ul className="divide-y divide-rule">
              {signups.signups.map((s) => <SignupRow key={s.id} s={s} def={def} />)}
            </ul>
            <div className="grid gap-2 border-t border-rule p-4 sm:grid-cols-2">
              {signups.nextCursor && (
                <ActionButton tone="outline" onClick={loadMore} disabled={busy === "more"}>{busy === "more" ? "Loading…" : `Load more (${signups.signups.length} of ${signups.total})`}</ActionButton>
              )}
              <ActionButton tone="outline" onClick={exportCsv} className={signups.nextCursor ? "" : "sm:col-span-2"}>
                <Download className="h-3.5 w-3.5" aria-hidden /> Download CSV{signups.nextCursor ? ` (${signups.signups.length} loaded)` : ""}
              </ActionButton>
            </div>
            {signups.nextCursor && <p className="px-4 pb-4 text-[12px] text-[color:var(--text-tertiary)]">The CSV includes the sign-ups loaded on this screen. Load more first to include everyone.</p>}
          </>
        )}
      </Panel>

      <Panel title="What happens on sign-up">
        <ol className="space-y-3 p-4 text-[13px] leading-snug text-ink">
          {[
            "The email (or phone) is matched to an existing contact, or a new contact is created.",
            "The sign-up is saved on this page with their answers and the link's source tag.",
            // TODO(contract): Lead/Jack say every sign-up gets the label and the tick only decides marketing
            // consent; contract §6 currently adds the label only when ticked. Copy follows the Lead until §6 is settled.
            `They're added to the label “${label.name}”.`,
            `If they tick “${def.wording.consent_label}”, their marketing consent is recorded with this page as the source. If they don't, no consent is recorded.`,
          ].map((t, i) => (
            <li key={i} className="flex gap-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center bg-ink font-mono text-[10px] font-bold text-white">{i + 1}</span>
              <span>{t}</span>
            </li>
          ))}
        </ol>
      </Panel>
    </div>
  );
}

function SignupRow({ s, def }: { s: InterestSignupRow; def: InterestFormDefinition }) {
  const name = contactName(s.contact);
  const initials = name.split(/\s+/).map((w) => w[0]).filter(Boolean).slice(0, 2).join("").toUpperCase();
  const answered = def.questions.filter((q) => formatAnswer(q, s.answers?.[q.id]) !== "");
  return (
    <li data-signup-row="" className="flex gap-3 px-4 py-3.5">
      <span aria-hidden className="avatar-square shrink-0" style={{ width: 36, height: 36, fontSize: 12 }}>{initials}</span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
          <span className="min-w-0 break-words text-[14.5px] font-semibold text-ink">{name}</span>
          <span className={`inline-flex border px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-[0.1em] ${s.keep_updated ? "border-ink bg-yellow text-ink" : "border-rule-strong text-[color:var(--text-muted)]"}`}>
            {s.keep_updated ? "Keep updated" : "No updates"}
          </span>
        </div>
        <p className="text-[12.5px] text-[color:var(--text-secondary)] [overflow-wrap:anywhere]">{[s.contact?.email, s.contact?.phone].filter(Boolean).join(" · ")}</p>
        <p className="mt-0.5 font-mono text-[10.5px] tracking-[0.04em] text-[color:var(--text-tertiary)]">
          {formatSast(s.created_at)}{s.source ? ` · via ${s.source}` : ""}
        </p>
        {answered.length > 0 && (
          <dl className="mt-2 space-y-1 border-l-2 border-yellow pl-2.5">
            {answered.map((q) => (
              <div key={q.id} className="text-[12.5px] leading-snug">
                <dt className="text-[color:var(--text-tertiary)]">{q.label}</dt>
                <dd className="font-medium text-ink [overflow-wrap:anywhere]">{formatAnswer(q, s.answers[q.id])}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </li>
  );
}
