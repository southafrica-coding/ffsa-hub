"use client";

/**
 * /prayer-room/scheduling/[rotationId]: one rotation, four tabs only —
 * Answers, Builder, Subs, Final. No rule checks, load overview or Monday page.
 */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Masthead, StatusPill } from "@/components/ffsa";
import { errorText, fetchRotation, type ApiError } from "./api";
import { STATUS_LABEL, STATUS_TONE, fmtRange, plural } from "./format";
import { Loading, Notice, SubTabs } from "./ui";
import { AnswersTab } from "./answers-tab";
import { BuilderTab } from "./builder-tab";
import { SubsTab } from "./subs-tab";
import { ExportTab } from "./export-tab";
import type { Rotation } from "./types";

export type WorkspaceTab = "answers" | "builder" | "subs" | "final";

export function RotationWorkspace({ rotationId, initialTab = "answers" }: { rotationId: string; initialTab?: WorkspaceTab }) {
  const [tab, setTab] = useState<WorkspaceTab>(initialTab);
  const [rotation, setRotation] = useState<Rotation | null | undefined>(undefined);
  const [error, setError] = useState<ApiError | null>(null);

  const load = useCallback(async () => {
    const r = await fetchRotation(rotationId);
    if (!r.ok) {
      setError(r.error);
      setRotation((x) => x ?? null);
      return;
    }
    setError(null);
    setRotation(r.data);
  }, [rotationId]);

  useEffect(() => {
    void load();
  }, [load]);

  const back = (
    <Link
      href="/prayer-room/scheduling?tab=rotations"
      className="inline-flex min-h-11 items-center border border-ink bg-white px-3 py-2 font-mono text-[9px] font-bold uppercase tracking-[0.14em] text-ink hover:bg-bone"
    >
      ← Rotations
    </Link>
  );

  if (rotation === undefined) return <Loading what="Loading the rotation" />;
  if (!rotation)
    return (
      <div className="ffsa-screen">
        <Masthead context="Prayer Room · Prayer sets" title="Rotation" actions={back} />
        <div className="px-4 py-6 md:px-8">
          <Notice tone="error">{error ? errorText(error, "this rotation") : "Couldn't find this rotation. It may have been removed."}</Notice>
        </div>
      </div>
    );

  return (
    <div className="ffsa-screen min-w-0">
      <Masthead
        context={`Prayer sets · ${fmtRange(rotation.start_date, rotation.end_date)} · ${plural(rotation.dates.length, "set")}`}
        title={rotation.name}
        actions={
          <>
            <StatusPill tone={STATUS_TONE[rotation.status]}>{STATUS_LABEL[rotation.status]}</StatusPill>
            {back}
          </>
        }
      />
      <SubTabs
        tabs={[
          { key: "answers", label: "Answers" },
          { key: "builder", label: "Builder" },
          { key: "subs", label: "Subs" },
          { key: "final", label: "Final" },
        ]}
        active={tab}
        onChange={setTab}
      />
      <div className="px-4 py-5 md:px-8 md:py-7">
        {tab === "answers" && <AnswersTab rotation={rotation} />}
        {tab === "builder" && <BuilderTab rotation={rotation} />}
        {tab === "subs" && <SubsTab rotation={rotation} />}
        {tab === "final" && <ExportTab rotation={rotation} onChanged={load} />}
      </div>
    </div>
  );
}
