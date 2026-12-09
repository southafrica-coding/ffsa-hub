/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

vi.mock("./share-serve-form", () => ({ ShareServeForm: () => <div data-testid="stub-share" /> }));
vi.mock("@/components/missio/serve-join/signups-board", () => ({ ServeSignupsBoard: () => <div data-testid="stub-signups" /> }));
vi.mock("@/components/missio/availability/volunteers-board", () => ({ VolunteersBoard: () => <div data-testid="stub-season" /> }));

import { VolunteersPage } from "./volunteers-page";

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

describe("VolunteersPage (Sundays → Volunteers tab)", () => {
  it("is Sign-ups only: no inner tabs, since Team feedback is its own Sundays tab", async () => {
    const { host, unmount } = await render(<VolunteersPage initialSignups={[]} live={false} />);
    expect(host.querySelector("[role=tablist]")).toBeNull();
    expect(host.querySelector("[data-testid=stub-share]")).toBeTruthy();
    expect(host.querySelector("[data-testid=stub-signups]")).toBeTruthy();
    expect(host.querySelector("[data-testid=stub-season]")).toBeTruthy();
    await unmount();
  });

  it("links Form settings inside the Sundays module", async () => {
    const { host, unmount } = await render(<VolunteersPage initialSignups={[]} live={false} />);
    expect(host.querySelector("[data-testid=form-settings-link]")?.getAttribute("href")).toBe("/missio/sundays/volunteers/form");
    await unmount();
  });
});
