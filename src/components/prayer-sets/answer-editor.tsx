"use client";

/**
 * Enter an answer that came in on Slack or by hand, or override someone's
 * answer (Jaden's corrections). PUT /api/prayer-sets/rotations/[id]/availability/[personId].
 */

import { useEffect, useState } from "react";
import { Drawer } from "@/components/ffsa/client";
import { call, errorText, type ApiError } from "./api";
import { AnswerFields, answerBody, checkAnswer, draftFrom, type AnswerDraft, type AnswerProblems } from "./answer-fields";
import { Btn, DrawerFooter, Group, Notice, Toggle } from "./ui";
import type { AnswerRow, AvailabilitySource } from "./types";

const SOURCES: { value: Exclude<AvailabilitySource, "hub">; label: string }[] = [
  { value: "slack", label: "Slack" },
  { value: "manual", label: "In person" },
  { value: "jaden_override", label: "Override" },
];

export function AnswerEditor({
  rotationId,
  row,
  onClose,
  onSaved,
}: {
  rotationId: string;
  row: AnswerRow | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [d, setD] = useState<AnswerDraft>(draftFrom(null));
  const [source, setSource] = useState<Exclude<AvailabilitySource, "hub">>("slack");
  const [problems, setProblems] = useState<AnswerProblems>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  useEffect(() => {
    if (!row) return;
    setD(draftFrom(row.availability));
    setSource(row.availability ? "jaden_override" : "slack");
    setProblems({});
    setError(null);
  }, [row]);

  async function save() {
    // Managers may save a partial answer (a Slack reply rarely covers all of
    // it), so only the shape is checked here, not the commitment tick.
    const p = checkAnswer({ ...d, commitment_accepted: true });
    setProblems(p);
    if (Object.keys(p).length) return;
    setBusy(true);
    setError(null);
    const r = await call(`/api/prayer-sets/rotations/${rotationId}/availability/${row!.person_id}`, {
      method: "PUT",
      body: { ...answerBody(d), source },
    });
    setBusy(false);
    if (!r.ok) return setError(r.error);
    onSaved(`${row!.display_name}'s answer saved.`);
  }

  return (
    <Drawer open={!!row} onClose={onClose} label={row?.availability ? "Override answer" : "Enter answer"}>
      {row && (
        <div className="space-y-6 px-5 py-5">
          <div>
            <p className="font-display text-[22px] font-black uppercase leading-tight text-ink">{row.display_name}</p>
            <p className="mt-1 text-[13px] text-[color:var(--text-tertiary)]">
              {row.availability?.source === "hub"
                ? "They answered on the Hub. Saving here replaces their answer."
                : "Use this for answers that came in on Slack or in person."}
            </p>
          </div>
          <Group legend="Where this answer came from">
            <div className="grid grid-cols-3 gap-1.5">
              {SOURCES.map((s) => (
                <Toggle key={s.value} on={source === s.value} onClick={() => setSource(s.value)}>
                  {s.label}
                </Toggle>
              ))}
            </div>
          </Group>
          <AnswerFields value={d} onChange={setD} problems={problems} idPrefix="ps-m" />
          {error && <Notice tone="error">{errorText(error, "this answer")}</Notice>}
        </div>
      )}
      <DrawerFooter>
        <Btn tone="quiet" onClick={onClose}>
          Cancel
        </Btn>
        <Btn onClick={save} disabled={busy}>
          {busy ? "Saving…" : "Save answer"}
        </Btn>
      </DrawerFooter>
    </Drawer>
  );
}
