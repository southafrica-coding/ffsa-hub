/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toasts }));

import { ResendAcceptanceAction } from "./resend-acceptance-action";

const roots: Root[] = [];
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  while (roots.length) act(() => roots.pop()?.unmount());
  document.body.innerHTML = "";
  toasts.success.mockReset();
  toasts.error.mockReset();
  vi.unstubAllGlobals();
});

async function settle() {
  for (let i = 0; i < 8; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function mount(variant: "bar" | "icon" = "bar") {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  act(() =>
    root.render(<ResendAcceptanceAction responseId="resp-1" name="Sam Example" email="sam@example.test" variant={variant} />)
  );
  return host;
}

function click(el: Element | null | undefined) {
  expect(el).toBeTruthy();
  act(() => {
    (el as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}
const dialog = () => document.body.querySelector("[role=dialog]") as HTMLElement | null;
const dialogButton = (label: string) => [...(dialog()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === label);
const reply = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response;

describe("Resend acceptance email action", () => {
  it("the button is a 44px target and sends nothing until confirmed", () => {
    const host = mount();
    const button = host.querySelector("button");
    expect(button?.textContent).toContain("RESEND ACCEPTANCE EMAIL");
    expect(button?.className).toContain("min-h-11");
    expect(dialog()).toBeNull();
    click(button);
    expect(dialog()).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("the confirm names who gets it, says there is no setup link, and states the wait", () => {
    click(mount().querySelector("button"));
    const text = dialog()?.textContent ?? "";
    expect(text).toContain("Sam Example");
    expect(text).toContain("sam@example.test");
    expect(text).toMatch(/not\s*include an account setup link/);
    expect(text).toContain("10 minutes");
  });

  it("Cancel closes the confirm and sends nothing", async () => {
    click(mount().querySelector("button"));
    click(dialogButton("Cancel"));
    await settle();
    expect(dialog()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(toasts.success).not.toHaveBeenCalled();
    expect(toasts.error).not.toHaveBeenCalled();
  });

  it("Confirm posts the response id once, then a success toast naming the address", async () => {
    fetchMock.mockResolvedValue(reply(200, { success: true, email: "sam@example.test" }));
    click(mount().querySelector("button"));
    click(dialogButton("Resend email"));
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/resend-acceptance",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ response_id: "resp-1" }) })
    );
    expect(toasts.success).toHaveBeenCalledWith("Acceptance email sent to sam@example.test.");
    expect(toasts.error).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });

  it.each([
    ["recently_sent", 429, { retryAfterSeconds: 420 }, /in 7 minutes/],
    ["not_accepted", 409, {}, /Only accepted applications/],
    ["no_email", 409, {}, /no email address/],
    ["email_suppressed", 409, {}, /suppression list/],
    ["send_failed", 502, {}, /could not be sent/],
    ["forbidden", 403, {}, /permission/],
    ["server_error", 500, {}, /didn.t work/],
  ])("%s becomes a plain-language error toast, never the server text", async (code, status, extra, expected) => {
    fetchMock.mockResolvedValue(reply(status as number, { error: code, ...(extra as object) }));
    click(mount().querySelector("button"));
    click(dialogButton("Resend email"));
    await settle();
    expect(toasts.error).toHaveBeenCalledTimes(1);
    expect(String(toasts.error.mock.calls[0][0])).toMatch(expected as RegExp);
    expect(String(toasts.error.mock.calls[0][0])).not.toContain(code as string);
    expect(toasts.success).not.toHaveBeenCalled();
  });

  it("a network failure is a calm error toast", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));
    click(mount().querySelector("button"));
    click(dialogButton("Resend email"));
    await settle();
    expect(toasts.error).toHaveBeenCalledWith("That didn't work. Try again.");
  });

  it("the list-row icon opens the same confirm and has an accessible name", () => {
    const host = mount("icon");
    const button = host.querySelector("button");
    expect(button?.getAttribute("aria-label")).toBe("Resend acceptance email");
    click(button);
    expect(dialog()?.textContent).toContain("not");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
