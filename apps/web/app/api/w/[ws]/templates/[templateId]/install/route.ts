import { prisma } from "@ominiflow/database";
import { notFound } from "@ominiflow/core";
import { workspaceRoute } from "@/lib/server/api";
import { createWorkflow } from "@/lib/server/services/workflows";

export const POST = workspaceRoute<{ ws: string; templateId: string }>({ role: "EDITOR" }, async ({ workspace, params, user }) => {
  const t = await prisma.workflowTemplate.findFirst({ where: { id: params.templateId, OR: [{ workspaceId: null }, { workspaceId: workspace.id }] } });
  if (!t) throw notFound("Template");
  const wf = await createWorkflow(workspace.id, user.id, { name: t.name, description: t.description, definition: t.definition });
  await prisma.workflowTemplate.update({ where: { id: t.id }, data: { installs: { increment: 1 } } });
  return { workflow: wf };
});
