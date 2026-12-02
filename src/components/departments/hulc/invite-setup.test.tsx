/** @vitest-environment happy-dom */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { INVITE, SETUP } from "./copy";
import { InviteForm, InviteSentView, SetupView, emailLooksOk, toInviteDraft, validateInvite } from "./invite-setup";
import type { SetupInfo } from "./view-models";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const setup: SetupInfo = {
  state: "ready",
  invitedName: "Anri",
  email: "anri@example.com",
  role: "core_team",
  campusName: "Example Campus",
};

let roots: Root[] = [];
afterEach(() => {
  for (const root of roots) act(() => root.unmount());
  roots = [];
  document.body.innerHTML = "";
});

function render(node: ReactNode) {
  const mount = document.createElement("div");
  document.body.appendChild(mount);
  const root = createRoot(mount);
  roots.push(root);
  act(() => root.render(node));
  return mount;
}

describe("SetupView", () => {
  it("does not render a Google button by default (not even a disabled one)", () => {
    const html = renderToStaticMarkup(<SetupView setup={setup} onSubmit={vi.fn()} />);
    expect(html).not.toContain(SETUP.google);
    expect(html.toLowerCase()).not.toContain("google");
  });

  it("renders the Google button when showGoogle is true", () => {
    const onGoogle = vi.fn();
    const host = render(<SetupView setup={setup} onSubmit={vi.fn()} showGoogle onGoogle={onGoogle} />);
    const button = host.querySelector<HTMLButtonElement>('[data-testid="google-sign-in"]')!;
    expect(button.textContent).toBe(SETUP.google);
    expect(button.disabled).toBe(false);
    act(() => button.click());
    expect(onGoogle).toHaveBeenCalled();
  });

  it("pre-fills the invited email and submits email + password", () => {
    const onSubmit = vi.fn();
    const host = render(<SetupView setup={setup} onSubmit={onSubmit} />);
    const email = host.querySelector<HTMLInputElement>('input[type="email"]')!;
    expect(email.value).toBe("anri@example.com");
    const password = host.querySelector<HTMLInputElement>('input[type="password"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setter.call(password, "longenough");
      password.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(onSubmit).toHaveBeenCalledWith({ email: "anri@example.com", password: "longenough" });
  });

  it("refuses a short password", () => {
    const onSubmit = vi.fn();
    const host = render(<SetupView setup={setup} onSubmit={onSubmit} />);
    act(() => {
      host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(host.textContent).toContain("at least 8 characters");
  });

  it("shows the email-mismatch variant", () => {
    const html = renderToStaticMarkup(<SetupView setup={{ ...setup, state: "email_mismatch" }} onSubmit={vi.fn()} />);
    expect(html).toContain(SETUP.mismatchTitle);
    expect(html).toContain("anri@example.com");
  });

  it("shows the expired variant without a form", () => {
    const html = renderToStaticMarkup(<SetupView setup={{ ...setup, state: "expired" }} onSubmit={vi.fn()} />);
    expect(html).toContain(SETUP.expiredTitle);
    expect(html).not.toContain("<form");
  });

  it("never shows server error text", () => {
    const html = renderToStaticMarkup(
      <SetupView setup={setup} onSubmit={vi.fn()} errorCode="AuthApiError: User already registered" />
    );
    expect(html).not.toContain("AuthApiError");
    expect(html).toContain("Something went wrong");
  });
});

describe("invite validation", () => {
  const base = {
    role: "core_team" as const,
    name: "Thabo N.",
    phone: "082 555 0100",
    email: " Thabo@Example.com ",
    campusId: "c1",
    nightId: "",
  };

  it("checks every field", () => {
    expect(validateInvite({ role: null, name: "", phone: "", email: "x", campusId: "", nightId: "" })).toEqual({
      role: "missing_role",
      name: "missing_name",
      phone: "missing_phone",
      email: "invalid_email",
      campusId: "missing_campus",
    });
  });

  it("hosts need a night", () => {
    expect(validateInvite({ ...base, role: "host" })).toEqual({ nightId: "missing_night" });
    expect(validateInvite({ ...base, role: "host", nightId: "n1" })).toEqual({});
  });

  it("builds the draft", () => {
    expect(toInviteDraft(base)).toEqual({
      role: "core_team",
      name: "Thabo N.",
      phoneE164: "+27825550100",
      email: "thabo@example.com",
      campusId: "c1",
      nightId: null,
    });
  });

  it("emailLooksOk", () => {
    expect(emailLooksOk("a@b.co")).toBe(true);
    expect(emailLooksOk("a@b")).toBe(false);
    expect(emailLooksOk("a b@c.co")).toBe(false);
    expect(emailLooksOk("a@b@c.co")).toBe(false);
  });
});

describe("InviteForm", () => {
  it("shows the night picker only for hosts", () => {
    const host = render(
      <InviteForm
        campuses={[{ id: "c1", name: "Example Campus", colour: "#000" }]}
        nights={[{ id: "n1", label: "Thu 4 Dec" }]}
        defaultCampusId="c1"
        onSubmit={vi.fn()}
      />
    );
    expect(host.textContent).not.toContain(INVITE.night);
    const hostRadio = host.querySelector<HTMLInputElement>('input[value="host"]')!;
    expect(hostRadio.checked).toBe(false);
    act(() => hostRadio.click());
    expect(host.textContent).toContain(INVITE.night);
    expect(host.textContent).toContain(INVITE.emailHint);
  });
});

describe("InviteSentView", () => {
  it("shows the message, a WhatsApp link and Copy link", () => {
    const onCopyLink = vi.fn();
    const host = render(
      <InviteSentView
        invite={{ name: "Thabo", link: "https://example.test/setup?t=abc", message: "Hi Thabo, here's your link", expiresLabel: "Fri 12 Dec" }}
        phoneE164="+27825550100"
        onCopyLink={onCopyLink}
        onDone={vi.fn()}
      />
    );
    expect(host.textContent).toContain("Hi Thabo, here's your link");
    expect(host.querySelector("a")!.getAttribute("href")).toMatch(/^https:\/\/wa\.me\/27825550100\?text=/);
    act(() => Array.from(host.querySelectorAll("button")).find((b) => b.textContent === INVITE.copyLink)!.click());
    expect(onCopyLink).toHaveBeenCalledWith("https://example.test/setup?t=abc");
  });
});
