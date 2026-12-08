import { prisma } from "@ominiflow/database";
import { getPlan, usageThisMonth } from "@ominiflow/core";
import { workspaceRoute } from "@/lib/server/api";

export const GET = workspaceRoute({}, async ({ workspace }) => {
  const ws = workspace.id;
  const since = new Date(Date.now() - 14 * 86_400_000);
  const [total, active, byStatus, usage, plan, recent, errors, daily] = await Promise.all([
    prisma.workflow.count({ where: { workspaceId: ws, deletedAt: null } }),
    prisma.workflow.count({ where: { workspaceId: ws, deletedAt: null, status: "ACTIVE" } }),
    prisma.execution.groupBy({ by: ["status"], where: { workspaceId: ws }, _count: true }),
    usageThisMonth(ws),
    getPlan(ws),
    prisma.execution.findMany({ where: { workspaceId: ws }, orderBy: { createdAt: "desc" }, take: 8, select: { id: true, status: true, triggerType: true, createdAt: true, durationMs: true, isTest: true, workflow: { select: { id: true, name: true } } } }),
    prisma.execution.findMany({ where: { workspaceId: ws, status: "FAILED" }, orderBy: { createdAt: "desc" }, take: 6, select: { id: true, createdAt: true, error: true, workflow: { select: { id: true, name: true } } } }),
    prisma.$queryRaw<{ day: Date; status: string; n: bigint }[]>`
      SELECT date_trunc('day', "createdAt") AS day, status::text AS status, COUNT(*) AS n
      FROM "Execution" WHERE "workspaceId" = ${ws}::uuid AND "createdAt" >= ${since}
      GROUP BY 1, 2 ORDER BY 1`,
  ]);
  const count = (s: string) => byStatus.find((b) => b.status === s)?._count ?? 0;
  const success = count("SUCCESS");
  const failed = count("FAILED");
  const totalExec = byStatus.reduce((a, b) => a + b._count, 0);
  const days: { day: string; success: number; failed: number }[] = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86_400_000);
    const key = d.toISOString().slice(0, 10);
    days.push({ day: key, success: 0, failed: 0 });
  }
  for (const r of daily) {
    const key = new Date(r.day).toISOString().slice(0, 10);
    const row = days.find((d) => d.day === key);
    if (!row) continue;
    if (r.status === "SUCCESS") row.success += Number(r.n);
    if (r.status === "FAILED") row.failed += Number(r.n);
  }
  return {
    stats: {
      totalWorkflows: total,
      activeWorkflows: active,
      totalExecutions: totalExec,
      successfulExecutions: success,
      failedExecutions: failed,
      successRate: success + failed ? Math.round((success / (success + failed)) * 1000) / 10 : null,
      aiTokensThisMonth: usage.aiTokens,
      executionsThisMonth: usage.executions,
    },
    limits: { plan: plan.plan.name, maxExecutionsMonth: plan.plan.maxExecutionsMonth, maxAiTokensMonth: plan.plan.maxAiTokensMonth, maxWorkflows: plan.plan.maxWorkflows },
    chart: days,
    recent,
    errors: errors.map((e) => ({ ...e, error: (e.error as any)?.message ?? "Unknown error", nodeName: (e.error as any)?.nodeName ?? null })),
  };
});
