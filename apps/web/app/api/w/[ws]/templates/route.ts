import { z } from "zod";
import { prisma } from "@ominiflow/database";
import { sanitizeForExport, workflowDefinitionSchema } from "@ominiflow/workflow-engine";
import { workspaceRoute } from "@/lib/server/api";
import { getWorkflow } from "@/lib/server/services/workflows";

export const GET = workspaceRoute({}, async ({ workspace }) => {
  const templates = await prisma.workflowTemplate.findMany({
    where: { OR: [{ workspaceId: null }, { workspaceId: workspace.id }] },
    orderBy: [{ installs: "desc" }, { name: "asc" }],
  });
  return { templates: templates.map((t) => ({ ...t, nodeTypes: [...new Set(((t.definition as any).nodes ?? []).map((n: any) => n.type))], scope: t.workspaceId ? "workspace" : "global" })) };
});

/** Save an existing workflow as a workspace template (credentials stripped). */
export const POST = workspaceRoute({ role: "EDITOR" }, async ({ workspace, body }) => {
  const input = await body(z.object({ workflowId: z.string().uuid(), name: z.string().min(1).max(120), description: z.string().max(1000).default(""), category: z.string().max(60).default("Custom") }));
  const wf = await getWorkflow(workspace.id, input.workflowId);
  const def = sanitizeForExport(workflowDefinitionSchema.parse(wf.draft));
  def.nodes = def.nodes.map((n) => ({ ...n, credentials: undefined }));
  const slug = `${input.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Date.now().toString(36)}`;
  const t = await prisma.workflowTemplate.create({ data: { workspaceId: workspace.id, slug, name: input.name, description: input.description, category: input.category, definition: def as object } });
  return { template: t };
});
