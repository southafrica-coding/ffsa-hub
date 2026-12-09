/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { SERVE_TEAMS } from "@/lib/missio/serve-teams";
import { DEFAULT_SERVE_FORM_INTRO, DEFAULT_SERVE_FORM_QUESTIONS, DEFAULT_SERVE_FORM_TITLE } from "@/lib/missio/serve-form-config";
import { PublicJoinForm } from "./public-form";
import type { ServeJoinFormView } from "@/lib/missio/serve-join/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const view: ServeJoinFormView = {
  title: DEFAULT_SERVE_FORM_TITLE,
  intro: DEFAULT_SERVE_FORM_INTRO,
  questions: DEFAULT_SERVE_FORM_QUESTIONS,
  teams: SERVE_TEAMS,
  houses: [],
  prefill: {},
  tokenPresent: false,
};

async function render(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(node);
  });
  return { host, unmount: async () => { await act(async () => root.unmount()); host.remove(); } };
}

describe("Public join form preselect and Ushers label", () => {
  it("shows Ushers as the display label for the stored welcoming id", async () => {
    const { host, unmount } = await render(<PublicJoinForm view={view} token={null} endpoint="/api/serve/missio/join" />);
    expect(host.textContent).toContain("Ushers");
    expect(host.textContent).not.toContain("Welcoming");
    await unmount();
  });

  it("preselects a public team from ?team= and ignores an unknown value", async () => {
    const { host, unmount } = await render(
      <PublicJoinForm view={view} token={null} endpoint="/api/serve/missio/join" preselectedTeamId="tech-team" />
    );
    const pressed = [...host.querySelectorAll("[aria-pressed=true]")].map((el) => el.textContent);
    expect(pressed.some((label) => label?.includes("Tech team"))).toBe(true);
    await unmount();

    const again = await render(
      <PublicJoinForm view={view} token={null} endpoint="/api/serve/missio/join" preselectedTeamId="worship" />
    );
    expect(again.host.querySelector("[aria-pressed=true]")).toBeNull();
    await again.unmount();
  });

  it("accepts Backend public keys tech and setup", async () => {
    const tech = await render(
      <PublicJoinForm view={view} token={null} endpoint="/api/serve/missio/join" preselectedTeamId="tech" />
    );
    expect([...tech.host.querySelectorAll("[aria-pressed=true]")].some((el) => el.textContent?.includes("Tech team"))).toBe(true);
    await tech.unmount();

    const setup = await render(
      <PublicJoinForm view={view} token={null} endpoint="/api/serve/missio/join" preselectedTeamId="setup" />
    );
    expect([...setup.host.querySelectorAll("[aria-pressed=true]")].some((el) => el.textContent?.includes("Setup"))).toBe(true);
    await setup.unmount();
  });

  it("accepts the Ushers alias and stores the welcoming id", async () => {
    const { host, unmount } = await render(
      <PublicJoinForm view={view} token={null} endpoint="/api/serve/missio/join" preselectedTeamId="ushers" />
    );
    const pressed = host.querySelector("[aria-pressed=true]");
    expect(pressed?.textContent).toContain("Ushers");
    await unmount();
  });

  it("does not preselect a team hidden in Form settings, even through the SERVE_TEAMS fallback", async () => {
    const empty = await render(
      <PublicJoinForm
        view={{ ...view, teams: [] }}
        token={null}
        endpoint="/api/serve/missio/join"
        preselectedTeamId="ushers"
      />
    );
    expect(empty.host.querySelector("[aria-pressed=true]")).toBeNull();
    await empty.unmount();

    const hidden = await render(
      <PublicJoinForm
        view={{ ...view, teams: SERVE_TEAMS.filter((team) => team.id === "hospitality") }}
        token={null}
        endpoint="/api/serve/missio/join"
        preselectedTeamId="tech"
      />
    );
    expect(hidden.host.querySelector("[aria-pressed=true]")).toBeNull();
    expect(hidden.host.textContent).toContain("Hospitality");
    expect(hidden.host.textContent).not.toContain("Tech team");
    await hidden.unmount();
  });
});
