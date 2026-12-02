/** @vitest-environment happy-dom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MissioRolesError, type MissioRolesClient } from "@/lib/missio/access-roles/client";
import type { EditableMissioRole, MissioRolesList } from "@/lib/missio/access-roles/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toasts }));

import { MissioAccess } from "./missio-access";

const roots: Root[] = [];

afterEach(() => {
  while (roots.length) act(() => roots.pop()?.unmount());
  document.body.innerHTML = "";
  toasts.success.mockReset();
  toasts.error.mockReset();
});

async function settle() {
  for (let i = 0; i < 8; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function fakeClient(initial: MissioRolesList | MissioRolesError, overrides: Partial<MissioRolesClient> = {}) {
  let state = initial;
  const list = vi.fn(async (): Promise<MissioRolesList> => {
    if (state instanceof MissioRolesError) throw state;
    return state;
  });
  const grant = vi.fn(async (_userId: string, role: EditableMissioRole) => {
    if (!(state instanceof MissioRolesError)) state = { ...state, roles: [...state.roles, { role, grantedAt: null }] };
    return { role, grantedAt: null };
  });
  const revoke = vi.fn(async (_userId: string, role: EditableMissioRole) => {
    if (!(state instanceof MissioRolesError)) state = { ...state, roles: state.roles.filter((r) => r.role !== role) };
  });
  return { list, grant, revoke, ...overrides } as { list: typeof list; grant: typeof grant; revoke: typeof revoke };
}

async function mount(client: MissioRolesClient, props: { isSelf?: boolean } = {}) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => root.render(<MissioAccess userId="user-1" personName="Sam Example" client={client} {...props} />));
  await settle();
  return host;
}

function click(el: Element | null | undefined) {
  expect(el).toBeTruthy();
  act(() => {
    (el as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

function dialog() {
  return document.body.querySelector("[role=dialog]") as HTMLElement | null;
}

function dialogButton(label: string) {
  return [...(dialog()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === label);
}

describe("Missio access card", () => {
  it("lists roles with what each opens, and no hint for FFSA staff", async () => {
    const host = await mount(
      fakeClient({ roles: [{ role: "pastor", grantedAt: null }, { role: "team_leader", grantedAt: null }], hasFfsaStaffRole: true })
    );
    expect(host.querySelector("[data-role=pastor]")?.textContent).toContain("Everything in Missio");
    expect(host.querySelector("[data-role=team_leader]")?.textContent).toContain("Sundays only");
    expect(host.querySelector("[aria-label='Remove Pastor']")).toBeTruthy();
    expect(host.querySelector("[data-testid=missio-no-staff-hint]")).toBeNull();
  });

  it("shows the empty state and an Add list without admin or finance", async () => {
    const host = await mount(fakeClient({ roles: [], hasFfsaStaffRole: true }));
    expect(host.querySelector("[data-state=empty]")?.textContent).toContain("No Missio roles yet. Sam Example can’t open Missio.");
    click([...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Add Missio role")));
    const offered = [...host.querySelectorAll("[data-add-role]")].map((b) => b.getAttribute("data-add-role"));
    expect(offered).toEqual(["pastor", "coach", "house_church_leader", "team_leader"]);
  });

  it("shows a no-staff hint that does not promise where they land after signing in", async () => {
    const host = await mount(fakeClient({ roles: [{ role: "coach", grantedAt: null }], hasFfsaStaffRole: false }));
    const hint = host.querySelector("[data-testid=missio-no-staff-hint]");
    expect(hint?.textContent).toContain("Missio opens from the switcher on their FFSA profile");
    expect(hint?.textContent).not.toContain("when they sign in");
  });

  it("gives no hint when their only Missio roles open nothing", async () => {
    const host = await mount(fakeClient({ roles: [{ role: "finance", grantedAt: null }], hasFfsaStaffRole: false }));
    expect(host.querySelector("[data-testid=missio-no-staff-hint]")).toBeNull();
  });

  it("shows admin and finance read-only, with no Remove", async () => {
    const host = await mount(
      fakeClient({ roles: [{ role: "admin", grantedAt: null }, { role: "finance", grantedAt: null }], hasFfsaStaffRole: true })
    );
    expect(host.querySelector("[data-role=admin]")?.textContent).toContain("Can’t be changed here");
    expect(host.querySelector("[data-role=finance]")?.textContent).toContain("Can’t be changed here");
    expect(host.querySelector("[aria-label='Remove Admin']")).toBeNull();
    expect(host.querySelector("[aria-label='Remove Finance']")).toBeNull();
  });

  it("adds a role only after the confirm step", async () => {
    const client = fakeClient({ roles: [], hasFfsaStaffRole: true });
    const host = await mount(client);
    click([...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Add Missio role")));
    click(host.querySelector("[data-add-role=coach]"));
    expect(client.grant).not.toHaveBeenCalled();
    expect(dialog()?.textContent).toContain("Add the Missio role “Coach” to Sam Example?");
    click(dialogButton("Add role"));
    await settle();
    expect(client.grant).toHaveBeenCalledWith("user-1", "coach");
    expect(toasts.success).toHaveBeenCalledWith("Added “Coach” to Sam Example");
    expect(host.querySelector("[data-role=coach]")).toBeTruthy();
  });

  it("removes after confirm, and warns when it's the last role that opens Missio", async () => {
    const client = fakeClient({ roles: [{ role: "coach", grantedAt: null }, { role: "admin", grantedAt: null }], hasFfsaStaffRole: false });
    const host = await mount(client);
    click(host.querySelector("[aria-label='Remove Coach']"));
    expect(dialog()?.textContent).toContain("Remove the Missio role “Coach” from Sam Example?");
    expect(dialog()?.textContent).toContain("they won’t be able to open it");
    expect(dialogButton("Remove role")?.className).toContain("min-h-11");
    expect(dialogButton("Cancel")?.className).toContain("min-h-11");
    click(dialogButton("Cancel"));
    await settle();
    expect(client.revoke).not.toHaveBeenCalled();

    click(host.querySelector("[aria-label='Remove Coach']"));
    click(dialogButton("Remove role"));
    await settle();
    expect(client.revoke).toHaveBeenCalledWith("user-1", "coach");
    expect(host.querySelector("[data-role=coach]")).toBeNull();
  });

  it("does not warn about the last role when another role still opens Missio", async () => {
    const host = await mount(
      fakeClient({ roles: [{ role: "pastor", grantedAt: null }, { role: "team_leader", grantedAt: null }], hasFfsaStaffRole: true })
    );
    click(host.querySelector("[aria-label='Remove Team leader']"));
    expect(dialog()?.textContent).not.toContain("won’t be able to open it");
  });

  it("maps a failed change to plain copy, never server text", async () => {
    const client = fakeClient({ roles: [], hasFfsaStaffRole: true }, {
      grant: vi.fn(async () => {
        throw new MissioRolesError("role_not_editable", 400);
      }),
    });
    const host = await mount(client);
    click([...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Add Missio role")));
    click(host.querySelector("[data-add-role=pastor]"));
    click(dialogButton("Add role"));
    await settle();
    expect(toasts.error).toHaveBeenCalledWith("Admin and Finance can’t be changed here.");
  });

  it("degrades calmly while the route isn't there yet", async () => {
    const host = await mount(fakeClient(new MissioRolesError("unavailable", 404)));
    expect(host.querySelector("[data-state=unavailable]")?.textContent).toBe("Missio access isn’t available yet.");
    expect(host.querySelector("button")).toBeNull();
  });

  it("offers Try again after a server error", async () => {
    const client = fakeClient(new MissioRolesError("server_error", 500));
    const host = await mount(client);
    expect(host.querySelector("[data-state=failed]")?.textContent).toContain("Missio access didn’t load.");
    click([...host.querySelectorAll("button")].find((b) => b.textContent === "Try again"));
    await settle();
    expect(client.list).toHaveBeenCalledTimes(2);
  });

  it("is read-only on your own account", async () => {
    const host = await mount(fakeClient({ roles: [{ role: "pastor", grantedAt: null }], hasFfsaStaffRole: true }), { isSelf: true });
    expect(host.querySelector("[aria-label='Remove Pastor']")).toBeNull();
    expect(host.textContent).not.toContain("Add Missio role");
    expect(host.textContent).toContain("You can’t change your own Missio roles.");
  });
});
