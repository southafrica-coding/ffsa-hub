"use client";

// "Log a result" on one point (Gideon, 30 Nov 2026): tap a point on the Condition tab and
// record what it is now (OK, Monitor, Fix now or N/A), with the date, who checked it, a note
// and photos, without doing a whole inspection. The point keeps the result until the next
// inspection that checks it; the log stays in History. Not the weekly or monthly check.

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LOG_LIMITS, loggedResult } from "@/lib/fleet/point-log";
import { STATUS, fmtDate, type ConditionEntry, type ISODate } from "@/lib/fleet/rules";
import { cn } from "@/lib/utils/cn";
import { ActionButton } from "../_components/ui";
import { fleetFetch, minsSince, uploadFleetFile } from "../_components/client-api";
import { BTN_ON, PointHelp, Thumbs, UploadButton } from "./inspect/point";
import { F, field } from "./form-bits";

const BY_KEY = "ffsa-fleet-checked-by";

export interface LogPoint {
  id: string;
  t: string;
  h: string;
  m: { u: string; w?: number | null; f?: number | null } | null;
  r: ConditionEntry | null;
}

/** The point's row on the Condition tab, as one big button that opens Log a result. */
export function LogPointButton({ vehicleId, vehicleName, point, today, children }: { vehicleId: string; vehicleName: string; point: LogPoint; today: ISODate; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Log a result: ${point.t}`}
        className="flex min-h-11 w-full items-start gap-3 text-left text-ink hover:bg-bone focus-visible:bg-bone focus-visible:outline-none"
      >
        {children}
      </button>
      {open && <LogDialog vehicleId={vehicleId} vehicleName={vehicleName} point={point} today={today} onClose={() => setOpen(false)} />}
    </>
  );
}

function LogDialog({ vehicleId, vehicleName, point, today, onClose }: { vehicleId: string; vehicleName: string; point: LogPoint; today: ISODate; onClose: () => void }) {
  const router = useRouter();
  const [openedAt] = useState(() => Date.now());
  const prev = point.r;
  const [picked, setPicked] = useState<string | null>(null);
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  const [date, setDate] = useState(today);
  const [by, setBy] = useState(() => {
    try {
      return localStorage.getItem(BY_KEY) || "";
    } catch {
      return "";
    }
  });
  const [photos, setPhotos] = useState<string[]>([]);
  const [uploading, setUploading] = useState(0);
  const [saving, setSaving] = useState(false);
  const [help, setHelp] = useState(false);

  // A measured point is graded from its value, as on the inspection form.
  const s = loggedResult(point.m ? { m: point.m } : undefined, value, picked);
  const auto = !!point.m && value.trim() !== "" && s !== null;

  async function addPhotos(files: File[]) {
    for (const f of files.slice(0, LOG_LIMITS.photos - photos.length)) {
      setUploading((n) => n + 1);
      try {
        const r = await uploadFleetFile(f, { type: "vehicle", id: vehicleId });
        setPhotos((p) => [...p, r.id]);
      } catch (e) {
        toast.error((e as Error).message);
      } finally {
        setUploading((n) => n - 1);
      }
    }
  }

  async function save() {
    if (!s) return toast.error("Choose OK, Monitor, Fix now or N/A.");
    if (!by.trim()) return toast.error("Say who checked it.");
    if ((s === "fix" || s === "mon") && !note.trim()) return toast.error("Say what you found.");
    setSaving(true);
    try {
      const r = await fleetFetch<{ message: string }>(`/api/vehicles/fleet/vehicles/${vehicleId}/points`, {
        body: { itemId: point.id, result: s, value: point.m ? value : undefined, note: note.trim(), date, by: by.trim(), photos, mins: minsSince(openedAt) },
      });
      try {
        localStorage.setItem(BY_KEY, by.trim());
      } catch {
        /* private window: just not remembered */
      }
      toast.success(r.message);
      onClose();
      router.refresh();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92dvh] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Log a result</DialogTitle>
        </DialogHeader>
        <div className="space-y-1 text-[14px]">
          <p className="font-semibold text-ink">{point.t}</p>
          {point.h && <p className="text-[#55524A]">{point.h}</p>}
          <p className="text-[13px] text-[#55524A]">
            Now: {prev?.s ? `${STATUS[prev.s]}${prev.d ? `, ${fmtDate(prev.d)}` : ""}${prev.n ? `. ${prev.n}` : ""}` : "not checked yet"}
          </p>
          <button type="button" onClick={() => setHelp((h) => !h)} className="min-h-11 font-mono text-[10px] font-bold uppercase tracking-[0.12em] underline">
            {help ? "Hide how to check it" : "How to check it"}
          </button>
          {help && <PointHelp id={point.id} vehicleName={vehicleName} />}
        </div>

        <div className="grid gap-4">
          {point.m && (
            <F label={`Measurement (${point.m.u})`} hint="Fills in the result, as on the inspection form.">
              <input className={field} type="text" inputMode="decimal" value={value} placeholder="0.0" onChange={(e) => setValue(e.target.value)} />
            </F>
          )}
          <div className="grid gap-1.5">
            <span className="mono-label">Result</span>
            <div className="grid grid-cols-4 gap-1.5" role="group" aria-label={`Result: ${point.t}`}>
              {Object.entries(STATUS).map(([k, l]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={s === k}
                  disabled={auto && s !== k}
                  onClick={() => setPicked(k)}
                  className={cn(
                    "min-h-12 border px-1 font-mono text-[11px] font-bold uppercase tracking-[0.06em] disabled:opacity-40",
                    s === k ? BTN_ON[k] : "border-rule-strong bg-white text-ink hover:border-ink"
                  )}
                >
                  {l}
                </button>
              ))}
            </div>
          </div>
          <F label={s === "fix" || s === "mon" ? "What you found" : "Note (optional)"} hint={s === "ok" && prev && (prev.s === "fix" || prev.s === "mon") ? "Fixed it? Say what was done, e.g. “New wiper blades fitted by Motech.”" : undefined}>
            <textarea className={field} rows={3} value={note} maxLength={LOG_LIMITS.note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Both rear tyres at 2.5 mm" />
          </F>
          <F label="Date checked">
            <input className={field} type="date" value={date} min={prev?.d || undefined} max={today} onChange={(e) => setDate(e.target.value)} />
          </F>
          <F label="Checked by">
            <input className={field} value={by} maxLength={LOG_LIMITS.by} placeholder="Your name, or the workshop" onChange={(e) => setBy(e.target.value)} />
          </F>
          <div className="grid gap-2">
            <span className="mono-label">Photos</span>
            <Thumbs ids={photos} caption={point.t} onRemove={(id) => setPhotos((p) => p.filter((x) => x !== id))} />
            {photos.length < LOG_LIMITS.photos && <UploadButton label="Add photo" multiple busy={uploading > 0} onFiles={addPhotos} className="justify-self-start" />}
          </div>
        </div>
        <p className="text-[12px] text-[#55524A]">This doesn’t count as the weekly or monthly check. The next inspection that checks this point replaces it; the log stays in History.</p>
        <DialogFooter className="gap-2">
          <ActionButton onClick={onClose}>Cancel</ActionButton>
          <ActionButton tone="solid" onClick={save} disabled={saving || uploading > 0}>
            {saving ? "Saving…" : "Save"}
          </ActionButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
