/** @vitest-environment happy-dom */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { INVITE, SETUP, TEAM } from "./copy";
import { hulcErrorMessage } from "./errors";
import { TeamFlow, nightOptions } from "./team-flow";
import { InviteForm, InviteSentView, SetupView, emailLooksOk, hostNightError, toGrantBody, validateInvite } from "./invite-setup";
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

  it("a host's night must be within Backend's window: at most 60 days ahead, and not over", () => {
    const now = Date.parse("2026-12-02T10:00:00.000Z");
    const day = 24 * 60 * 60 * 1000;
    const nights = [
      { id: "soon", startsAt: new Date(now + 3 * day).toISOString() },
      { id: "edge", startsAt: new Date(now + 60 * day).toISOString() },
      { id: "far", startsAt: new Date(now + 61 * day).toISOString() },
      { id: "over", startsAt: new Date(now - 8 * day).toISOString() },
      { id: "last-week", startsAt: new Date(now - 6 * day).toISOString() },
    ];
    const check = (nightId: string) => validateInvite({ ...base, role: "host", nightId }, nights, now).nightId;
    expect(check("soon")).toBeUndefined();
    expect(check("edge")).toBeUndefined();
    expect(check("last-week")).toBeUndefined();
    expect(check("far")).toBe("host_night_too_far");
    expect(check("over")).toBe("host_night_over");
    expect(check("not-in-the-list")).toBe("missing_night");
    expect(toGrantBody({ ...base, role: "host", nightId: "far" }, nights, now)).toBeNull();
    expect(hostNightError(nights[2]!.startsAt, now)).toBe("host_night_too_far");
    expect(hulcErrorMessage("host_night_too_far")).toBe("Hosts can only be added up to 60 days before the night.");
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
    { id: "c1", name: "Example Campus" },
    { id: "c2", name: "Other Campus" },
  ];
  const nights = [
    { id: "n1", campusId: "c1", label: "Thu 4 Dec", startsAt: "2026-12-04T17:00:00.000Z" },
    { id: "n2", campusId: "c2", label: "Fri 5 Dec", startsAt: "2026-12-05T17:00:00.000Z" },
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
  const GRANT = {
    id: "r1",
    userId: "u1",
    role: "core_team" as const,
    scopeType: "campus" as const,
    regionId: null,
    campusId: C1,
    expiresAt: null,
    grantee: { displayName: "Anri K.", email: "anri@example.com" },
  };
  const CAMPUS = {
    id: C1,
    name: "Example Campus",
    regionId: "r-1",
    city: null,
    roles: ["captain"],
    can: { inbox: true, createNight: true, assign: true, manageTeam: true },
  };
  const NOW = Date.parse("2026-12-02T10:00:00.000Z");
  const now = () => NOW;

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
      listCampuses: vi.fn(async () => ({ ok: true, data: [CAMPUS] })),
      listNights: vi.fn(async () => ({ ok: true, data: [NIGHT] })),
      listGrants: vi.fn(async () => ({ ok: true, data: [GRANT] })),
      grantRole: vi.fn(async () => ({ ok: true, data: { created: true } })),
      revokeRole: vi.fn(async () => ({ ok: true, data: GRANT })),
      ...overrides,
    } as never as Parameters<typeof TeamFlow>[0]["api"] & Record<string, ReturnType<typeof vi.fn>>;
  }

  it("lists the campus's grants from GET roles", async () => {
    const api = teamApi();
    const host = render(<TeamFlow api={api} />);
    await settle();
    expect(api!.listGrants).toHaveBeenCalledWith(C1);
    const row = host.querySelector('[data-grant="r1"]')!;
    expect(row.textContent).toContain("Core team");
    expect(row.querySelector(".rowName, [class*='rowName']")!.textContent).toBe("Anri K.");
    expect(row.querySelector('[data-testid="grantee-sub"]')!.textContent).toBe("anri@example.com");
  });

  it("grantee null: the neutral 'Someone' / 'Name not shown'; no email: just the name", async () => {
    const api = teamApi({
      listGrants: vi.fn(async () => ({
        ok: true,
        data: [
          { ...GRANT, id: "r2", grantee: null },
          { ...GRANT, id: "r3", grantee: { displayName: "Sipho D.", email: null } },
        ],
      })),
    });
    const host = render(<TeamFlow api={api} />);
    await settle();
    const hidden = host.querySelector('[data-grant="r2"]')!;
    expect(hidden.textContent).toContain(TEAM.someone);
    expect(hidden.querySelector('[data-testid="grantee-sub"]')!.textContent).toBe(TEAM.nameNotShown);
    const noEmail = host.querySelector('[data-grant="r3"]')!;
    expect(noEmail.textContent).toContain("Sipho D.");
    expect(noEmail.querySelector('[data-testid="grantee-sub"]')).toBeNull();
  });

  it("campuses come from GET campuses with can.manageTeam only; none: a plain line, no invite", async () => {
    const api = teamApi({
      listCampuses: vi.fn(async () => ({ ok: true, data: [{ ...CAMPUS, can: { ...CAMPUS.can, manageTeam: false } }] })),
      listNights: vi.fn(async () => ({ ok: true, data: [] })),
    });
    const host = render(<TeamFlow api={api} />);
    await settle();
    expect(host.textContent).toContain(TEAM.noCampus);
    expect(api!.listGrants).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain(TEAM.invite);
  });

  it("a new grant (201 / created) shows 'Invite sent'; re-inviting a live grant (200) shows 'Already has this role'", async () => {
    const created = await inviteCoreTeam(teamApi({ grantRole: vi.fn(async () => ({ ok: true, data: { created: true } })) }));
    expect(created.querySelector("h1")!.textContent).toBe("Invite sent");
    expect(created.textContent).toContain(INVITE.sentBody);
    expect(created.querySelector('[data-testid="invite-double-check"]')).toBeNull();
    document.body.innerHTML = "";
    const already = await inviteCoreTeam(teamApi({ grantRole: vi.fn(async () => ({ ok: true, data: { created: false } })) }));
    expect(already.querySelector("h1")!.textContent).toBe("Already has this role");
    expect(already.textContent).toContain(INVITE.alreadyBody);
    expect(already.querySelector('[data-testid="invite-result"]')).not.toBeNull();
    expect(already.querySelector('[data-testid="invite-double-check"]')!.textContent).toBe("Double-check the email address before retrying.");
  });

  it("409 existing_login_needs_admin_link: plain copy, no exclamation mark, no link-tool button, the form stays", async () => {
    const host = await inviteCoreTeam(
      teamApi({ grantRole: vi.fn(async () => ({ ok: false, code: "existing_login_needs_admin_link", retryable: false, status: 409 })) })
    );
    expect(host.querySelector("form")).not.toBeNull();
    expect(host.textContent).toContain("This email already has a Hub or Store login. Ask an FFSA admin to link it before it can be given a HULC role.");
    // Retrying the same address won't help here: no "Double-check" helper.
    expect(host.querySelector('[data-testid="invite-double-check"]')).toBeNull();
    expect(host.textContent).not.toContain("!");
    const buttons = [...host.querySelectorAll("button")].map((b) => b.textContent ?? "").join(" | ");
    expect(buttons).not.toMatch(/link/i);
  });

  it("invites a host: POST roles with the night, a neutral 'Invite sent', and the list is read again", async () => {
    const api = teamApi();
    const host = render(<TeamFlow api={api} startInviting now={now} />);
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
    const listGrants = vi.mocked(api!.listGrants);
    const listsBefore = listGrants.mock.calls.length;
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
    expect(host.querySelector("h1")!.textContent).toBe("Invite sent");
    expect(host.textContent).toContain("Thabo, Host at Example Campus.");
    expect(listGrants.mock.calls.length).toBeGreaterThan(listsBefore);
  });

  async function inviteCoreTeam(api: ReturnType<typeof teamApi>) {
    const host = render(<TeamFlow api={api} startInviting now={now} />);
    await settle();
    act(() => host.querySelector<HTMLInputElement>('input[value="core_team"]')!.click());
    setValue(host.querySelectorAll<HTMLInputElement>('input[type="text"]')[0]!, "Anri");
    setValue(host.querySelector<HTMLInputElement>('input[type="email"]')!, "anri@example.com");
    await act(async () => {
      host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle();
    return host;
  }

  it("409 already_granted keeps the form and shows our copy", async () => {
    const host = await inviteCoreTeam(teamApi({ grantRole: vi.fn(async () => ({ ok: false, code: "already_granted", retryable: false, status: 409 })) }));
    expect(host.querySelector("form")).not.toBeNull();
    expect(host.textContent).toContain("They already have this role here.");
  });

  it("403 cannot_grant_self: own copy, the form stays, and it is NOT treated as lost access", async () => {
    const clear = vi.fn(async () => undefined);
    const api = teamApi({ grantRole: vi.fn(async () => ({ ok: false, code: "cannot_grant_self", retryable: false, status: 403 })) });
    const host = render(<TeamFlow api={api} startInviting now={now} clear={clear} />);
    await settle();
    act(() => host.querySelector<HTMLInputElement>('input[value="core_team"]')!.click());
    setValue(host.querySelectorAll<HTMLInputElement>('input[type="text"]')[0]!, "Anri");
    setValue(host.querySelector<HTMLInputElement>('input[type="email"]')!, "anri@example.com");
    await act(async () => {
      host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle();
    expect(host.textContent).toContain("You can’t give a role to your own account.");
    expect(host.querySelector("form")).not.toBeNull();
    expect(host.querySelector('[data-testid="access-lost"]')).toBeNull();
    expect(clear).not.toHaveBeenCalled();
  });

  it("429 on invites: own copy (30 an hour)", async () => {
    const host = await inviteCoreTeam(teamApi({ grantRole: vi.fn(async () => ({ ok: false, code: "rate_limited", retryable: true, status: 429 })) }));
    expect(host.textContent).toContain("You’ve sent a lot of invites. Try again later.");
    expect(host.querySelector("form")).not.toBeNull();
    expect(host.querySelector('[data-testid="invite-double-check"]')).toBeNull();
  });

  it("other invite errors still show 'Double-check the email address before retrying.'", async () => {
    const host = await inviteCoreTeam(teamApi({ grantRole: vi.fn(async () => ({ ok: false, code: "server_error", retryable: true, status: 500 })) }));
    expect(host.querySelector('[data-testid="invite-double-check"]')!.textContent).toBe("Double-check the email address before retrying.");
  });

  it("the night picker only offers nights inside the 60-day window", async () => {
    const day = 24 * 60 * 60 * 1000;
    const far = { ...NIGHT, id: "far", startsAt: new Date(NOW + 61 * day).toISOString() };
    const over = { ...NIGHT, id: "over", startsAt: new Date(NOW - 8 * day).toISOString() };
    const ok = { ...NIGHT, id: "ok", startsAt: new Date(NOW + 59 * day).toISOString() };
    const api = teamApi({ listNights: vi.fn(async () => ({ ok: true, data: [NIGHT, far, over, ok] })) });
    const host = render(<TeamFlow api={api} startInviting now={now} />);
    await settle();
    act(() => host.querySelector<HTMLInputElement>('input[value="host"]')!.click());
    const options = Array.from(host.querySelectorAll("select")[1]!.querySelectorAll("option")).map((o) => o.value);
    expect(options).toEqual(["", "n1", "ok"]);
    expect(nightOptions([NIGHT, far, over, ok], NOW).map((n) => n.id)).toEqual(["n1", "ok"]);
  });

  it("403 forbidden on the list: the screen is replaced and HULC data is cleared (role lost)", async () => {
    const clear = vi.fn(async () => undefined);
    const api = teamApi({ listGrants: vi.fn(async () => ({ ok: false, code: "forbidden", retryable: false, status: 403 })) });
    const host = render(<TeamFlow api={api} now={now} clear={clear} />);
    await settle();
    expect(host.querySelector('[data-testid="access-lost"]')!.textContent).toContain("You don’t have access to HULC any more.");
    expect(clear).toHaveBeenCalledWith({ reason: "role_lost" });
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
  it("alreadyHeld: success title 'Already has this role', not an error", () => {
    const host = render(
      <InviteSentView firstName="Thabo" campusName="Example Campus" role="host" alreadyHeld onAnother={vi.fn()} onDone={vi.fn()} />
    );
    expect(host.querySelector("h1")!.textContent).toBe("Already has this role");
    expect(host.textContent).toContain(INVITE.alreadyBody);
    expect(host.querySelector('[data-testid="invite-result"]')!.className).toContain("bannerGood");
    expect(host.querySelector('[data-testid="invite-double-check"]')!.textContent).toBe(INVITE.doubleCheck);
  });

  it("one 'Invite sent' for a new grant: who, as what and where; nothing about accounts or emails", () => {
    const host = render(<InviteSentView firstName="Thabo" campusName="Example Campus" role="host" onAnother={vi.fn()} onDone={vi.fn()} />);
    expect(host.querySelector("h1")!.textContent).toBe("Invite sent");
    expect(host.textContent).toContain("Thabo, Host at Example Campus.");
    expect(host.querySelector('[data-testid="invite-result"]')!.textContent).toBe(INVITE.sentBody);
    expect(host.textContent).not.toMatch(/already have a Hub login|didn’t go|can’t email/);
    expect(host.querySelector("a")).toBeNull();
  });
});
