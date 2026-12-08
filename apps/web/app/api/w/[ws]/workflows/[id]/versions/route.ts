import { prisma } from "@ominiflow/database";
import { workspaceRoute } from "@/lib/server/api";
import { getWorkflow } from "@/lib/server/services/workflows";

export const GET = workspaceRoute<{ ws: string; id: string }>({}, async ({ workspace, params }) => {
  const wf = await getWorkflow(workspace.id, params.id);
  const versions = await prisma.workflowVersion.findMany({
    where: { workflowId: wf.id, workspaceId: workspace.id },
    orderBy: { version: "desc" },
    select: { id: true, version: true, notes: true, createdAt: true, createdById: true, _count: { select: { executions: true } } },
  });
  return { activeVersionId: wf.activeVersionId, versions };
});
