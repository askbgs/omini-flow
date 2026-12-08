import { prisma } from "@ominiflow/database";
import { assertFeature } from "@ominiflow/core";
import { workspaceRoute } from "@/lib/server/api";

export const GET = workspaceRoute({ role: "ADMIN" }, async ({ workspace }) => {
  await assertFeature(workspace.id, "auditLogs", "Audit logs");
  const logs = await prisma.auditLog.findMany({ where: { workspaceId: workspace.id }, orderBy: { createdAt: "desc" }, take: 200, include: { user: { select: { name: true, email: true } } } });
  return { logs: logs.map((l) => ({ ...l, id: l.id.toString() })) };
});
