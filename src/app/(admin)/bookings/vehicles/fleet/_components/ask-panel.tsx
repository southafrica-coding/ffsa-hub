"use client";

// Fleet Ask (SPEC 5.11): a chat over any Fleet screen. The co-ordinator asks about the
// fleet in plain language, or tells it what to record. Every change comes back as a card
// with the question and a button; nothing is saved until they tap it, and then the page
// sends it to Fleet's own route with their own session (src/lib/fleet/ask/requests.ts).
// Shown only when FLEET_ASK_ENABLED is on (the layout decides).

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils/cn";
import { isAskLink, isProposal, type AskLink, type Proposal } from "@/lib/fleet/ask/requests";
import { ClashError, fleetFetch } from "./client-api";
import { ActionButton } from "./ui";

type PState = "open" | "saving" | "saved" | "cancelled" | "failed";
type Card = Proposal & { state: PState; note?: string; clash?: string };
type Turn = { role: "user" | "assistant"; content: string; cards?: Card[]; links?: AskLink[]; error?: string; pending?: boolean };

const KEY = "ffsa-fleet-ask";
const SUGGEST = [
  "What do I need to do today?",
  "What’s coming up this week?",
  "When is each vehicle’s next service due?",
  "Which vans are free next week?",
  "How do I check tyre tread depth?",
  "Log a km reading for the Honda",
];

function load(): Turn[] {
  try {
    const t = JSON.parse(localStorage.getItem(KEY) || "[]");
    return Array.isArray(t) ? t.filter((x) => x && (x.role === "user" || x.role === "assistant") && typeof x.content === "string").slice(-24) : [];
  } catch {
    return [];
  }
}
function save(turns: Turn[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(turns.filter((t) => !t.pending).slice(-24)));
  } catch {
    /* private window: the chat just isn't kept */
  }
}

/** What Claude is told happened to the cards under an answer. */
function cardNotes(cards?: Card[]) {
  return (cards || [])
    .map((c) =>
      c.state === "saved"
        ? `[Saved] ${c.note || c.done}`
        : c.state === "cancelled"
          ? `[Not saved] The user cancelled: ${c.confirm}`
          : c.state === "failed"
            ? `[Not saved] It failed: ${c.note || ""} (${c.confirm})`
            : `[Not saved yet] Waiting for the user: ${c.confirm}`
    )
    .join("\n");
}
const history = (turns: Turn[]) =>
  turns
    .filter((t) => !t.pending && (t.content || t.cards?.length))
    .map((t) => ({ role: t.role, content: [t.content, cardNotes(t.cards)].filter(Boolean).join("\n\n") || "…" }))
    .slice(-12);

/** Plain text with "- " lists and **bold**, as the Fleet app's fmtChat, without HTML. */
function Rich({ text }: { text: string }) {
  const out: React.ReactNode[] = [];
  let list: string[] = [];
  const bold = (s: string) => s.split(/\*\*(.+?)\*\*/g).map((p, i) => (i % 2 ? <strong key={i}>{p}</strong> : p));
  const flush = () => {
    if (list.length)
      out.push(
        <ul key={out.length} className="my-1 list-disc space-y-0.5 pl-5">
          {list.map((l, i) => (
            <li key={i}>{bold(l)}</li>
          ))}
        </ul>
      );
    list = [];
  };
  for (const line of text.split("\n")) {
    const m = line.match(/^\s*[-*•]\s+(.*)$/);
    if (m) {
      list.push(m[1]);
      continue;
    }
    flush();
    if (line.trim()) out.push(<p key={out.length}>{bold(line)}</p>);
  }
  flush();
  return <div className="space-y-1.5">{out}</div>;
}

