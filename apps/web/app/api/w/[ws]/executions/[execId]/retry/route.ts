import { prisma } from "@ominiflow/database";
import { AppError, createExecution, notFound } from "@ominiflow/core";
import { workspaceRoute } from "@/lib/server/api";

/** Re-run with the same trigger data and the same (immutable) workflow version. */
export const POST = workspaceRoute<{ ws: string; execId: string }>({ role: "EDITOR" }, async ({ workspace, params }) => {
  const exe = await prisma.execution.findFirst({ where: { id: params.execId, workspaceId: workspace.id } });
  if (!exe) throw notFound("Execution");
  if (!["FAILED", "CANCELLED", "SUCCESS"].includes(exe.status)) throw new AppError("Only finished executions can be retried", 409);
  const st = (exe.state ?? {}) as { startNodeId?: string; triggerItems?: any[] };
  const next = await createExecution({
    workspaceId: workspace.id,
    workflowId: exe.workflowId,
    versionId: exe.workflowVersionId,
    draftDefinition: exe.workflowVersionId ? undefined : (exe.draftDefinition as any),
    isTest: exe.isTest,
    triggerType: "RETRY",
    startNodeId: st.startNodeId ?? undefined,
    triggerItems: st.triggerItems,
    triggerPayload: exe.triggerPayload as Record<string, unknown> | null,
    retryOf: exe.id,
    attempt: exe.attempt + 1,
  });
  return { executionId: next.id };
});
