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

  it("keeps Tech's mockup keys readable as Rating and Details", async () => {
    const tech: SundayDebriefView = {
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
              teamAnswers: { av_quality: 5, equipment: "Handheld mic dropped out once." },
            },
          ],
        },
      ],
    };
    const { host, unmount } = await render(<SundayDebrief view={tech} />);
    expect(host.textContent).toContain("Rating");
    expect(host.textContent).toContain("5/5");
    expect(host.textContent).toContain("Details");
    expect(host.textContent).toContain("Handheld mic dropped out once.");
    await unmount();
  });

  it("teamAnswerFacts drops blank ratings and details", () => {
    expect(teamAnswerFacts({}, "worship")).toEqual([]);
    expect(teamAnswerFacts({ overall: 0, details: "" }, "worship")).toEqual([]);
    expect(teamAnswerFacts({ overall: 3 }, "worship")).toEqual([{ label: "Rating", value: "3/5" }]);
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
