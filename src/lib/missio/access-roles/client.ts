import {
  isMissioRole,
  MISSIO_ROLES_ERROR_CODES,
  type EditableMissioRole,
  type MissioRoleGrant,
  type MissioRolesErrorCode,
  type MissioRolesList,
} from "./types";

export class MissioRolesError extends Error {
  readonly code: MissioRolesErrorCode;
  readonly status: number;
  constructor(code: MissioRolesErrorCode, status: number) {
    super(code);
    this.name = "MissioRolesError";
    this.code = code;
    this.status = status;
  }
}

/** Plain copy for every code. Server text is never shown. */
export const MISSIO_ROLES_ERROR_COPY: Record<MissioRolesErrorCode, string> = {
  unauthenticated: "You’ve been signed out. Sign in again and retry.",
  forbidden: "Only admins can change Missio access.",
  self_edit: "You can’t change your own Missio roles.",
  invalid_role: "That isn’t a Missio role.",
  role_not_editable: "Admin and Finance can’t be changed here.",
  user_not_found: "We couldn’t find this person.",
  already_granted: "They already have that role.",
  not_granted: "They don’t have that role any more.",
  server_error: "That didn’t work. Try again.",
  unavailable: "Missio access isn’t available yet.",
};

export function missioRolesErrorMessage(error: unknown): string {
  return MISSIO_ROLES_ERROR_COPY[missioRolesErrorCode(error)];
}

export function missioRolesErrorCode(error: unknown): MissioRolesErrorCode {
  return error instanceof MissioRolesError ? error.code : "server_error";
}

export interface MissioRolesClient {
  list(userId: string): Promise<MissioRolesList>;
  grant(userId: string, role: EditableMissioRole): Promise<MissioRoleGrant>;
  revoke(userId: string, role: EditableMissioRole): Promise<void>;
}

const KNOWN = new Set<string>(MISSIO_ROLES_ERROR_CODES);

async function readCode(res: Response): Promise<string | null> {
  try {
    const body = (await res.json()) as { error?: unknown } | null;
    return typeof body?.error === "string" ? body.error : null;
  } catch {
    return null;
  }
}

/**
 * Turn a failed response into a code. A 404/405 without one of our codes is
 * the route not being there yet (an HTML 404 page), not a person missing.
 */
export async function errorFromResponse(res: Response): Promise<MissioRolesError> {
  const code = await readCode(res);
  if (code && KNOWN.has(code) && code !== "unavailable") return new MissioRolesError(code as MissioRolesErrorCode, res.status);
  if (res.status === 404 || res.status === 405 || res.status === 501) return new MissioRolesError("unavailable", res.status);
  if (res.status === 401) return new MissioRolesError("unauthenticated", res.status);
  if (res.status === 403) return new MissioRolesError("forbidden", res.status);
  return new MissioRolesError("server_error", res.status);
}

function parseGrant(value: unknown): MissioRoleGrant | null {
  if (!value || typeof value !== "object") return null;
  const { role, grantedAt } = value as { role?: unknown; grantedAt?: unknown };
  if (!isMissioRole(role)) return null;
  return { role, grantedAt: typeof grantedAt === "string" ? grantedAt : null };
}

function base(userId: string): string {
  return `/api/admin/users/${encodeURIComponent(userId)}/missio-roles`;
}

export function createMissioRolesClient(fetchImpl: typeof fetch = (...args) => fetch(...args)): MissioRolesClient {
  async function send(url: string, init?: RequestInit): Promise<Response> {
    let res: Response;
    try {
      res = await fetchImpl(url, { credentials: "same-origin", cache: "no-store", ...init });
    } catch {
      throw new MissioRolesError("server_error", 0);
    }
    if (!res.ok) throw await errorFromResponse(res);
    return res;
  }

  return {
    async list(userId) {
      const res = await send(base(userId));
      let body: { roles?: unknown; hasFfsaStaffRole?: unknown };
      try {
        body = (await res.json()) as typeof body;
      } catch {
        throw new MissioRolesError("server_error", res.status);
      }
      if (!Array.isArray(body?.roles)) throw new MissioRolesError("server_error", res.status);
      const roles: MissioRoleGrant[] = [];
      const seen = new Set<string>();
      for (const item of body.roles) {
        const grant = parseGrant(item);
        // Unknown role strings are skipped rather than shown.
        if (grant && !seen.has(grant.role)) {
          seen.add(grant.role);
          roles.push(grant);
        }
      }
      return { roles, hasFfsaStaffRole: body.hasFfsaStaffRole === true };
    },

    async grant(userId, role) {
      const res = await send(base(userId), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role }),
      });
      const grant = parseGrant(await res.json().catch(() => null));
      return grant ?? { role, grantedAt: null };
    },

    async revoke(userId, role) {
      await send(`${base(userId)}/${encodeURIComponent(role)}`, { method: "DELETE" });
    },
  };
}

export const missioRolesClient = createMissioRolesClient();
