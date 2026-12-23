"use client";

/**
 * /prayer-room/scheduling: the manager's home. Two sections only: the
 * eligible list and the rotations. Everything else lives inside a rotation.
 */

import { useState } from "react";
import Link from "next/link";
import { Masthead } from "@/components/ffsa";
import { SubTabs } from "./ui";
import { EligibleList } from "./eligible-list";
import { RotationsList } from "./rotations-list";

type Key = "eligible" | "rotations";

export function ManagerHome({ initialTab = "eligible" }: { initialTab?: Key }) {
  const [tab, setTab] = useState<Key>(initialTab);
  return (
    <div className="ffsa-screen min-w-0">
      <Masthead
        context="Prayer Room · Prayer set scheduling"
        title="Prayer Sets"
        actions={
          <Link
            href="/prayer-room"
            className="inline-flex min-h-11 items-center border border-ink bg-white px-3 py-2 font-mono text-[9px] font-bold uppercase tracking-[0.14em] text-ink hover:bg-bone"
          >
            ← Prayer Room
          </Link>
        }
      />
      <SubTabs
        tabs={[
          { key: "eligible", label: "Eligible list" },
          { key: "rotations", label: "Rotations" },
        ]}
        active={tab}
        onChange={setTab}
      />
      <div className="px-4 py-5 md:px-8 md:py-7">
        {tab === "eligible" ? <EligibleList /> : <RotationsList />}
      </div>
    </div>
  );
}
