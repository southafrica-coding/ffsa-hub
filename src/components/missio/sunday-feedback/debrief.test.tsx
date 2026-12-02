/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SundayDebrief, TEAM_FEEDBACK_HREF, teamAnswerFacts } from "./debrief";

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

describe("SundayDebrief link card", () => {
  it("points to Volunteers → Team feedback for last Sunday, with no notes inline", async () => {
    const { host, unmount } = await render(<SundayDebrief view={{ serviceDateLabel: "Sunday 29 November" }} />);
    const card = host.querySelector("[data-testid=sunday-feedback-debrief]");
    expect(card).toBeTruthy();
    const text = card?.textContent ?? "";
    expect(text).toContain("Last Sunday");
    expect(text).toContain("Team feedback");
    expect(text).toContain("Sunday 29 November");
    expect(text).toContain("This week’s team notes now live in Volunteers, with earlier Sundays kept there too.");
    const link = host.querySelector<HTMLAnchorElement>("[data-testid=sunday-feedback-open-volunteers]");
    expect(link?.textContent).toBe("Open Volunteers");
    expect(link?.getAttribute("href")).toBe(TEAM_FEEDBACK_HREF);
    expect(TEAM_FEEDBACK_HREF).toBe("/missio/volunteers?tab=feedback");
    expect(host.querySelector("dl")).toBeNull();
    await unmount();
  });

  it("link card css: 44px target, focus ring, wraps at 390px", () => {
    const css = readFileSync(path.join(process.cwd(), "src/components/missio/sunday-feedback/debrief.module.css"), "utf8");
    expect(css).toMatch(/\.open\s*\{[\s\S]*?min-height:\s*44px/);
    expect(css).toMatch(/\.open:focus-visible\s*\{[\s\S]*?outline:/);
    expect(css).toMatch(/\.title\s*\{[\s\S]*?overflow-wrap:\s*anywhere/);
    expect(css).not.toMatch(/white-space:\s*nowrap/);
  });
});

describe("teamAnswerFacts (used by Volunteers → Team feedback)", () => {
  it("drops blank ratings and details, and leaves unknown keys as stored", () => {
    expect(teamAnswerFacts({}, "worship")).toEqual([]);
    expect(teamAnswerFacts(null, "worship")).toEqual([]);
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

  it("shows unknown keys as-is when the team kind is unknown", () => {
    expect(teamAnswerFacts({ overall: 4 }, null)).toEqual([{ label: "overall", value: "4" }]);
  });
});
