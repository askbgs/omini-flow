import { NextResponse } from "next/server";
import { prisma } from "@ominiflow/database";
import { notFound } from "@ominiflow/core";
import { workspaceRoute } from "@/lib/server/api";

export const GET = workspaceRoute<{ ws: string; execId: string }>({}, async ({ workspace, params }) => {
  const exe = await prisma.execution.findFirst({
    where: { id: params.execId, workspaceId: workspace.id },
    include: { nodes: true, logs: true, workflow: { select: { name: true } } },
  });
  if (!exe) throw notFound("Execution");
  const { state: _s, draftDefinition: _d, ...data } = exe;
  const body = JSON.stringify({ ...data, logs: exe.logs.map((l) => ({ ...l, id: l.id.toString() })) }, null, 2);
  return new NextResponse(body, { headers: { "content-type": "application/json", "content-disposition": `attachment; filename="execution-${exe.id}.json"` } });
});
