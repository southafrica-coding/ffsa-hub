/** @vitest-environment happy-dom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import {
  cleanup,
  render,
  setValue,
  settle,
} from "@/components/missio/house-churches/test-render";
import { EditableProfileSection } from "./editable-profile-section";
import type { ProfileSectionDef } from "@/lib/users/profile-sections";

const refresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }),
}));

const SECTION: ProfileSectionDef = {
  id: "contact",
  title: "Contact",
  fields: [{ field: "phone", label: "Phone", type: "text", optional: true }],
};

const fetchMock = vi.fn();

function mount(pendingEmail: string | null = null) {
  return render(
    <EditableProfileSection
      section={SECTION}
      values={{ phone: "082 000 0000" }}
      emailChange={{ currentEmail: "old@example.com", pendingEmail }}
    />
  );
}

function byLabel(host: HTMLElement, label: string) {
  const el = host.querySelector(`#profile-contact-${label}`) as HTMLInputElement | null;
  return el;
}

async function click(el: Element) {
  await act(async () => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await Promise.resolve();
  });
}

describe("EditableProfileSection email change", () => {
  const roots: Array<ReturnType<typeof render>["root"]> = [];
  const hosts: HTMLElement[] = [];

  beforeEach(() => {
    refresh.mockReset();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup(roots, hosts);
    vi.unstubAllGlobals();
  });

  it("shows the current email and lets you edit it in the Contact card", async () => {
    const view = mount();
    roots.push(view.root);
    hosts.push(view.host);
    expect(view.host.textContent).toContain("old@example.com");
    expect(view.host.textContent).not.toMatch(/Account settings/);
    const edit = Array.from(view.host.querySelectorAll("button")).find((b) => b.textContent === "Edit");
    expect(edit).toBeTruthy();
    await click(edit!);
    const email = byLabel(view.host, "email");
    expect(email?.value).toBe("old@example.com");
    expect(view.host.textContent).not.toMatch(/Current password/);
    await act(async () => {
      setValue(email!, "new@example.com");
    });
    expect(view.host.textContent).toMatch(/Current password/);
    expect(view.host.textContent).toMatch(/You keep signing in with old@example.com/);
  });

  it("requires the current password before starting an email change, then shows the pending state", async () => {
    fetchMock.mockImplementation(async (input: RequestInfo, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/profile/update")) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.includes("/api/account/change-email") && init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        expect(body).toEqual({ newEmail: "new@example.com", currentPassword: "secret" });
        return new Response(JSON.stringify({ ok: true, email: "new@example.com" }), { status: 200 });
      }
      throw new Error(`unexpected fetch ${url}`);
    });

    const view = mount();
    roots.push(view.root);
    hosts.push(view.host);
    await click(Array.from(view.host.querySelectorAll("button")).find((b) => b.textContent === "Edit")!);
    await act(async () => {
      setValue(byLabel(view.host, "email")!, "new@example.com");
    });
    // The password field is required, so submit stays on the form until it is filled.
    await click(Array.from(view.host.querySelectorAll("button")).find((b) => b.textContent === "Save")!);
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(view.host.querySelector("#profile-contact-email-password")).toBeTruthy();

    await act(async () => {
      setValue(byLabel(view.host, "email-password")!, "secret");
    });
    await click(Array.from(view.host.querySelectorAll("button")).find((b) => b.textContent === "Save")!);
    await settle();
    expect(view.host.textContent).toMatch(/Check new@example.com to confirm/);
    expect(view.host.textContent).toMatch(/Until then, sign in with old@example.com/);
    expect(refresh).toHaveBeenCalled();
  });

  it("resends and cancels a pending request", async () => {
    const calls: Array<{ url: string; method?: string; body?: unknown }> = [];
    fetchMock.mockImplementation(async (input: RequestInfo, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method;
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, method, body });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const view = mount("new@example.com");
    roots.push(view.root);
    hosts.push(view.host);
    expect(view.host.textContent).toMatch(/Check new@example.com to confirm/);

    await click(Array.from(view.host.querySelectorAll("button")).find((b) => b.textContent === "Resend link")!);
    await act(async () => {
      setValue(byLabel(view.host, "resend-password")!, "secret");
    });
    await click(Array.from(view.host.querySelectorAll("button")).find((b) => b.textContent === "Send again")!);
    await settle();
    expect(calls).toContainEqual({
      url: "/api/account/change-email",
      method: "POST",
      body: { newEmail: "new@example.com", currentPassword: "secret" },
    });

    await click(Array.from(view.host.querySelectorAll("button")).find((b) => b.textContent === "Cancel change")!);
    await settle();
    expect(calls).toContainEqual({
      url: "/api/account/change-email",
      method: "DELETE",
      body: undefined,
    });
    expect(view.host.textContent).not.toMatch(/Check new@example.com to confirm/);
  });

  it("clears the pending state when cancel returns 404", async () => {
    fetchMock.mockImplementation(async (input: RequestInfo, init?: RequestInit) => {
      if (String(input) === "/api/account/change-email" && init?.method === "DELETE") {
        return new Response(
          JSON.stringify({ error: "No email change is waiting to be confirmed." }),
          { status: 404 }
        );
      }
      throw new Error(`unexpected fetch ${input}`);
    });

    const view = mount("new@example.com");
    roots.push(view.root);
    hosts.push(view.host);
    await click(Array.from(view.host.querySelectorAll("button")).find((b) => b.textContent === "Cancel change")!);
    await settle();
    expect(view.host.textContent).not.toMatch(/Check new@example.com to confirm/);
    expect(view.host.textContent).not.toMatch(/waiting to be confirmed/i);
    expect(refresh).toHaveBeenCalled();
  });
});
