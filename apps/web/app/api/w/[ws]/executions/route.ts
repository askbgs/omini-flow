import { z } from "zod";
import { prisma, type Prisma } from "@ominiflow/database";
import { workspaceRoute } from "@/lib/server/api";

const q = z.object({
  workflowId: z.string().uuid().optional(),
  status: z.enum(["QUEUED", "RUNNING", "WAITING", "SUCCESS", "FAILED", "CANCELLED"]).optional(),
  trigger: z.enum(["MANUAL", "WEBHOOK", "SCHEDULE", "FORM", "RETRY", "RESUME"]).optional(),
  test: z.enum(["true", "false"]).optional(),
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const GET = workspaceRoute({}, async ({ workspace, query }) => {
  const p = query(q);
  const where: Prisma.ExecutionWhereInput = { workspaceId: workspace.id };
  if (p.workflowId) where.workflowId = p.workflowId;
  if (p.status) where.status = p.status;
  if (p.trigger) where.triggerType = p.trigger;
  if (p.test) where.isTest = p.test === "true";
  const rows = await prisma.execution.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: p.limit + 1,
    ...(p.cursor ? { cursor: { id: p.cursor }, skip: 1 } : {}),
    select: { id: true, status: true, triggerType: true, isTest: true, createdAt: true, startedAt: true, finishedAt: true, durationMs: true, nodesExecuted: true, error: true, attempt: true, workflow: { select: { id: true, name: true } }, version: { select: { version: true } } },
  });
  const hasMore = rows.length > p.limit;
  const items = rows.slice(0, p.limit).map((r) => ({ ...r, error: (r.error as any)?.message ?? null, errorNode: (r.error as any)?.nodeName ?? null }));
  return { executions: items, nextCursor: hasMore ? items[items.length - 1].id : null };
});
