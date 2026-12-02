import { NextResponse } from "next/server";
import { authorise, checkRole, checkTarget, parseUserId, removeRole, roleError } from "@/lib/missio/access-roles/admin-roles";

/** FFSA admins only: take a Missio role from this person. */
export async function DELETE(_request: Request, context: { params: Promise<{ userId: string; role: string }> }) {
  const ctx = await authorise();
  if (ctx instanceof NextResponse) return ctx;
  const { userId: rawId, role: rawRole } = await context.params;
  const userId = parseUserId(rawId);
  if (!userId) return roleError("user_not_found");
  if (userId === ctx.actorId) return roleError("self_edit");

  const role = checkRole(rawRole);
  if (!role.ok) return role.res;

  const blocked = await checkTarget(ctx, userId, true);
  if (blocked) return blocked;
  return removeRole(ctx, userId, role.role);
}
