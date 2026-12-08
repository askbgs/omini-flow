import { prisma } from "@ominiflow/database";
import { notFound } from "@ominiflow/core";
import { workspaceRoute } from "@/lib/server/api";
import { resumeToken } from "@/lib/server/auth";
import { appUrl } from "@/lib/server/mail";

export const GET = workspaceRoute<{ ws: string; execId: string }>({}, async ({ workspace, params }) => {
  const exe = await prisma.execution.findFirst({
    where: { id: params.execId, workspaceId: workspace.id },
    include: {
      workflow: { select: { id: true, name: true } },
      version: { select: { id: true, version: true, definition: true } },
      nodes: { orderBy: { startedAt: "asc" } },
      logs: { orderBy: { createdAt: "asc" }, take: 500 },
    },
  });
  if (!exe) throw notFound("Execution");
  const { state, draftDefinition, version, logs, ...rest } = exe;
  const waiting = (state as any)?.waiting;
  return {
    execution: {
      ...rest,
      definition: version?.definition ?? draftDefinition,
      version: version ? { id: version.id, version: version.version } : null,
      waiting: exe.status === "WAITING" ? { nodeId: waiting?.nodeId, external: Boolean(waiting?.external), until: exe.waitUntil, resumeUrl: waiting?.external ? `${appUrl()}/api/executions/${exe.id}/resume?token=${resumeToken(exe.id)}` : null } : null,
      logs: logs.map((l) => ({ ...l, id: l.id.toString() })),
    },
  };
});
