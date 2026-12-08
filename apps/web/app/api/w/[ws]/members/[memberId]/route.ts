import { z } from "zod";
import { prisma } from "@ominiflow/database";
import { AppError, audit, forbidden, notFound } from "@ominiflow/core";
import { workspaceRoute } from "@/lib/server/api";

async function target(workspaceId: string, id: string) {
  const m = await prisma.workspaceMember.findFirst({ where: { id, workspaceId } });
  if (!m) throw notFound("Member");
  return m;
}
async function ownerCount(workspaceId: string) {
  return prisma.workspaceMember.count({ where: { workspaceId, role: "OWNER" } });
}

export const PATCH = workspaceRoute<{ ws: string; memberId: string }>({ role: "ADMIN" }, async ({ workspace, params, body, member, user, ip }) => {
  const { role } = await body(z.object({ role: z.enum(["OWNER", "ADMIN", "EDITOR", "VIEWER"]) }));
  const t = await target(workspace.id, params.memberId);
  if ((role === "OWNER" || t.role === "OWNER") && member.role !== "OWNER") throw forbidden("Only owners can change owner roles");
  if (t.role === "OWNER" && role !== "OWNER" && (await ownerCount(workspace.id)) <= 1) throw new AppError("A workspace needs at least one owner");
  const updated = await prisma.workspaceMember.update({ where: { id: t.id }, data: { role } });
  await audit({ workspaceId: workspace.id, userId: user.id, action: "member.role_changed", targetType: "member", targetId: t.userId, meta: { from: t.role, to: role }, ip });
  return { member: updated };
});

export const DELETE = workspaceRoute<{ ws: string; memberId: string }>({}, async ({ workspace, params, member, user, ip }) => {
  const t = await target(workspace.id, params.memberId);
  const self = t.userId === user.id;
  if (!self && !["ADMIN", "OWNER"].includes(member.role)) throw forbidden();
  if (t.role === "OWNER" && !self && member.role !== "OWNER") throw forbidden("Only owners can remove owners");
  if (t.role === "OWNER" && (await ownerCount(workspace.id)) <= 1) throw new AppError("Transfer ownership before removing the last owner");
  await prisma.workspaceMember.delete({ where: { id: t.id } });
  await audit({ workspaceId: workspace.id, userId: user.id, action: self ? "member.left" : "member.removed", targetType: "member", targetId: t.userId, ip });
  return { ok: true };
});
