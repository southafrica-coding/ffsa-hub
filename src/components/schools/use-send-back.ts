"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { ChangeRequestHistoryItem, ReviewBanner } from "@/app/(admin)/schools/[programId]/applicant-review";
import type { SendBackSection } from "@/components/schools/send-back-sheet";

export type ChangeQuestion = { id: string; label: string; type: string };

export type ChangeHistoryRow = {
  id: string;
  note: string;
  section_ids: string[];
  section_labels: string[];
  requested_by: string;
  requested_by_name: string;
  created_at: string;
  expires_at: string;
  expires_label: string;
  consumed_at: string | null;
  superseded_at: string | null;
  open: boolean;
};

function formatWhen(value: string): string {
  return new Date(value).toLocaleDateString("en-ZA", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Africa/Johannesburg",
  });
}

function questionIdsForSections(questions: ChangeQuestion[], sectionIds: string[]): string[] {
  if (sectionIds.length === 0) return [];
  const flagged = new Set(sectionIds);
  const ids: string[] = [];
  let current: string | null = null;
  for (const question of questions) {
    if (question.type === "section_header") current = question.id;
    const section = question.type === "section_header" ? question.id : current;
    if (section && flagged.has(section)) ids.push(question.id);
  }
  return ids;
}

function historyItems(rows: ChangeHistoryRow[]): ChangeRequestHistoryItem[] {
  const items: ChangeRequestHistoryItem[] = [];
  for (const row of [...rows].reverse()) {
    items.push({
      id: row.id,
      when: formatWhen(row.created_at),
      who: row.requested_by_name,
      text: row.superseded_at && !row.consumed_at ? "Email replaced by a later request" : "Sent back for changes",
      note: row.note,
      sections: row.section_labels.length ? `Asked about: ${row.section_labels.join(", ")}` : null,
      state: row.open ? "open" : "past",
    });
    if (row.consumed_at) {
      items.push({
        id: `${row.id}-back`,
        when: formatWhen(row.consumed_at),
        who: "Applicant",
        text: "Sent changes back in",
        state: "done",
      });
    }
  }
  return items;
}

export function useSendBack(responseId: string | null) {
  const [sections, setSections] = useState<SendBackSection[]>([]);
  const [questions, setQuestions] = useState<ChangeQuestion[]>([]);
  const [history, setHistory] = useState<ChangeHistoryRow[]>([]);
  const [needsConfirm, setNeedsConfirm] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async (id: string) => {
    setLoadError(null);
    try {
      const res = await fetch(
        `/api/schools/applications/request-changes?response_id=${encodeURIComponent(id)}`
      );
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        needs_confirm?: boolean;
        status?: string;
        sections?: SendBackSection[];
        questions?: ChangeQuestion[];
        history?: ChangeHistoryRow[];
      };
      if (!res.ok) {
        setLoadError(data.error ?? "Could not load change requests.");
        return;
      }
      setNeedsConfirm(!!data.needs_confirm);
      setStatus(data.status ?? null);
      setSections(data.sections ?? []);
      setQuestions(data.questions ?? []);
      setHistory(data.history ?? []);
    } catch {
      setLoadError("Could not load change requests.");
    }
  }, []);

  useEffect(() => {
    if (!responseId) {
      setSections([]);
      setQuestions([]);
      setHistory([]);
      setNeedsConfirm(false);
      setStatus(null);
      setOpen(false);
      setError(null);
      return;
    }
    void load(responseId);
  }, [responseId, load]);

  const latestOpen = history.find((row) => row.open) ?? null;
  const latestConsumed = history.find((row) => row.consumed_at) ?? null;

  const banner: ReviewBanner | null = useMemo(() => {
    if (latestOpen) {
      return {
        tone: "requested",
        title: "Changes requested",
        body: `${latestOpen.requested_by_name} sent this back on ${formatWhen(latestOpen.created_at)}. The link expires on ${latestOpen.expires_label}.`,
      };
    }
    if ((status === "resubmitted" || latestConsumed) && latestConsumed && !latestOpen) {
      return {
        tone: "resubmitted",
        title: "Changes sent back in",
        body: `Received ${formatWhen(latestConsumed.consumed_at!)}. Review the updated answers, then accept or send back again.`,
      };
    }
    return null;
  }, [latestOpen, latestConsumed, status]);

  const flaggedQuestionIds = latestOpen
    ? questionIdsForSections(questions, latestOpen.section_ids)
    : [];
  const updatedQuestionIds =
    !latestOpen && latestConsumed
      ? questionIdsForSections(questions, latestConsumed.section_ids)
      : [];

  const sendBackLabel = latestOpen
    ? "Resend email"
    : history.length > 0
      ? "Send back again"
      : "Send back for changes";

  const requestHistory = historyItems(history);

  const send = useCallback(
    async (input: { note: string; sectionIds: string[] }): Promise<boolean> => {
      if (!responseId) return false;
      const confirmFirst =
        needsConfirm &&
        !window.confirm(
          "This application already has a decision. Send it back anyway? The applicant will be asked to make changes."
        );
      if (confirmFirst) return false;

      setBusy(true);
      setError(null);
      try {
        const res = await fetch("/api/schools/applications/request-changes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            response_id: responseId,
            note: input.note,
            section_ids: input.sectionIds,
            confirm: needsConfirm,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          code?: string;
          skipped?: boolean;
        };
        if (res.status === 409 && data.code === "confirm_required") {
          const ok = window.confirm(
            data.error ??
              "This application already has a decision. Send it back anyway? The applicant will be asked to make changes."
          );
          if (!ok) return false;
          const retry = await fetch("/api/schools/applications/request-changes", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              response_id: responseId,
              note: input.note,
              section_ids: input.sectionIds,
              confirm: true,
            }),
          });
          const retryData = (await retry.json().catch(() => ({}))) as {
            error?: string;
            skipped?: boolean;
          };
          if (!retry.ok) {
            setError(retryData.error ?? "Could not send the email.");
            return false;
          }
          setOpen(false);
          await load(responseId);
          return true;
        }
        if (!res.ok) {
          setError(data.error ?? "Could not send the email.");
          return false;
        }
        setOpen(false);
        await load(responseId);
        return true;
      } catch {
        setError("Could not send the email.");
        return false;
      } finally {
        setBusy(false);
      }
    },
    [responseId, needsConfirm, load]
  );

  return {
    sections,
    questions,
    history,
    needsConfirm,
    status,
    open,
    setOpen,
    busy,
    error,
    loadError,
    banner,
    flaggedQuestionIds,
    updatedQuestionIds,
    sendBackLabel,
    requestHistory,
    latestOpen,
    send,
    reload: () => (responseId ? load(responseId) : Promise.resolve()),
  };
}
