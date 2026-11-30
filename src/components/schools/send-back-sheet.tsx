"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils/cn";

export type SendBackSection = { id: string; label: string };

export function SendBackSheet({
  applicantName,
  applicantEmail,
  programName,
  sections,
  initialNote = "",
  initialSectionIds = [],
  busy,
  error,
  onClose,
  onSend,
}: {
  applicantName: string;
  applicantEmail: string;
  programName: string;
  sections: SendBackSection[];
  initialNote?: string;
  initialSectionIds?: string[];
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSend: (input: { note: string; sectionIds: string[] }) => void;
}) {
  const [mounted, setMounted] = useState(false);
  const [note, setNote] = useState(initialNote);
  const [sectionIds, setSectionIds] = useState<string[]>(initialSectionIds);

  useEffect(() => setMounted(true), []);
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy) onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  if (!mounted) return null;

  function toggle(id: string) {
    setSectionIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
    );
  }

  const firstName = applicantName.split(" ")[0] || "them";

  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-stretch justify-center bg-black/45 md:items-center md:p-6">
      <div
        role="dialog"
        aria-labelledby="send-back-title"
        className="flex h-full w-full max-w-[640px] flex-col overflow-hidden bg-white md:h-auto md:max-h-[88vh] md:border md:border-ink"
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-ink px-4 py-4 md:px-6">
          <div>
            <p className="mb-2 flex items-center gap-2 font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-[color:var(--text-secondary)]">
              <span className="h-[3px] w-3.5 shrink-0 bg-yellow" />
              {programName}
            </p>
            <h2
              id="send-back-title"
              className="font-display text-[28px] font-black uppercase leading-[0.92] tracking-[-0.02em] text-ink"
            >
              Send back for changes
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
            className="px-2 py-2 font-mono text-[14px] text-ink hover:text-electric disabled:opacity-50"
          >
            ✕
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-auto px-4 py-4 md:px-6">
          <p className="mb-4 text-[13.5px] text-[color:var(--text-secondary)]">
            To <strong className="text-ink">{applicantName}</strong> · {applicantEmail}
          </p>

          <label className="mb-2 block font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
            Your note to {firstName}
          </label>
          <textarea
            value={note}
            onChange={(event) => setNote(event.target.value)}
            rows={5}
            required
            disabled={busy}
            placeholder={`Hi ${firstName} — tell them what needs to change…`}
            className="mb-4 w-full resize-y border border-ink border-l-[3px] bg-transparent px-3 py-2.5 text-[14px] leading-[1.5] text-ink placeholder:text-[color:var(--text-tertiary)] focus:outline-none disabled:opacity-50"
          />

          {sections.length > 0 && (
            <>
              <p className="mb-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
                Which sections need a look? · optional
              </p>
              <div className="mb-4 border border-rule">
                {sections.map((section) => {
                  const on = sectionIds.includes(section.id);
                  return (
                    <label
                      key={section.id}
                      className={cn(
                        "flex cursor-pointer items-center gap-3 border-b border-rule px-3 py-2.5 text-[14px] last:border-b-0",
                        on && "bg-[var(--yellow-dim,#FFF4D9)]"
                      )}
                    >
                      <span
                        className={cn(
                          "grid h-[18px] w-[18px] shrink-0 place-items-center border border-ink text-[12px] font-black",
                          on ? "bg-ink text-yellow" : "bg-white"
                        )}
                      >
                        {on ? "✓" : ""}
                      </span>
                      <input
                        type="checkbox"
                        className="sr-only"
                        checked={on}
                        disabled={busy}
                        onChange={() => toggle(section.id)}
                      />
                      {section.label}
                    </label>
                  );
                })}
              </div>
            </>
          )}

          <p className="mb-2 font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[color:var(--text-secondary)]">
            Email preview
          </p>
          <div className="mb-3 bg-black px-3.5 py-3.5 text-[#C5C2AE]">
            <p className="mb-2 font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-yellow">
              • Update needed
            </p>
            <p className="mb-2.5 font-display text-[18px] font-black uppercase leading-[0.95] tracking-[-0.02em] text-white">
              Please update your application
            </p>
            <span className="inline-block rounded-xl bg-yellow px-4 py-2.5 font-display text-[12px] font-black uppercase tracking-[0.04em] text-black">
              Update my application →
            </span>
          </div>
          <p className="text-[12.5px] text-[color:var(--text-secondary)]">
            The link in the email is just for this application. It expires in 14 days, and {firstName} does
            not need a Hub account.
          </p>
          {error && <p className="mt-3 text-[13px] text-destructive">{error}</p>}
        </div>

        <div className="flex shrink-0 gap-2 border-t border-ink bg-white px-4 py-3 md:justify-end md:px-6">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="inline-flex min-h-11 flex-1 items-center justify-center border border-ink bg-white px-4 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-ink disabled:opacity-50 md:flex-none md:min-w-[140px]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onSend({ note, sectionIds })}
            disabled={busy || note.trim().length === 0}
            className="inline-flex min-h-11 flex-1 items-center justify-center border border-ink bg-ink px-4 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-white hover:bg-[var(--ink-bg-hover)] disabled:opacity-50 md:flex-none md:min-w-[140px]"
          >
            {busy ? "Sending…" : "Send email"}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
