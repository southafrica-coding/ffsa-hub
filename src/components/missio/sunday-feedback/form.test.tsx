/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { emptyDraft, NAME_MAX, TEXT_MAX } from "@/lib/missio/sunday-feedback/validate";
import { fallbackTeamName, storedTeamName } from "@/lib/missio/sunday-feedback/server/team-name";
import { invitePreview, PCO_TEAM_ID_FALLBACK, rateLimitedCopy, SundayFeedbackForm } from "./form";
import { SUNDAY_FEEDBACK_TEAM_KINDS, teamCopy } from "@/lib/missio/sunday-feedback/teams";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function render(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(node);
  });
  return { host, unmount: async () => { await act(async () => root.unmount()); host.remove(); } };
}

describe("SundayFeedbackForm", () => {
  it("treats every non-ok view as the same invalid state", async () => {
    const submittedExisting = {
      rating: 4,
      wentWell: "Tight set.",
      improve: "Start on time.",
      issues: "",
      personName: "Lerato",
      personNote: "Played beautifully",
      teamAnswers: { overall: "5" },
      submittedAt: "2026-11-30T16:00:00.000Z",
    };
    const views: Array<React.ComponentProps<typeof SundayFeedbackForm>["view"]> = [
      { status: "invalid" },
      { status: "expired" },
      { status: "submitted", invite: invitePreview({ teamKind: "tech-team" }), existing: submittedExisting },
    ];
    for (const view of views) {
      const rendered = await render(<SundayFeedbackForm token="x" view={view} />);
      expect(rendered.host.textContent).toContain("This link isn’t valid.");
      expect(rendered.host.textContent).not.toContain("This link has expired.");
      expect(rendered.host.textContent).not.toContain("You’ve already sent this week’s note.");
      expect(rendered.host.querySelector("form")).toBeNull();
      await rendered.unmount();
    }
  });

  it("renders Jack's Tech copy on an open invite", async () => {
    const invite = invitePreview({ teamKind: "tech-team" });
    const { host, unmount } = await render(
      <SundayFeedbackForm token="x" view={{ status: "ok", invite, existing: null }} />,
    );
    const text = host.textContent ?? "";
    expect(text).toContain("How did it go?");
    expect(text).toContain("For the tech team");
    expect(text).toContain("How did Audio/Visual go this Sunday overall?");
    expect(text).toContain("Anything you want the pastors to know? Wins, issues, people to follow up with. Totally up to you.");
    expect(text).not.toContain("How was the sound and visuals in the room?");
    expect(text).not.toContain("Any equipment issues?");
    expect(text).toContain("Send this week’s note");
    expect(text).not.toContain("You’ve already sent this week’s note.");
    expect(host.querySelector("button")?.textContent).toContain("Send this week’s note");
    await unmount();
  });

  it("renders the thanks page and the error banner from preview", async () => {
    const invite = invitePreview({ teamKind: "tech-team" });
    const thanks = await render(
      <SundayFeedbackForm token="x" view={{ status: "ok", invite, existing: null }} preview={{ thanks: true }} />,
    );
    expect(thanks.host.textContent).toContain("Thank you.");
    expect(thanks.host.textContent).toContain("Audio/Visual team");
    await thanks.unmount();

    const errors = await render(
      <SundayFeedbackForm
        token="x"
        view={{ status: "ok", invite, existing: null }}
        preview={{ draft: emptyDraft(), banner: "A few things to fix before sending.", fieldErrors: { rating: "Choose a score.", wentWell: "Please tell us." } }}
      />,
    );
    expect(errors.host.textContent).toContain("Choose a score.");
    expect(errors.host.textContent).toContain("A few things to fix before sending.");
    await errors.unmount();

    const size = await render(
      <SundayFeedbackForm
        token="x"
        view={{ status: "ok", invite, existing: null }}
        preview={{
          draft: emptyDraft(),
          banner: "A few things to fix before sending.",
          fieldErrors: { personNote: "Keep the name and note together under 2,000 characters.", teamAnswers: "The team answers are too long. Shorten them and try again." },
        }}
      />,
    );
    expect(size.host.textContent).toContain("Keep the name and note together under 2,000 characters.");
    expect(size.host.textContent).toContain("The team answers are too long. Shorten them and try again.");
    await size.unmount();

    const nameAndTeam = await render(
      <SundayFeedbackForm
        token="x"
        view={{ status: "ok", invite, existing: null }}
        preview={{
          draft: emptyDraft(),
          banner: "A few things to fix before sending.",
          fieldErrors: {
            personName: "Keep this under 200 characters.",
            "team.details": "Keep this under 2,000 characters.",
          },
        }}
      />,
    );
    expect(nameAndTeam.host.textContent).toContain("Keep this under 200 characters.");
    expect(nameAndTeam.host.textContent).toContain("Keep this under 2,000 characters.");
    expect((nameAndTeam.host.querySelector("#person-name") as HTMLInputElement).maxLength).toBe(NAME_MAX);
    expect((nameAndTeam.host.querySelector("#person-note") as HTMLInputElement).maxLength).toBe(TEXT_MAX);
    expect((nameAndTeam.host.querySelector("#details") as HTMLTextAreaElement).maxLength).toBe(TEXT_MAX);
    expect((nameAndTeam.host.querySelector("#went-well") as HTMLTextAreaElement).maxLength).toBe(TEXT_MAX);
    await nameAndTeam.unmount();
  });

  it("uses Retry-After in our own 429 copy and falls back when the header is missing or invalid", () => {
    expect(rateLimitedCopy(null)).toBe("Too many tries. Wait a minute, then try again.");
    expect(rateLimitedCopy("")).toBe("Too many tries. Wait a minute, then try again.");
    expect(rateLimitedCopy("nope")).toBe("Too many tries. Wait a minute, then try again.");
    expect(rateLimitedCopy("-1")).toBe("Too many tries. Wait a minute, then try again.");
    expect(rateLimitedCopy("0")).toBe("Too many tries. Wait a minute, then try again.");
    expect(rateLimitedCopy("30")).toBe("Too many tries. Try again in about 1 minute.");
    expect(rateLimitedCopy("60")).toBe("Too many tries. Try again in about 1 minute.");
    expect(rateLimitedCopy("120")).toBe("Too many tries. Try again in about 2 minutes.");
    const now = Date.parse("Tue, 01 Dec 2026 14:00:00 GMT");
    expect(rateLimitedCopy("Tue, 01 Dec 2026 14:03:00 GMT", now)).toBe("Too many tries. Try again in about 3 minutes.");
    expect(rateLimitedCopy("Tue, 01 Dec 2026 13:00:00 GMT", now)).toBe("Too many tries. Wait a minute, then try again.");
    expect(rateLimitedCopy("120")).not.toContain("120");
  });

  it("shows the optional questions for every team kind", async () => {
    for (const kind of SUNDAY_FEEDBACK_TEAM_KINDS) {
      const copy = teamCopy(kind);
      const { host, unmount } = await render(
        <SundayFeedbackForm token="x" view={{ status: "ok", invite: invitePreview({ teamKind: kind }), existing: null }} />,
      );
      expect(host.textContent).toContain(copy.heading);
      expect(host.textContent).toContain(copy.fields[0]!.label);
      await unmount();
    }
  });

  it("never shows a PCO team <id> fallback — it uses the generic team label", async () => {
    const invite = invitePreview({ teamKind: null, pcoTeamName: "PCO team 211", pcoTeamId: "211" });
    expect(invite.teamLabel).toBe("team");
    expect(invite.thanksName).toBe("the team");
    expect(invite.pcoTeamName).toBeNull();
    expect(invite.chip).toBe("team · Lead");
    expect(JSON.stringify(invite)).not.toContain("PCO team");

    const { host, unmount } = await render(
      <SundayFeedbackForm token="x" view={{ status: "ok", invite, existing: null }} />,
    );
    const text = host.textContent ?? "";
    expect(text).toContain("as this week’s team lead");
    expect(text).toContain("team · Lead");
    expect(text).not.toContain("PCO team");
    expect(text).not.toContain("211");
    await unmount();

    const thanks = await render(
      <SundayFeedbackForm token="x" view={{ status: "ok", invite, existing: null }} preview={{ thanks: true }} />,
    );
    expect(thanks.host.textContent).toContain("the team");
    expect(thanks.host.textContent).not.toContain("PCO team");
    await thanks.unmount();
  });


  it("keeps the copied PCO-team guard equal to Backend's unexported FALLBACK pattern", () => {
    // server/team-name.ts does not export FALLBACK, and is not a client-safe module,
    // so the form keeps a copy. This test is the only place we read Backend's source.
    const src = readFileSync(path.join(process.cwd(), "src/lib/missio/sunday-feedback/server/team-name.ts"), "utf8");
    const match = src.match(/const FALLBACK = \/((?:\\.|[^/])+)\/([a-z]*)/);
    expect(match).not.toBeNull();
    const backend = new RegExp(match![1], match![2]);
    expect(PCO_TEAM_ID_FALLBACK.source).toBe(backend.source);
    expect(PCO_TEAM_ID_FALLBACK.flags).toBe(backend.flags);

    for (const id of ["1", "200", "211", "9".repeat(20)]) {
      const stored = fallbackTeamName(id);
      expect(PCO_TEAM_ID_FALLBACK.test(stored)).toBe(true);
      expect(storedTeamName(stored)).toBeNull();
    }
    expect(PCO_TEAM_ID_FALLBACK.test(fallbackTeamName("1".repeat(21)))).toBe(false);
    expect(PCO_TEAM_ID_FALLBACK.test("Audio/Visual")).toBe(false);
    expect(storedTeamName("Audio/Visual")).toBe("Audio/Visual");
  });

  it("renders Jack's overall + details copy for a non-Tech team, never a PCO team fallback", async () => {
    const copy = teamCopy("worship");
    const { host, unmount } = await render(
      <SundayFeedbackForm
        token="x"
        view={{ status: "ok", invite: invitePreview({ teamKind: "worship", pcoTeamName: "PCO team 211" }), existing: null }}
      />,
    );
    const text = host.textContent ?? "";
    expect(text).toContain("How did Worship go this Sunday overall?");
    expect(text).toContain("Anything you want the pastors to know? Wins, issues, people to follow up with. Totally up to you.");
    expect(text).toContain(copy.heading);
    expect(text).not.toContain("PCO team");
    expect(host.querySelectorAll('[role="radiogroup"]').length).toBe(2);
    expect(host.querySelectorAll('input[type="radio"][name="overall"]').length).toBe(5);
    expect(host.querySelectorAll('input[type="radio"][name="team-overall"]').length).toBe(5);
    expect(host.querySelector('[role="radiogroup"][aria-labelledby="team-overall-label"]')).toBeTruthy();
    await unmount();
  });

  it("is phone-first at 390px: rating buttons share a 5-column grid and labels wrap", () => {
    const css = readFileSync(path.join(process.cwd(), "src/components/missio/sunday-feedback/form.module.css"), "utf8");
    expect(css).toMatch(/\.scale\s*\{[\s\S]*?grid-template-columns:\s*repeat\(5,\s*minmax\(0,\s*1fr\)\)/);
    expect(css).toMatch(/\.score\s*\{[\s\S]*?min-height:\s*52px/);
    expect(css).toMatch(/\.fieldLabel[\s\S]*?overflow-wrap:\s*anywhere/);
    expect(css).toMatch(/\.page\s*\{[\s\S]*?overflow-x:\s*hidden/);
    expect(css).toMatch(/\.column\s*\{[\s\S]*?min-width:\s*0/);
  });

});
