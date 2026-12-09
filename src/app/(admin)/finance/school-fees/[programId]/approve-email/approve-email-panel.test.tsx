/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toasts }));

import { ApproveEmailPanel } from "./approve-email-panel";
import type { ApproveEmailClient, CandidateRow, UnitPreview } from "./approve-email-client";

const row = (id: string, extra: Partial<CandidateRow> = {}): CandidateRow => ({
  id,
  studentName: `Student ${id}`,
  label: "FFX 2027 deposit",
  amount: 15000,
  dueDate: "2027-01-04",
  status: "needs_decision",
  invoiceNumber: null,
  onHold: false,
  holdReason: null,
  approvable: true,
  ...extra,
});
const check = (key: string, pass: boolean) => ({ key: key as never, label: key, pass, detail: pass ? "ok" : "nope" });
const unit = (id: string, ok: boolean): UnitPreview => ({
  key: `held:${id}`,
  kind: "held",
  chargeIds: [id],
  studentName: `Student ${id}`,
  email: `${id}@example.test`,
  labels: ["FFX 2027 deposit"],
  amount: 15000,
  dueDate: "2027-01-04",
  invoiceNumber: null,
  action: ok ? "create_approved" : null,
  ok,
  checks: [check("state", true), check("contact_email", ok), check("no_duplicate", true), check("not_suppressed", true)],
});

let client: { [K in keyof ApproveEmailClient]: ReturnType<typeof vi.fn> };
const roots: Root[] = [];
beforeEach(() => {
  client = {
    list: vi.fn(async () => [row("a"), row("b"), row("h", { onHold: true, approvable: false, holdReason: "special case" })]),
    preview: vi.fn(async () => ({ units: [unit("a", true), unit("b", false)], rejected: [] })),
    send: vi.fn(async () => ({
      results: [{ key: "held:a", studentName: "Student a", chargeIds: ["a"], status: "sent", invoiceNumber: "INV-1" }],
      sent: 1,
      stopped: false,
      rejected: [],
    })),
    hold: vi.fn(async () => ({ changed: ["a"], skipped: [] })),
  };
});
afterEach(() => {
  while (roots.length) act(() => roots.pop()?.unmount());
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

async function settle() {
  for (let i = 0; i < 10; i++) await act(async () => void (await Promise.resolve()));
}
async function mount() {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => root.render(<ApproveEmailPanel client={client as unknown as ApproveEmailClient} emailsOn={false} templateHint="Gap Year 2027" />));
  await settle();
  return host;
}
const click = async (el: Element | null | undefined) => {
  expect(el).toBeTruthy();
  act(() => void (el as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true })));
  await settle();
};
const button = (text: string, scope: ParentNode = document.body) =>
  [...scope.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const dialog = () => document.body.querySelector("[role=dialog]");

describe("Approve and email screen", () => {
  it("lists charges; a held charge can't be picked and shows its reason; targets are 44px", async () => {
    const host = await mount();
    const boxes = [...host.querySelectorAll<HTMLInputElement>("li input[type=checkbox]")];
    expect(boxes.map((b) => b.disabled)).toEqual([false, false, true]);
    expect(host.textContent).toContain("Hold: special case");
    expect(button("Hold", host)?.className).toContain("min-h-11");
    expect(button("Preview", host)?.className).toContain("min-h-11");
    expect(boxes[0].closest("label")?.className).toContain("min-h-11");
    expect(button("Preview", host)?.disabled).toBe(true);
  });

  it("Preview is read-only: it calls preview, never send, and shows each check", async () => {
    const host = await mount();
    await click(host.querySelectorAll("li input[type=checkbox]")[0]);
    await click(host.querySelectorAll("li input[type=checkbox]")[1]);
    await click(button("Preview", host));
    expect(client.preview).toHaveBeenCalledWith(["a", "b"]);
    expect(client.send).not.toHaveBeenCalled();
    expect(host.textContent).toContain("1 of 2 ready");
    expect(host.querySelectorAll('[aria-label="Fail"]').length).toBe(1);
    expect(host.textContent).toContain("Won’t be sent");
    expect(button("Approve and email 1", host)).toBeTruthy();
  });

  it("confirm step: Cancel sends nothing; Confirm sends only the ready ones and shows a result each", async () => {
    const host = await mount();
    await click(host.querySelectorAll("li input[type=checkbox]")[0]);
    await click(host.querySelectorAll("li input[type=checkbox]")[1]);
    await click(button("Preview", host));
    await click(button("Approve and email 1", host));
    expect(dialog()?.textContent).toContain("Approve and email 1 invoice?");
    expect(dialog()?.textContent).toContain("Gap Year 2027");
    await click(button("Cancel", dialog()!));
    expect(client.send).not.toHaveBeenCalled();

    await click(button("Approve and email 1", host));
    await click(button("Approve and email 1", dialog()!));
    expect(client.send).toHaveBeenCalledTimes(1);
    expect(client.send).toHaveBeenCalledWith(["a"]);
    expect(host.querySelector('[data-result="sent"]')?.textContent).toContain("INV-1 approved and emailed.");
    expect(toasts.success).toHaveBeenCalled();
  });

  it("a stop is shown per invoice with where it stopped", async () => {
    client.send.mockResolvedValueOnce({
      results: [
        { key: "held:a", studentName: "Student a", chargeIds: ["a"], status: "sent", invoiceNumber: "INV-1" },
        { key: "held:c", studentName: "Student c", chargeIds: ["c"], status: "failed", step: "email", error: "Resend said no" },
        { key: "held:d", studentName: "Student d", chargeIds: ["d"], status: "not_started" },
      ],
      sent: 1,
      stopped: true,
      rejected: [],
    });
    client.preview.mockResolvedValueOnce({ units: [unit("a", true)], rejected: [] });
    const host = await mount();
    await click(host.querySelectorAll("li input[type=checkbox]")[0]);
    await click(button("Preview", host));
    await click(button("Approve and email 1", host));
    await click(button("Approve and email 1", dialog()!));
    expect(host.querySelector('[data-result="failed"]')?.textContent).toContain("Stopped at sending the email: Resend said no");
    expect(host.querySelector('[data-result="not_started"]')?.textContent).toContain("Not started.");
    expect(toasts.error).toHaveBeenCalled();
  });

  it("hold asks first, then holds with the reason; unhold asks too", async () => {
    const host = await mount();
    await click(host.querySelectorAll("li button")[0]);
    expect(dialog()?.textContent).toContain("Hold Student a's charge?");
    expect(client.hold).not.toHaveBeenCalled();
    const ta = dialog()!.querySelector("textarea")!;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setter.call(ta, "Carienke deciding");
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click(button("Hold", dialog()!));
    expect(client.hold).toHaveBeenCalledWith(["a"], true, "Carienke deciding");

    await click(button("Unhold", host));
    expect(dialog()?.textContent).toContain("Lift the hold");
    await click(button("Unhold", dialog()!));
    expect(client.hold).toHaveBeenLastCalledWith(["h"], false, undefined);
  });
});
