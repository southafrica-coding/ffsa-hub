/** @vitest-environment happy-dom */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { INVITE, SETUP, TEAM } from "./copy";
import { TeamFlow } from "./team-flow";
import { InviteForm, InviteSentView, SetupView, emailLooksOk, toGrantBody, validateInvite } from "./invite-setup";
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
    firstName: " Thabo ",
    lastName: "",
    email: " Thabo@Example.com ",
    campusId: "c1",
    nightId: "",
  };

  it("checks every field (no phone: the invite is by email)", () => {
    expect(validateInvite({ role: null, firstName: "", lastName: "", email: "x", campusId: "", nightId: "" })).toEqual({
      role: "missing_role",
      firstName: "missing_name",
      email: "invalid_email",
      campusId: "missing_campus",
    });
  });

  it("hosts need a night", () => {
    expect(validateInvite({ ...base, role: "host" })).toEqual({ nightId: "missing_night" });
    expect(validateInvite({ ...base, role: "host", nightId: "n1" })).toEqual({});
  });

  it("builds HulcGrantBody: campus scope, lower-case email, no night unless a host", () => {
    expect(toGrantBody(base)).toEqual({
      email: "thabo@example.com",
      firstName: "Thabo",
      lastName: null,
      role: "core_team",
      scopeType: "campus",
      campusId: "c1",
    });
    expect(toGrantBody({ ...base, role: "host", nightId: "n1", lastName: " N. " })).toMatchObject({
      role: "host",
      nightId: "n1",
      lastName: "N.",
    });
    expect(toGrantBody({ ...base, role: null })).toBeNull();
  });

  it("emailLooksOk", () => {
    expect(emailLooksOk("a@b.co")).toBe(true);
    expect(emailLooksOk("a@b")).toBe(false);
    expect(emailLooksOk("a b@c.co")).toBe(false);
    expect(emailLooksOk("a@b@c.co")).toBe(false);
  });
});

describe("InviteForm", () => {
  const campuses = [
    { id: "c1", name: "Example Campus", colour: "" },
    { id: "c2", name: "Other Campus", colour: "" },
  ];
  const nights = [
    { id: "n1", campusId: "c1", label: "Thu 4 Dec" },
    { id: "n2", campusId: "c2", label: "Fri 5 Dec" },
  ];

  it("shows the night picker only for hosts, with only the chosen campus's nights; no WhatsApp field", () => {
    const host = render(<InviteForm campuses={campuses} nights={nights} defaultCampusId="c1" onSubmit={vi.fn()} />);
    expect(host.textContent).not.toContain(INVITE.night);
    expect(host.querySelector('input[type="tel"]')).toBeNull();
    const hostRadio = host.querySelector<HTMLInputElement>('input[value="host"]')!;
    expect(hostRadio.checked).toBe(false);
    act(() => hostRadio.click());
    expect(host.textContent).toContain(INVITE.night);
    expect(host.textContent).toContain(INVITE.emailHint);
    const options = Array.from(host.querySelectorAll("select")[1]!.querySelectorAll("option")).map((o) => o.value);
    expect(options).toEqual(["", "n1"]);
  });

  it("server field errors and already_granted show our copy", () => {
    const host = render(
      <InviteForm campuses={campuses} nights={nights} defaultCampusId="c1" onSubmit={vi.fn()} errorCode="already_granted" serverFieldKeys={["email"]} />
    );
    expect(host.textContent).toContain("They already have this role here.");
    expect(host.querySelector('[data-testid="error-summary"]')!.textContent).toContain(INVITE_EMAIL_ERROR);
  });
});

const INVITE_EMAIL_ERROR = "That email doesn’t look right.";

