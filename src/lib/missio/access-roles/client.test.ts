import { describe, expect, it, vi } from "vitest";
import {
  createMissioRolesClient,
  errorFromResponse,
  MISSIO_ROLES_ERROR_COPY,
  MissioRolesError,
  missioRolesErrorMessage,
} from "./client";
import { EDITABLE_MISSIO_ROLES, MISSIO_ROLES_ERROR_CODES } from "./types";

function json(status: number, body: unknown) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Missio roles error mapping", () => {
  const coded: Array<[number, string]> = [
    [401, "unauthenticated"],
    [403, "forbidden"],
    [403, "self_edit"],
    [400, "invalid_role"],
    [400, "role_not_editable"],
    [404, "user_not_found"],
    [409, "already_granted"],
    [404, "not_granted"],
    [500, "server_error"],
  ];
  for (const [status, code] of coded) {
    it(`${status} { error: ${code} } -> ${code}`, async () => {
      const error = await errorFromResponse(json(status, { error: code }));
      expect(error.code).toBe(code);
    });
  }

  it("reads a 404 without one of our codes as the route not being there yet", async () => {
    expect((await errorFromResponse(new Response("<html>Not found</html>", { status: 404 }))).code).toBe("unavailable");
    expect((await errorFromResponse(json(405, {}))).code).toBe("unavailable");
  });

  it("never trusts an unknown code or server text", async () => {
    const error = await errorFromResponse(json(500, { error: "relation org_staff_roles does not exist" }));
    expect(error.code).toBe("server_error");
    expect(missioRolesErrorMessage(error)).toBe("That didn’t work. Try again.");
    expect((await errorFromResponse(json(400, { error: "unavailable" }))).code).toBe("server_error");
    expect((await errorFromResponse(json(401, { message: "jwt expired" }))).code).toBe("unauthenticated");
    expect((await errorFromResponse(json(403, null))).code).toBe("forbidden");
  });

  it("has plain copy for every code, none of it a raw code", () => {
    for (const code of MISSIO_ROLES_ERROR_CODES) {
      const copy = MISSIO_ROLES_ERROR_COPY[code];
      expect(copy).toBeTruthy();
      expect(copy).not.toContain("_");
    }
    expect(missioRolesErrorMessage(new Error("boom"))).toBe(MISSIO_ROLES_ERROR_COPY.server_error);
    expect(missioRolesErrorMessage(new MissioRolesError("role_not_editable", 400))).toBe(
      "Admin and Finance can’t be changed here."
    );
  });
});

describe("Missio roles client", () => {
  it("lists roles, skipping unknown strings and duplicates", async () => {
    const fetchImpl = vi.fn(async () =>
      json(200, {
        roles: [
          { role: "pastor", grantedAt: "2026-12-01T08:00:00Z" },
          { role: "finance", grantedAt: null },
          { role: "superuser", grantedAt: null },
          { role: "pastor", grantedAt: null },
        ],
        hasFfsaStaffRole: false,
      })
    );
    const client = createMissioRolesClient(fetchImpl as unknown as typeof fetch);
    await expect(client.list("user 1")).resolves.toEqual({
      roles: [
        { role: "pastor", grantedAt: "2026-12-01T08:00:00Z" },
        { role: "finance", grantedAt: null },
      ],
      hasFfsaStaffRole: false,
    });
    expect(fetchImpl).toHaveBeenCalledWith("/api/admin/users/user%201/missio-roles", expect.objectContaining({ credentials: "same-origin" }));
  });

  it("posts a role and deletes by path", async () => {
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === "POST" ? json(201, { role: "coach", grantedAt: "2026-12-02T10:00:00Z" }) : new Response(null, { status: 204 })
    );
    const client = createMissioRolesClient(fetchImpl as unknown as typeof fetch);
    await expect(client.grant("u1", "coach")).resolves.toEqual({ role: "coach", grantedAt: "2026-12-02T10:00:00Z" });
    expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({ method: "POST", body: JSON.stringify({ role: "coach" }) });
    await expect(client.revoke("u1", "house_church_leader")).resolves.toBeUndefined();
    expect(fetchImpl.mock.calls[1]?.[0]).toBe("/api/admin/users/u1/missio-roles/house_church_leader");
    expect(fetchImpl.mock.calls[1]?.[1]).toMatchObject({ method: "DELETE" });
  });

  it("throws a coded error on failure and on a network error", async () => {
    const failing = createMissioRolesClient((async () => json(409, { error: "already_granted" })) as unknown as typeof fetch);
    await expect(failing.grant("u1", "pastor")).rejects.toMatchObject({ code: "already_granted" });
    const offline = createMissioRolesClient((async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch);
    await expect(offline.list("u1")).rejects.toMatchObject({ code: "server_error" });
    const garbled = createMissioRolesClient((async () => json(200, { nope: true })) as unknown as typeof fetch);
    await expect(garbled.list("u1")).rejects.toMatchObject({ code: "server_error" });
  });

  it("never offers admin or finance as editable", () => {
    expect(EDITABLE_MISSIO_ROLES).not.toContain("admin");
    expect(EDITABLE_MISSIO_ROLES).not.toContain("finance");
  });
});
