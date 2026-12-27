"use client";

// A room's notes log and photos (migration 466). Operations team and
// Hospitality. Phone first: the photo grid is two across at 390px.

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils/cn";
import { Msg, field, label, useSend } from "../ops-forms";

// ── Add a note ──────────────────────────────────────────────
export function AddNoteForm({ roomId }: { roomId: string }) {
  const { busy, error, done, send } = useSend();
  const [body, setBody] = useState("");
  return (
    <form
      className="grid gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await send(`/api/operations/rooms/${roomId}/notes`, "POST", { body }, "Added.")) setBody("");
      }}
    >
      <label>
        <span className={label}>Add a note</span>
        <textarea
          id={`room-note-${roomId}`}
          className={cn(field, "min-h-20")}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          maxLength={2000}
          placeholder="e.g. Painted the bathroom. Window still sticks."
          required
        />
      </label>
      <div>
        <Button type="submit" variant="outline" disabled={busy || !body.trim()}>{busy ? "Saving…" : "Add note"}</Button>
      </div>
      <Msg error={error} done={done} />
    </form>
  );
}

// ── Upload a photo ──────────────────────────────────────────
export function PhotoUpload({ roomId }: { roomId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [caption, setCaption] = useState("");
  const [file, setFile] = useState<File | null>(null);
  return (
    <form
      className="grid gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!file) return;
        setBusy(true);
        setError(null);
        setDone(null);
        try {
          const fd = new FormData();
          fd.set("photo", file);
          if (caption.trim()) fd.set("caption", caption.trim());
          const res = await fetch(`/api/operations/rooms/${roomId}/photos`, { method: "POST", body: fd });
          const json = await res.json().catch(() => ({}));
          if (!res.ok) setError(json.error ?? "The photo didn't save. Try again.");
          else {
            setDone("Photo added.");
            setFile(null);
            setCaption("");
            (e.target as HTMLFormElement).reset();
            router.refresh();
          }
        } catch {
          setError("Couldn't reach the Hub");
        } finally {
          setBusy(false);
        }
      }}
    >
      <label>
        <span className={label}>Add a photo</span>
        <input id={`room-photo-${roomId}`} className={field} type="file" accept="image/jpeg,image/png,image/webp,image/heic,.heic" capture="environment" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </label>
      <label>
        <span className={label}>What it shows (optional)</span>
        <input id={`room-photo-caption-${roomId}`} className={field} value={caption} onChange={(e) => setCaption(e.target.value)} maxLength={200} placeholder="e.g. Mould above the shower" />
      </label>
      <div>
        <Button type="submit" variant="outline" disabled={busy || !file}>{busy ? "Uploading…" : "Upload photo"}</Button>
      </div>
      <Msg error={error} done={done} />
    </form>
  );
}

// ── The photos ──────────────────────────────────────────────
export type PhotoCard = { id: string; caption: string | null; by: string | null; when: string; request: { id: string; title: string } | null; mine: boolean };

export function PhotoGrid({ photos, canRemoveAll }: { photos: PhotoCard[]; canRemoveAll: boolean }) {
  const { busy, error, send } = useSend();
  const [confirming, setConfirming] = useState<string | null>(null);
  if (photos.length === 0) return <p className="px-5 py-5 text-[14px] text-[color:var(--text-tertiary)] md:px-8">No photos yet.</p>;
  return (
    <div className="px-5 py-4 md:px-8">
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {photos.map((p) => (
          <li key={p.id} className="min-w-0 border border-rule">
            <a href={`/api/operations/photos/${p.id}`} target="_blank" rel="noopener" className="block bg-bone">
              {/* eslint-disable-next-line @next/next/no-img-element -- a signed, private link; next/image can't fetch it */}
              <img src={`/api/operations/photos/${p.id}`} alt={p.caption ?? "Room photo"} loading="lazy" className="aspect-square w-full object-cover" />
            </a>
            <div className="grid gap-1 p-2 text-[12px]">
              {p.caption && <span className="text-ink">{p.caption}</span>}
              <span className="text-[color:var(--text-tertiary)]">{[p.when, p.by].filter(Boolean).join(" · ")}</span>
              {p.request && (
                <a href={`/operations/items/${p.request.id}`} className="truncate font-semibold text-ink underline">
                  With: {p.request.title}
                </a>
              )}
              {(p.mine || canRemoveAll) &&
                (confirming === p.id ? (
                  <span className="flex flex-wrap gap-2">
                    <button type="button" className="min-h-11 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-destructive underline" disabled={busy}
                      onClick={async () => { if (await send(`/api/operations/photos/${p.id}`, "DELETE", {})) setConfirming(null); }}>
                      Yes, remove
                    </button>
                    <button type="button" className="min-h-11 font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-ink underline" onClick={() => setConfirming(null)}>
                      Keep
                    </button>
                  </span>
                ) : (
                  <button type="button" className="min-h-11 justify-self-start font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[color:var(--text-tertiary)] underline" onClick={() => setConfirming(p.id)}>
                    Remove
                  </button>
                ))}
            </div>
          </li>
        ))}
      </ul>
      <Msg error={error} done={null} />
    </div>
  );
}
