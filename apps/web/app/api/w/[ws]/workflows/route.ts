import { z } from "zod";
import { prisma, type Prisma } from "@ominiflow/database";
import { audit } from "@ominiflow/core";
import { workspaceRoute } from "@/lib/server/api";
import { createWorkflow } from "@/lib/server/services/workflows";

const listQuery = z.object({
  q: z.string().optional(),
  status: z.enum(["DRAFT", "ACTIVE", "INACTIVE"]).optional(),
  folderId: z.string().uuid().optional(),
  sort: z.enum(["updated", "name", "created", "executions"]).default("updated"),
});

export const GET = workspaceRoute({}, async ({ workspace, query }) => {
  const q = query(listQuery);
  const where: Prisma.WorkflowWhereInput = { workspaceId: workspace.id, deletedAt: null };
  if (q.q) where.OR = [{ name: { contains: q.q, mode: "insensitive" } }, { description: { contains: q.q, mode: "insensitive" } }, { tags: { has: q.q } }];
  if (q.status) where.status = q.status;
  if (q.folderId) where.folderId = q.folderId;
  const orderBy: Prisma.WorkflowOrderByWithRelationInput =
    q.sort === "name" ? { name: "asc" } : q.sort === "created" ? { createdAt: "desc" } : q.sort === "executions" ? { executions: { _count: "desc" } } : { updatedAt: "desc" };
  const rows = await prisma.workflow.findMany({
    where,
    orderBy,
    take: 500,
    select: {
      id: true, name: true, description: true, status: true, folderId: true, tags: true, updatedAt: true, createdAt: true,
      activeVersion: { select: { version: true } },
      _count: { select: { executions: true } },
      executions: { orderBy: { createdAt: "desc" }, take: 1, select: { id: true, status: true, createdAt: true } },
    },
  });
  return {
    workflows: rows.map(({ executions, _count, activeVersion, ...w }) => ({ ...w, publishedVersion: activeVersion?.version ?? null, executionCount: _count.executions, lastExecution: executions[0] ?? null })),
  };
});

export const POST = workspaceRoute({ role: "EDITOR" }, async ({ workspace, user, body, ip }) => {
  const input = await body(z.object({ name: z.string().trim().min(1).max(200), description: z.string().max(2000).optional(), folderId: z.string().uuid().nullable().optional(), definition: z.unknown().optional() }));
  const wf = await createWorkflow(workspace.id, user.id, input);
  await audit({ workspaceId: workspace.id, userId: user.id, action: "workflow.created", targetType: "workflow", targetId: wf.id, ip });
  return { workflow: wf };
});
