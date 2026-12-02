import { NextResponse } from "next/server";
import { authorise, checkRole, checkTarget, removeRole, roleError } from "@/lib/missio/access-roles/admin-roles";

/** FFSA admins only: take a Missio role from this person. */
export async function DELETE(_request: Request, context: { params: Promise<{ userId: string; role: string }> }) {
  const ctx = await authorise();
  if (ctx instanceof NextResponse) return ctx;
  const { userId, role: rawRole } = await context.params;
  if (userId === ctx.actorId) return roleError("self_edit");

  const role = checkRole(rawRole);
  if (!role.ok) return role.res;

  const blocked = await checkTarget(ctx, userId, true);
  if (blocked) return blocked;
  return removeRole(ctx, userId, role.role);
}
