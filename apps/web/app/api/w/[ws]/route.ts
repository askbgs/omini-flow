import { z } from "zod";
import { prisma } from "@ominiflow/database";
import { audit } from "@ominiflow/core";
import { workspaceRoute } from "@/lib/server/api";

export const GET = workspaceRoute({}, async ({ workspace, member }) => ({ workspace, role: member.role }));

export const PATCH = workspaceRoute({ role: "ADMIN" }, async ({ workspace, body, user, ip }) => {
  const input = await body(z.object({ name: z.string().trim().min(1).max(100).optional(), timezone: z.string().optional() }));
  if (input.timezone) new Intl.DateTimeFormat("en", { timeZone: input.timezone });
  const updated = await prisma.workspace.update({ where: { id: workspace.id }, data: input });
  await audit({ workspaceId: workspace.id, userId: user.id, action: "workspace.updated", meta: input, ip });
  return { workspace: updated };
});

export const DELETE = workspaceRoute({ role: "OWNER" }, async ({ workspace, user, ip }) => {
  await prisma.workspace.update({ where: { id: workspace.id }, data: { deletedAt: new Date() } });
  await prisma.workflow.updateMany({ where: { workspaceId: workspace.id }, data: { status: "INACTIVE" } });
  const schedules = await prisma.schedule.findMany({ where: { workspaceId: workspace.id } });
  const { removeSchedule } = await import("@ominiflow/queue");
  for (const s of schedules) await removeSchedule(s.id);
  await audit({ workspaceId: workspace.id, userId: user.id, action: "workspace.deleted", ip });
  return { ok: true };
});
