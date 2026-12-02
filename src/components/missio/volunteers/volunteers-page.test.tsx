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

const panel = <div data-testid="stub-feedback-panel">Team feedback panel</div>;

describe("VolunteersPage tabs", () => {
  it("has no tabs when there is no Team feedback panel (flag off or not a pastor)", async () => {
    const { host, unmount } = await render(<VolunteersPage initialSignups={[]} live={false} />);
    expect(host.querySelector("[role=tablist]")).toBeNull();
    expect(host.querySelector("[data-testid=stub-signups]")).toBeTruthy();
    await unmount();
  });

  it("hosts the panel in a Team feedback tab, opened from ?tab=feedback", async () => {
    const { host, unmount } = await render(<VolunteersPage initialSignups={[]} live={false} teamFeedback={panel} initialTab="feedback" />);
    const feedback = host.querySelector<HTMLButtonElement>("[data-testid=volunteers-tab-feedback]")!;
    const signups = host.querySelector<HTMLButtonElement>("[data-testid=volunteers-tab-signups]")!;
    expect(feedback.getAttribute("aria-selected")).toBe("true");
    expect(feedback.tabIndex).toBe(0);
    expect(signups.tabIndex).toBe(-1);
    expect(host.querySelector("[data-testid=stub-feedback-panel]")).toBeTruthy();
    expect(host.querySelector("[data-testid=stub-signups]")).toBeNull();
    expect(host.textContent).toContain("Notes from this Sunday’s team leads, and earlier weeks.");
    await unmount();
  });

  it("switches tabs by click and arrow keys, and keeps ?tab in the URL", async () => {
    window.history.replaceState(null, "", "/missio/volunteers");
    const { host, unmount } = await render(<VolunteersPage initialSignups={[]} live={false} teamFeedback={panel} />);
    expect(host.querySelector("[data-testid=stub-signups]")).toBeTruthy();
    await act(async () => host.querySelector<HTMLButtonElement>("[data-testid=volunteers-tab-feedback]")!.click());
    expect(window.location.search).toBe("?tab=feedback");
    expect(host.querySelector("[data-testid=stub-feedback-panel]")).toBeTruthy();
    const feedback = host.querySelector<HTMLButtonElement>("[data-testid=volunteers-tab-feedback]")!;
    await act(async () => {
      feedback.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    });
    expect(host.querySelector("[data-testid=volunteers-tab-signups]")?.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(host.querySelector("[data-testid=volunteers-tab-signups]"));
    expect(window.location.search).toBe("");
    await unmount();
  });
});
