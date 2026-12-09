import { NextResponse } from "next/server";
import { authorise, checkRole, checkTarget, grantRole, listRoles, parseUserId, roleError } from "@/lib/missio/access-roles/admin-roles";

type Context = { params: Promise<{ userId: string }> };

/** FFSA admins only: every Missio role this person holds. */
export async function GET(_request: Request, context: Context) {
  const ctx = await authorise();
  if (ctx instanceof NextResponse) return ctx;
  const userId = parseUserId((await context.params).userId);
  if (!userId) return roleError("user_not_found");
  const blocked = await checkTarget(ctx, userId, false);
  if (blocked) return blocked;
  return listRoles(ctx, userId);
}

/** FFSA admins only: give this person a Missio role. Body `{ role }`. */
export async function POST(request: Request, context: Context) {
  const ctx = await authorise();
  if (ctx instanceof NextResponse) return ctx;
  const userId = parseUserId((await context.params).userId);
  if (!userId) return roleError("user_not_found");
  if (userId === ctx.actorId) return roleError("self_edit");

  const body: unknown = await request.json().catch(() => null);
  const role = checkRole(body && typeof body === "object" ? (body as { role?: unknown }).role : undefined);
  if (!role.ok) return role.res;

  const blocked = await checkTarget(ctx, userId, true);
  if (blocked) return blocked;
  return grantRole(ctx, userId, role.role);
}
