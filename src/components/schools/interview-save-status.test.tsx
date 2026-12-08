/** @vitest-environment happy-dom */
import { Component, act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InterviewSaveStatus } from "./interview-save-status";
import type { InterviewAutosave } from "./use-interview-autosave";
import {
  ReviewSectionBoundary,
  isNextControlFlowError,
} from "@/app/(admin)/schools/[programId]/applicant-review";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
async function render(node: ReactNode) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(node));
}
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
});

function autosave(partial: Partial<InterviewAutosave>): InterviewAutosave {
  return {
    status: "idle",
    statusText: "",
    restoredAt: null,
    dismissRestored: () => {},
    conflict: null,
    chooseConflict: () => {},
    saving: false,
    unsaved: false,
    flush: () => {},
    saveNow: async () => true,
    ...partial,
  };
}

describe("InterviewSaveStatus", () => {
  it("N4: the restored banner's OK is a 44px tap target", async () => {
    await render(<InterviewSaveStatus autosave={autosave({ restoredAt: new Date() })} />);
    const ok = [...document.querySelectorAll("button")].find((b) => b.textContent === "OK")!;
    expect(ok.className).toMatch(/min-h-\[44px\]/);
    expect(ok.className).toMatch(/min-w-\[44px\]/);
  });

  it("shows both copies and three 44px choices when the Hub is newer", async () => {
    const chooseConflict = vi.fn();
    await render(
      <InterviewSaveStatus
        autosave={autosave({
          status: "conflict",
          statusText: "Newer notes are on the Hub.",
          chooseConflict,
          conflict: {
            device: { notes: "phone text", outcome: "pending" },
            deviceSavedAt: Date.UTC(2026, 11, 3, 8, 0),
            hub: { notes: "laptop text", outcome: "pending", updatedAt: "2026-12-07T10:00:00Z" },
          },
        })}
      />
    );
    const box = document.querySelector("[data-testid=interview-conflict]")!;
    expect(box.textContent).toContain("laptop text");
    expect(box.textContent).toContain("phone text");
    for (const id of ["conflict-keep-hub", "conflict-use-device", "conflict-both"]) {
      const b = box.querySelector(`[data-testid=${id}]`) as HTMLButtonElement;
      expect(b.className).toMatch(/min-h-\[44px\]/);
    }
    await act(async () => (box.querySelector("[data-testid=conflict-both]") as HTMLButtonElement).click());
    expect(chooseConflict).toHaveBeenCalledWith("both");
  });
});

class Outer extends Component<{ children: ReactNode }, { error: unknown }> {
  state = { error: null as unknown };
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  render() {
    return this.state.error ? <p data-testid="outer">outer caught</p> : this.props.children;
  }
}

function Boom({ digest }: { digest?: string }): ReactNode {
  throw Object.assign(new Error("boom"), digest ? { digest } : {});
}

describe("ReviewSectionBoundary", () => {
  it("recognises Next's control-flow digests", () => {
    expect(isNextControlFlowError({ digest: "NEXT_REDIRECT;replace;/login;307;" })).toBe(true);
    expect(isNextControlFlowError({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" })).toBe(true);
    expect(isNextControlFlowError(new Error("boom"))).toBe(false);
    expect(isNextControlFlowError(null)).toBe(false);
  });

  it("shows a line for an ordinary error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await render(
      <Outer>
        <ReviewSectionBoundary label="the answers">
          <Boom />
        </ReviewSectionBoundary>
      </Outer>
    );
    expect(document.body.textContent).toContain("Could not show the answers");
    expect(document.querySelector("[data-testid=outer]")).toBeNull();
  });

  it("rethrows redirect()/notFound() so Next handles them", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await render(
      <Outer>
        <ReviewSectionBoundary label="the answers">
          <Boom digest="NEXT_REDIRECT;replace;/login;307;" />
        </ReviewSectionBoundary>
      </Outer>
    );
    expect(document.querySelector("[data-testid=outer]")).not.toBeNull();
    expect(document.body.textContent).not.toContain("Could not show");
  });
});
