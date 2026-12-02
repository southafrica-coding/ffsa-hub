/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { SundayDebriefView } from "@/lib/missio/sunday-feedback/types";
import { SundayDebrief, teamAnswerFacts } from "./debrief";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function render(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(node);
  });
  return {
    host,
    unmount: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

const longDetails =
  "The welcome at the door felt warm, and we spent a long time talking with a first-timer who had questions about kids ministry, parking, and whether anyone could follow up mid-week.";

function view(teamAnswers: Record<string, unknown>): SundayDebriefView {
  return {
    serviceDate: "2026-11-29",
    serviceDateLabel: "Sunday 29 November",
    teams: [
      {
        key: "welcoming",
        label: "Ushers",
        kind: "welcoming",
        notes: [
          {
            inviteId: "i1",
            position: "Lead",
            state: "submitted",
            rating: 4,
            wentWell: "Tight set.",
            improve: "Start on time.",
            issues: null,
            celebrateFollowup: null,
            teamAnswers,
          },
        ],
      },
    ],
  };
}

describe("SundayDebrief team answers", () => {
  it("shows each team's rating and details, and omits empty answers", async () => {
    const answered = await render(<SundayDebrief view={view({ overall: 4, details: longDetails })} />);
    const text = answered.host.textContent ?? "";
    expect(text).toContain("Ushers");
    expect(text).toContain("Rating");
    expect(text).toContain("4/5");
    expect(text).toContain("Details");
    expect(text).toContain(longDetails);
    expect(text).not.toContain("How did Ushers go this Sunday overall? 4/5");
    await answered.unmount();

    const empty = await render(<SundayDebrief view={view({})} />);
    const emptyText = empty.host.textContent ?? "";
    expect(emptyText).toContain("Tight set.");
    expect(emptyText).toContain("Overall 4/5");
    expect(emptyText).not.toContain("Rating");
    expect(emptyText).not.toContain("Details");
    await empty.unmount();
  });

  function techView(teamAnswers: Record<string, unknown>): SundayDebriefView {
    return {
      serviceDate: "2026-11-29",
      serviceDateLabel: "Sunday 29 November",
      teams: [
        {
          key: "tech-team",
          label: "Audio/Visual",
          kind: "tech-team",
          notes: [
            {
              inviteId: "i1",
              position: "Lead",
              state: "submitted",
              rating: 5,
              wentWell: "Clear mix.",
              improve: "Cue slides earlier.",
              issues: null,
              celebrateFollowup: null,
              teamAnswers,
            },
          ],
        },
      ],
    };
  }

  it("shows Tech overall + details as Rating and Details, like the other teams", async () => {
    const { host, unmount } = await render(
      <SundayDebrief view={techView({ overall: 5, details: "Handheld mic dropped out once." })} />,
    );
    const text = host.textContent ?? "";
    expect(text).toContain("Rating");
    expect(text).toContain("5/5");
    expect(text).toContain("Details");
    expect(text).toContain("Handheld mic dropped out once.");
    expect(text).not.toContain("av_quality");
    expect(text).not.toContain("equipment");
    await unmount();
  });

  it("renders leftover Tech av_quality / equipment keys as-is, without remapping or crashing", async () => {
    const { host, unmount } = await render(
      <SundayDebrief view={techView({ av_quality: 5, equipment: "Handheld mic dropped out once." })} />,
    );
    const text = host.textContent ?? "";
    expect(text).toContain("av_quality");
    expect(text).toContain("5");
    expect(text).toContain("equipment");
    expect(text).toContain("Handheld mic dropped out once.");
    expect(text).not.toContain("Rating");
    expect(text).not.toContain("Details");
    await unmount();
  });

  it("teamAnswerFacts drops blank ratings and details, and leaves unknown keys as stored", () => {
    expect(teamAnswerFacts({}, "worship")).toEqual([]);
    expect(teamAnswerFacts({ overall: 0, details: "" }, "worship")).toEqual([]);
    expect(teamAnswerFacts({ overall: 3 }, "worship")).toEqual([{ label: "Rating", value: "3/5" }]);
    expect(teamAnswerFacts({ av_quality: 5, equipment: "Mic 3" }, "tech-team")).toEqual([
      { label: "av_quality", value: "5" },
      { label: "equipment", value: "Mic 3" },
    ]);
    expect(teamAnswerFacts({ overall: 4, details: "Clear mix.", av_quality: 5 }, "tech-team")).toEqual([
      { label: "Rating", value: "4/5" },
      { label: "Details", value: "Clear mix." },
      { label: "av_quality", value: "5" },
    ]);
  });

  it("facts and notes wrap at 390px: overflow-wrap anywhere, stacked columns on a phone", () => {
    const css = readFileSync(path.join(process.cwd(), "src/components/missio/sunday-feedback/debrief.module.css"), "utf8");
    expect(css).toMatch(/\.facts dd[\s\S]*?overflow-wrap:\s*anywhere/);
    expect(css).toMatch(/\.facts\s*\{[\s\S]*?minmax\(0,\s*1fr\)/);
    expect(css).toMatch(/@media \(max-width:\s*430px\)[\s\S]*?grid-template-columns:\s*minmax\(0,\s*1fr\)/);
    expect(css).toMatch(/\.name\s*\{[\s\S]*?overflow-wrap:\s*anywhere/);
    expect(css).not.toMatch(/white-space:\s*nowrap/);
  });
});