describe("TeamFlow", () => {
  const C1 = "11111111-1111-4111-8111-111111111111";
  const NIGHT = { id: "n1", campusId: C1, campusName: "Example Campus", nightTypeName: "Jesus Night", title: null, location: null, startsAt: "2026-12-04T17:00:00.000Z", status: "open" as const };
  const GRANT = { id: "r1", userId: "u1", role: "core_team" as const, scopeType: "campus" as const, regionId: null, campusId: C1, expiresAt: null };

  async function settle() {
    for (let i = 0; i < 10; i++) {
      await act(async () => {
        await Promise.resolve();
      });
    }
  }

  function setValue(el: HTMLInputElement, value: string) {
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  function teamApi(overrides: Record<string, ReturnType<typeof vi.fn>> = {}) {
    return {
      listNights: vi.fn(async () => ({ ok: true, data: [NIGHT] })),
      listGrants: vi.fn(async () => ({ ok: true, data: [GRANT] })),
      grantRole: vi.fn(async () => ({
        ok: true,
        data: { grant: { ...GRANT, id: "r2", role: "host", expiresAt: "2026-12-11T17:00:00.000Z" }, invite: { createdAccount: true, emailSent: true, suppressed: false } },
      })),
      revokeRole: vi.fn(async () => ({ ok: true, data: GRANT })),
      ...overrides,
    } as never as Parameters<typeof TeamFlow>[0]["api"] & Record<string, ReturnType<typeof vi.fn>>;
  }

  it("lists the campus's grants from GET roles", async () => {
    const api = teamApi();
    const host = render(<TeamFlow api={api} />);
    await settle();
    expect(api!.listGrants).toHaveBeenCalledWith(C1);
    expect(host.querySelector('[data-grant="r1"]')!.textContent).toContain("Core team");
  });

  it("invites a host: POST roles with the night, then the sent view", async () => {
    const api = teamApi();
    const host = render(<TeamFlow api={api} startInviting />);
    await settle();
    act(() => host.querySelector<HTMLInputElement>('input[value="host"]')!.click());
    const texts = host.querySelectorAll<HTMLInputElement>('input[type="text"]');
    setValue(texts[0]!, "Thabo");
    setValue(host.querySelector<HTMLInputElement>('input[type="email"]')!, "thabo@example.com");
    const night = host.querySelectorAll("select")[1]!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(night, "n1");
      night.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => {
      host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle();
    expect(api!.grantRole).toHaveBeenCalledWith({
      email: "thabo@example.com",
      firstName: "Thabo",
      lastName: null,
      role: "host",
      scopeType: "campus",
      campusId: C1,
      nightId: "n1",
    });
    expect(host.querySelector("h1")!.textContent).toBe(INVITE.sentTitle("Thabo"));
  });

  it("409 already_granted keeps the form and shows our copy", async () => {
    const api = teamApi({ grantRole: vi.fn(async () => ({ ok: false, code: "already_granted", retryable: false, status: 409 })) });
    const host = render(<TeamFlow api={api} startInviting />);
    await settle();
    act(() => host.querySelector<HTMLInputElement>('input[value="core_team"]')!.click());
    setValue(host.querySelectorAll<HTMLInputElement>('input[type="text"]')[0]!, "Anri");
    setValue(host.querySelector<HTMLInputElement>('input[type="email"]')!, "anri@example.com");
    await act(async () => {
      host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle();
    expect(host.querySelector("form")).not.toBeNull();
    expect(host.textContent).toContain("They already have this role here.");
  });

  it("removing a role asks first, then POSTs roles/:id/revoke", async () => {
    const api = teamApi();
    const host = render(<TeamFlow api={api} />);
    await settle();
    act(() => Array.from(host.querySelectorAll("button")).find((b) => b.textContent === TEAM.revoke)!.click());
    expect(api!.revokeRole).not.toHaveBeenCalled();
    await act(async () => {
      Array.from(document.querySelectorAll('[role="dialog"] button')).find((b) => b.textContent === TEAM.revokeConfirm)!.dispatchEvent(
        new MouseEvent("click", { bubbles: true })
      );
    });
    await settle();
    expect(api!.revokeRole).toHaveBeenCalledWith("r1");
    expect(host.querySelector('[data-grant="r1"]')).toBeNull();
  });
});

describe("InviteSentView", () => {
  const grant = { role: "host" as const, expiresAt: "2026-12-11T17:00:00.000Z" };

  it("says who was invited, as what and where, and when a host's access ends", () => {
    const host = render(
      <InviteSentView
        firstName="Thabo"
        campusName="Example Campus"
        grant={grant}
        invite={{ createdAccount: true, emailSent: true, suppressed: false }}
        onAnother={vi.fn()}
        onDone={vi.fn()}
      />
    );
    expect(host.querySelector("h1")!.textContent).toBe(INVITE.sentTitle("Thabo"));
    expect(host.textContent).toContain("Host at Example Campus.");
    expect(host.textContent).toContain("We’ve emailed them a link to set up a login.");
    expect(host.textContent).toContain("Their access ends Fri 11 Dec, 19:00.");
    expect(host.querySelector("a")).toBeNull();
  });

  it("each invite result has its own plain sentence", () => {
    const results = [
      { createdAccount: true, emailSent: true, suppressed: false },
      { createdAccount: false, emailSent: true, suppressed: false },
      { createdAccount: true, emailSent: false, suppressed: true },
      { createdAccount: true, emailSent: false, suppressed: false },
      { createdAccount: false, emailSent: false, suppressed: false },
    ];
    expect(new Set(results.map((r) => INVITE.sentBody(r))).size).toBe(results.length);
  });
});