export function AskPanel() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const ctl = useRef<AbortController | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const inRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => setTurns(load()), []);
  useEffect(() => {
    save(turns);
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [turns, open]);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open]);

  async function send(text: string) {
    text = text.trim();
    if (!text || busy) return;
    setInput("");
    const next: Turn[] = [...turns, { role: "user", content: text }];
    setTurns([...next, { role: "assistant", content: "", pending: true }]);
    setBusy(true);
    const c = (ctl.current = new AbortController());
    let bot: Turn;
    try {
      const res = await fetch("/api/vehicles/fleet/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: history(next) }),
        signal: c.signal,
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || `Something went wrong (${res.status}).`);
      // Only cards and links the page knows how to send are shown (requests.ts).
      const cards: Card[] = (Array.isArray(out.proposals) ? out.proposals : []).filter(isProposal).map((p: Proposal) => ({ ...p, state: "open" as const }));
      const links: AskLink[] = (Array.isArray(out.links) ? out.links : []).filter(isAskLink);
      bot = { role: "assistant", content: String(out.answer || ""), cards, links };
    } catch (e) {
      bot =
        (e as Error).name === "AbortError"
          ? { role: "assistant", content: "", error: "Stopped." }
          : { role: "assistant", content: "", error: (e as Error).message.startsWith("Failed to fetch") ? "The Hub can’t be reached. Check your connection." : (e as Error).message };
    } finally {
      setBusy(false);
      ctl.current = null;
    }
    setTurns([...next, bot]);
  }

  const setCard = (ti: number, id: string, patch: Partial<Card>) =>
    setTurns((ts) => ts.map((t, i) => (i === ti ? { ...t, cards: t.cards?.map((c) => (c.id === id ? { ...c, ...patch } : c)) } : t)));

  async function confirm(ti: number, card: Card, force = false) {
    setCard(ti, card.id, { state: "saving", clash: undefined });
    try {
      const body = force ? { ...card.request.body, force: true } : card.request.body;
      const r = await fleetFetch<{ message?: string }>(card.request.path, { method: card.request.method, body });
      // The km route's "Saved. <vehicle>: <warning>" says more than our line; keep it.
      setCard(ti, card.id, { state: "saved", note: r.message?.startsWith("Saved. ") ? r.message : card.done });
      router.refresh();
    } catch (e) {
      if (e instanceof ClashError) setCard(ti, card.id, { state: "open", clash: e.message });
      else setCard(ti, card.id, { state: "failed", note: (e as Error).message });
    }
  }

  const clear = () => {
    if (busy) ctl.current?.abort();
    setTurns([]);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          setTimeout(() => inRef.current?.focus(), 50);
        }}
        aria-label="Ask about the fleet"
        className={cn(
          "fixed bottom-40 right-4 z-40 flex h-14 w-14 items-center justify-center border-2 border-[color:var(--ink-bg)] bg-[color:var(--ink-bg)] font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-[color:var(--on-ink)] md:bottom-20 md:right-5",
          busy && "bg-yellow text-[#0A0A0A]",
          open && "hidden"
        )}
      >
        Ask
      </button>

      {open && (
        <div role="dialog" aria-label="Ask" className="fixed inset-0 z-[60] flex flex-col bg-surface-1 text-ink md:inset-y-0 md:left-auto md:right-0 md:w-[440px] md:border-l-2 md:border-ink">
          <div className="flex items-center justify-between bg-[color:var(--ink-bg)] px-4 py-2 text-[color:var(--on-ink)]">
            <span className="font-mono text-[11px] font-bold uppercase tracking-[0.18em]">Ask · Fleet</span>
            <div className="flex gap-1">
              {turns.length > 0 && (
                <button type="button" onClick={clear} className="min-h-11 px-3 font-mono text-[10px] uppercase tracking-[0.14em] text-[color:var(--on-ink)] opacity-80 hover:opacity-100">
                  New chat
                </button>
              )}
              <button type="button" onClick={() => setOpen(false)} className="min-h-11 px-3 font-mono text-[10px] font-bold uppercase tracking-[0.14em]">
                Close
              </button>
            </div>
          </div>

          <div ref={logRef} className="flex-1 space-y-4 overflow-y-auto overflow-x-hidden px-4 py-4 text-[15px] leading-snug text-ink">
            {!turns.length && (
              <div>
                <p className="text-[color:var(--text-muted)]">Ask about the vehicles, or tell Fleet what to record. Nothing changes until you tap the button it shows you. Try one of these:</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {SUGGEST.map((s) => (
                    <button key={s} type="button" onClick={() => send(s)} className="min-h-11 border border-rule-strong bg-bone px-3 py-2 text-left hover:border-ink">
                      {/* The Hub's button style (mono, bold, capitals) would apply: plain text here (Jack's review of #793). */}
                      <span className="font-sans text-[14px] font-normal normal-case leading-snug tracking-normal text-ink">{s}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {turns.map((t, ti) =>
              t.role === "user" ? (
                <div key={ti} className="ml-8 border-l-[3px] border-yellow bg-bone px-3 py-2 break-words">
                  {t.content}
                </div>
              ) : (
                <div key={ti} className="mr-4 space-y-2 break-words">
                  {t.pending ? <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[color:var(--text-quiet)]">Thinking…</p> : t.content ? <Rich text={t.content} /> : null}
                  {t.cards?.map((c) => (
                    <div key={c.id} className="border border-ink bg-surface-1">
                      <p className="px-3 py-2 text-[14px]">{c.confirm}</p>
                      {c.clash && <p className="border-t border-rule px-3 py-2 text-[14px] text-amber">{c.clash}</p>}
                      <div className="border-t border-rule px-3 py-2">
                        {c.state === "open" && (
                          <div className="flex gap-2">
                            <ActionButton tone="solid" onClick={() => confirm(ti, c, !!c.clash)}>
                              {c.clash ? "Save anyway" : c.ok}
                            </ActionButton>
                            <ActionButton onClick={() => setCard(ti, c.id, { state: "cancelled" })}>Cancel</ActionButton>
                          </div>
                        )}
                        {c.state === "saving" && <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[color:var(--text-quiet)]">Saving…</p>}
                        {c.state === "saved" && <p className="text-[14px] font-medium text-grass-text">✓ {c.note || c.done}</p>}
                        {c.state === "cancelled" && <p className="text-[14px] text-[color:var(--text-quiet)]">Cancelled: nothing was changed.</p>}
                        {c.state === "failed" && (
                          <div className="space-y-2">
                            <p className="text-[14px] text-destructive">Not saved: {c.note}</p>
                            <ActionButton onClick={() => confirm(ti, c)}>Try again</ActionButton>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                  {t.links?.map((l) => (
                    <Link
                      key={l.href}
                      href={l.href}
                      onClick={() => setOpen(false)}
                      className="inline-flex min-h-11 items-center border border-ink bg-surface-1 px-3 py-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] hover:bg-bone"
                    >
                      {l.label} →
                    </Link>
                  ))}
                  {t.error && <p className="text-[14px] text-destructive">{t.error}</p>}
                </div>
              )
            )}
          </div>

          <form
            className="border-t-2 border-ink px-4 pb-[calc(env(safe-area-inset-bottom,0px)+12px)] pt-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (busy) ctl.current?.abort();
              else send(input);
            }}
          >
            <label htmlFor="fleet-ask-in" className="mb-1 block font-mono text-[10px] uppercase tracking-[0.14em] text-[color:var(--text-muted)]">
              Your message
            </label>
            <div className="flex items-end gap-2">
              <textarea
                id="fleet-ask-in"
                ref={inRef}
                rows={2}
                value={input}
                enterKeyHint="send"
                placeholder="Type, or tap the microphone on your keyboard to speak"
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    send(input);
                  }
                }}
                className="min-h-11 flex-1 resize-none border border-ink px-3 py-2 text-[16px] outline-none focus:border-2"
              />
              <ActionButton type="submit" tone="solid" className="min-w-[72px]">
                {busy ? "Stop" : "Send"}
              </ActionButton>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
