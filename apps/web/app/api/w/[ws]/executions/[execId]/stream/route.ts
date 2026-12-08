import { prisma } from "@ominiflow/database";
import { notFound } from "@ominiflow/core";
import { channels } from "@ominiflow/queue";
import { workspaceRoute } from "@/lib/server/api";
import { sseStream } from "@/lib/server/sse";

export const dynamic = "force-dynamic";

export const GET = workspaceRoute<{ ws: string; execId: string }>({}, async ({ workspace, params, req }) => {
  const exe = await prisma.execution.findFirst({ where: { id: params.execId, workspaceId: workspace.id }, select: { id: true, status: true } });
  if (!exe) throw notFound("Execution");
  return sseStream([channels.execution(exe.id)], req.signal, async () => {
    const now = await prisma.execution.findUnique({ where: { id: exe.id }, select: { status: true } });
    return { type: "snapshot", executionId: exe.id, status: now?.status ?? exe.status };
  });
});
