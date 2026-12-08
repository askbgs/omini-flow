import { z } from "zod";
import { prisma } from "@ominiflow/database";
import { workspaceRoute } from "@/lib/server/api";

export const GET = workspaceRoute({}, async ({ workspace }) => ({
  folders: await prisma.workflowFolder.findMany({ where: { workspaceId: workspace.id }, orderBy: { name: "asc" }, include: { _count: { select: { workflows: { where: { deletedAt: null } } } } } }),
}));

export const POST = workspaceRoute({ role: "EDITOR" }, async ({ workspace, body }) => {
  const { name } = await body(z.object({ name: z.string().trim().min(1).max(80) }));
  return { folder: await prisma.workflowFolder.create({ data: { workspaceId: workspace.id, name } }) };
});
